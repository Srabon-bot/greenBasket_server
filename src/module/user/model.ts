import type { Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { regexTerm } from '../../lib/http.js';
import { toObjectId } from '../../lib/ids.js';

export function userCollection() {
  return getDb().collection('user');
}

export function getUserById(id: string): Promise<Document | null> {
  const oid = toObjectId(id);
  if (!oid) return Promise.resolve(null);
  return userCollection().findOne({ _id: oid });
}

export async function updateUser(id: string, fields: Document): Promise<number> {
  const oid = toObjectId(id);
  if (!oid) return 0;
  const result = await userCollection().updateOne(
    { _id: oid },
    { $set: { ...fields, updatedAt: new Date() } },
  );
  return result.modifiedCount;
}

export async function listUsers(opts: {
  role?: string;
  status?: string;
  search?: string;
  page: number;
  limit: number;
}) {
  const match: Document = {};
  if (opts.role) match.role = opts.role;
  if (opts.status) match.status = opts.status;
  if (opts.search) {
    const rx = regexTerm(opts.search);
    match.$or = [{ name: rx }, { email: rx }];
  }

  const [result] = await userCollection()
    .aggregate([
      { $match: match },
      {
        $facet: {
          data: [
            { $sort: { createdAt: -1 } },
            { $skip: (opts.page - 1) * opts.limit },
            { $limit: opts.limit },
            {
              $lookup: {
                from: 'stores',
                localField: 'storeId',
                foreignField: '_id',
                as: '_storeDoc',
              },
            },
            {
              $addFields: {
                storeName: { $arrayElemAt: ['$_storeDoc.name', 0] },
                storeSlug: { $arrayElemAt: ['$_storeDoc.slug', 0] },
              },
            },
          ],
          meta: [{ $count: 'count' }],
        },
      },
    ])
    .toArray();

  return {
    items: (result?.data ?? []) as Document[],
    total: (result?.meta?.[0]?.count ?? 0) as number,
  };
}

/**
 * Assigns (or unassigns) a manager's store, keeping both sides in sync:
 * user.storeId (+ role manager) and store.managerId.
 */
export async function assignStoreToManager(
  userId: string,
  storeId: string | null,
): Promise<boolean> {
  const userOid = toObjectId(userId);
  if (!userOid) return false;
  const user = await userCollection().findOne({ _id: userOid });
  if (!user) return false;

  const stores = getDb().collection('stores');
  // Clear any store currently pointing at this manager.
  await stores.updateMany(
    { managerId: userOid },
    { $set: { managerId: null, updatedAt: new Date() } },
  );

  const storeOid = storeId ? toObjectId(storeId) : null;
  await userCollection().updateOne(
    { _id: userOid },
    {
      $set: {
        storeId: storeOid,
        ...(storeOid ? { role: 'manager' } : {}),
        updatedAt: new Date(),
      },
    },
  );

  if (storeOid) {
    await stores.updateOne(
      { _id: storeOid },
      { $set: { managerId: userOid, updatedAt: new Date() } },
    );
  }
  return true;
}

export function serializeUser(doc: Document): Document {
  return {
    id: String(doc._id),
    name: doc.name ?? '',
    email: doc.email ?? '',
    image: doc.image ?? null,
    phone: doc.phone ?? '',
    address: doc.address ?? '',
    role: doc.role === 'owner' ? 'manager' : (doc.role ?? 'customer'),
    status: doc.status ?? 'active',
    storeId: doc.storeId ? String(doc.storeId) : null,
    storeName: doc.storeName ?? null,
    storeSlug: doc.storeSlug ?? null,
    emailVerified: Boolean(doc.emailVerified),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}
