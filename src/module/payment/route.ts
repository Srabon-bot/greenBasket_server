import express from 'express';

import { requireAdmin, requireCustomer } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  getPaymentController,
  initiatePaymentController,
  listAdminTransactionsController,
  paymentCallback,
  stripeWebhookController,
} from './controller.js';

const router = express.Router();

router.post('/payments/initiate', verifyToken, requireCustomer, initiatePaymentController);
router.post('/payments/success', paymentCallback('success'));
router.post('/payments/fail', paymentCallback('fail'));
router.post('/payments/cancel', paymentCallback('cancel'));
router.post('/payments/ipn', paymentCallback('ipn'));
router.post('/payments/webhook/stripe', stripeWebhookController);
router.get('/payments/:tranId', verifyToken, getPaymentController);

router.get('/admin/transactions', verifyToken, requireAdmin, listAdminTransactionsController);

export default router;
