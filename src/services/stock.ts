import { ObjectId } from 'mongodb';

import { getDb } from '../config/db.js';
import { toObjectId } from '../lib/ids.js';

export type StockItem = { productId: string; qty: number };

function products() {
  return getDb().collection('products');
}

/**
 * Atomically reserves stock line by line with a conditional decrement
 * (stock >= qty). On any failure, already-reserved lines are released so a
 * failed order never leaks inventory.
 */
export async function reserveStock(
  items: StockItem[],
): Promise<{ ok: true } | { ok: false; failedProductId: string }> {
  const reserved: StockItem[] = [];
  for (const item of items) {
    const oid = toObjectId(item.productId);
    if (!oid) {
      await releaseStock(reserved);
      return { ok: false, failedProductId: item.productId };
    }
    const result = await products().findOneAndUpdate(
      { _id: oid, status: 'active', stock: { $gte: item.qty } },
      { $inc: { stock: -item.qty }, $set: { updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!result) {
      await releaseStock(reserved);
      return { ok: false, failedProductId: item.productId };
    }
    reserved.push(item);
  }
  return { ok: true };
}

export async function releaseStock(items: StockItem[]): Promise<void> {
  for (const item of items) {
    const oid = toObjectId(item.productId);
    if (!oid) continue;
    await products().updateOne(
      { _id: oid },
      { $inc: { stock: item.qty }, $set: { updatedAt: new Date() } },
    );
  }
}

/** Counts a sale once the order is delivered. */
export async function incrementSoldCount(items: StockItem[]): Promise<void> {
  for (const item of items) {
    const oid = toObjectId(item.productId);
    if (!oid) continue;
    await products().updateOne(
      { _id: oid },
      { $inc: { soldCount: item.qty }, $set: { updatedAt: new Date() } },
    );
  }
}

export function productObjectId(id: string): ObjectId | null {
  return toObjectId(id);
}
