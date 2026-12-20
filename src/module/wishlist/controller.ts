import type { Request, Response } from 'express';
import { z } from 'zod';

import { badRequest, handleError, notFound, uidParam } from '../../lib/http.js';
import {
  addCartItem,
  CartServiceError,
  serializeCartView,
} from '../../services/cart.js';
import { getProductBySlugOrId, getRawProductById, serializeProduct } from '../product/model.js';
import { listWishlist, removeFromWishlist, upsertWishlist } from './model.js';

export async function listWishlistController(request: Request, response: Response): Promise<void> {
  try {
    const saved = await listWishlist(request.user!.id);
    const items = [];
    for (const entry of saved) {
      const product = await getProductBySlugOrId(String(entry.productId));
      if (product && product.status === 'active') items.push(serializeProduct(product));
    }
    response.json({ items });
  } catch (error) {
    handleError(response, error, 'Failed to fetch wishlist');
  }
}

const addWishlistSchema = z.object({
  productId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid product id'),
});

export async function addWishlistController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = addWishlistSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, 'productId', 'Invalid product id.');
      return;
    }
    const product = await getRawProductById(parsed.data.productId);
    if (!product || product.status !== 'active') {
      notFound(response, 'Product not found.');
      return;
    }
    const existed = await upsertWishlist(request.user!.id, parsed.data.productId);
    response.status(existed ? 200 : 201).json({ success: true, alreadyWishlisted: existed });
  } catch (error) {
    handleError(response, error, 'Failed to add to wishlist');
  }
}

export async function removeWishlistController(request: Request, response: Response): Promise<void> {
  try {
    await removeFromWishlist(request.user!.id, uidParam(request, 'productId'));
    response.json({ success: true, message: 'Removed from wishlist.' });
  } catch (error) {
    handleError(response, error, 'Failed to remove from wishlist');
  }
}

const moveToCartSchema = z.object({
  qty: z.number().int().min(1).max(999).default(1),
});

export async function moveWishlistToCartController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = moveToCartSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      badRequest(response, 'qty', 'Quantity must be a whole number between 1 and 999.');
      return;
    }
    const productId = uidParam(request, 'productId');
    const { view } = await addCartItem(request.user!.id, productId, parsed.data.qty);
    await removeFromWishlist(request.user!.id, productId);
    response.json(serializeCartView(view));
  } catch (error) {
    if (error instanceof CartServiceError) {
      response.status(error.status).json(
        error.field ? { error: error.message, field: error.field } : { error: error.message },
      );
      return;
    }
    handleError(response, error, 'Failed to move wishlist item to cart');
  }
}
