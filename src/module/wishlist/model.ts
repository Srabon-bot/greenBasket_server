import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { toObjectId } from '../../lib/ids.js';

export function wishlistCollection() {
  return getDb().collection('wishlists');
}

export async function listWishlist(userId: string): Promise<Document[]> {
  const oid = toObjectId(userId);
  if (!oid) return [];
  return wishlistCollection().find({ userId: oid }).sort({ createdAt: -1 }).toArray();
}

/** Idempotent save: returns true when the product was already wishlisted. */
export async function upsertWishlist(userId: string, productId: string): Promise<boolean> {
  const userOid = toObjectId(userId);
  const productOid = toObjectId(productId);
  if (!userOid || !productOid) return false;
  try {
    await wishlistCollection().insertOne({
      _id: new ObjectId(),
      userId: userOid,
      productId: productOid,
      createdAt: new Date(),
    });
    return false;
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) return true;
    throw error;
  }
}

export async function removeFromWishlist(userId: string, productId: string): Promise<number> {
  const userOid = toObjectId(userId);
  const productOid = toObjectId(productId);
  if (!userOid || !productOid) return 0;
  const result = await wishlistCollection().deleteOne({ userId: userOid, productId: productOid });
  return result.deletedCount;
}
