import express from 'express';

import { requireAdmin } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  createCategoryController,
  deleteCategoryController,
  listCategoriesController,
  updateCategoryController,
} from './controller.js';

const router = express.Router();

router.get('/categories', listCategoriesController);
router.post('/admin/categories', verifyToken, requireAdmin, createCategoryController);
router.patch('/admin/categories/:id', verifyToken, requireAdmin, updateCategoryController);
router.delete('/admin/categories/:id', verifyToken, requireAdmin, deleteCategoryController);

export default router;
