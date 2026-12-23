import type { Request, Response } from 'express';
import { z } from 'zod';

import {
  badRequest,
  conflict,
  handleError,
  notFound,
  pagination,
  queryText,
} from '../../lib/http.js';
import { makeTranId } from '../../lib/ids.js';
import { poishaToTaka } from '../../lib/money.js';
import { sslcommerz } from '../../services/payment/sslcommerz.js';
import { stripe } from '../../services/payment/stripe.js';
import { getOrderById, updateOrder } from '../order/model.js';
import { getUserById } from '../user/model.js';
import {
  createPayment,
  getLatestPaymentForOrder,
  getPaymentByTranId,
  getPaymentEnriched,
  listTransactions,
  markPaidIfNotPaid,
  serializePayment,
  updatePaymentByTranId,
} from './model.js';

type OnlineProvider = 'sslcommerz' | 'stripe';

/** PAYMENT_PROVIDER wins when it is usable; otherwise whichever gateway has keys. */
function onlineProvider(): OnlineProvider {
  const preferred = (process.env.PAYMENT_PROVIDER || '').trim().toLowerCase();
  if (preferred === 'stripe' && stripe.isConfigured()) return 'stripe';
  if (preferred === 'sslcommerz' && sslcommerz.isConfigured()) return 'sslcommerz';
  if (sslcommerz.isConfigured()) return 'sslcommerz';
  if (stripe.isConfigured()) return 'stripe';
  return preferred === 'stripe' ? 'stripe' : 'sslcommerz';
}

function clientOrigin(): string {
  return (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

function callbackBase(request: Request): string {
  const host = request.get('host') ?? 'localhost:5050';
  return `${request.protocol}://${host}`;
}

function bodyField(body: unknown, key: string): string {
  if (body && typeof body === 'object' && key in (body as Record<string, unknown>)) {
    const value = (body as Record<string, unknown>)[key];
    return value == null ? '' : String(value);
  }
  return '';
}

function rawBody(request: Request): Record<string, unknown> {
  return request.body && typeof request.body === 'object'
    ? (request.body as Record<string, unknown>)
    : {};
}

const initiateSchema = z.object({
  orderId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid order id'),
});

export async function initiatePaymentController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = initiateSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, 'orderId', 'A valid orderId is required.');
      return;
    }
    const order = await getOrderById(parsed.data.orderId);
    if (!order || String(order.userId) !== request.user!.id) {
      notFound(response, 'Order not found.');
      return;
    }
    if (order.status === 'cancelled' || order.status === 'delivered') {
      conflict(response, 'This order can no longer be paid online.');
      return;
    }
    if (order.paymentStatus === 'paid') {
      conflict(response, 'This order is already paid.');
      return;
    }
    if (order.paymentMethod === 'cod') {
      badRequest(response, 'paymentMethod', 'Cash on Delivery orders do not need online payment.');
      return;
    }
    const provider = onlineProvider();
    const providerReady = provider === 'stripe' ? stripe.isConfigured() : sslcommerz.isConfigured();
    if (!providerReady) {
      response.status(503).json({ error: 'Payment gateway is not configured on the server.' });
      return;
    }

    // A fresh attempt supersedes any still-pending earlier attempt.
    const previous = await getLatestPaymentForOrder(String(order._id));
    if (previous && previous.status === 'pending') {
      await updatePaymentByTranId(String(previous.tranId), { status: 'failed', failureReason: 'superseded' });
    }

    let tranId = makeTranId();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (!(await getPaymentByTranId(tranId))) break;
      tranId = makeTranId();
    }

    const delivery = (order.delivery ?? {}) as { name?: string; phone?: string; address?: string };
    const customer = await getUserById(String(order.userId));
    const base = callbackBase(request);
    const amountPoisha = (order.totalPoisha as number) ?? 0;

    await createPayment({
      orderId: order._id,
      tranId,
      gateway: provider,
      amountPoisha,
      currency: process.env.STRIPE_CURRENCY?.trim().toUpperCase() || 'BDT',
      status: 'pending',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      const productName = `GreenBasket order ${String(order.orderNumber)}`;
      let gatewayUrl: string;
      if (provider === 'stripe') {
        const session = await stripe.createCheckoutSession({
          tranId,
          orderId: String(order._id),
          amountPoisha,
          productName,
          customerEmail: String(customer?.email ?? ''),
          successUrl: `${clientOrigin()}/checkout/success?orderId=${String(order._id)}&tranId=${tranId}&session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${clientOrigin()}/checkout/cancel?orderId=${String(order._id)}&tranId=${tranId}`,
        });
        gatewayUrl = session.gatewayUrl;
        await updatePaymentByTranId(tranId, { gatewayUrl, gatewayRef: session.sessionId });
      } else {
        const result = await sslcommerz.initPayment({
          tranId,
          amountPoisha,
          customerName: String(delivery.name ?? customer?.name ?? 'Customer'),
          customerEmail: String(customer?.email ?? ''),
          phone: String(delivery.phone ?? ''),
          address: String(delivery.address ?? ''),
          productName,
          itemCount: Array.isArray(order.lines) ? (order.lines as unknown[]).length : 1,
          successUrl: `${base}/api/payments/success`,
          failUrl: `${base}/api/payments/fail`,
          cancelUrl: `${base}/api/payments/cancel`,
          ipnUrl: `${base}/api/payments/ipn`,
        });
        gatewayUrl = result.gatewayUrl;
        await updatePaymentByTranId(tranId, { gatewayUrl });
      }
      await updateOrder(String(order._id), { paymentStatus: 'pending', tranId });
      response.json({
        gatewayUrl,
        tranId,
        orderId: String(order._id),
        amount: poishaToTaka(amountPoisha),
      });
    } catch (error) {
      await updatePaymentByTranId(tranId, {
        status: 'failed',
        failureReason: error instanceof Error ? error.message : 'gateway_init_failed',
      }).catch(() => undefined);
      console.error(`${provider} init failed:`, error instanceof Error ? error.message : error);
      response.status(502).json({
        error: 'Payment gateway is unavailable right now. Please retry, or choose Cash on Delivery.',
      });
    }
  } catch (error) {
    handleError(response, error, 'Failed to initiate payment');
  }
}

type CallbackKind = 'success' | 'fail' | 'cancel' | 'ipn';

function redirectResult(
  request: Request,
  response: Response,
  kind: CallbackKind,
  result: 'success' | 'fail' | 'cancel',
  orderId: string,
  tranId: string,
  extra?: string,
): void {
  void request;
  if (kind === 'ipn') {
    response.json({ received: true, result, orderId, tranId });
    return;
  }
  const query = new URLSearchParams({ orderId, tranId });
  if (extra) query.set('reason', extra);
  response.redirect(`${clientOrigin()}/checkout/${result}?${query.toString()}`);
}

export function paymentCallback(kind: CallbackKind) {
  return async (request: Request, response: Response): Promise<void> => {
    try {
      const tranId = bodyField(request.body, 'tran_id') || bodyField(request.body, 'tranId');
      const valId = bodyField(request.body, 'val_id') || bodyField(request.body, 'valId');
      if (!tranId) {
        response.status(400).json({ error: 'Missing tran_id.' });
        return;
      }

      const payment = await getPaymentByTranId(tranId);
      if (!payment) {
        response.status(404).json({ error: 'Payment record not found.' });
        return;
      }
      const order = await getOrderById(String(payment.orderId));
      if (!order) {
        response.status(404).json({ error: 'Order not found for this payment.' });
        return;
      }
      const orderId = String(order._id);
      const raw = rawBody(request);

      if (kind === 'fail' || kind === 'cancel') {
        if (payment.status !== 'paid') {
          await updatePaymentByTranId(tranId, {
            status: kind === 'fail' ? 'failed' : 'cancelled',
            rawPayload: raw,
          });
          if (order.paymentStatus !== 'paid' && order.status !== 'cancelled') {
            await updateOrder(orderId, { paymentStatus: 'failed' });
          }
        }
        redirectResult(request, response, kind, kind === 'fail' ? 'fail' : 'cancel', orderId, tranId);
        return;
      }

      // success / ipn — never trust the callback body; validate with the gateway.
      if (payment.status === 'paid') {
        redirectResult(request, response, kind, 'success', orderId, tranId);
        return;
      }
      if (!sslcommerz.isConfigured()) {
        response.status(503).json({ error: 'Payment gateway is not configured on the server.' });
        return;
      }
      if (!valId) {
        await updatePaymentByTranId(tranId, { status: 'failed', failureReason: 'missing_val_id', rawPayload: raw });
        redirectResult(request, response, kind, 'fail', orderId, tranId, 'missing_validation');
        return;
      }

      let validation;
      try {
        validation = await sslcommerz.validate(valId);
      } catch (error) {
        console.error('SSLCommerz validation call failed:', error instanceof Error ? error.message : error);
        if (kind === 'ipn') {
          response.status(502).json({ error: 'Validation unavailable.' });
        } else {
          redirectResult(request, response, kind, 'fail', orderId, tranId, 'validation_unavailable');
        }
        return;
      }

      const expectedPoisha = (payment.amountPoisha as number) ?? (order.totalPoisha as number) ?? 0;
      const tranMatches = !validation.tranId || validation.tranId === tranId;
      const amountMatches = validation.amountPoisha === expectedPoisha;
      if (!validation.valid || !tranMatches || !amountMatches) {
        await updatePaymentByTranId(tranId, {
          status: 'failed',
          failureReason: !validation.valid
            ? 'validation_failed'
            : !tranMatches
              ? 'tran_mismatch'
              : 'amount_mismatch',
          rawPayload: raw,
          validationRaw: validation.raw,
        });
        redirectResult(request, response, kind, 'fail', orderId, tranId, 'payment_not_verified');
        return;
      }

      const now = new Date();
      await markPaidIfNotPaid(tranId, {
        status: 'paid',
        paidAt: now,
        valId,
        method: bodyField(request.body, 'card_type')
          ? `SSLCommerz (${bodyField(request.body, 'card_type')})`
          : 'SSLCommerz',
        cardType: bodyField(request.body, 'card_type') || null,
        bankTranId: bodyField(request.body, 'bank_tran_id') || null,
        rawPayload: raw,
        validationRaw: validation.raw,
      });
      if (order.paymentStatus !== 'paid' && order.status !== 'cancelled') {
        await updateOrder(orderId, { paymentStatus: 'paid', paidAt: now, tranId });
      }
      redirectResult(request, response, kind, 'success', orderId, tranId);
    } catch (error) {
      handleError(response, error, 'Payment callback failed');
    }
  };
}

/**
 * Stripe webhook: the browser redirect is never trusted. The signature is
 * verified over the raw body, the amount is checked against the payment
 * row, and marking paid is idempotent so duplicate deliveries are safe.
 */
export async function stripeWebhookController(request: Request, response: Response): Promise<void> {
  try {
    const raw = Buffer.isBuffer(request.body)
      ? request.body
      : typeof request.body === 'string'
        ? request.body
        : Buffer.from(JSON.stringify(request.body ?? {}));
    const event = stripe.verifyWebhook(raw, request.get('stripe-signature'));
    if (!event) {
      response.status(400).json({ error: 'Invalid Stripe signature.' });
      return;
    }

    const type = String(event.type ?? '');
    const data = event.data as { object?: Record<string, unknown> } | undefined;
    const session = data?.object ?? {};
    const tranId = String(
      (session.metadata as Record<string, unknown> | undefined)?.tranId ?? session.client_reference_id ?? '',
    );

    if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
      if (tranId && session.payment_status === 'paid') {
        const payment = await getPaymentByTranId(tranId);
        if (payment && payment.status !== 'paid') {
          const expected = (payment.amountPoisha as number) ?? 0;
          const received = typeof session.amount_total === 'number' ? session.amount_total : -1;
          if (received === expected) {
            const order = await getOrderById(String(payment.orderId));
            const now = new Date();
            await markPaidIfNotPaid(tranId, {
              status: 'paid',
              paidAt: now,
              method: 'Stripe Checkout',
              cardType: null,
              bankTranId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
              rawPayload: session,
            });
            if (order && order.paymentStatus !== 'paid' && order.status !== 'cancelled') {
              await updateOrder(String(order._id), { paymentStatus: 'paid', paidAt: now, tranId });
            }
          } else {
            await updatePaymentByTranId(tranId, { status: 'failed', failureReason: 'amount_mismatch', rawPayload: session });
          }
        }
      }
    } else if (type === 'checkout.session.expired' && tranId) {
      const payment = await getPaymentByTranId(tranId);
      if (payment && payment.status !== 'paid') {
        await updatePaymentByTranId(tranId, { status: 'failed', failureReason: 'expired', rawPayload: session });
        const order = await getOrderById(String(payment.orderId));
        if (order && order.paymentStatus !== 'paid' && order.status !== 'cancelled') {
          await updateOrder(String(order._id), { paymentStatus: 'failed' });
        }
      }
    }

    response.json({ received: true });
  } catch (error) {
    handleError(response, error, 'Stripe webhook failed');
  }
}

export async function getPaymentController(request: Request, response: Response): Promise<void> {
  try {
    const tranId = String(request.params.tranId ?? '');
    const payment = await getPaymentByTranId(tranId);
    if (!payment) {
      notFound(response, 'Payment not found.');
      return;
    }
    const order = await getOrderById(String(payment.orderId));
    const user = request.user!;
    const allowed =
      user.role === 'admin' ||
      (order != null && String(order.userId) === user.id) ||
      (user.role === 'manager' &&
        order != null &&
        user.storeId != null &&
        String(order.storeId) === user.storeId);
    if (!allowed) {
      notFound(response, 'Payment not found.');
      return;
    }
    const enriched = await getPaymentEnriched(tranId);
    response.json(serializePayment(enriched ?? payment));
  } catch (error) {
    handleError(response, error, 'Failed to fetch payment');
  }
}

const TRANSACTION_STATUSES = ['pending', 'paid', 'failed', 'cancelled', 'refunded'];

export async function listAdminTransactionsController(request: Request, response: Response): Promise<void> {
  try {
    const status = queryText(request.query.status) || undefined;
    if (status && !TRANSACTION_STATUSES.includes(status)) {
      badRequest(response, 'status', 'Invalid payment status filter.');
      return;
    }
    const { page, limit } = pagination(request, 12, 60);
    const result = await listTransactions({ status, page, limit });
    response.json({
      items: result.items.map(serializePayment),
      total: result.total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch transactions');
  }
}
