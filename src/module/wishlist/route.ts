import express from 'express';

import { requireCustomer } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  addWishlistController,
  listWishlistController,
  moveWishlistToCartController,
  removeWishlistController,
} from './controller.js';

const router = express.Router();

router.get('/wishlist', verifyToken, requireCustomer, listWishlistController);
router.post('/wishlist', verifyToken, requireCustomer, addWishlistController);
router.post('/wishlist/:productId/add-to-cart', verifyToken, requireCustomer, moveWishlistToCartController);
router.delete('/wishlist/:productId', verifyToken, requireCustomer, removeWishlistController);

export default router;
