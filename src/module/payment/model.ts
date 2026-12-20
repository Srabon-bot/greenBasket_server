import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { toObjectId } from '../../lib/ids.js';
import { poishaToTaka } from '../../lib/money.js';

export function paymentCollection() {
  return getDb().collection('payments');
}

export async function createPayment(doc: Document) {
  return paymentCollection().insertOne(doc);
}

export function getPaymentByTranId(tranId: string): Promise<Document | null> {
  return paymentCollection().findOne({ tranId });
}

export async function getLatestPaymentForOrder(orderId: string): Promise<Document | null> {
  const oid = toObjectId(orderId);
  if (!oid) return null;
  return paymentCollection().findOne({ orderId: oid }, { sort: { createdAt: -1 } });
}

export async function updatePaymentByTranId(tranId: string, fields: Document): Promise<number> {
  const result = await paymentCollection().updateOne(
    { tranId },
    { $set: { ...fields, updatedAt: new Date() } },
  );
  return result.modifiedCount;
}

/** Idempotent paid-marking: a replayed callback updates zero rows once paid. */
export async function markPaidIfNotPaid(tranId: string, fields: Document): Promise<number> {
  const result = await paymentCollection().updateOne(
    { tranId, status: { $ne: 'paid' } },
    { $set: { ...fields, updatedAt: new Date() } },
  );
  return result.modifiedCount;
}

/** COD orders get a real payment row when delivered, so admin revenue ties out. */
export async function createCodPaymentIfAbsent(order: Document): Promise<void> {
  const tranId = `COD-${String(order.orderNumber)}`;
  try {
    await paymentCollection().insertOne({
      _id: new ObjectId(),
      orderId: order._id,
      tranId,
      gateway: 'cod',
      amountPoisha: (order.totalPoisha as number) ?? 0,
      currency: 'BDT',
      status: 'paid',
      method: 'Cash on Delivery',
      paidAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  } catch (error) {
    // Duplicate tranId = already recorded; that is the idempotent outcome we want.
    if ((error as { code?: number })?.code !== 11000) throw error;
  }
}

const ENRICH_STAGES: Document[] = [
  {
    $lookup: {
      from: 'orders',
      localField: 'orderId',
      foreignField: '_id',
      as: '_orderDoc',
    },
  },
  {
    $addFields: {
      orderNumber: { $arrayElemAt: ['$_orderDoc.orderNumber', 0] },
      _customerId: { $arrayElemAt: ['$_orderDoc.userId', 0] },
      _orderStatus: { $arrayElemAt: ['$_orderDoc.status', 0] },
    },
  },
  {
    $lookup: {
      from: 'user',
      localField: '_customerId',
      foreignField: '_id',
      as: '_userDoc',
    },
  },
  {
    $addFields: {
      customerName: { $arrayElemAt: ['$_userDoc.name', 0] },
      customerEmail: { $arrayElemAt: ['$_userDoc.email', 0] },
    },
  },
  { $project: { _orderDoc: 0, _userDoc: 0, _customerId: 0 } },
];

export async function listTransactions(opts: {
  status?: string;
  page: number;
  limit: number;
}) {
  const match: Document = {};
  if (opts.status) match.status = opts.status;

  const [result] = await paymentCollection()
    .aggregate([
      { $match: match },
      {
        $facet: {
          data: [
            { $sort: { createdAt: -1 } },
            { $skip: (opts.page - 1) * opts.limit },
            { $limit: opts.limit },
            ...ENRICH_STAGES,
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

export async function getPaymentEnriched(tranId: string): Promise<Document | null> {
  const [doc] = await paymentCollection()
    .aggregate([{ $match: { tranId } }, { $limit: 1 }, { $match: { tranId } }, ...ENRICH_STAGES])
    .toArray();
  return doc ?? null;
}

export function serializePayment(doc: Document): Document {
  return {
    id: String(doc._id),
    orderId: doc.orderId ? String(doc.orderId) : null,
    orderNumber: doc.orderNumber ?? null,
    customerName: doc.customerName ?? null,
    customerEmail: doc.customerEmail ?? null,
    tranId: doc.tranId,
    gateway: doc.gateway ?? 'sslcommerz',
    amount: poishaToTaka((doc.amountPoisha as number) ?? 0),
    currency: doc.currency ?? 'BDT',
    status: doc.status,
    method: doc.method ?? null,
    cardType: doc.cardType ?? null,
    bankTranId: doc.bankTranId ?? null,
    paidAt: doc.paidAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}
