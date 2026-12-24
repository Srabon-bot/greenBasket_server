import express from 'express';

import { requireCustomer } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  addBuyAgainToCartController,
  addListToCartController,
  createListController,
  createListFromCartController,
  deleteListController,
  getBuyAgainController,
  getListController,
  listListsController,
  reorderOrderController,
  updateListController,
} from './controller.js';

const router = express.Router();

router.get('/customer/buy-again', verifyToken, requireCustomer, getBuyAgainController);
router.post('/customer/buy-again/add-to-cart', verifyToken, requireCustomer, addBuyAgainToCartController);
router.post('/orders/:id/reorder', verifyToken, requireCustomer, reorderOrderController);
router.get('/lists', verifyToken, requireCustomer, listListsController);
router.post('/lists', verifyToken, requireCustomer, createListController);
router.post('/lists/from-cart', verifyToken, requireCustomer, createListFromCartController);
router.get('/lists/:id', verifyToken, requireCustomer, getListController);
router.patch('/lists/:id', verifyToken, requireCustomer, updateListController);
router.delete('/lists/:id', verifyToken, requireCustomer, deleteListController);
router.post('/lists/:id/add-to-cart', verifyToken, requireCustomer, addListToCartController);

export default router;
