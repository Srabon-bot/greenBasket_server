import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { toObjectId } from '../../lib/ids.js';

export function reviewCollection() {
  return getDb().collection('reviews');
}

export async function createReview(doc: Document) {
  return reviewCollection().insertOne(doc);
}

export function getReviewForPurchase(
  orderId: string,
  productId: string,
  userId: string,
): Promise<Document | null> {
  const orderOid = toObjectId(orderId);
  const productOid = toObjectId(productId);
  const userOid = toObjectId(userId);
  if (!orderOid || !productOid || !userOid) return Promise.resolve(null);
  return reviewCollection().findOne({ orderId: orderOid, productId: productOid, userId: userOid });
}

export async function listReviewsByProduct(
  productId: string,
  page: number,
  limit: number,
) {
  const oid = toObjectId(productId);
  if (!oid) return { items: [] as Document[], total: 0 };

  const [result] = await reviewCollection()
    .aggregate([
      { $match: { productId: oid } },
      {
        $facet: {
          data: [
            { $sort: { createdAt: -1 } },
            { $skip: (page - 1) * limit },
            { $limit: limit },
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
                reviewerName: { $arrayElemAt: ['$_userDoc.name', 0] },
                reviewerImage: { $arrayElemAt: ['$_userDoc.image', 0] },
              },
            },
            { $project: { _userDoc: 0 } },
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

/** Recomputes a product's rating aggregate from its reviews (single writer). */
export async function recomputeProductRating(productId: string): Promise<void> {
  const oid = toObjectId(productId);
  if (!oid) return;
  const [agg] = await reviewCollection()
    .aggregate([
      { $match: { productId: oid } },
      {
        $group: {
          _id: null,
          avg: { $avg: '$rating' },
          sum: { $sum: '$rating' },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();

  await getDb()
    .collection('products')
    .updateOne(
      { _id: oid },
      {
        $set: {
          ratingAvg: agg ? ((agg.avg as number) ?? 0) : 0,
          ratingSum: agg ? ((agg.sum as number) ?? 0) : 0,
          ratingCount: agg ? ((agg.count as number) ?? 0) : 0,
          updatedAt: new Date(),
        },
      },
    );
}

export function serializeReview(doc: Document): Document {
  return {
    id: String(doc._id),
    productId: doc.productId ? String(doc.productId) : null,
    orderId: doc.orderId ? String(doc.orderId) : null,
    rating: doc.rating,
    comment: doc.comment ?? '',
    reviewer: {
      id: doc.userId ? String(doc.userId) : null,
      name: doc.reviewerName ?? 'Customer',
      image: doc.reviewerImage ?? null,
    },
    createdAt: doc.createdAt,
  };
}

export function newReviewId(): ObjectId {
  return new ObjectId();
}
