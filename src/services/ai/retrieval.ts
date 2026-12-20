import type { Document } from 'mongodb';

import { searchActiveByTerms } from '../../module/product/model.js';

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'please', 'want', 'need', 'make', 'suggest',
  'show', 'find', 'give', 'buy', 'get', 'any', 'some', 'this', 'that', 'from',
  'weekly', 'grocery', 'groceries', 'shopping', 'list', 'items', 'item',
  'something', 'anything', 'would', 'like', 'have', 'has', 'are', 'you',
  'can', 'could', 'what', 'which', 'how', 'much', 'many', 'tell', 'about',
]);

export function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

/** Live-catalogue retrieval: in-stock, active products matching the message. */
export async function retrieveCandidates(message: string): Promise<Document[]> {
  const terms = tokenize(message);
  if (terms.length === 0) return [];
  return searchActiveByTerms(terms, 20);
}
