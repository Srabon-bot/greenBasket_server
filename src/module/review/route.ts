import express from 'express';

import { requireCustomer } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import { createReviewController, listProductReviewsController } from './controller.js';

const router = express.Router();

router.post('/reviews', verifyToken, requireCustomer, createReviewController);
router.get('/products/:id/reviews', listProductReviewsController);

export default router;
