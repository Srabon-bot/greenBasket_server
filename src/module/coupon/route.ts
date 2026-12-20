import express from 'express';

import { requireAdmin, requireCustomer } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  createCouponController,
  deleteCouponController,
  listCouponsController,
  updateCouponController,
  validateCouponController,
} from './controller.js';

const router = express.Router();

router.post('/coupons/validate', verifyToken, requireCustomer, validateCouponController);

router.get('/admin/coupons', verifyToken, requireAdmin, listCouponsController);
router.post('/admin/coupons', verifyToken, requireAdmin, createCouponController);
router.patch('/admin/coupons/:id', verifyToken, requireAdmin, updateCouponController);
router.delete('/admin/coupons/:id', verifyToken, requireAdmin, deleteCouponController);

export default router;
