import express from 'express';

import { requireAdmin } from '../../middleware/authorize.js';
import { verifyToken } from '../../middleware/verifyToken.js';
import {
  assignStoreController,
  getProfileController,
  listAdminUsersController,
  listManagersController,
  patchAdminUserController,
  setManagerStatusController,
  updateProfileController,
} from './controller.js';

const router = express.Router();

router.get('/profile', verifyToken, getProfileController);
router.patch('/profile', verifyToken, updateProfileController);

router.get('/admin/managers', verifyToken, requireAdmin, listManagersController);
router.patch('/admin/managers/:id/status', verifyToken, requireAdmin, setManagerStatusController);
router.put('/admin/managers/:id/store', verifyToken, requireAdmin, assignStoreController);

router.get('/admin/users', verifyToken, requireAdmin, listAdminUsersController);
router.patch('/admin/users/:id', verifyToken, requireAdmin, patchAdminUserController);

export default router;
