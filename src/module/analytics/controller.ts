import type { Request, Response } from 'express';

import { handleError } from '../../lib/http.js';
import { poishaToTaka } from '../../lib/money.js';
import { serializeOrder } from '../order/model.js';
import { adminOverview, customerOverview, managerOverview } from './model.js';

export async function customerOverviewController(request: Request, response: Response): Promise<void> {
  try {
    const overview = await customerOverview(request.user!.id);
    if (!overview) {
      response.json({
        totalOrders: 0,
        pendingOrders: 0,
        completedOrders: 0,
        cancelledOrders: 0,
        totalSpent: 0,
        recentOrders: [],
      });
      return;
    }
    response.json({
      totalOrders: overview.totalOrders,
      pendingOrders: overview.pendingOrders,
      completedOrders: overview.completedOrders,
      cancelledOrders: overview.cancelledOrders,
      totalSpent: poishaToTaka(overview.totalSpentPoisha),
      recentOrders: overview.recentOrders.map(serializeOrder),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch customer overview');
  }
}

export async function managerOverviewController(request: Request, response: Response): Promise<void> {
  try {
    const storeId = request.user?.storeId ?? null;
    if (!storeId) {
      response.json({
        hasStore: false,
        totalProducts: 0,
        availableProducts: 0,
        lowStockProducts: 0,
        outOfStockProducts: 0,
        totalOrders: 0,
        pendingOrders: 0,
        completedOrders: 0,
        totalSales: 0,
      });
      return;
    }
    const overview = await managerOverview(storeId);
    response.json({
      hasStore: true,
      totalProducts: overview?.totalProducts ?? 0,
      availableProducts: overview?.availableProducts ?? 0,
      lowStockProducts: overview?.lowStockProducts ?? 0,
      outOfStockProducts: overview?.outOfStockProducts ?? 0,
      totalOrders: overview?.totalOrders ?? 0,
      pendingOrders: overview?.pendingOrders ?? 0,
      completedOrders: overview?.completedOrders ?? 0,
      totalSales: poishaToTaka(overview?.totalSalesPoisha ?? 0),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch manager overview');
  }
}

export async function adminOverviewController(_request: Request, response: Response): Promise<void> {
  try {
    const overview = await adminOverview();
    response.json({
      totalCustomers: overview.totalCustomers,
      totalManagers: overview.totalManagers,
      totalStores: overview.totalStores,
      totalProducts: overview.totalProducts,
      totalOrders: overview.totalOrders,
      pendingOrders: overview.pendingOrders,
      deliveredOrders: overview.deliveredOrders,
      cancelledOrders: overview.cancelledOrders,
      totalRevenue: poishaToTaka(overview.totalRevenuePoisha),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch admin overview');
  }
}
