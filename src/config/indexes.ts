import { getDb } from './db.js';

/**
 * Every index the API relies on, created in one place.
 * Run via scripts/ensure-indexes.ts (and by seed) before production traffic.
 */
export async function ensureIndexes(): Promise<void> {
  const db = getDb();

  await db.collection('user').createIndex({ email: 1 }, { unique: true });
  await db.collection('user').createIndex({ role: 1, status: 1 });
  await db.collection('user').createIndex({ email: 1, role: 1 });

  await db.collection('stores').createIndex({ slug: 1 }, { unique: true });
  await db.collection('stores').createIndex({ managerId: 1 });
  await db.collection('stores').createIndex({ status: 1 });

  const products = db.collection('products');
  await products.createIndex({ slug: 1 }, { unique: true });
  await products.createIndex({ storeId: 1, status: 1 });
  await products.createIndex({ category: 1, status: 1 });
  await products.createIndex({ finalPricePoisha: 1 });
  await products.createIndex({ status: 1, soldCount: -1, ratingAvg: -1 });
  await products.createIndex(
    { name: 'text', description: 'text', tags: 'text', category: 'text' },
    { name: 'product_text_search', weights: { name: 3, tags: 2, category: 2, description: 1 } },
  );

  await db.collection('categories').createIndex({ slug: 1 }, { unique: true });

  await db.collection('carts').createIndex({ userId: 1 }, { unique: true });

  const orders = db.collection('orders');
  await orders.createIndex({ orderNumber: 1 }, { unique: true });
  await orders.createIndex({ userId: 1, createdAt: -1 });
  await orders.createIndex({ storeId: 1, status: 1, createdAt: -1 });
  await orders.createIndex({ paymentStatus: 1, createdAt: 1 });
  await orders.createIndex(
    { userId: 1, idempotencyKey: 1 },
    {
      unique: true,
      partialFilterExpression: { idempotencyKey: { $exists: true, $type: 'string', $gt: '' } },
    },
  );

  await db.collection('order_events').createIndex({ orderId: 1, at: 1 });

  await db.collection('payments').createIndex({ tranId: 1 }, { unique: true });
  await db.collection('payments').createIndex({ orderId: 1 });
  await db.collection('payments').createIndex({ status: 1, createdAt: -1 });

  await db.collection('coupons').createIndex({ code: 1 }, { unique: true });
  await db.collection('coupon_redemptions').createIndex({ couponId: 1, userId: 1 });
  await db.collection('coupon_redemptions').createIndex({ couponId: 1, orderId: 1 });

  await db
    .collection('wishlists')
    .createIndex({ userId: 1, productId: 1 }, { unique: true });

  await db
    .collection('reviews')
    .createIndex(
      { orderId: 1, productId: 1, userId: 1 },
      { unique: true },
    );
  await db.collection('reviews').createIndex({ productId: 1, createdAt: -1 });

  await db.collection('ai_messages').createIndex({ userId: 1, at: -1 });

  console.log('MongoDB indexes ensured.');
}
