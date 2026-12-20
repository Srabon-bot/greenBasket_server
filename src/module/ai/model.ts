import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../../config/db.js';
import { toObjectId } from '../../lib/ids.js';

export function messageCollection() {
  return getDb().collection('ai_messages');
}

export async function insertMessage(doc: Document): Promise<void> {
  await messageCollection().insertOne(doc);
}

export async function listRecentMessages(
  userId: string,
  sessionId: string,
  limit = 16,
): Promise<Document[]> {
  const oid = toObjectId(userId);
  if (!oid) return [];
  const recent = await messageCollection()
    .find({ userId: oid, sessionId })
    .sort({ at: -1 })
    .limit(limit)
    .toArray();
  return recent.reverse();
}

export async function countUserMessagesSince(userId: string, since: Date): Promise<number> {
  const oid = toObjectId(userId);
  if (!oid) return 0;
  return messageCollection().countDocuments({ userId: oid, role: 'user', at: { $gte: since } });
}

export function newMessageId(): ObjectId {
  return new ObjectId();
}
