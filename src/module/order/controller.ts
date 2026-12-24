import type { Request, Response } from 'express';
import { ObjectId, type Document } from 'mongodb';
import { z } from 'zod';

import {
  badRequest,
  conflict,
  handleError,
  notFound,
  pagination,
  queryText,
  uidParam,
} from '../../lib/http.js';
import { makeOrderNumber } from '../../lib/ids.js';
import { poishaToTaka } from '../../lib/money.js';
import { buildCartView, CartServiceError, clearUserCart } from '../../services/cart.js';
import {
  canTransition,
  ORDER_STATUSES,
  type OrderStatus,
} from '../../services/order-status.js';
import { incrementSoldCount, releaseStock, reserveStock } from '../../services/stock.js';
import {
  earliestCommonSlot,
  findSlotOption,
  releaseSlot,
  reserveSlot,
  type SlotOption,
} from '../../services/delivery-slots.js';
import { getCouponByCode } from '../coupon/model.js';
import { insertRedemption } from '../coupon/model.js';
import { createCodPaymentIfAbsent } from '../payment/model.js';
import { onlineProvider } from '../../services/payment/provider.js';
import {
  findAbandonedGatewayOrders,
  findByIdempotencyKey,
  getOrderById,
  getOrderEnriched,
  insertEvent,
  insertOrders,
  listAllOrders,
  listEvents,
  listOrdersForStore,
  listOrdersForUser,
  newOrderId,
  orderNumberExists,
  serializeEvent,
  serializeOrder,
  updateOrder,
} from './model.js';

function sendCartError(response: Response, error: unknown, fallback: string): boolean {
  if (error instanceof CartServiceError) {
    response.status(error.status).json(
      error.field ? { error: error.message, field: error.field } : { error: error.message },
    );
    return true;
  }
  handleError(response, error, fallback);
  return false;
}

const placeOrderSchema = z.object({
  delivery: z.object({
    name: z.string().trim().min(3).max(80),
    phone: z
      .string()
      .trim()
      .regex(/^[+0-9][0-9\s-]{5,19}$/, 'Please enter a valid contact number'),
    address: z.string().trim().min(10).max(300),
  }),
  couponCode: z.string().trim().min(1).max(32).optional(),
  paymentMethod: z.enum(['cod', 'sslcommerz', 'stripe']).default('cod'),
  notes: z.string().trim().max(300).optional(),
  deliverySlotStart: z.string().datetime().optional(),
});

async function freshOrderNumber(): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = makeOrderNumber();
    if (!(await orderNumberExists(candidate))) return candidate;
  }
  return makeOrderNumber();
}

export async function placeOrderController(request: Request, response: Response): Promise<void> {
  const userId = request.user!.id;
  const idempotencyKey = request.get('idempotency-key')?.trim() || undefined;
  let reservedLines: { productId: string; qty: number }[] = [];
  let reservedSlots: { storeId: string; start: Date }[] = [];

  try {
    if (idempotencyKey) {
      const existing = await findByIdempotencyKey(userId, idempotencyKey);
      if (existing.length > 0) {
        response.status(200).json({
          orders: existing.map(serializeOrder),
          grandTotal: poishaToTaka(existing.reduce((s, o) => s + ((o.totalPoisha as number) ?? 0), 0)),
          duplicated: true,
        });
        return;
      }
    }

    const parsed = placeOrderSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid order data.');
      return;
    }
    const { delivery, couponCode, paymentMethod, notes, deliverySlotStart } = parsed.data;

    const view = await buildCartView(userId, couponCode);
    if (view.groups.length === 0) {
      badRequest(response, 'cart', 'Your cart is empty.');
      return;
    }
    for (const line of view.lines) {
      if (line.available && line.qty > line.stock) {
        conflict(response, `Only ${line.stock} unit(s) of ${line.name} are available.`, 'stock');
        return;
      }
    }

    // Delivery slot: the customer's choice when valid, else the earliest
    // window every store in the basket can still take.
    const storeIds = view.groups.map((g) => g.storeId);
    let slot: SlotOption | null = null;
    if (deliverySlotStart) {
      slot = findSlotOption(deliverySlotStart);
      if (!slot) {
        badRequest(response, 'deliverySlotStart', 'Please choose a current delivery slot.');
        return;
      }
    } else {
      slot = await earliestCommonSlot(storeIds);
      if (!slot) {
        conflict(response, 'No delivery slot is available right now. Please try again later.');
        return;
      }
    }

    reservedLines = view.groups.flatMap((g) =>
      g.lines.map((l) => ({ productId: l.productId, qty: l.qty })),
    );
    const reservation = await reserveStock(reservedLines);
    if (!reservation.ok) {
      conflict(response, 'Insufficient stock for one or more products. Your cart was left unchanged.', 'stock');
      return;
    }

    // Reserve one unit of slot capacity per store order; roll everything
    // back if any store's chosen window filled in the meantime.
    for (const group of view.groups) {
      const taken = await reserveSlot(group.storeId, slot.start);
      if (!taken) {
        for (const held of reservedSlots) await releaseSlot(held.storeId, held.start);
        reservedSlots = [];
        await releaseStock(reservedLines).catch(() => undefined);
        reservedLines = [];
        conflict(response, 'Your chosen delivery slot just filled up. Please pick another time.', 'deliverySlotStart');
        return;
      }
      reservedSlots.push({ storeId: group.storeId, start: slot.start });
    }

    const couponDoc = couponCode ? await getCouponByCode(couponCode) : null;
    const now = new Date();
    const orderDocs: Document[] = [];
    const orderIds: ObjectId[] = [];

    for (const group of view.groups) {
      const orderId = newOrderId();
      orderIds.push(orderId);
      orderDocs.push({
        _id: orderId,
        orderNumber: await freshOrderNumber(),
        userId: new ObjectId(userId),
        storeId: new ObjectId(group.storeId),
        delivery: { ...delivery, notes: notes ?? '' },
        lines: group.lines.map((l) => ({
          productId: l.productId,
          name: l.name,
          image: l.image,
          unit: l.unit,
          category: l.category,
          storeId: l.storeId,
          finalPricePoisha: l.currentFinalPoisha,
          qty: l.qty,
          lineTotalPoisha: l.lineTotalPoisha,
        })),
        subtotalPoisha: group.subtotalPoisha,
        discountPoisha: group.discountPoisha,
        deliveryFeePoisha: group.deliveryFeePoisha,
        totalPoisha: group.totalPoisha,
        couponCode: couponCode ? String(couponDoc?.code ?? couponCode.toUpperCase()) : null,
        // Record the gateway that will actually take the money, not the label the form sent.
        paymentMethod: paymentMethod === 'cod' ? 'cod' : onlineProvider(),
        paymentStatus: 'unpaid',
        status: 'pending',
        deliverySlotStart: slot.start,
        deliverySlotEnd: slot.end,
        slotReleased: false,
        tranId: null,
        paidAt: null,
        ...(idempotencyKey ? { idempotencyKey: `${idempotencyKey}:${group.storeId}` } : {}),
        createdAt: now,
        updatedAt: now,
      });
    }

    await insertOrders(orderDocs);

    for (let i = 0; i < orderDocs.length; i += 1) {
      await insertEvent({
        _id: newOrderId(),
        orderId: orderIds[i],
        from: null,
        to: 'pending',
        actorId: new ObjectId(userId),
        actorRole: 'customer',
        at: now,
      });
      const group = view.groups[i];
      if (couponDoc && group.discountPoisha > 0) {
        await insertRedemption({
          _id: newOrderId(),
          couponId: couponDoc._id,
          couponCode: couponDoc.code,
          userId: new ObjectId(userId),
          orderId: orderIds[i],
          amountPoisha: group.discountPoisha,
          createdAt: now,
        });
      }
    }

    await clearUserCart(userId);

    const enriched = await Promise.all(orderDocs.map((o) => getOrderEnriched(String(o._id))));
    response.status(201).json({
      orders: enriched.map((o, i) => serializeOrder(o ?? orderDocs[i])),
      grandTotal: poishaToTaka(view.totalPoisha),
    });
  } catch (error) {
    if (reservedLines.length > 0) {
      await releaseStock(reservedLines).catch(() => undefined);
    }
    for (const held of reservedSlots) {
      await releaseSlot(held.storeId, held.start).catch(() => undefined);
    }
    sendCartError(response, error, 'Failed to place order');
  }
}

function listResponse(result: { items: Document[]; total: number }, page: number, limit: number) {
  return {
    items: result.items.map(serializeOrder),
    total: result.total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(result.total / limit)),
  };
}

export async function listCustomerOrdersController(request: Request, response: Response): Promise<void> {
  try {
    const { page, limit } = pagination(request, 12, 60);
    const result = await listOrdersForUser(request.user!.id, {
      status: queryText(request.query.status) || undefined,
      paymentStatus: queryText(request.query.paymentStatus) || undefined,
      page,
      limit,
    });
    response.json(listResponse(result, page, limit));
  } catch (error) {
    handleError(response, error, 'Failed to fetch your orders');
  }
}

export async function listManagerOrdersController(request: Request, response: Response): Promise<void> {
  try {
    const storeId = request.user?.storeId ?? null;
    const { page, limit } = pagination(request, 12, 60);
    if (!storeId) {
      response.json({ items: [], total: 0, page, limit, totalPages: 1, hasStore: false });
      return;
    }
    const result = await listOrdersForStore(storeId, {
      status: queryText(request.query.status) || undefined,
      paymentStatus: queryText(request.query.paymentStatus) || undefined,
      search: queryText(request.query.search) || undefined,
      page,
      limit,
    });
    response.json({ ...listResponse(result, page, limit), hasStore: true });
  } catch (error) {
    handleError(response, error, 'Failed to fetch store orders');
  }
}

export async function listAdminOrdersController(request: Request, response: Response): Promise<void> {
  try {
    const { page, limit } = pagination(request, 12, 60);
    const result = await listAllOrders({
      status: queryText(request.query.status) || undefined,
      paymentStatus: queryText(request.query.paymentStatus) || undefined,
      search: queryText(request.query.search) || undefined,
      page,
      limit,
    });
    response.json(listResponse(result, page, limit));
  } catch (error) {
    handleError(response, error, 'Failed to fetch orders');
  }
}

function canAccessOrder(user: NonNullable<Request['user']>, order: Document): boolean {
  if (user.role === 'admin') return true;
  if (user.role === 'customer') return String(order.userId) === user.id;
  if (user.role === 'manager') return user.storeId != null && String(order.storeId) === user.storeId;
  return false;
}

export async function getOrderController(request: Request, response: Response): Promise<void> {
  try {
    const raw = await getOrderById(uidParam(request));
    if (!raw || !canAccessOrder(request.user!, raw)) {
      notFound(response, 'Order not found.');
      return;
    }
    const enriched = await getOrderEnriched(String(raw._id));
    const events = await listEvents(String(raw._id));
    response.json({
      ...(enriched ? serializeOrder(enriched) : serializeOrder(raw)),
      events: events.map(serializeEvent),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch order');
  }
}

async function applyTransition(
  order: Document,
  to: OrderStatus,
  actorRole: string,
  actorId: string | null,
): Promise<void> {
  const from = String(order.status) as OrderStatus;
  const fields: Document = { status: to };

  if (to === 'delivered') {
    const lines = (order.lines as Document[] | undefined) ?? [];
    await incrementSoldCount(lines.map((l) => ({ productId: String(l.productId), qty: Number(l.qty) })));
    if (order.paymentMethod === 'cod' && order.paymentStatus !== 'paid') {
      fields.paymentStatus = 'paid';
      fields.paidAt = new Date();
    }
  }
  if (to === 'cancelled') {
    const lines = (order.lines as Document[] | undefined) ?? [];
    await releaseStock(lines.map((l) => ({ productId: String(l.productId), qty: Number(l.qty) })));
    if (order.deliverySlotStart && !order.slotReleased && order.storeId) {
      await releaseSlot(String(order.storeId), new Date(order.deliverySlotStart as Date));
      fields.slotReleased = true;
    }
  }

  await updateOrder(String(order._id), fields);
  if (to === 'delivered' && order.paymentMethod === 'cod') {
    await createCodPaymentIfAbsent({ ...order, ...fields });
  }
  await insertEvent({
    _id: newOrderId(),
    orderId: order._id,
    from,
    to,
    actorId: actorId ? new ObjectId(actorId) : null,
    actorRole,
    at: new Date(),
  });
}

export async function cancelCustomerOrderController(request: Request, response: Response): Promise<void> {
  try {
    const order = await getOrderById(uidParam(request));
    if (!order || String(order.userId) !== request.user!.id) {
      notFound(response, 'Order not found.');
      return;
    }
    if (!canTransition(String(order.status), 'cancelled')) {
      conflict(response, 'This order can no longer be cancelled.');
      return;
    }
    await applyTransition(order, 'cancelled', 'customer', request.user!.id);
    const enriched = await getOrderEnriched(String(order._id));
    response.json(serializeOrder(enriched ?? order));
  } catch (error) {
    handleError(response, error, 'Failed to cancel order');
  }
}

const transitionSchema = z.object({ status: z.enum(ORDER_STATUSES as [OrderStatus, ...OrderStatus[]]) });

export async function managerTransitionController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = transitionSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, 'status', 'Invalid order status.');
      return;
    }
    const storeId = request.user?.storeId ?? null;
    const order = await getOrderById(uidParam(request));
    if (!order || !storeId || String(order.storeId) !== storeId) {
      notFound(response, 'Order not found.');
      return;
    }
    if (!canTransition(String(order.status), parsed.data.status)) {
      conflict(response, `Order cannot move from ${String(order.status)} to ${parsed.data.status}.`);
      return;
    }
    await applyTransition(order, parsed.data.status, 'manager', request.user!.id);
    const enriched = await getOrderEnriched(String(order._id));
    response.json(serializeOrder(enriched ?? order));
  } catch (error) {
    handleError(response, error, 'Failed to update order status');
  }
}

export async function sweepAbandonedOrdersController(request: Request, response: Response): Promise<void> {
  try {
    const secret = process.env.CRON_SECRET;
    if (secret) {
      const provided = request.get('x-cron-secret') ?? request.get('authorization')?.replace(/^Bearer\s+/i, '');
      if (provided !== secret) {
        response.status(401).json({ error: 'Unauthorized.' });
        return;
      }
    } else if (process.env.NODE_ENV === 'production') {
      response.status(503).json({ error: 'CRON_SECRET is not configured.' });
      return;
    }

    const cutoff = new Date(Date.now() - 60 * 60 * 1000);
    const candidates = await findAbandonedGatewayOrders(cutoff);
    for (const order of candidates) {
      await applyTransition(order, 'cancelled', 'system', null);
    }
    response.json({ swept: candidates.length });
  } catch (error) {
    handleError(response, error, 'Order sweep failed');
  }
}
