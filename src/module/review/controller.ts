import type { Request, Response } from 'express';
import type { Document } from 'mongodb';
import { z } from 'zod';

import { badRequest, conflict, handleError, notFound, pagination, uidParam } from '../../lib/http.js';
import { toObjectId } from '../../lib/ids.js';
import { getOrderById } from '../order/model.js';
import { getRawProductById } from '../product/model.js';
import {
  createReview,
  getReviewForPurchase,
  listReviewsByProduct,
  newReviewId,
  recomputeProductRating,
  serializeReview,
} from './model.js';

const createReviewSchema = z.object({
  orderId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid order id'),
  productId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid product id'),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(500).optional(),
});

export async function createReviewController(request: Request, response: Response): Promise<void> {
  try {
    const parsed = createReviewSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid review data.');
      return;
    }
    const { orderId, productId, rating, comment } = parsed.data;

    const order = await getOrderById(orderId);
    const lines = (order?.lines as Document[] | undefined) ?? [];
    const purchased =
      order != null &&
      String(order.userId) === request.user!.id &&
      order.status === 'delivered' &&
      lines.some((l) => String(l.productId) === productId);
    if (!purchased) {
      response.status(403).json({
        error: 'Only customers who have purchased and received this product can review it.',
      });
      return;
    }

    const existing = await getReviewForPurchase(orderId, productId, request.user!.id);
    if (existing) {
      conflict(response, 'You have already reviewed this product from this order.', 'productId');
      return;
    }

    const now = new Date();
    const result = await createReview({
      _id: newReviewId(),
      orderId: toObjectId(orderId),
      productId: toObjectId(productId),
      userId: toObjectId(request.user!.id),
      rating,
      comment: comment ?? '',
      createdAt: now,
      updatedAt: now,
    });
    await recomputeProductRating(productId);
    response.status(201).json({ success: true, insertedId: result.insertedId });
  } catch (error) {
    handleError(response, error, 'Failed to create review');
  }
}

export async function listProductReviewsController(request: Request, response: Response): Promise<void> {
  try {
    const productId = uidParam(request, 'id');
    const product = await getRawProductById(productId);
    if (!product) {
      notFound(response, 'Product not found.');
      return;
    }
    const { page, limit } = pagination(request, 10, 50);
    const result = await listReviewsByProduct(productId, page, limit);
    response.json({
      items: result.items.map(serializeReview),
      total: result.total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch reviews');
  }
}
