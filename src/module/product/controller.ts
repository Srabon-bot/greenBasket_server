import type { Request, Response } from 'express';
import { ObjectId, type Document } from 'mongodb';
import { z } from 'zod';

import { badRequest, handleError, notFound, pagination, queryInt, queryText, uidParam } from '../../lib/http.js';
import { slugify } from '../../lib/ids.js';
import { computeFinalPoisha, poishaToTaka, takaToPoisha } from '../../lib/money.js';
import { getCategoryBySlug, listBasicCategories } from '../category/model.js';
import { getStoresByIds } from '../store/model.js';
import {
  archiveProductForStore,
  createProduct,
  featuredProducts,
  getProductBySlugOrId,
  getProductForStore,
  listManagerProducts,
  listProducts,
  offerProducts,
  serializeProduct,
  slugTaken,
  updateProductForStore,
  type ProductSort,
} from './model.js';

const SORTS: ProductSort[] = ['featured', 'newest', 'price-asc', 'price-desc', 'rating'];

export async function listProductsController(request: Request, response: Response): Promise<void> {
  try {
    const { page, limit } = pagination(request, 12, 60);
    const sortRaw = queryText(request.query.sort) as ProductSort;
    const result = await listProducts(
      {
        search: queryText(request.query.search) || undefined,
        categorySlug: queryText(request.query.category) || undefined,
        storeSlug: queryText(request.query.store) || undefined,
        minFinalPoisha: request.query.minPrice ? takaToPoisha(Number(request.query.minPrice)) : undefined,
        maxFinalPoisha: request.query.maxPrice ? takaToPoisha(Number(request.query.maxPrice)) : undefined,
        inStock: queryText(request.query.inStock) === 'true' || queryText(request.query.inStock) === '1',
        minRating: request.query.minRating ? Number(request.query.minRating) : undefined,
      },
      SORTS.includes(sortRaw) ? sortRaw : 'featured',
      page,
      limit,
    );

    const categoryNames = new Map<string, string>();
    for (const cat of await listBasicCategories()) categoryNames.set(String(cat.slug), String(cat.name));
    const storeIds = result.storeFacets.map((f) => String(f._id));
    const storeMap = new Map<string, Document>();
    for (const store of await getStoresByIds(storeIds)) storeMap.set(String(store._id), store);

    response.json({
      items: result.items.map(serializeProduct),
      total: result.total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
      facets: {
        categories: result.categoryFacets.map((f) => ({
          slug: String(f._id),
          name: categoryNames.get(String(f._id)) ?? String(f._id),
          count: f.count,
        })),
        stores: result.storeFacets.map((f) => {
          const store = storeMap.get(String(f._id));
          return {
            id: String(f._id),
            name: store ? String(store.name) : 'Unknown store',
            slug: store ? String(store.slug) : '',
            count: f.count,
          };
        }),
        priceRange: result.priceRange
          ? {
              min: poishaToTaka(result.priceRange.minPoisha as number),
              max: poishaToTaka(result.priceRange.maxPoisha as number),
            }
          : null,
      },
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch products');
  }
}

export async function featuredProductsController(request: Request, response: Response): Promise<void> {
  try {
    const limit = Math.min(24, Math.max(1, queryInt(request.query.limit) ?? 8));
    const items = await featuredProducts(limit);
    response.json({ items: items.map(serializeProduct) });
  } catch (error) {
    handleError(response, error, 'Failed to fetch featured products');
  }
}

export async function offerProductsController(request: Request, response: Response): Promise<void> {
  try {
    const limit = Math.min(24, Math.max(1, queryInt(request.query.limit) ?? 8));
    const items = await offerProducts(limit);
    response.json({ items: items.map(serializeProduct) });
  } catch (error) {
    handleError(response, error, 'Failed to fetch special offers');
  }
}

export async function productDetailController(request: Request, response: Response): Promise<void> {
  try {
    const doc = await getProductBySlugOrId(uidParam(request, 'slugOrId'));
    if (!doc || doc.status !== 'active') {
      notFound(response, 'Product not found.');
      return;
    }
    response.json(serializeProduct(doc));
  } catch (error) {
    handleError(response, error, 'Failed to fetch product');
  }
}

// --- Store-manager product management (store scope from the DB user row) ---

const createProductSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(5).max(2000),
  category: z.string().trim().min(1).max(60),
  unit: z.string().trim().min(1).max(30),
  price: z.number().positive().max(10_000_000),
  discountPrice: z.number().positive().max(10_000_000).nullable().optional(),
  stock: z.number().int().min(0).max(1_000_000),
  image: z.string().trim().max(2048).url().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
  lowStockAt: z.number().int().min(0).max(10_000).optional(),
});

const patchProductSchema = createProductSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: 'At least one field is required to update' },
);

function managerStoreId(request: Request, response: Response): string | null {
  const storeId = request.user?.storeId ?? null;
  if (!storeId) {
    response.status(409).json({
      error: 'No store is assigned to your account yet. Ask an administrator to assign one.',
    });
    return null;
  }
  return storeId;
}

async function uniqueProductSlug(name: string): Promise<string> {
  const base = slugify(name) || 'product';
  let slug = base;
  let suffix = 2;
  while (await slugTaken(slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  return slug;
}

export async function listManagerProductsController(request: Request, response: Response): Promise<void> {
  try {
    const storeId = managerStoreId(request, response);
    if (!storeId) return;
    const { page, limit } = pagination(request, 12, 60);
    const result = await listManagerProducts(storeId, {
      search: queryText(request.query.search) || undefined,
      status: queryText(request.query.status) || undefined,
      page,
      limit,
    });
    const withStore = result.items.map((doc) => serializeProduct({ ...doc, storeId: doc.storeId ?? storeId }));
    response.json({
      items: withStore,
      total: result.total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
    });
  } catch (error) {
    handleError(response, error, 'Failed to fetch your products');
  }
}

export async function getManagerProductController(request: Request, response: Response): Promise<void> {
  try {
    const storeId = managerStoreId(request, response);
    if (!storeId) return;
    const doc = await getProductForStore(uidParam(request), storeId);
    if (!doc) {
      notFound(response, 'Product not found.');
      return;
    }
    response.json(serializeProduct(doc));
  } catch (error) {
    handleError(response, error, 'Failed to fetch product');
  }
}

export async function createManagerProductController(request: Request, response: Response): Promise<void> {
  try {
    const storeId = managerStoreId(request, response);
    if (!storeId) return;
    const parsed = createProductSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid product data.');
      return;
    }
    const data = parsed.data;
    const category = await getCategoryBySlug(data.category);
    if (!category) {
      badRequest(response, 'category', 'Category does not exist.');
      return;
    }
    const pricePoisha = takaToPoisha(data.price);
    const discountPoisha = data.discountPrice != null ? takaToPoisha(data.discountPrice) : null;
    const now = new Date();
    const doc: Document = {
      _id: new ObjectId(),
      name: data.name,
      slug: await uniqueProductSlug(data.name),
      description: data.description,
      category: data.category,
      unit: data.unit,
      pricePoisha,
      discountPricePoisha: discountPoisha,
      finalPricePoisha: computeFinalPoisha(pricePoisha, discountPoisha),
      stock: data.stock,
      lowStockAt: data.lowStockAt ?? 5,
      image: data.image ?? null,
      tags: data.tags ?? [],
      storeId: new ObjectId(storeId),
      managerId: new ObjectId(request.user!.id),
      status: 'active',
      ratingAvg: 0,
      ratingCount: 0,
      ratingSum: 0,
      soldCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    const result = await createProduct(doc);
    response.status(201).json({ success: true, message: 'Product created successfully.', insertedId: result.insertedId });
  } catch (error) {
    handleError(response, error, 'Failed to create product');
  }
}

export async function updateManagerProductController(request: Request, response: Response): Promise<void> {
  try {
    const storeId = managerStoreId(request, response);
    if (!storeId) return;
    const parsed = patchProductSchema.safeParse(request.body);
    if (!parsed.success) {
      badRequest(response, parsed.error.issues[0]?.path.join('.') || 'body', parsed.error.issues[0]?.message ?? 'Invalid product data.');
      return;
    }
    const id = uidParam(request);
    const existing = await getProductForStore(id, storeId);
    if (!existing) {
      notFound(response, 'Product not found.');
      return;
    }
    const data = parsed.data;
    if (data.category) {
      const category = await getCategoryBySlug(data.category);
      if (!category) {
        badRequest(response, 'category', 'Category does not exist.');
        return;
      }
    }
    const fields: Document = {};
    if (data.name !== undefined) fields.name = data.name;
    if (data.description !== undefined) fields.description = data.description;
    if (data.category !== undefined) fields.category = data.category;
    if (data.unit !== undefined) fields.unit = data.unit;
    if (data.stock !== undefined) fields.stock = data.stock;
    if (data.image !== undefined) fields.image = data.image;
    if (data.tags !== undefined) fields.tags = data.tags;
    if (data.lowStockAt !== undefined) fields.lowStockAt = data.lowStockAt;
    if (data.price !== undefined || data.discountPrice !== undefined) {
      const pricePoisha = data.price !== undefined ? takaToPoisha(data.price) : (existing.pricePoisha as number);
      const discountPoisha =
        data.discountPrice !== undefined
          ? data.discountPrice != null
            ? takaToPoisha(data.discountPrice)
            : null
          : ((existing.discountPricePoisha as number | null) ?? null);
      fields.pricePoisha = pricePoisha;
      fields.discountPricePoisha = discountPoisha;
      fields.finalPricePoisha = computeFinalPoisha(pricePoisha, discountPoisha);
    }
    const modified = await updateProductForStore(id, storeId, fields);
    if (modified === 0) {
      notFound(response, 'Product not found.');
      return;
    }
    response.json({ success: true, message: 'Product updated successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to update product');
  }
}

export async function deleteManagerProductController(request: Request, response: Response): Promise<void> {
  try {
    const storeId = managerStoreId(request, response);
    if (!storeId) return;
    const modified = await archiveProductForStore(uidParam(request), storeId);
    if (modified === 0) {
      notFound(response, 'Product not found.');
      return;
    }
    response.json({ success: true, message: 'Product deleted successfully.' });
  } catch (error) {
    handleError(response, error, 'Failed to delete product');
  }
}
