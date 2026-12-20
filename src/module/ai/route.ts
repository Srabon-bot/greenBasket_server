import express from 'express';

import { requireCustomer } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import { aiHealthController, chatController } from './controller.js';

const router = express.Router();

router.get('/ai/health', aiHealthController);
router.post('/ai/chat', verifyToken, requireCustomer, chatController);

export default router;
