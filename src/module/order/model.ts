import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { regexTerm } from '../../lib/http.js';
import { toObjectId } from '../../lib/ids.js';
import { poishaToTaka } from '../../lib/money.js';

export function orderCollection() {
  return getDb().collection('orders');
}

export function eventCollection() {
  return getDb().collection('order_events');
}

export async function insertOrders(docs: Document[]) {
  return orderCollection().insertMany(docs);
}

export async function findByIdempotencyKey(userId: string, key: string): Promise<Document[]> {
  const oid = toObjectId(userId);
  if (!oid) return [];
  // Stored keys are suffixed per store (`key:storeId`) so a split placement's
  // orders stay unique under the (userId, idempotencyKey) index.
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return orderCollection()
    .find({ userId: oid, idempotencyKey: new RegExp(`^${escaped}:`) })
    .sort({ createdAt: 1 })
    .toArray();
}

export async function orderNumberExists(orderNumber: string): Promise<boolean> {
  return (await orderCollection().findOne({ orderNumber })) != null;
}

export function getOrderById(id: string): Promise<Document | null> {
  const oid = toObjectId(id);
  if (!oid) return Promise.resolve(null);
  return orderCollection().findOne({ _id: oid });
}

const LOOKUP_STAGES: Document[] = [
  {
    $lookup: {
      from: 'stores',
      localField: 'storeId',
      foreignField: '_id',
      as: '_storeDoc',
    },
  },
  {
    $lookup: {
      from: 'user',
      localField: 'userId',
      foreignField: '_id',
      as: '_userDoc',
    },
  },
  {
    $addFields: {
      storeName: { $arrayElemAt: ['$_storeDoc.name', 0] },
      storeSlug: { $arrayElemAt: ['$_storeDoc.slug', 0] },
      customerName: { $arrayElemAt: ['$_userDoc.name', 0] },
      customerEmail: { $arrayElemAt: ['$_userDoc.email', 0] },
      customerPhone: { $arrayElemAt: ['$_userDoc.phone', 0] },
    },
  },
  { $project: { _storeDoc: 0, _userDoc: 0 } },
];

export async function getOrderEnriched(id: string): Promise<Document | null> {
  const oid = toObjectId(id);
  if (!oid) return null;
  const [doc] = await orderCollection()
    .aggregate([{ $match: { _id: oid } }, { $limit: 1 }, ...LOOKUP_STAGES])
    .toArray();
  return doc ?? null;
}

type ListOpts = {
  status?: string;
  paymentStatus?: string;
  search?: string;
  page: number;
  limit: number;
};

async function listOrders(match: Document, opts: ListOpts) {
  const finalMatch: Document = { ...match };
  if (opts.status) finalMatch.status = opts.status;
  if (opts.paymentStatus) finalMatch.paymentStatus = opts.paymentStatus;
  if (opts.search) finalMatch.orderNumber = regexTerm(opts.search);

  const [result] = await orderCollection()
    .aggregate([
      { $match: finalMatch },
      {
        $facet: {
          data: [
            { $sort: { createdAt: -1 } },
            { $skip: (opts.page - 1) * opts.limit },
            { $limit: opts.limit },
            ...LOOKUP_STAGES,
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

export function listOrdersForUser(userId: string, opts: ListOpts) {
  const oid = toObjectId(userId);
  if (!oid) return Promise.resolve({ items: [] as Document[], total: 0 });
  return listOrders({ userId: oid }, opts);
}

export function listOrdersForStore(storeId: string, opts: ListOpts) {
  const oid = toObjectId(storeId);
  if (!oid) return Promise.resolve({ items: [] as Document[], total: 0 });
  return listOrders({ storeId: oid }, opts);
}

export function listAllOrders(opts: ListOpts & { storeSlug?: string }) {
  const match: Document = {};
  // storeSlug filtering is resolved by the controller into storeId when needed;
  // here we accept a pre-resolved match via opts.status etc. only.
  void opts.storeSlug;
  return listOrders(match, opts);
}

export async function updateOrder(id: string, fields: Document): Promise<number> {
  const oid = toObjectId(id);
  if (!oid) return 0;
  const result = await orderCollection().updateOne(
    { _id: oid },
    { $set: { ...fields, updatedAt: new Date() } },
  );
  return result.modifiedCount;
}

export async function insertEvent(doc: Document): Promise<void> {
  await eventCollection().insertOne(doc);
}

export async function listEvents(orderId: string): Promise<Document[]> {
  const oid = toObjectId(orderId);
  if (!oid) return [];
  return eventCollection().find({ orderId: oid }).sort({ at: 1 }).toArray();
}

export async function findAbandonedGatewayOrders(cutoff: Date): Promise<Document[]> {
  return orderCollection()
    .find({
      paymentMethod: { $in: ['sslcommerz', 'stripe'] },
      // 'failed' included: an order whose last gateway attempt failed is still
      // abandoned-unpaid if nobody retries payment within the window.
      paymentStatus: { $in: ['unpaid', 'pending', 'failed'] },
      status: 'pending',
      createdAt: { $lt: cutoff },
    })
    .toArray();
}

export function serializeOrder(doc: Document): Document {
  const lines = Array.isArray(doc.lines) ? (doc.lines as Document[]) : [];
  return {
    id: String(doc._id),
    orderNumber: doc.orderNumber,
    userId: doc.userId ? String(doc.userId) : null,
    customerName: doc.customerName ?? doc.delivery?.name ?? null,
    customerEmail: doc.customerEmail ?? null,
    storeId: doc.storeId ? String(doc.storeId) : null,
    storeName: doc.storeName ?? null,
    storeSlug: doc.storeSlug ?? null,
    delivery: doc.delivery ?? null,
    lines: lines.map((line) => ({
      productId: line.productId ? String(line.productId) : null,
      name: line.name,
      image: line.image ?? null,
      unit: line.unit ?? 'pc',
      category: line.category ?? '',
      qty: line.qty,
      finalPrice: poishaToTaka((line.finalPricePoisha as number) ?? 0),
      lineTotal: poishaToTaka((line.lineTotalPoisha as number) ?? 0),
    })),
    subtotal: poishaToTaka((doc.subtotalPoisha as number) ?? 0),
    discount: poishaToTaka((doc.discountPoisha as number) ?? 0),
    deliveryFee: poishaToTaka((doc.deliveryFeePoisha as number) ?? 0),
    total: poishaToTaka((doc.totalPoisha as number) ?? 0),
    couponCode: doc.couponCode ?? null,
    paymentMethod: doc.paymentMethod ?? 'cod',
    paymentStatus: doc.paymentStatus ?? 'unpaid',
    status: doc.status ?? 'pending',
    deliverySlotStart: doc.deliverySlotStart ?? null,
    deliverySlotEnd: doc.deliverySlotEnd ?? null,
    slotReleased: Boolean(doc.slotReleased),
    tranId: doc.tranId ?? null,
    paidAt: doc.paidAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function serializeEvent(doc: Document): Document {
  return {
    id: String(doc._id),
    orderId: doc.orderId ? String(doc.orderId) : null,
    from: doc.from ?? null,
    to: doc.to,
    actorId: doc.actorId ? String(doc.actorId) : null,
    actorRole: doc.actorRole,
    at: doc.at,
  };
}

export function newOrderId(): ObjectId {
  return new ObjectId();
}
