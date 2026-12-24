import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { toObjectId } from '../../lib/ids.js';

export type ListItem = { productId: string; qty: number };

export function listCollection() {
  return getDb().collection('shopping_lists');
}

let indexesEnsured: Promise<unknown> | null = null;
function ensureIndexes(): Promise<unknown> {
  if (!indexesEnsured) {
    indexesEnsured = listCollection()
      .createIndex({ userId: 1, createdAt: -1 })
      .catch(() => null);
  }
  return indexesEnsured;
}

export async function listLists(userId: string): Promise<Document[]> {
  await ensureIndexes();
  const oid = toObjectId(userId);
  if (!oid) return [];
  return listCollection().find({ userId: oid }).sort({ createdAt: -1 }).toArray();
}

export async function getList(userId: string, id: string): Promise<Document | null> {
  const oid = toObjectId(userId);
  const listOid = toObjectId(id);
  if (!oid || !listOid) return null;
  return listCollection().findOne({ _id: listOid, userId: oid });
}

export async function createList(userId: string, name: string, items: ListItem[]): Promise<Document> {
  await ensureIndexes();
  const oid = toObjectId(userId) ?? new ObjectId(userId);
  const now = new Date();
  const doc: Document = { _id: new ObjectId(), userId: oid, name, items, createdAt: now, updatedAt: now };
  await listCollection().insertOne(doc);
  return doc;
}

export async function updateList(
  userId: string,
  id: string,
  patch: Document,
): Promise<Document | null> {
  const oid = toObjectId(userId);
  const listOid = toObjectId(id);
  if (!oid || !listOid) return null;
  return listCollection().findOneAndUpdate(
    { _id: listOid, userId: oid },
    { $set: { ...patch, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
}

export async function deleteList(userId: string, id: string): Promise<number> {
  const oid = toObjectId(userId);
  const listOid = toObjectId(id);
  if (!oid || !listOid) return 0;
  const result = await listCollection().deleteOne({ _id: listOid, userId: oid });
  return result.deletedCount;
}

export type BuyAgainRow = {
  productId: string;
  timesBought: number;
  totalQty: number;
  lastQty: number;
  lastBoughtAt: Date;
  dates: Date[];
};

/**
 * Personal purchase history from the orders collection: one row per product
 * across the customer's non-cancelled orders, most recently bought first.
 * The median gap between purchases drives the "due to run out" hint.
 */
export async function buyAgainRows(userId: string, limit = 24): Promise<BuyAgainRow[]> {
  const oid = toObjectId(userId);
  if (!oid) return [];
  const rows = await getDb()
    .collection('orders')
    .aggregate([
      { $match: { userId: oid, status: { $ne: 'cancelled' } } },
      { $unwind: '$lines' },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$lines.productId',
          timesBought: { $sum: 1 },
          totalQty: { $sum: '$lines.qty' },
          lastQty: { $first: '$lines.qty' },
          lastBoughtAt: { $first: '$createdAt' },
          dates: { $push: '$createdAt' },
        },
      },
      { $sort: { lastBoughtAt: -1 } },
      { $limit: limit },
    ])
    .toArray();

  return rows
    .filter((row) => row._id)
    .map((row) => ({
      productId: String(row._id),
      timesBought: (row.timesBought as number) ?? 0,
      totalQty: (row.totalQty as number) ?? 0,
      lastQty: (row.lastQty as number) ?? 1,
      lastBoughtAt: row.lastBoughtAt as Date,
      dates: (row.dates as Date[]) ?? [],
    }));
}

/** Median days between purchases, or null with fewer than two purchases. */
export function medianIntervalDays(dates: Date[]): number | null {
  if (dates.length < 2) return null;
  const sorted = dates.map((d) => new Date(d).getTime()).sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i += 1) gaps.push((sorted[i] - sorted[i - 1]) / 86_400_000);
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median = gaps.length % 2 === 0 ? (gaps[mid - 1] + gaps[mid]) / 2 : gaps[mid];
  return Math.round(median);
}
