import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { ObjectId, type Document } from 'mongodb';

import { getDb } from '../config/db.js';
import { toObjectId } from '../lib/ids.js';
import type { Role } from '../types/user.js';

const ROLES = new Set<Role>(['customer', 'manager', 'admin']);
const JWKS_TIMEOUT_MS = 8_000;

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

/** Better Auth base URL; the JWKS lives under /api/auth/jwks on the client. */
function clientUrl(): string {
  return (
    process.env.CLIENT_URL ||
    process.env.BETTER_AUTH_URL ||
    'http://localhost:3000'
  ).replace(/\/+$/, '');
}

function jwksUrl(): URL {
  return new URL(`${clientUrl()}/api/auth/jwks`);
}

function getJwks(): ReturnType<typeof createRemoteJWKSet> {
  if (!jwks) {
    jwks = createRemoteJWKSet(jwksUrl(), {
      timeoutDuration: JWKS_TIMEOUT_MS,
      cooldownDuration: 10_000,
      cacheMaxAge: 15 * 60_000,
    });
  }
  return jwks;
}

export function validateAuthConfig(): void {
  if (!process.env.CLIENT_URL && !process.env.BETTER_AUTH_URL) {
    console.error(
      'CLIENT_URL is not configured; JWT issuer/audience and JWKS fall back to localhost.',
    );
    return;
  }
  try {
    const url = jwksUrl();
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      console.error('CLIENT_URL must be an http(s) URL; JWT verification will fail.');
    }
  } catch {
    console.error('CLIENT_URL is not a valid URL; JWT verification will fail.');
  }
}

export function warmJwksConfig(): void {
  try {
    void getJwks().reload().catch((error: unknown) => {
      console.warn('Could not warm the JWKS cache:', error instanceof Error ? error.message : error);
    });
  } catch (error) {
    console.warn('Could not configure the JWKS cache:', error instanceof Error ? error.message : error);
  }
}

function roleFrom(value: unknown): Role {
  if (value === 'owner') return 'manager'; // legacy A9 role name
  return ROLES.has(value as Role) ? (value as Role) : 'customer';
}

function bearerToken(request: Request): string {
  const authorization = request.get('authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return '';
  return authorization.slice('Bearer '.length).trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A valid JWT proves identity; the DB record still wins for role/status/store.
 * Missing users are created as customers — never inherit an elevated role from a token.
 */
async function resolveUser(payload: JWTPayload): Promise<Document | null> {
  const collection = getDb().collection('user');
  const subject = typeof payload.sub === 'string' ? payload.sub : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';

  const subjectId = subject ? toObjectId(subject) : null;
  if (subjectId) {
    const byId = await collection.findOne({ _id: subjectId });
    if (byId) return byId;
  }

  if (!email) return null;

  const byEmail = await collection.findOne({ email });
  if (byEmail) return byEmail;

  const caseInsensitive = await collection.findOne({
    email: { $regex: new RegExp(`^${escapeRegExp(email)}$`, 'i') },
  });
  if (caseInsensitive) return caseInsensitive;

  const name =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim()
      : email.split('@')[0];
  const now = new Date();
  const user: Document = {
    _id: new ObjectId(),
    name,
    email,
    emailVerified: false,
    image: null,
    role: 'customer',
    status: 'active',
    storeId: null,
    phone: '',
    address: '',
    createdAt: now,
    updatedAt: now,
  };
  await collection.insertOne(user);
  return user;
}

export async function verifyToken(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  const token = bearerToken(request);
  if (!token) {
    response.status(401).json({ error: 'Unauthorized.' });
    return;
  }

  let payload: JWTPayload;
  try {
    const result = await jwtVerify(token, getJwks(), {
      issuer: clientUrl(),
      audience: clientUrl(),
    });
    payload = result.payload;
  } catch (error) {
    console.warn('Rejected JWT:', error instanceof Error ? error.message : 'verification failed');
    response.status(401).json({ error: 'Invalid or expired token.' });
    return;
  }

  try {
    const user = await resolveUser(payload);
    if (!user) {
      response.status(401).json({ error: 'User not found.' });
      return;
    }
    if (user.status === 'suspended' || user.status === 'inactive') {
      response.status(403).json({ error: 'This account is suspended.' });
      return;
    }

    request.user = {
      id: String(user._id),
      role: roleFrom(user.role),
      name: String(user.name ?? 'GreenBasket user'),
      email: String(user.email ?? ''),
      storeId: user.storeId ? String(user.storeId) : null,
    };
    next();
  } catch (error) {
    console.error('Failed to load request user:', error);
    response.status(500).json({ error: 'Failed to load the signed-in user.' });
  }
}
