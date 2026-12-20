import type { Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';

import { badRequest, conflict, handleError, notFound, serverError, uidParam } from '../../lib/http.js';
import { slugify } from '../../lib/ids.js';
import {
  countProductsInCategory,
  createCategory,
  deleteCategory,
  getCategoryById,
  getCategoryBySlug,
  listCategoriesWithCounts,
  serializeCategory,
  slugTaken,
  updateCategory,
} from './model.js';

export async function listCategoriesController(_request: Request, response: Response): Promise<void> {
  try {
    const items = await listCategoriesWithCounts();
    response.json({ items: items.map(serializeCategory) });
  } catch (error) {
    handleError(response, error, 'Failed to fetch categories');
  }
}

const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  icon: z.string().trim().max(2048).url().nullable().optional(),
  order: z.number().int().min(0).max(1000).optional(),
});

export async function createCategoryController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = createCategorySchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid category data.');
      return;
    }
    const slug = slugify(parsed.data.name);
    if (!slug || (await slugTaken(slug))) {
      conflict(response, 'A category with this name already exists.', 'name');
      return;
    }
    const now = new Date();
    const result = await createCategory({
      _id: new ObjectId(),
      name: parsed.data.name,
      slug,
      icon: parsed.data.icon ?? null,
      order: parsed.data.order ?? 0,
      createdAt: now,
      updatedAt: now,
    });
    response.status(201).json({ success: true, insertedId: result.insertedId, slug });
  } catch (error) {
    handleError(response, error, 'Failed to create category');
  }
}

const patchCategorySchema = createCategorySchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  { message: 'At least one field is required to update' },
);

export async function updateCategoryController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = patchCategorySchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid category data.');
      return;
    }
    const id = uidParam(request);
    const existing = await getCategoryById(id);
    if (!existing) {
      notFound(response, 'Category not found.');
      return;
    }
    const fields: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) fields.name = parsed.data.name;
    if (parsed.data.icon !== undefined) fields.icon = parsed.data.icon;
    if (parsed.data.order !== undefined) fields.order = parsed.data.order;
    // Slug stays stable on rename so existing product.category references keep working.
    const modified = await updateCategory(id, fields);
    if (modified === 0) {
      notFound(response, 'Category not found.');
      return;
    }
    response.json({ success: true, message: 'Category updated successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to update category');
  }
}

export async function deleteCategoryController(request: Request, response: Response): Promise<void> {
  try {
    const existing = await getCategoryById(uidParam(request));
    if (!existing) {
      notFound(response, 'Category not found.');
      return;
    }
    const inUse = await countProductsInCategory(String(existing.slug));
    if (inUse > 0) {
      conflict(response, 'Category still has products. Move or delete them first.');
      return;
    }
    const bySlug = await getCategoryBySlug(String(existing.slug));
    if (!bySlug) {
      serverError(response, 'Failed to delete category');
      return;
    }
    await deleteCategory(String(existing._id));
    response.json({ success: true, message: 'Category deleted successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to delete category');
  }
}
