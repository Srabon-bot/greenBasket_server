import express from 'express';

import { requireAdmin, requireCustomer, requireManager } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  adminOverviewController,
  customerOverviewController,
  managerOverviewController,
} from './controller.js';

const router = express.Router();

router.get('/customer/overview', verifyToken, requireCustomer, customerOverviewController);
router.get('/manager/overview', verifyToken, requireManager, managerOverviewController);
router.get('/admin/overview', verifyToken, requireAdmin, adminOverviewController);

export default router;
