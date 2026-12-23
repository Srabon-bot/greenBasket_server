import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { regexTerm } from '../../lib/http.js';
import { toObjectId } from '../../lib/ids.js';
import { discountPercent, poishaToTaka } from '../../lib/money.js';

export function productCollection() {
  return getDb().collection('products');
}

const ENRICH_STAGES: Document[] = [
  {
    $lookup: {
      from: 'stores',
      localField: 'storeId',
      foreignField: '_id',
      as: '_storeDoc',
    },
  },
  {
    $lookup: {
      from: 'categories',
      localField: 'category',
      foreignField: 'slug',
      as: '_categoryDoc',
    },
  },
  {
    $addFields: {
      storeName: { $arrayElemAt: ['$_storeDoc.name', 0] },
      storeSlug: { $arrayElemAt: ['$_storeDoc.slug', 0] },
      categoryName: { $arrayElemAt: ['$_categoryDoc.name', 0] },
    },
  },
  {
    $project: {
      _storeDoc: 0,
      _categoryDoc: 0,
      managerId: 0,
      ratingSum: 0,
    },
  },
];

export type ProductFilters = {
  search?: string;
  categorySlug?: string;
  storeSlug?: string;
  minFinalPoisha?: number;
  maxFinalPoisha?: number;
  inStock?: boolean;
  minRating?: number;
};

export type ProductSort = 'featured' | 'newest' | 'price-asc' | 'price-desc' | 'rating';

const SORT_STAGES: Record<ProductSort, Document> = {
  featured: { soldCount: -1, ratingAvg: -1, createdAt: -1 },
  newest: { createdAt: -1 },
  'price-asc': { finalPricePoisha: 1, createdAt: -1 },
  'price-desc': { finalPricePoisha: -1, createdAt: -1 },
  rating: { ratingAvg: -1, ratingCount: -1 },
};

async function resolveStoreId(storeSlug?: string): Promise<ObjectId | null | undefined> {
  if (!storeSlug) return undefined;
  const store = await getDb().collection('stores').findOne({ slug: storeSlug });
  return (store?._id as ObjectId) ?? null;
}

function buildMatch(
  filters: ProductFilters,
  storeId: ObjectId | null | undefined,
  omit: 'category' | 'store' | null,
): Document {
  const match: Document = { status: 'active' };

  if (filters.search) {
    const rx = regexTerm(filters.search);
    match.$or = [{ name: rx }, { description: rx }, { tags: rx }, { category: rx }];
  }
  if (omit !== 'category' && filters.categorySlug) {
    match.category = filters.categorySlug;
  }
  if (omit !== 'store' && storeId !== undefined) {
    // null storeId means the slug did not resolve: match nothing.
    match.storeId = storeId ?? new ObjectId('000000000000000000000000');
  }
  if (filters.inStock) match.stock = { $gt: 0 };
  if (filters.minRating != null) match.ratingAvg = { $gte: filters.minRating };
  if (filters.minFinalPoisha != null || filters.maxFinalPoisha != null) {
    match.finalPricePoisha = {
      ...(filters.minFinalPoisha != null ? { $gte: filters.minFinalPoisha } : {}),
      ...(filters.maxFinalPoisha != null ? { $lte: filters.maxFinalPoisha } : {}),
    };
  }
  return match;
}

export async function listProducts(
  filters: ProductFilters,
  sort: ProductSort,
  page: number,
  limit: number,
) {
  const storeId = await resolveStoreId(filters.storeSlug);
  const base = buildMatch(filters, storeId, null);
  const withoutCategory = buildMatch(filters, storeId, 'category');
  const withoutStore = buildMatch(filters, storeId, 'store');

  const [result] = await productCollection()
    .aggregate([
      { $match: base },
      {
        $facet: {
          data: [
            { $sort: { ...SORT_STAGES[sort], _id: 1 } },
            { $skip: (page - 1) * limit },
            { $limit: limit },
            ...ENRICH_STAGES,
          ],
          meta: [{ $count: 'count' }],
          categories: [
            { $match: withoutCategory },
            { $group: { _id: '$category', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 50 },
          ],
          stores: [
            { $match: withoutStore },
            { $group: { _id: '$storeId', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 50 },
          ],
          priceRange: [
            {
              $group: {
                _id: null,
                minPoisha: { $min: '$finalPricePoisha' },
                maxPoisha: { $max: '$finalPricePoisha' },
              },
            },
          ],
        },
      },
    ])
    .toArray();

  return {
    items: (result?.data ?? []) as Document[],
    total: (result?.meta?.[0]?.count ?? 0) as number,
    categoryFacets: (result?.categories ?? []) as Document[],
    storeFacets: (result?.stores ?? []) as Document[],
    priceRange: (result?.priceRange?.[0] ?? null) as Document | null,
  };
}

export async function featuredProducts(limit: number): Promise<Document[]> {
  return productCollection()
    .aggregate([
      { $match: { status: 'active', stock: { $gt: 0 } } },
      { $sort: { soldCount: -1, ratingAvg: -1, createdAt: -1 } },
      { $limit: limit },
      ...ENRICH_STAGES,
    ])
    .toArray();
}

export async function offerProducts(limit: number): Promise<Document[]> {
  return productCollection()
    .aggregate([
      {
        $match: {
          status: 'active',
          stock: { $gt: 0 },
          $expr: { $lt: ['$finalPricePoisha', '$pricePoisha'] },
        },
      },
      {
        $addFields: {
          _discountPct: {
            $cond: [
              { $gt: ['$pricePoisha', 0] },
              {
                $multiply: [
                  { $subtract: [1, { $divide: ['$finalPricePoisha', '$pricePoisha'] }] },
                  100,
                ],
              },
              0,
            ],
          },
        },
      },
      { $sort: { _discountPct: -1, createdAt: -1 } },
      { $limit: limit },
      ...ENRICH_STAGES,
      { $project: { _discountPct: 0 } },
    ])
    .toArray();
}

export async function getProductBySlugOrId(value: string): Promise<Document | null> {
  const oid = toObjectId(value);
  const or: Document[] = [{ slug: value }];
  if (oid) or.push({ _id: oid });
  const [doc] = await productCollection()
    .aggregate([{ $match: { $or: or } }, { $limit: 1 }, ...ENRICH_STAGES])
    .toArray();
  return doc ?? null;
}

export function getRawProductById(id: string): Promise<Document | null> {
  const oid = toObjectId(id);
  if (!oid) return Promise.resolve(null);
  return productCollection().findOne({ _id: oid });
}

/** Retrieval for the AI assistant: in-stock actives matching any search term. */
export async function searchActiveByTerms(terms: string[], limit: number): Promise<Document[]> {
  const clean = [...new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 3))].slice(0, 8);
  const match: Document = { status: 'active', stock: { $gt: 0 } };
  if (clean.length > 0) {
    match.$or = clean.flatMap((term) => {
      const rx = regexTerm(term);
      return [{ name: rx }, { description: rx }, { tags: rx }, { category: rx }];
    });
  }
  return productCollection()
    .aggregate([
      { $match: match },
      { $sort: { soldCount: -1, ratingAvg: -1 } },
      { $limit: limit },
      ...ENRICH_STAGES,
    ])
    .toArray();
}

export async function listManagerProducts(
  storeId: string,
  opts: { search?: string; status?: string; page: number; limit: number },
) {
  const oid = toObjectId(storeId);
  if (!oid) return { items: [] as Document[], total: 0 };
  const match: Document = { storeId: oid };
  if (opts.status) match.status = opts.status;
  if (opts.search) {
    const rx = regexTerm(opts.search);
    match.$or = [{ name: rx }, { description: rx }, { category: rx }];
  }
  const [items, countRows] = await Promise.all([
    productCollection()
      .aggregate([
        { $match: match },
        { $sort: { createdAt: -1 } },
        { $skip: (opts.page - 1) * opts.limit },
        { $limit: opts.limit },
        ...ENRICH_STAGES,
      ])
      .toArray(),
    productCollection().aggregate([{ $match: match }, { $count: 'count' }]).toArray(),
  ]);
  return { items, total: (countRows[0]?.count ?? 0) as number };
}

export function getProductForStore(id: string, storeId: string): Promise<Document | null> {
  const oid = toObjectId(id);
  const storeOid = toObjectId(storeId);
  if (!oid || !storeOid) return Promise.resolve(null);
  return productCollection().findOne({ _id: oid, storeId: storeOid });
}

export async function createProduct(doc: Document) {
  return productCollection().insertOne(doc);
}

export async function updateProductForStore(
  id: string,
  storeId: string,
  fields: Document,
): Promise<number> {
  const oid = toObjectId(id);
  const storeOid = toObjectId(storeId);
  if (!oid || !storeOid) return 0;
  const result = await productCollection().updateOne(
    { _id: oid, storeId: storeOid },
    { $set: { ...fields, updatedAt: new Date() } },
  );
  return result.modifiedCount;
}

export async function archiveProductForStore(id: string, storeId: string): Promise<number> {
  return updateProductForStore(id, storeId, { status: 'archived' });
}

export async function slugTaken(slug: string, excludeId?: string): Promise<boolean> {
  const match: Document = { slug };
  const exclude = excludeId ? toObjectId(excludeId) : null;
  if (exclude) match._id = { $ne: exclude };
  return (await productCollection().findOne(match)) != null;
}

export function serializeProduct(doc: Document): Document {
  const pricePoisha = (doc.pricePoisha as number) ?? 0;
  const finalPoisha = (doc.finalPricePoisha as number) ?? pricePoisha;
  const discountPoisha = (doc.discountPricePoisha as number | null) ?? null;
  return {
    id: String(doc._id),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? '',
    category: doc.category,
    categoryName: doc.categoryName ?? doc.category,
    unit: doc.unit ?? 'pc',
    price: poishaToTaka(pricePoisha),
    discountPrice: discountPoisha != null ? poishaToTaka(discountPoisha) : null,
    finalPrice: poishaToTaka(finalPoisha),
    discountPercent: discountPercent(pricePoisha, finalPoisha),
    stock: doc.stock ?? 0,
    lowStockAt: doc.lowStockAt ?? 5,
    status: doc.status ?? 'active',
    image: doc.image ?? null,
    tags: doc.tags ?? [],
    storeId: doc.storeId ? String(doc.storeId) : null,
    storeName: doc.storeName ?? null,
    storeSlug: doc.storeSlug ?? null,
    ratingAvg: typeof doc.ratingAvg === 'number' ? Math.round(doc.ratingAvg * 10) / 10 : 0,
    ratingCount: doc.ratingCount ?? 0,
    soldCount: doc.soldCount ?? 0,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}
