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

/**
 * Live-catalogue retrieval: in-stock, active products matching the message.
 * When nothing matches (e.g. a generic request with no product words), fall
 * back to a general in-stock sample so the assistant never claims the shop
 * is empty just because retrieval found no keyword hit.
 */
export async function retrieveCandidates(message: string): Promise<Document[]> {
  const terms = tokenize(message);
  const matches = await searchActiveByTerms(terms, 20);
  // Thin matches (e.g. a meal request naming only the protein) get topped
  // up with the general in-stock sample so related staples (rice, oil,
  // spices) are available for the model to suggest.
  if (matches.length >= 8) return matches;
  const sample = await searchActiveByTerms([], 20);
  const seen = new Set(matches.map((p) => String(p._id)));
  return [...matches, ...sample.filter((p) => !seen.has(String(p._id)))].slice(0, 20);
}
