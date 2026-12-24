import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { regexTerm } from '../../lib/http.js';
import { toObjectId } from '../../lib/ids.js';
import { poishaToTaka } from '../../lib/money.js';

export function storeCollection() {
  return getDb().collection('stores');
}

function activeProductCountStage(): Document {
  return {
    $lookup: {
      from: 'products',
      let: { storeId: '$_id' },
      pipeline: [
        {
          $match: {
            $expr: {
              $and: [{ $eq: ['$storeId', '$$storeId'] }, { $eq: ['$status', 'active'] }],
            },
          },
        },
        { $count: 'count' },
      ],
      as: '_countDoc',
    },
  };
}

function withProductCount(doc: Document): Document {
  const count = doc._countDoc?.[0]?.count;
  return { ...doc, productCount: typeof count === 'number' ? count : 0 };
}

export async function listPublicStores(
  search: string | undefined,
  page: number,
  limit: number,
) {
  const match: Document = { status: 'active' };
  if (search) {
    const rx = regexTerm(search);
    match.$or = [{ name: rx }, { area: rx }, { address: rx }];
  }
  const [result] = await storeCollection()
    .aggregate([
      { $match: match },
      {
        $facet: {
          data: [
            { $sort: { rating: -1, name: 1 } },
            { $skip: (page - 1) * limit },
            { $limit: limit },
            activeProductCountStage(),
          ],
          meta: [{ $count: 'count' }],
        },
      },
    ])
    .toArray();

  return {
    items: ((result?.data ?? []) as Document[]).map(withProductCount),
    total: (result?.meta?.[0]?.count ?? 0) as number,
  };
}

export async function getStoreBySlugOrId(value: string): Promise<Document | null> {
  const oid = toObjectId(value);
  const or: Document[] = [{ slug: value }];
  if (oid) or.push({ _id: oid });
  const [doc] = await storeCollection()
    .aggregate([{ $match: { $or: or } }, { $limit: 1 }, activeProductCountStage()])
    .toArray();
  return doc ? withProductCount(doc) : null;
}

export function getStoreById(id: string): Promise<Document | null> {
  const oid = toObjectId(id);
  if (!oid) return Promise.resolve(null);
  return storeCollection().findOne({ _id: oid });
}

export function getStoreBySlug(slug: string): Promise<Document | null> {
  return storeCollection().findOne({ slug });
}

export async function getStoresByIds(ids: string[]): Promise<Document[]> {
  const oids = ids.map((id) => toObjectId(id)).filter((v): v is ObjectId => v != null);
  if (oids.length === 0) return [];
  return storeCollection().find({ _id: { $in: oids } }).toArray();
}

export async function listAdminStores(page: number, limit: number) {
  const [items, total] = await Promise.all([
    storeCollection().find({}).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    storeCollection().countDocuments({}),
  ]);
  return { items, total };
}

export async function createStore(doc: Document) {
  return storeCollection().insertOne(doc);
}

export async function updateStore(id: string, fields: Document): Promise<number> {
  const oid = toObjectId(id);
  if (!oid) return 0;
  const result = await storeCollection().updateOne(
    { _id: oid },
    { $set: { ...fields, updatedAt: new Date() } },
  );
  return result.modifiedCount;
}

export async function slugTaken(slug: string, excludeId?: string): Promise<boolean> {
  const match: Document = { slug };
  const exclude = excludeId ? toObjectId(excludeId) : null;
  if (exclude) match._id = { $ne: exclude };
  return (await storeCollection().findOne(match)) != null;
}

export function serializeStore(doc: Document): Document {
  const { _countDoc, ...rest } = doc;
  void _countDoc;
  return {
    ...rest,
    id: String(doc._id),
    _id: undefined,
    managerId: doc.managerId ? String(doc.managerId) : null,
    deliveryFee: poishaToTaka((doc.deliveryFeePoisha as number) ?? 0),
    freeDeliveryOver:
      doc.freeDeliveryOverPoisha != null ? poishaToTaka(doc.freeDeliveryOverPoisha as number) : null,
    deliveryFeePoisha: undefined,
    freeDeliveryOverPoisha: undefined,
    slotCapacity: typeof doc.slotCapacity === 'number' ? doc.slotCapacity : 20,
    productCount: doc.productCount ?? undefined,
  };
}
