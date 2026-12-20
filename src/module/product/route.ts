import express from 'express';

import { requireManager } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  createManagerProductController,
  deleteManagerProductController,
  featuredProductsController,
  getManagerProductController,
  listManagerProductsController,
  listProductsController,
  offerProductsController,
  productDetailController,
  updateManagerProductController,
} from './controller.js';

const router = express.Router();

// Public catalogue
router.get('/products', listProductsController);
router.get('/products/featured', featuredProductsController);
router.get('/products/offers', offerProductsController);
router.get('/products/:slugOrId', productDetailController);

// Store manager: own-store products only (storeId derived from DB user row)
router.get('/manager/products', verifyToken, requireManager, listManagerProductsController);
router.post('/manager/products', verifyToken, requireManager, createManagerProductController);
router.get('/manager/products/:id', verifyToken, requireManager, getManagerProductController);
router.patch('/manager/products/:id', verifyToken, requireManager, updateManagerProductController);
router.delete('/manager/products/:id', verifyToken, requireManager, deleteManagerProductController);

export default router;
