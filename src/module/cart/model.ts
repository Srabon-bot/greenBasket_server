import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { toObjectId } from '../../lib/ids.js';

export type CartLine = {
  productId: string;
  storeId: string;
  qty: number;
  priceSnapshotPoisha: number;
  addedAt: Date;
};

export function cartCollection() {
  return getDb().collection('carts');
}

export async function getCart(userId: string): Promise<Document | null> {
  const oid = toObjectId(userId);
  if (!oid) return null;
  return cartCollection().findOne({ userId: oid });
}

export async function upsertCart(userId: string, items: CartLine[]): Promise<Document> {
  const oid = toObjectId(userId) ?? new ObjectId(userId);
  const now = new Date();
  const doc = await cartCollection().findOneAndUpdate(
    { userId: oid },
    {
      $set: { items, updatedAt: now },
      $setOnInsert: { userId: oid, createdAt: now },
    },
    { upsert: true, returnDocument: 'after' },
  );
  return doc as Document;
}

export async function clearCart(userId: string): Promise<void> {
  const oid = toObjectId(userId);
  if (!oid) return;
  await cartCollection().deleteOne({ userId: oid });
}

export function storedLines(cart: Document | null): CartLine[] {
  if (!cart || !Array.isArray(cart.items)) return [];
  return cart.items as CartLine[];
}
