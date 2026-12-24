import 'dotenv/config';

import express, { type Express, type Request, type Response } from 'express';
import cors from 'cors';

import { pingDatabase } from './config/db.js';
import { databaseMiddleware } from './middleware/databaseMiddleware.js';
import productRouter from './module/product/route.js';
import storeRouter from './module/store/route.js';
import categoryRouter from './module/category/route.js';
import userRouter from './module/user/route.js';
import couponRouter from './module/coupon/route.js';
import cartRouter from './module/cart/route.js';
import orderRouter from './module/order/route.js';
import paymentRouter from './module/payment/route.js';
import analyticsRouter from './module/analytics/route.js';
import aiRouter from './module/ai/route.js';
import listRouter from './module/list/route.js';
import wishlistRouter from './module/wishlist/route.js';
import reviewRouter from './module/review/route.js';

// Module routers are mounted below as each slice lands (one line per module).

const app: Express = express();
app.set('trust proxy', 1); // Vercel/managed proxies: protocol + host are forwarded headers
const port = process.env.PORT || 5050;

/** CLIENT_URL plus optional extra origins; never a wildcard. */
function configuredOrigins(): Set<string> {
  const origins = new Set<string>();
  const configured = [process.env.CLIENT_URL, process.env.CORS_ORIGINS]
    .filter(Boolean)
    .join(',');

  for (const entry of configured.split(',')) {
    const value = entry.trim();
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        origins.add(url.origin);
      }
    } catch {
      console.warn('Ignoring an invalid CORS origin in configuration.');
    }
  }

  if (origins.size === 0) {
    if (process.env.VERCEL) {
      console.error('CLIENT_URL/CORS_ORIGINS not configured; cross-origin requests will be blocked.');
    } else {
      origins.add('http://localhost:3000');
    }
  }
  if (!process.env.CLIENT_URL && !process.env.BETTER_AUTH_URL) {
    console.error('CLIENT_URL is not configured; JWT issuer/audience and JWKS use the localhost fallback.');
  }
  return origins;
}

const allowedOrigins = configuredOrigins();
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    optionsSuccessStatus: 204,
  }),
);

app.get('/', (_request: Request, response: Response) => {
  response.json({
    success: true,
    data: { service: 'GreenBasket API', status: 'running' },
  });
});

/** JSON health probe for Vercel/monitoring; cheap enough to call often. */
app.get('/api/health', async (_request: Request, response: Response) => {
  try {
    await pingDatabase(3_000);
    response.json({ status: 'ok', db: 'ok', uptime: Math.round(process.uptime()) });
  } catch (error) {
    console.error('Health check database ping failed:', error instanceof Error ? error.message : error);
    response.status(503).json({ status: 'error', db: 'unavailable' });
  }
});

// Parsers: JSON for our API, urlencoded for payment-gateway form callbacks.
// The Stripe webhook needs the raw body for signature verification.
app.use('/api/payments/webhook/stripe', express.raw({ type: 'application/json', limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// DB-ready gate for everything under /api (health above pings on its own).
app.use('/api', databaseMiddleware);

// --- module mounts (added slice by slice) ---
app.use('/api', productRouter);
app.use('/api', storeRouter);
app.use('/api', categoryRouter);
app.use('/api', userRouter);
app.use('/api', couponRouter);
app.use('/api', cartRouter);
app.use('/api', orderRouter);
app.use('/api', paymentRouter);
app.use('/api', analyticsRouter);
app.use('/api', aiRouter);
app.use('/api', wishlistRouter);
app.use('/api', reviewRouter);
app.use('/api', listRouter);

app.use('/api', (_request: Request, response: Response) => {
  response.status(404).json({ error: 'API route not found.' });
});

app.use((_request: Request, response: Response) => {
  response.status(404).json({ error: 'Not found.' });
});

app.use(
  (
    error: Error & { status?: number },
    _request: Request,
    response: Response,
    _next: unknown,
  ) => {
    if (error.status === 400) {
      response.status(400).json({ error: 'Invalid request body.' });
      return;
    }
    console.error('Unhandled API error:', error);
    response.status(500).json({ error: 'Something went wrong on the server.' });
  },
);

export default app;
export { port };
