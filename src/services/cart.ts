import type { Document } from 'mongodb';

import { toObjectId } from '../lib/ids.js';
import { poishaToTaka } from '../lib/money.js';
import { getCouponByCode, toCouponLike, usabilityError } from '../module/coupon/model.js';
import { clearCart, getCart, storedLines, upsertCart, type CartLine } from '../module/cart/model.js';
import { getRawProductById } from '../module/product/model.js';
import { getStoreById } from '../module/store/model.js';
import { deliveryFeeForGroup, priceGroups, type CouponLike } from './pricing.js';

export class CartServiceError extends Error {
  status: number;
  field?: string;
  constructor(message: string, status = 400, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export type EnrichedLine = {
  productId: string;
  storeId: string;
  storeName: string | null;
  storeSlug: string | null;
  name: string;
  image: string | null;
  unit: string;
  category: string;
  qty: number;
  stock: number;
  available: boolean;
  unavailableReason: string | null;
  currentFinalPoisha: number;
  snapshotPoisha: number;
  priceChanged: boolean;
  lineTotalPoisha: number;
};

export type CartGroup = {
  storeId: string;
  storeName: string | null;
  storeSlug: string | null;
  lines: EnrichedLine[];
  subtotalPoisha: number;
  discountPoisha: number;
  deliveryFeePoisha: number;
  totalPoisha: number;
};

export type CartView = {
  lines: EnrichedLine[];
  groups: CartGroup[];
  subtotalPoisha: number;
  discountPoisha: number;
  deliveryFeePoisha: number;
  totalPoisha: number;
  totalQuantity: number;
  couponCode: string | null;
  warnings: string[];
};

async function enrichLines(userId: string): Promise<{ lines: EnrichedLine[] }> {
  const cart = await getCart(userId);
  const stored = storedLines(cart);
  const productCache = new Map<string, Document | null>();
  const storeCache = new Map<string, Document | null>();

  const lines: EnrichedLine[] = [];
  for (const line of stored) {
    if (!productCache.has(line.productId)) {
      productCache.set(line.productId, await getRawProductById(line.productId));
    }
    const product = productCache.get(line.productId) ?? null;
    const storeId = String(product?.storeId ?? line.storeId ?? '');
    if (storeId && !storeCache.has(storeId)) {
      storeCache.set(storeId, await getStoreById(storeId));
    }
    const store = storeId ? (storeCache.get(storeId) ?? null) : null;

    const isActive = product != null && product.status === 'active';
    const stock = typeof product?.stock === 'number' ? product.stock : 0;
    const available = isActive && stock > 0;
    const currentFinalPoisha =
      typeof product?.finalPricePoisha === 'number' ? product.finalPricePoisha : line.priceSnapshotPoisha;

    lines.push({
      productId: line.productId,
      storeId,
      storeName: store ? String(store.name) : null,
      storeSlug: store ? String(store.slug) : null,
      name: product ? String(product.name) : 'Unavailable product',
      image: product?.image ? String(product.image) : null,
      unit: product ? String(product.unit ?? 'pc') : 'pc',
      category: product ? String(product.category ?? '') : '',
      qty: line.qty,
      stock,
      available,
      unavailableReason: !product
        ? 'This product is no longer available.'
        : product.status !== 'active'
          ? 'This product was removed by the store.'
          : stock <= 0
            ? 'This product is out of stock.'
            : null,
      currentFinalPoisha,
      snapshotPoisha: line.priceSnapshotPoisha,
      priceChanged: isActive && currentFinalPoisha !== line.priceSnapshotPoisha,
      lineTotalPoisha: available ? currentFinalPoisha * line.qty : 0,
    });
  }
  return { lines };
}

export async function buildCartView(userId: string, couponCode?: string): Promise<CartView> {
  const { lines } = await enrichLines(userId);
  const warnings: string[] = [];
  for (const line of lines) {
    if (line.unavailableReason) warnings.push(`${line.name}: ${line.unavailableReason}`);
    if (line.priceChanged) {
      warnings.push(
        `Price changed for ${line.name}: was BDT ${poishaToTaka(line.snapshotPoisha).toFixed(2)}, now BDT ${poishaToTaka(line.currentFinalPoisha).toFixed(2)}.`,
      );
    }
    if (line.available && line.qty > line.stock) {
      warnings.push(`${line.name}: only ${line.stock} in stock.`);
    }
  }

  // Group available lines per store (one order per store at checkout).
  const groupMap = new Map<string, EnrichedLine[]>();
  for (const line of lines.filter((l) => l.available)) {
    const list = groupMap.get(line.storeId) ?? [];
    list.push(line);
    groupMap.set(line.storeId, list);
  }

  const groupInputs: {
    storeId: string;
    storeName: string | null;
    storeSlug: string | null;
    lines: EnrichedLine[];
    subtotalPoisha: number;
    deliveryFeePoisha: number;
    freeDeliveryOverPoisha: number | null;
  }[] = [];
  for (const [storeId, groupLines] of groupMap) {
    const store = storeId ? await getStoreById(storeId) : null;
    const subtotalPoisha = groupLines.reduce((sum, l) => sum + l.lineTotalPoisha, 0);
    const delivery = store
      ? deliveryFeeForGroup(
          {
            deliveryFeePoisha: (store.deliveryFeePoisha as number) ?? 0,
            freeDeliveryOverPoisha: (store.freeDeliveryOverPoisha as number | null) ?? null,
          },
          subtotalPoisha,
        )
      : 0;
    groupInputs.push({
      storeId,
      storeName: groupLines[0]?.storeName ?? null,
      storeSlug: groupLines[0]?.storeSlug ?? null,
      lines: groupLines,
      subtotalPoisha,
      deliveryFeePoisha: delivery,
      freeDeliveryOverPoisha: store ? ((store.freeDeliveryOverPoisha as number | null) ?? null) : null,
    });
  }

  let coupon: CouponLike | null = null;
  let appliedCode: string | null = null;
  const grandSubtotal = groupInputs.reduce((sum, g) => sum + g.subtotalPoisha, 0);
  if (couponCode) {
    const doc = await getCouponByCode(couponCode);
    if (!doc) throw new CartServiceError('Invalid coupon code.', 400, 'couponCode');
    const unusable = await usabilityError(doc, userId);
    if (unusable) throw new CartServiceError(unusable, 400, 'couponCode');
    const minSpend = (doc.minSpendPoisha as number) ?? 0;
    if (grandSubtotal < minSpend) {
      throw new CartServiceError(
        `This coupon needs a minimum spend of BDT ${poishaToTaka(minSpend).toFixed(2)}.`,
        400,
        'couponCode',
      );
    }
    coupon = toCouponLike(doc);
    appliedCode = String(doc.code);
  }

  const priced = priceGroups(
    groupInputs.map((g) => ({
      storeId: g.storeId,
      subtotalPoisha: g.subtotalPoisha,
      deliveryFeePoisha: g.deliveryFeePoisha,
      freeDeliveryOverPoisha: g.freeDeliveryOverPoisha,
    })),
    coupon,
  );

  const groups: CartGroup[] = priced.groups.map((g) => {
    const input = groupInputs.find((gi) => gi.storeId === g.storeId)!;
    return {
      storeId: g.storeId,
      storeName: input.storeName,
      storeSlug: input.storeSlug,
      lines: input.lines,
      subtotalPoisha: g.subtotalPoisha,
      discountPoisha: g.discountPoisha,
      deliveryFeePoisha: g.deliveryFeePoisha,
      totalPoisha: g.totalPoisha,
    };
  });

  return {
    lines,
    groups,
    subtotalPoisha: priced.subtotalPoisha,
    discountPoisha: priced.discountPoisha,
    deliveryFeePoisha: priced.deliveryFeePoisha,
    totalPoisha: priced.totalPoisha,
    totalQuantity: lines.filter((l) => l.available).reduce((sum, l) => sum + l.qty, 0),
    couponCode: appliedCode,
    warnings,
  };
}

export async function addCartItem(
  userId: string,
  productId: string,
  qty: number,
): Promise<{ view: CartView; clamped: boolean }> {
  if (!toObjectId(productId)) throw new CartServiceError('Invalid product id.', 400, 'productId');
  const product = await getRawProductById(productId);
  if (!product || product.status !== 'active') {
    throw new CartServiceError('Product not found.', 404, 'productId');
  }
  const stock = (product.stock as number) ?? 0;
  if (stock <= 0) throw new CartServiceError('This product is out of stock.', 400, 'productId');

  const cart = await getCart(userId);
  const items = storedLines(cart).map((i) => ({ ...i }));
  const existing = items.find((i) => i.productId === productId);
  const wanted = (existing?.qty ?? 0) + qty;
  const clampedQty = Math.min(wanted, stock);
  const clamped = clampedQty < wanted;

  const finalPoisha = (product.finalPricePoisha as number) ?? (product.pricePoisha as number) ?? 0;
  if (existing) {
    existing.qty = clampedQty;
    existing.priceSnapshotPoisha = finalPoisha;
  } else {
    items.push({
      productId,
      storeId: String(product.storeId ?? ''),
      qty: clampedQty,
      priceSnapshotPoisha: finalPoisha,
      addedAt: new Date(),
    });
  }
  await upsertCart(userId, items);
  return { view: await buildCartView(userId), clamped };
}

export type BulkAddResult = {
  view: CartView;
  added: number;
  clampedCount: number;
  skipped: { productId: string; reason: string }[];
};

/**
 * Tolerant bulk add used by buy-again / saved lists / order reorder:
 * unavailable or out-of-stock lines are skipped with a reason instead of
 * failing the whole request; quantities clamp to current stock.
 */
export async function addCartItems(
  userId: string,
  lines: { productId: string; qty: number }[],
): Promise<BulkAddResult> {
  const wanted = new Map<string, number>();
  for (const line of lines) {
    if (!line.productId || !Number.isFinite(line.qty) || line.qty < 1) continue;
    wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + Math.trunc(line.qty));
  }

  const cart = await getCart(userId);
  const items = storedLines(cart).map((i) => ({ ...i }));
  const skipped: BulkAddResult['skipped'] = [];
  let added = 0;
  let clampedCount = 0;

  for (const [productId, qty] of wanted) {
    const product = toObjectId(productId) ? await getRawProductById(productId) : null;
    if (!product || product.status !== 'active') {
      skipped.push({ productId, reason: 'No longer available' });
      continue;
    }
    const stock = (product.stock as number) ?? 0;
    if (stock <= 0) {
      skipped.push({ productId, reason: 'Out of stock' });
      continue;
    }
    const existing = items.find((i) => i.productId === productId);
    const totalWanted = (existing?.qty ?? 0) + qty;
    const clampedQty = Math.min(totalWanted, stock);
    if (clampedQty < totalWanted) clampedCount += 1;
    const finalPoisha = (product.finalPricePoisha as number) ?? (product.pricePoisha as number) ?? 0;
    if (existing) {
      existing.qty = clampedQty;
      existing.priceSnapshotPoisha = finalPoisha;
    } else {
      items.push({
        productId,
        storeId: String(product.storeId ?? ''),
        qty: clampedQty,
        priceSnapshotPoisha: finalPoisha,
        addedAt: new Date(),
      });
    }
    added += 1;
  }

  await upsertCart(userId, items);
  return { view: await buildCartView(userId), added, clampedCount, skipped };
}

export async function setCartItemQty(
  userId: string,
  productId: string,
  qty: number,
): Promise<{ view: CartView; clamped: boolean }> {
  const cart = await getCart(userId);
  const items = storedLines(cart).map((i) => ({ ...i }));
  const index = items.findIndex((i) => i.productId === productId);
  if (index === -1) throw new CartServiceError('Item is not in your cart.', 404, 'productId');

  if (qty <= 0) {
    items.splice(index, 1);
    await upsertCart(userId, items);
    return { view: await buildCartView(userId), clamped: false };
  }

  const product = await getRawProductById(productId);
  const stock = product ? ((product.stock as number) ?? 0) : 0;
  const clampedQty = Math.min(qty, Math.max(stock, 0));
  const clamped = clampedQty < qty;
  items[index] = {
    ...items[index],
    qty: Math.max(clampedQty, qty > 0 && stock > 0 ? 1 : clampedQty),
    addedAt: items[index].addedAt,
  };
  await upsertCart(userId, items);
  return { view: await buildCartView(userId), clamped };
}

export async function removeCartItem(userId: string, productId: string): Promise<CartView> {
  const cart = await getCart(userId);
  const items = storedLines(cart).filter((i) => i.productId !== productId);
  await upsertCart(userId, items);
  return buildCartView(userId);
}

export async function clearUserCart(userId: string): Promise<void> {
  await clearCart(userId);
}

export function serializeCartView(view: CartView): Document {
  const serializeLine = (line: EnrichedLine) => ({
    productId: line.productId,
    storeId: line.storeId,
    storeName: line.storeName,
    name: line.name,
    image: line.image,
    unit: line.unit,
    category: line.category,
    qty: line.qty,
    stock: line.stock,
    available: line.available,
    unavailableReason: line.unavailableReason,
    price: poishaToTaka(line.currentFinalPoisha),
    priceChanged: line.priceChanged,
    lineTotal: poishaToTaka(line.lineTotalPoisha),
  });

  return {
    items: view.lines.map(serializeLine),
    groups: view.groups.map((g) => ({
      storeId: g.storeId,
      storeName: g.storeName,
      storeSlug: g.storeSlug,
      items: g.lines.map(serializeLine),
      subtotal: poishaToTaka(g.subtotalPoisha),
      discount: poishaToTaka(g.discountPoisha),
      deliveryFee: poishaToTaka(g.deliveryFeePoisha),
      total: poishaToTaka(g.totalPoisha),
    })),
    subtotal: poishaToTaka(view.subtotalPoisha),
    discount: poishaToTaka(view.discountPoisha),
    deliveryFee: poishaToTaka(view.deliveryFeePoisha),
    total: poishaToTaka(view.totalPoisha),
    totalQuantity: view.totalQuantity,
    couponCode: view.couponCode,
    warnings: view.warnings,
  };
}
