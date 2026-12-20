import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { toObjectId } from '../../lib/ids.js';
import { poishaToTaka } from '../../lib/money.js';
import type { CouponLike } from '../../services/pricing.js';

export function couponCollection() {
  return getDb().collection('coupons');
}

export function redemptionCollection() {
  return getDb().collection('coupon_redemptions');
}

export function getCouponByCode(code: string): Promise<Document | null> {
  return couponCollection().findOne({ code: code.trim().toUpperCase() });
}

export function getCouponById(id: string): Promise<Document | null> {
  const oid = toObjectId(id);
  if (!oid) return Promise.resolve(null);
  return couponCollection().findOne({ _id: oid });
}

export async function listCoupons(page: number, limit: number) {
  const [items, total] = await Promise.all([
    couponCollection().find({}).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    couponCollection().countDocuments({}),
  ]);
  return { items, total };
}

export async function createCoupon(doc: Document) {
  return couponCollection().insertOne(doc);
}

export async function updateCoupon(id: string, fields: Document): Promise<number> {
  const oid = toObjectId(id);
  if (!oid) return 0;
  const result = await couponCollection().updateOne(
    { _id: oid },
    { $set: { ...fields, updatedAt: new Date() } },
  );
  return result.modifiedCount;
}

export async function countRedemptions(couponId: string, userId?: string): Promise<number> {
  const oid = toObjectId(couponId);
  if (!oid) return 0;
  const match: Document = { couponId: oid };
  if (userId) {
    const userOid = toObjectId(userId);
    if (userOid) match.userId = userOid;
  }
  return redemptionCollection().countDocuments(match);
}

export async function insertRedemption(doc: Document): Promise<void> {
  await redemptionCollection().insertOne(doc);
}

/**
 * Checks everything that does not depend on the basket subtotal:
 * active flag, validity window, total and per-user usage counts.
 * Returns an error message, or null when usable.
 */
export async function usabilityError(coupon: Document, userId: string): Promise<string | null> {
  if (!coupon.active) return 'This coupon is not active.';
  const now = new Date();
  if (coupon.startsAt && new Date(coupon.startsAt as Date) > now) return 'This coupon has not started yet.';
  if (coupon.endsAt && new Date(coupon.endsAt as Date) < now) return 'This coupon has expired.';

  const couponId = String(coupon._id);
  if (coupon.usageLimit != null) {
    const used = await countRedemptions(couponId);
    if (used >= (coupon.usageLimit as number)) return 'This coupon has reached its usage limit.';
  }
  const perUserLimit = (coupon.perUserLimit as number | null) ?? 1;
  if (perUserLimit != null) {
    const usedByUser = await countRedemptions(couponId, userId);
    if (usedByUser >= perUserLimit) return 'You have already used this coupon.';
  }
  return null;
}

export function toCouponLike(doc: Document): CouponLike {
  return {
    type: doc.type === 'flat' ? 'flat' : 'percent',
    value: typeof doc.value === 'number' ? doc.value : undefined,
    amountPoisha: typeof doc.amountPoisha === 'number' ? doc.amountPoisha : undefined,
    capPoisha: (doc.capPoisha as number | null) ?? null,
    minSpendPoisha: (doc.minSpendPoisha as number) ?? 0,
  };
}

export function serializeCoupon(doc: Document): Document {
  return {
    id: String(doc._id),
    code: doc.code,
    type: doc.type,
    value: doc.type === 'percent' ? (doc.value ?? 0) : undefined,
    amount: doc.type === 'flat' ? poishaToTaka((doc.amountPoisha as number) ?? 0) : undefined,
    cap: doc.capPoisha != null ? poishaToTaka(doc.capPoisha as number) : null,
    minSpend: poishaToTaka((doc.minSpendPoisha as number) ?? 0),
    usageLimit: doc.usageLimit ?? null,
    perUserLimit: doc.perUserLimit ?? 1,
    startsAt: doc.startsAt ?? null,
    endsAt: doc.endsAt ?? null,
    active: Boolean(doc.active),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function newCouponId(): ObjectId {
  return new ObjectId();
}
