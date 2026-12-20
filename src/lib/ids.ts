import { ObjectId } from 'mongodb';

export function isValidObjectId(id: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(id);
}

export function toObjectId(id: string): ObjectId | null {
  return isValidObjectId(id) ? new ObjectId(id) : null;
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** Order number, e.g. GB-20261220-8F3K2Q. Random suffix keeps it unguessable enough for display. */
export function makeOrderNumber(now = new Date()): string {
  const day = now.toISOString().slice(0, 10).replace(/-/g, '');
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `GB-${day}-${suffix}`;
}

export function makeTranId(): string {
  return `GB${Date.now()}${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
}
