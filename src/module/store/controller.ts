import type { Request, Response } from 'express';
import { ObjectId, type Document } from 'mongodb';
import { z } from 'zod';

import { getDb } from '../../config/db.js';
import { badRequest, handleError, notFound, pagination, queryText, uidParam } from '../../lib/http.js';
import { slugify, toObjectId } from '../../lib/ids.js';
import { slotAvailability } from '../../services/delivery-slots.js';
import { takaToPoisha } from '../../lib/money.js';
import {
  createStore,
  getStoreById,
  getStoreBySlugOrId,
  listAdminStores,
  listPublicStores,
  serializeStore,
  slugTaken,
  updateStore,
} from './model.js';

export async function listStoresController(request: Request, response: Response): Promise<void> {
  try {
    const { page, limit } = pagination(request, 12, 60);
    const result = await listPublicStores(queryText(request.query.search) || undefined, page, limit);
    response.json({
      items: result.items.map(serializeStore),
      total: result.total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch stores');
  }
}

export async function storeDetailController(request: Request, response: Response): Promise<void> {
  try {
    const doc = await getStoreBySlugOrId(uidParam(request, 'slugOrId'));
    if (!doc || doc.status !== 'active') {
      notFound(response, 'Store not found.');
      return;
    }
    response.json(serializeStore(doc));
  } catch (error) {
    handleError(response, error, 'Failed to fetch store');
  }
}

/** Public slot availability for checkout: ?storeIds=id1,id2 (comma list). */
export async function deliverySlotsController(request: Request, response: Response): Promise<void> {
  try {
    const raw = queryText(request.query.storeIds) ?? '';
    const storeIds = [...new Set(raw.split(',').map((s) => s.trim()).filter((s) => /^[0-9a-fA-F]{24}$/.test(s)))];
    if (storeIds.length === 0) {
      badRequest(response, 'storeIds', 'Provide at least one valid store id.');
      return;
    }
    const availability = await slotAvailability(storeIds.slice(0, 10));
    response.json({
      stores: availability.map((entry) => ({
        storeId: entry.storeId,
        capacity: entry.capacity,
        slots: entry.slots.map((slot) => ({
          start: slot.start.toISOString(),
          end: slot.end.toISOString(),
          date: slot.date,
          startHour: slot.startHour,
          endHour: slot.endHour,
          dayOffset: slot.dayOffset,
          remaining: slot.remaining,
          full: slot.full,
        })),
      })),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch delivery slots');
  }
}

export async function getManagerStoreController(request: Request, response: Response): Promise<void> {
  try {
    const storeId = request.user?.storeId ?? null;
    if (!storeId) {
      response.json({ hasStore: false, store: null });
      return;
    }
    const doc = await getStoreById(storeId);
    response.json({ hasStore: Boolean(doc), store: doc ? serializeStore(doc) : null });
  } catch (error) {
    handleError(response, error, 'Failed to fetch your store');
  }
}

const patchStoreSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(1000).optional(),
    area: z.string().trim().max(120).optional(),
    address: z.string().trim().max(300).optional(),
    phone: z.string().trim().max(30).optional(),
    logo: z.string().trim().max(2048).url().nullable().optional(),
    banner: z.string().trim().max(2048).url().nullable().optional(),
    deliveryFee: z.number().min(0).max(100_000).optional(),
    freeDeliveryOver: z.number().min(0).max(10_000_000).nullable().optional(),
    slotCapacity: z.number().int().min(1).max(500).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required to update' });

export async function updateManagerStoreController(request: Request, response: Response): Promise<void> {
  try {
    const storeId = request.user?.storeId ?? null;
    if (!storeId) {
      response.status(409).json({ error: 'No store is assigned to your account yet.' });
      return;
    }
    const parsed = patchStoreSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid store data.');
      return;
    }
    const data = parsed.data;
    const fields: Document = {};
    for (const key of ['name', 'description', 'area', 'address', 'phone', 'logo', 'banner'] as const) {
      if (data[key] !== undefined) fields[key] = data[key];
    }
    if (data.deliveryFee !== undefined) fields.deliveryFeePoisha = takaToPoisha(data.deliveryFee);
    if (data.freeDeliveryOver !== undefined) {
      fields.freeDeliveryOverPoisha = data.freeDeliveryOver != null ? takaToPoisha(data.freeDeliveryOver) : null;
    }
    if (data.slotCapacity !== undefined) fields.slotCapacity = data.slotCapacity;
    const modified = await updateStore(storeId, fields);
    if (modified === 0) {
      notFound(response, 'Store not found.');
      return;
    }
    response.json({ success: true, message: 'Store updated successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to update store');
  }
}

// --- Admin store management ---

const createStoreSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional(),
  area: z.string().trim().max(120).optional(),
  address: z.string().trim().max(300).optional(),
  phone: z.string().trim().max(30).optional(),
  logo: z.string().trim().max(2048).url().nullable().optional(),
  banner: z.string().trim().max(2048).url().nullable().optional(),
  deliveryFee: z.number().min(0).max(100_000).default(60),
  freeDeliveryOver: z.number().min(0).max(10_000_000).nullable().optional(),
  slotCapacity: z.number().int().min(1).max(500).optional(),
  managerId: z.string().regex(/^[0-9a-fA-F]{24}$/).nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  rating: z.number().min(0).max(5).optional(),
});

async function syncManagerAssignment(managerId: string | null, storeId: string): Promise<void> {
  const users = getDb().collection('user');
  if (managerId) {
    await users.updateOne(
      { _id: new ObjectId(managerId) },
      { $set: { role: 'manager', storeId: new ObjectId(storeId), updatedAt: new Date() } },
    );
  }
}

export async function listAdminStoresController(request: Request, response: Response): Promise<void> {
  try {
    const { page, limit } = pagination(request, 12, 60);
    const result = await listAdminStores(page, limit);
    response.json({
      items: result.items.map(serializeStore),
      total: result.total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch stores');
  }
}

export async function createAdminStoreController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = createStoreSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid store data.');
      return;
    }
    const data = parsed.data;
    const baseSlug = slugify(data.name) || 'store';
    let slug = baseSlug;
    let suffix = 2;
    while (await slugTaken(slug)) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    const now = new Date();
    const doc: Document = {
      _id: new ObjectId(),
      name: data.name,
      slug,
      description: data.description ?? '',
      area: data.area ?? '',
      address: data.address ?? '',
      phone: data.phone ?? '',
      logo: data.logo ?? null,
      banner: data.banner ?? null,
      deliveryFeePoisha: takaToPoisha(data.deliveryFee),
      freeDeliveryOverPoisha: data.freeDeliveryOver != null ? takaToPoisha(data.freeDeliveryOver) : null,
      slotCapacity: data.slotCapacity ?? 20,
      managerId: data.managerId ? new ObjectId(data.managerId) : null,
      status: data.status ?? 'active',
      rating: data.rating ?? 0,
      createdAt: now,
      updatedAt: now,
    };
    const result = await createStore(doc);
    if (data.managerId) await syncManagerAssignment(data.managerId, String(result.insertedId));
    response.status(201).json({ success: true, insertedId: result.insertedId, slug });
  } catch (error) {
    handleError(response, error, 'Failed to create store');
  }
}

const patchAdminStoreSchema = createStoreSchema
  .partial()
  .omit({ name: true })
  .extend({ name: z.string().trim().min(2).max(120).optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required to update' });

export async function updateAdminStoreController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = patchAdminStoreSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid store data.');
      return;
    }
    const id = uidParam(request);
    const existing = await getStoreById(id);
    if (!existing) {
      notFound(response, 'Store not found.');
      return;
    }
    const data = parsed.data;
    const fields: Document = {};
    for (const key of ['name', 'description', 'area', 'address', 'phone', 'logo', 'banner', 'status', 'rating'] as const) {
      if (data[key] !== undefined) fields[key] = data[key];
    }
    if (data.deliveryFee !== undefined) fields.deliveryFeePoisha = takaToPoisha(data.deliveryFee);
    if (data.freeDeliveryOver !== undefined) {
      fields.freeDeliveryOverPoisha = data.freeDeliveryOver != null ? takaToPoisha(data.freeDeliveryOver) : null;
    }
    if (data.slotCapacity !== undefined) fields.slotCapacity = data.slotCapacity;
    if (data.managerId !== undefined) fields.managerId = data.managerId ? toObjectId(data.managerId) : null;
    const modified = await updateStore(id, fields);
    if (modified === 0) {
      notFound(response, 'Store not found.');
      return;
    }
    if (data.managerId !== undefined) {
      await syncManagerAssignment(data.managerId, id);
    }
    response.json({ success: true, message: 'Store updated successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to update store');
  }
}

export async function deleteAdminStoreController(request: Request, response: Response): Promise<void> {
  try {
    const modified = await updateStore(uidParam(request), { status: 'inactive' });
    if (modified === 0) {
      notFound(response, 'Store not found.');
      return;
    }
    response.json({ success: true, message: 'Store deactivated successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to deactivate store');
  }
}
