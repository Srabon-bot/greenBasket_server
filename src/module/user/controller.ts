import type { Request, Response } from 'express';
import type { Document } from 'mongodb';
import { z } from 'zod';

import { badRequest, handleError, notFound, pagination, queryText, uidParam } from '../../lib/http.js';
import { getStoreById } from '../store/model.js';
import {
  assignStoreToManager,
  getUserById,
  listUsers,
  serializeUser,
  updateUser,
} from './model.js';

export async function getProfileController(request: Request, response: Response): Promise<void> {
  try {
    const user = await getUserById(request.user!.id);
    if (!user) {
      notFound(response, 'Profile not found.');
      return;
    }
    response.json(serializeUser(user));
  } catch (error) {
    handleError(response, error, 'Failed to fetch profile');
  }
}

const patchProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    phone: z.string().trim().max(30).optional(),
    address: z.string().trim().max(300).optional(),
    image: z.string().trim().max(2048).url().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required to update' });

export async function updateProfileController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = patchProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid profile data.');
      return;
    }
    const fields: Document = {};
    for (const key of ['name', 'phone', 'address', 'image'] as const) {
      if (parsed.data[key] !== undefined) fields[key] = parsed.data[key];
    }
    const modified = await updateUser(request.user!.id, fields);
    if (modified === 0) {
      notFound(response, 'Profile not found.');
      return;
    }
    const user = await getUserById(request.user!.id);
    response.json(user ? serializeUser(user) : { success: true });
  } catch (error) {
    handleError(response, error, 'Failed to update profile');
  }
}

async function listUsersController(
  request: Request,
  response: Response,
  forcedRole?: string,
): Promise<void> {
  try {
    const { page, limit } = pagination(request, 12, 60);
    const result = await listUsers({
      role: forcedRole ?? (queryText(request.query.role) || undefined),
      status: queryText(request.query.status) || undefined,
      search: queryText(request.query.search) || undefined,
      page,
      limit,
    });
    response.json({
      items: result.items.map(serializeUser),
      total: result.total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch users');
  }
}

export function listManagersController(request: Request, response: Response): Promise<void> {
  return listUsersController(request, response, 'manager');
}

export function listAdminUsersController(request: Request, response: Response): Promise<void> {
  return listUsersController(request, response);
}

const statusSchema = z.object({ status: z.enum(['active', 'suspended']) });

export async function setManagerStatusController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = statusSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, 'status', 'Status must be active or suspended.');
      return;
    }
    const id = uidParam(request);
    const user = await getUserById(id);
    if (!user || (user.role !== 'manager' && user.role !== 'owner')) {
      notFound(response, 'Store manager not found.');
      return;
    }
    await updateUser(id, { status: parsed.data.status });
    response.json({
      success: true,
      message: `Manager ${parsed.data.status === 'active' ? 'activated' : 'deactivated'} successfully.`,
    });
  } catch (error) {
    handleError(response, error, 'Failed to update manager status');
  }
}

const assignStoreSchema = z.object({
  storeId: z.string().regex(/^[0-9a-fA-F]{24}$/).nullable(),
});

export async function assignStoreController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = assignStoreSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, 'storeId', 'storeId must be a valid id or null.');
      return;
    }
    const userId = uidParam(request);
    const user = await getUserById(userId);
    if (!user) {
      notFound(response, 'User not found.');
      return;
    }
    if (parsed.data.storeId) {
      const store = await getStoreById(parsed.data.storeId);
      if (!store) {
        badRequest(response, 'storeId', 'Store does not exist.');
        return;
      }
    }
    await assignStoreToManager(userId, parsed.data.storeId);
    response.json({ success: true, message: 'Store assignment updated successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to assign store');
  }
}

const patchAdminUserSchema = z
  .object({
    role: z.enum(['customer', 'manager', 'admin']).optional(),
    status: z.enum(['active', 'suspended']).optional(),
    storeId: z.string().regex(/^[0-9a-fA-F]{24}$/).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required to update' });

export async function patchAdminUserController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = patchAdminUserSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid user data.');
      return;
    }
    const id = uidParam(request);
    const user = await getUserById(id);
    if (!user) {
      notFound(response, 'User not found.');
      return;
    }
    const isSelf = id === request.user!.id;
    if (isSelf && (parsed.data.role !== undefined || parsed.data.status !== undefined)) {
      badRequest(response, 'role', 'You cannot change your own role or status.');
      return;
    }
    if (parsed.data.storeId !== undefined && parsed.data.storeId != null) {
      const store = await getStoreById(parsed.data.storeId);
      if (!store) {
        badRequest(response, 'storeId', 'Store does not exist.');
        return;
      }
    }
    const fields: Document = {};
    if (parsed.data.role !== undefined) fields.role = parsed.data.role;
    if (parsed.data.status !== undefined) fields.status = parsed.data.status;
    if (Object.keys(fields).length > 0) await updateUser(id, fields);
    if (parsed.data.storeId !== undefined) {
      await assignStoreToManager(id, parsed.data.storeId);
    }
    const updated = await getUserById(id);
    response.json(updated ? serializeUser(updated) : { success: true });
  } catch (error) {
    handleError(response, error, 'Failed to update user');
  }
}
