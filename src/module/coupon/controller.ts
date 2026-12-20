import type { Request, Response } from 'express';
import { ObjectId, type Document } from 'mongodb';
import { z } from 'zod';

import { badRequest, conflict, handleError, notFound, pagination } from '../../lib/http.js';
import { poishaToTaka, takaToPoisha } from '../../lib/money.js';
import { computeDiscountPoisha } from '../../services/pricing.js';
import { buildCartView, CartServiceError } from '../../services/cart.js';
import {
  createCoupon,
  getCouponByCode,
  getCouponById,
  insertRedemption,
  listCoupons,
  serializeCoupon,
  toCouponLike,
  updateCoupon,
  usabilityError,
  newCouponId,
} from './model.js';

// Re-exported so order placement can record usage without reaching into the model.
export { insertRedemption };

const couponBodySchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-_]{3,32}$/, 'Coupon code must be 3-32 letters, numbers, - or _'),
  type: z.enum(['percent', 'flat']),
  value: z.number().positive().max(100).optional(), // percent
  amount: z.number().positive().max(10_000_000).optional(), // flat, taka
  cap: z.number().positive().max(10_000_000).nullable().optional(), // taka, percent coupons
  minSpend: z.number().min(0).max(10_000_000).optional(),
  usageLimit: z.number().int().min(1).max(1_000_000).nullable().optional(),
  perUserLimit: z.number().int().min(1).max(100).nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  active: z.boolean().optional(),
});

function parseCouponBody(
  body: unknown,
  response: Response,
  partial: boolean,
): z.infer<typeof couponBodySchema> | null {
  const schema = partial ? couponBodySchema.partial() : couponBodySchema;
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid coupon data.');
    return null;
  }
  const data = parsed.data;
  if (!partial || data.type !== undefined || (!partial && data.type === undefined)) {
    // create requires type; schema already enforces
  }
  if (data.type === 'percent' && data.value === undefined && !partial) {
    badRequest(response, 'value', 'Percent coupons need a percentage value.');
    return null;
  }
  if (data.type === 'flat' && data.amount === undefined && !partial) {
    badRequest(response, 'amount', 'Flat coupons need an amount.');
    return null;
  }
  return data as z.infer<typeof couponBodySchema>;
}

export async function listCouponsController(request: Request, response: Response): Promise<void> {
  try {
    const { page, limit } = pagination(request, 12, 60);
    const result = await listCoupons(page, limit);
    response.json({
      items: result.items.map(serializeCoupon),
      total: result.total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch coupons');
  }
}

export async function createCouponController(request: Request, response: Response): Promise<void> {
  try {
    const data = parseCouponBody(request.body, response, false);
    if (!data) return;
    const code = data.code.toUpperCase();
    if (await getCouponByCode(code)) {
      conflict(response, 'A coupon with this code already exists.', 'code');
      return;
    }
    const now = new Date();
    const doc: Document = {
      _id: newCouponId(),
      code,
      type: data.type,
      value: data.type === 'percent' ? (data.value ?? 0) : null,
      amountPoisha: data.type === 'flat' ? takaToPoisha(data.amount ?? 0) : null,
      capPoisha: data.cap != null ? takaToPoisha(data.cap) : null,
      minSpendPoisha: takaToPoisha(data.minSpend ?? 0),
      usageLimit: data.usageLimit ?? null,
      perUserLimit: data.perUserLimit ?? 1,
      startsAt: data.startsAt ? new Date(data.startsAt) : null,
      endsAt: data.endsAt ? new Date(data.endsAt) : null,
      active: data.active ?? true,
      createdBy: new ObjectId(request.user!.id),
      createdAt: now,
      updatedAt: now,
    };
    const result = await createCoupon(doc);
    response.status(201).json({ success: true, insertedId: result.insertedId, code });
  } catch (error) {
    handleError(response, error, 'Failed to create coupon');
  }
}

export async function updateCouponController(request: Request, response: Response): Promise<void> {
  try {
    const data = parseCouponBody(request.body, response, true);
    if (!data) return;
    const id = String(request.params.id ?? '');
    const existing = await getCouponById(id);
    if (!existing) {
      notFound(response, 'Coupon not found.');
      return;
    }
    const fields: Document = {};
    if (data.code !== undefined) fields.code = data.code.toUpperCase();
    if (data.type !== undefined) fields.type = data.type;
    if (data.value !== undefined) fields.value = data.value;
    if (data.amount !== undefined) fields.amountPoisha = takaToPoisha(data.amount);
    if (data.cap !== undefined) fields.capPoisha = data.cap != null ? takaToPoisha(data.cap) : null;
    if (data.minSpend !== undefined) fields.minSpendPoisha = takaToPoisha(data.minSpend);
    if (data.usageLimit !== undefined) fields.usageLimit = data.usageLimit;
    if (data.perUserLimit !== undefined) fields.perUserLimit = data.perUserLimit;
    if (data.startsAt !== undefined) fields.startsAt = data.startsAt ? new Date(data.startsAt) : null;
    if (data.endsAt !== undefined) fields.endsAt = data.endsAt ? new Date(data.endsAt) : null;
    if (data.active !== undefined) fields.active = data.active;
    const modified = await updateCoupon(id, fields);
    if (modified === 0) {
      notFound(response, 'Coupon not found.');
      return;
    }
    response.json({ success: true, message: 'Coupon updated successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to update coupon');
  }
}

export async function deleteCouponController(request: Request, response: Response): Promise<void> {
  try {
    const modified = await updateCoupon(String(request.params.id ?? ''), { active: false });
    if (modified === 0) {
      notFound(response, 'Coupon not found.');
      return;
    }
    response.json({ success: true, message: 'Coupon deactivated successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to delete coupon');
  }
}

const validateSchema = z.object({ code: z.string().trim().min(1).max(32) });

export async function validateCouponController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = validateSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, 'code', 'Coupon code is required.');
      return;
    }
    const coupon = await getCouponByCode(parsed.data.code);
    if (!coupon) {
      badRequest(response, 'code', 'Invalid coupon code.');
      return;
    }
    const unusable = await usabilityError(coupon, request.user!.id);
    if (unusable) {
      badRequest(response, 'code', unusable);
      return;
    }
    const cart = await buildCartView(request.user!.id);
    const minSpend = (coupon.minSpendPoisha as number) ?? 0;
    if (cart.subtotalPoisha < minSpend) {
      badRequest(
        response,
        'code',
        `This coupon needs a minimum spend of BDT ${poishaToTaka(minSpend).toFixed(2)}.`,
      );
      return;
    }
    const discountPoisha = computeDiscountPoisha(cart.subtotalPoisha, toCouponLike(coupon));
    response.json({
      valid: true,
      coupon: serializeCoupon(coupon),
      discount: poishaToTaka(discountPoisha),
      subtotal: poishaToTaka(cart.subtotalPoisha),
    });
  } catch (error) {
    if (error instanceof CartServiceError) {
      response.status(error.status).json({ error: error.message });
      return;
    }
    handleError(response, error, 'Failed to validate coupon');
  }
}
