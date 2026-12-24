import express from 'express';

import { requireAdmin, requireManager } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  createAdminStoreController,
  deleteAdminStoreController,
  deliverySlotsController,
  getManagerStoreController,
  listAdminStoresController,
  listStoresController,
  storeDetailController,
  updateAdminStoreController,
  updateManagerStoreController,
} from './controller.js';

const router = express.Router();

router.get('/stores', listStoresController);
router.get('/delivery-slots', deliverySlotsController);
router.get('/stores/:slugOrId', storeDetailController);

router.get('/manager/store', verifyToken, requireManager, getManagerStoreController);
router.patch('/manager/store', verifyToken, requireManager, updateManagerStoreController);

router.get('/admin/stores', verifyToken, requireAdmin, listAdminStoresController);
router.post('/admin/stores', verifyToken, requireAdmin, createAdminStoreController);
router.patch('/admin/stores/:id', verifyToken, requireAdmin, updateAdminStoreController);
router.delete('/admin/stores/:id', verifyToken, requireAdmin, deleteAdminStoreController);

export default router;
