import express from 'express';

import { requireCustomer } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  addCartItemController,
  clearCartController,
  getCartController,
  removeCartItemController,
  setCartItemQtyController,
  validateCartController,
} from './controller.js';

const router = express.Router();

router.get('/cart', verifyToken, requireCustomer, getCartController);
router.post('/cart/items', verifyToken, requireCustomer, addCartItemController);
router.patch('/cart/items/:productId', verifyToken, requireCustomer, setCartItemQtyController);
router.delete('/cart/items/:productId', verifyToken, requireCustomer, removeCartItemController);
router.delete('/cart', verifyToken, requireCustomer, clearCartController);
router.post('/cart/validate', verifyToken, requireCustomer, validateCartController);

export default router;
