import type { Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { toObjectId } from '../../lib/ids.js';

export function categoryCollection() {
  return getDb().collection('categories');
}

export async function listCategoriesWithCounts(): Promise<Document[]> {
  return categoryCollection()
    .aggregate([
      { $sort: { order: 1, name: 1 } },
      {
        $lookup: {
          from: 'products',
          let: { slug: '$slug' },
          pipeline: [
            { $match: { $expr: { $and: [{ $eq: ['$category', '$$slug'] }, { $eq: ['$status', 'active'] }] } } },
            { $count: 'count' },
          ],
          as: '_countDoc',
        },
      },
    ])
    .toArray();
}

export function getCategoryBySlug(slug: string): Promise<Document | null> {
  return categoryCollection().findOne({ slug });
}

export function getCategoryById(id: string): Promise<Document | null> {
  const oid = toObjectId(id);
  if (!oid) return Promise.resolve(null);
  return categoryCollection().findOne({ _id: oid });
}

export function listBasicCategories(): Promise<Document[]> {
  return categoryCollection().find({}).sort({ order: 1, name: 1 }).toArray();
}

export async function countProductsInCategory(slug: string): Promise<number> {
  return getDb().collection('products').countDocuments({ category: slug, status: 'active' });
}

export async function createCategory(doc: Document) {
  return categoryCollection().insertOne(doc);
}

export async function updateCategory(id: string, fields: Document): Promise<number> {
  const oid = toObjectId(id);
  if (!oid) return 0;
  const result = await categoryCollection().updateOne(
    { _id: oid },
    { $set: { ...fields, updatedAt: new Date() } },
  );
  return result.modifiedCount;
}

export async function deleteCategory(id: string): Promise<number> {
  const oid = toObjectId(id);
  if (!oid) return 0;
  const result = await categoryCollection().deleteOne({ _id: oid });
  return result.deletedCount;
}

export async function slugTaken(slug: string, excludeId?: string): Promise<boolean> {
  const match: Document = { slug };
  const exclude = excludeId ? toObjectId(excludeId) : null;
  if (exclude) match._id = { $ne: exclude };
  return (await categoryCollection().findOne(match)) != null;
}

export function serializeCategory(doc: Document): Document {
  const count = doc._countDoc?.[0]?.count;
  return {
    id: String(doc._id),
    name: doc.name,
    slug: doc.slug,
    icon: doc.icon ?? null,
    order: doc.order ?? 0,
    ...(typeof count === 'number' ? { productCount: count } : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}
