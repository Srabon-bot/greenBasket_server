import express from 'express';

import { requireAdmin, requireCustomer, requireManager } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  cancelCustomerOrderController,
  getOrderController,
  listAdminOrdersController,
  listCustomerOrdersController,
  listManagerOrdersController,
  managerTransitionController,
  placeOrderController,
  sweepAbandonedOrdersController,
} from './controller.js';

const router = express.Router();

router.post('/orders', verifyToken, requireCustomer, placeOrderController);
router.get('/orders', verifyToken, requireCustomer, listCustomerOrdersController);
router.get('/orders/:id', verifyToken, getOrderController);
router.post('/orders/:id/cancel', verifyToken, requireCustomer, cancelCustomerOrderController);

router.get('/manager/orders', verifyToken, requireManager, listManagerOrdersController);
router.patch('/manager/orders/:id/status', verifyToken, requireManager, managerTransitionController);

router.get('/admin/orders', verifyToken, requireAdmin, listAdminOrdersController);

router.get('/cron/sweep-orders', sweepAbandonedOrdersController);
router.post('/cron/sweep-orders', sweepAbandonedOrdersController);

export default router;
