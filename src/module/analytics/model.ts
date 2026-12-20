import type { Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { toObjectId } from '../../lib/ids.js';
import { PENDING_ORDER_STATUSES } from '../../services/order-status.js';

/**
 * Dashboard statistics are computed with MongoDB aggregation pipelines only.
 * No find()+JS reduce anywhere in this module (Challenge 3).
 */

export async function customerOverview(userId: string) {
  const oid = toObjectId(userId);
  if (!oid) return null;
  const [result] = await getDb()
    .collection('orders')
    .aggregate([
      { $match: { userId: oid } },
      {
        $facet: {
          stats: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                pendingOrders: {
                  $sum: { $cond: [{ $in: ['$status', PENDING_ORDER_STATUSES] }, 1, 0] },
                },
                completedOrders: {
                  $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] },
                },
                cancelledOrders: {
                  $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] },
                },
                totalSpentPoisha: {
                  $sum: {
                    $cond: [{ $eq: ['$status', 'delivered'] }, '$totalPoisha', 0],
                  },
                },
              },
            },
          ],
          recentOrders: [
            { $sort: { createdAt: -1 } },
            { $limit: 5 },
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
            { $project: { _storeDoc: 0 } },
          ],
        },
      },
    ])
    .toArray();

  const stats = (result?.stats?.[0] ?? {}) as Document;
  return {
    totalOrders: (stats.totalOrders as number) ?? 0,
    pendingOrders: (stats.pendingOrders as number) ?? 0,
    completedOrders: (stats.completedOrders as number) ?? 0,
    cancelledOrders: (stats.cancelledOrders as number) ?? 0,
    totalSpentPoisha: (stats.totalSpentPoisha as number) ?? 0,
    recentOrders: (result?.recentOrders ?? []) as Document[],
  };
}

export async function managerOverview(storeId: string) {
  const oid = toObjectId(storeId);
  if (!oid) return null;

  const [productResult, orderResult] = await Promise.all([
    getDb()
      .collection('products')
      .aggregate([
        { $match: { storeId: oid } },
        {
          $group: {
            _id: null,
            totalProducts: { $sum: { $cond: [{ $ne: ['$status', 'archived'] }, 1, 0] } },
            availableProducts: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$status', 'active'] },
                      { $gt: ['$stock', '$lowStockAt'] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            lowStockProducts: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$status', 'active'] },
                      { $gt: ['$stock', 0] },
                      { $lte: ['$stock', '$lowStockAt'] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            outOfStockProducts: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$status', 'active'] },
                      { $eq: ['$stock', 0] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ])
      .toArray(),
    getDb()
      .collection('orders')
      .aggregate([
        { $match: { storeId: oid } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            pendingOrders: {
              $sum: { $cond: [{ $in: ['$status', PENDING_ORDER_STATUSES] }, 1, 0] },
            },
            completedOrders: {
              $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] },
            },
            totalSalesPoisha: {
              $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$totalPoisha', 0] },
            },
          },
        },
      ])
      .toArray(),
  ]);

  const products = (productResult[0] ?? {}) as Document;
  const orders = (orderResult[0] ?? {}) as Document;
  return {
    totalProducts: (products.totalProducts as number) ?? 0,
    availableProducts: (products.availableProducts as number) ?? 0,
    lowStockProducts: (products.lowStockProducts as number) ?? 0,
    outOfStockProducts: (products.outOfStockProducts as number) ?? 0,
    totalOrders: (orders.totalOrders as number) ?? 0,
    pendingOrders: (orders.pendingOrders as number) ?? 0,
    completedOrders: (orders.completedOrders as number) ?? 0,
    totalSalesPoisha: (orders.totalSalesPoisha as number) ?? 0,
  };
}

function countBy(collection: string, groupField: string): Promise<Document[]> {
  return getDb()
    .collection(collection)
    .aggregate([{ $group: { _id: groupField === '_id' ? null : `$${groupField}`, count: { $sum: 1 } } }])
    .toArray();
}

export async function adminOverview() {
  const [usersByRole, storesByStatus, productsByStatus, orderStats, revenueRows] =
    await Promise.all([
      countBy('user', 'role'),
      countBy('stores', 'status'),
      countBy('products', 'status'),
      getDb()
        .collection('orders')
        .aggregate([
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              pendingOrders: {
                $sum: { $cond: [{ $in: ['$status', PENDING_ORDER_STATUSES] }, 1, 0] },
              },
              deliveredOrders: {
                $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] },
              },
              cancelledOrders: {
                $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] },
              },
            },
          },
        ])
        .toArray(),
      getDb()
        .collection('payments')
        .aggregate([
          { $match: { status: 'paid' } },
          { $group: { _id: null, totalRevenuePoisha: { $sum: '$amountPoisha' } } },
        ])
        .toArray(),
    ]);

  const countFor = (rows: Document[], key: string) => {
    const row = rows.find((r) => r._id === key);
    return (row?.count as number) ?? 0;
  };
  const totalOf = (rows: Document[]) => rows.reduce((sum, r) => sum + ((r.count as number) ?? 0), 0);

  const orders = (orderStats[0] ?? {}) as Document;
  return {
    totalCustomers: countFor(usersByRole, 'customer'),
    totalManagers:
      countFor(usersByRole, 'manager') + countFor(usersByRole, 'owner'),
    totalStores: totalOf(storesByStatus),
    totalProducts: productsByStatus
      .filter((r) => r._id !== 'archived')
      .reduce((sum, r) => sum + ((r.count as number) ?? 0), 0),
    totalOrders: (orders.totalOrders as number) ?? 0,
    pendingOrders: (orders.pendingOrders as number) ?? 0,
    deliveredOrders: (orders.deliveredOrders as number) ?? 0,
    cancelledOrders: (orders.cancelledOrders as number) ?? 0,
    totalRevenuePoisha:
      (revenueRows[0]?.totalRevenuePoisha as number) ?? 0,
  };
}
