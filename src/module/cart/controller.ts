import type { Request, Response } from 'express';
import { z } from 'zod';

import { badRequest, handleError, uidParam } from '../../lib/http.js';
import {
  addCartItem,
  buildCartView,
  CartServiceError,
  clearUserCart,
  removeCartItem,
  serializeCartView,
  setCartItemQty,
} from '../../services/cart.js';

function sendServiceError(response: Response, error: unknown, fallback: string): boolean {
  if (error instanceof CartServiceError) {
    response.status(error.status).json(
      error.field ? { error: error.message, field: error.field } : { error: error.message },
    );
    return true;
  }
  handleError(response, error, fallback);
  return false;
}

export async function getCartController(request: Request, response: Response): Promise<void> {
  try {
    const view = await buildCartView(request.user!.id);
    response.json(serializeCartView(view));
  } catch (error) {
    sendServiceError(response, error, 'Failed to fetch cart');
  }
}

const addItemSchema = z.object({
  productId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid product id'),
  qty: z.number().int().min(1).max(999).default(1),
});

export async function addCartItemController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = addItemSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid cart item.');
      return;
    }
    const { view, clamped } = await addCartItem(request.user!.id, parsed.data.productId, parsed.data.qty);
    response.status(clamped ? 200 : 201).json({
      ...serializeCartView(view),
      ...(clamped ? { warning: 'Quantity was limited to available stock.' } : {}),
    });
  } catch (error) {
    sendServiceError(response, error, 'Failed to add item to cart');
  }
}

const setQtySchema = z.object({ qty: z.number().int().min(0).max(999) });

export async function setCartItemQtyController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = setQtySchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, 'qty', 'Quantity must be a whole number between 0 and 999.');
      return;
    }
    const { view, clamped } = await setCartItemQty(request.user!.id, uidParam(request, 'productId'), parsed.data.qty);
    response.json({
      ...serializeCartView(view),
      ...(clamped ? { warning: 'Quantity was limited to available stock.' } : {}),
    });
  } catch (error) {
    sendServiceError(response, error, 'Failed to update cart item');
  }
}

export async function removeCartItemController(request: Request, response: Response): Promise<void> {
  try {
    const view = await removeCartItem(request.user!.id, uidParam(request, 'productId'));
    response.json(serializeCartView(view));
  } catch (error) {
    sendServiceError(response, error, 'Failed to remove cart item');
  }
}

export async function clearCartController(request: Request, response: Response): Promise<void> {
  try {
    await clearUserCart(request.user!.id);
    const view = await buildCartView(request.user!.id);
    response.json(serializeCartView(view));
  } catch (error) {
    sendServiceError(response, error, 'Failed to clear cart');
  }
}

const validateCartSchema = z.object({
  couponCode: z.string().trim().min(1).max(32).optional(),
});

export async function validateCartController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = validateCartSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      badRequest(response, 'couponCode', 'Invalid coupon code.');
      return;
    }
    const view = await buildCartView(request.user!.id, parsed.data.couponCode);
    response.json(serializeCartView(view));
  } catch (error) {
    sendServiceError(response, error, 'Failed to validate cart');
  }
}
