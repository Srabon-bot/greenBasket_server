import type { Request, Response } from 'express';
import type { Document } from 'mongodb';
import { z } from 'zod';

import { badRequest, handleError, notFound, uidParam } from '../../lib/http.js';
import {
  addCartItems,
  CartServiceError,
  serializeCartView,
} from '../../services/cart.js';
import { getCart, storedLines } from '../cart/model.js';
import { getOrderById } from '../order/model.js';
import { getProductBySlugOrId, serializeProduct } from '../product/model.js';
import {
  buyAgainRows,
  createList,
  deleteList,
  getList,
  listLists,
  medianIntervalDays,
  updateList,
  type ListItem,
} from './model.js';

function sendBulkResult(response: Response, result: Awaited<ReturnType<typeof addCartItems>>): void {
  response.json({
    ...serializeCartView(result.view),
    added: result.added,
    clampedCount: result.clampedCount,
    skipped: result.skipped,
  });
}

function sendServiceError(response: Response, error: unknown, fallback: string): void {
  if (error instanceof CartServiceError) {
    response.status(error.status).json(
      error.field ? { error: error.message, field: error.field } : { error: error.message },
    );
    return;
  }
  handleError(response, error, fallback);
}

async function enrichItems(items: ListItem[]): Promise<Document[]> {
  const enriched: Document[] = [];
  for (const item of items) {
    const product = await getProductBySlugOrId(item.productId);
    enriched.push({
      productId: item.productId,
      qty: item.qty,
      product: product && product.status === 'active' ? serializeProduct(product) : null,
    });
  }
  return enriched;
}

function serializeList(doc: Document, items: Document[]): Document {
  return {
    id: String(doc._id),
    name: doc.name,
    items,
    itemCount: items.length,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// ---------- Buy again ----------

export async function getBuyAgainController(request: Request, response: Response): Promise<void> {
  try {
    const rows = await buyAgainRows(request.user!.id);
    const items: Document[] = [];
    const now = Date.now();
    for (const row of rows) {
      const product = await getProductBySlugOrId(row.productId);
      if (!product || product.status !== 'active') continue;
      const usualQty = Math.max(1, Math.round(row.totalQty / Math.max(row.timesBought, 1)));
      const intervalDays = medianIntervalDays(row.dates);
      const daysSince = Math.floor((now - new Date(row.lastBoughtAt).getTime()) / 86_400_000);
      items.push({
        product: serializeProduct(product),
        usualQty,
        timesBought: row.timesBought,
        lastBoughtAt: row.lastBoughtAt,
        intervalDays,
        dueNow: intervalDays != null && daysSince >= intervalDays,
      });
    }
    response.json({ items });
  } catch (error) {
    handleError(response, error, 'Failed to fetch buy-again items');
  }
}

const buyAgainAddSchema = z.object({
  productIds: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/)).max(50).optional(),
});

export async function addBuyAgainToCartController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = buyAgainAddSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      badRequest(response, 'productIds', 'Invalid product list.');
      return;
    }
    const rows = await buyAgainRows(request.user!.id);
    const wanted = parsed.data.productIds ? new Set(parsed.data.productIds) : null;
    const lines = rows
      .filter((row) => !wanted || wanted.has(row.productId))
      .map((row) => ({
        productId: row.productId,
        qty: Math.max(1, Math.round(row.totalQty / Math.max(row.timesBought, 1))),
      }));
    const result = await addCartItems(request.user!.id, lines);
    sendBulkResult(response, result);
  } catch (error) {
    sendServiceError(response, error, 'Failed to add buy-again items to cart');
  }
}

export async function reorderOrderController(request: Request, response: Response): Promise<void> {
  try {
    const order = await getOrderById(uidParam(request, 'id'));
    if (!order || String(order.userId) !== String(request.user!.id)) {
      notFound(response, 'Order not found.');
      return;
    }
    const lines = (Array.isArray(order.lines) ? (order.lines as Document[]) : [])
      .filter((line) => line.productId)
      .map((line) => ({ productId: String(line.productId), qty: (line.qty as number) ?? 1 }));
    const result = await addCartItems(request.user!.id, lines);
    sendBulkResult(response, result);
  } catch (error) {
    sendServiceError(response, error, 'Failed to reorder order items');
  }
}

// ---------- Saved lists ----------

const listItemSchema = z.object({
  productId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid product id'),
  qty: z.number().int().min(1).max(999).default(1),
});
const createListSchema = z.object({
  name: z.string().trim().min(1).max(60),
  items: z.array(listItemSchema).max(100).default([]),
});
const updateListSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    items: z.array(listItemSchema).max(100).optional(),
  })
  .refine((value) => value.name !== undefined || value.items !== undefined, {
    message: 'Provide a name or items to update.',
  });

export async function listListsController(request: Request, response: Response): Promise<void> {
  try {
    const docs = await listLists(request.user!.id);
    const items: Document[] = [];
    for (const doc of docs) {
      const rawItems = (Array.isArray(doc.items) ? (doc.items as ListItem[]) : []);
      items.push(serializeList(doc, await enrichItems(rawItems)));
    }
    response.json({ items });
  } catch (error) {
    handleError(response, error, 'Failed to fetch lists');
  }
}

export async function createListController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = createListSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid list.');
      return;
    }
    const doc = await createList(request.user!.id, parsed.data.name, parsed.data.items);
    response.status(201).json(serializeList(doc, await enrichItems(parsed.data.items)));
  } catch (error) {
    handleError(response, error, 'Failed to create list');
  }
}

const fromCartSchema = z.object({ name: z.string().trim().min(1).max(60) });

export async function createListFromCartController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = fromCartSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, 'name', 'Give your list a name.');
      return;
    }
    const cart = await getCart(request.user!.id);
    const items = storedLines(cart).map((line) => ({ productId: line.productId, qty: line.qty }));
    if (items.length === 0) {
      badRequest(response, 'items', 'Your cart is empty — add something first, then save it as a list.');
      return;
    }
    const doc = await createList(request.user!.id, parsed.data.name, items);
    response.status(201).json(serializeList(doc, await enrichItems(items)));
  } catch (error) {
    handleError(response, error, 'Failed to save cart as list');
  }
}

export async function getListController(request: Request, response: Response): Promise<void> {
  try {
    const doc = await getList(request.user!.id, uidParam(request, 'id'));
    if (!doc) {
      notFound(response, 'List not found.');
      return;
    }
    const rawItems = (Array.isArray(doc.items) ? (doc.items as ListItem[]) : []);
    response.json(serializeList(doc, await enrichItems(rawItems)));
  } catch (error) {
    handleError(response, error, 'Failed to fetch list');
  }
}

export async function updateListController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = updateListSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, 'body', parsed.error.issues[0]?.message ?? 'Invalid list update.');
      return;
    }
    const patch: Document = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.items !== undefined) patch.items = parsed.data.items;
    const doc = await updateList(request.user!.id, uidParam(request, 'id'), patch);
    if (!doc) {
      notFound(response, 'List not found.');
      return;
    }
    const rawItems = (Array.isArray(doc.items) ? (doc.items as ListItem[]) : []);
    response.json(serializeList(doc, await enrichItems(rawItems)));
  } catch (error) {
    handleError(response, error, 'Failed to update list');
  }
}

export async function deleteListController(request: Request, response: Response): Promise<void> {
  try {
    const deleted = await deleteList(request.user!.id, uidParam(request, 'id'));
    if (!deleted) {
      notFound(response, 'List not found.');
      return;
    }
    response.json({ success: true, message: 'List deleted.' });
  } catch (error) {
    handleError(response, error, 'Failed to delete list');
  }
}

export async function addListToCartController(request: Request, response: Response): Promise<void> {
  try {
    const doc = await getList(request.user!.id, uidParam(request, 'id'));
    if (!doc) {
      notFound(response, 'List not found.');
      return;
    }
    const rawItems = (Array.isArray(doc.items) ? (doc.items as ListItem[]) : []);
    const result = await addCartItems(request.user!.id, rawItems);
    sendBulkResult(response, result);
  } catch (error) {
    sendServiceError(response, error, 'Failed to add list to cart');
  }
}
