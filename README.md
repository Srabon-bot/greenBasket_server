# GreenBasket Server

**GreenBasket — Smart Grocery Marketplace & Delivery System** (Assignment 10, Category 07)

The API behind GreenBasket: customers browse grocery stores, search a live
catalogue, build a cart, and check out with Cash on Delivery or SSLCommerz;
store managers run only their assigned store (products, stock, order pipeline);
admins run the platform (managers, stores, transactions, coupons). A
retrieval-grounded Google Gemini assistant recommends only real, in-stock
products from the catalogue.

- **Live API URL:** https://greenbasket-server-rho.vercel.app (health: `/api/health`)
- **Live site URL:** https://greenbasket-client-nine.vercel.app
- **Client repo:** https://github.com/Srabon-bot/greenBasket_client (`CLIENT_URL` on this server is set to the live client origin, so JWT issuer/audience and CORS match)

## Key features

- JWT (Better Auth JWKS) auth with DB-authoritative roles: `customer`, `manager`, `admin`
- Manager store scoping derived from the manager's DB row (foreign-store access → 404)
- Catalogue with text search, category/store/price/stock/rating filters, sorting, facets and pagination (MongoDB aggregation)
- Server-side cart with per-store groups, delivery fees (free-over thresholds), coupon allocation, price-drift warnings and stock clamping
- Split-per-store orders, atomic stock reservation, legal-transition order pipeline (409 on illegal moves), append-only order events
- SSLCommerz initiation + server-side callback/IPN validation (amount + tran checks, idempotent writes); COD orders settle on delivery
- Aggregation-powered dashboards for all three roles (no JS-side reductions)
- Gemini grocery assistant grounded by live catalogue retrieval (cited products are intersected with real candidates)
- Bonus modules: wishlist, coupons, purchased-only reviews with rating aggregates
- Vercel-ready serverless deployment (rewrites + cron sweep for abandoned gateway payments)

## npm packages used

Runtime: `express`, `cors`, `dotenv`, `mongodb`, `jose`, `zod`, `@google/genai`.
Dev: `typescript`, `tsx`, `nodemon`, `@types/express`, `@types/cors`, `@types/node`.

Authentication itself (register/login/Google, password rules) is owned by the
client's Better Auth; this server verifies its JWTs via JWKS and resolves the
DB user. Password rules (≥6 chars, upper + lower case) are enforced in the
client's auth configuration.

## Run locally

```bash
npm install
cp .env.example .env   # fill MONGODB_URI, CLIENT_URL, etc.
npm run seed           # categories, stores, products, demo coupons + indexes
npm run dev            # http://localhost:5050  (GET /api/health)
```

For local work without Atlas, any MongoDB works, e.g.
`MONGODB_URI=mongodb://127.0.0.1:27017`.

Demo accounts flow: register users in the client, then promote/assign. The
deployed demo accounts (passwords shared with the submission, not in git):

```bash
npm run user:set-role -- --email=admin@greenbasket.app --role=admin
npm run user:set-role -- --email=manager@greenbasket.app --role=manager --store=greenbasket-fresh-point
npm run user:set-role -- --email=customer@greenbasket.app --role=customer
```

## Postman tests & troubleshooting

A ready-to-import Postman pack lives in [`postman/`](postman/README.md):
`greenbasket.postman_collection.json` (83 requests — public catalogue,
customer, manager, admin, payments, plus a negative-test folder) with
`greenbasket-local` and `greenbasket-production` environments. Tokens are
placeholders — paste your own Better Auth JWTs locally, never commit them.
Run folders 01 → 04 in order; capture scripts fill `productId`/`orderId`/
`tranId` for you.

Three behaviours that surprise first-time testers:

- **Role comes from the database, not the token.** Promote/assign users with
  `user:set-role`, then log in again. A suspended DB user gets `403` on the
  next request even with a valid token; a manager with no store assigned
  gets `409`.
- **`CLIENT_URL` is the JWT issuer/audience and JWKS base.** In production it
  must be the deployed client origin (no trailing slash). Until the client
  is deployed it still holds the localhost placeholder, so production
  authenticated calls will 401 — a known pending config, not a code bug.
- **`503` means "not configured".** `/api/ai/chat` without `GEMINI_API_KEY`
  and `/api/payments/initiate` without SSLCommerz credentials return 503 by
  design. COD checkout is unaffected.

The full adapted checklist audit and troubleshooting table are in
[`postman/README.md`](postman/README.md).

## Environment

| Variable | Required | Notes |
| --- | --- | --- |
| `CLIENT_URL` | yes (prod) | Canonical client origin, no trailing slash; also JWT issuer/audience + JWKS base |
| `CORS_ORIGINS` | no | Extra comma-separated browser origins |
| `MONGODB_URI` | yes | Or `DB_USER`/`DB_PASSWORD`/`DB_HOST` fallback |
| `DB_NAME` | no | Default `greenbasketDB` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | for AI | Without a key `/api/ai/chat` returns 503 honestly |
| `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_BASE_URL` | for gateway | Sandbox default `https://sandbox.sslcommerz.com`; without creds initiate returns 503 and COD still works |
| `CRON_SECRET` | prod cron | Protects `/api/cron/sweep-orders` |

## API summary

All responses are JSON; errors are `{ "error": "...", "field"?: "..." }` with
400 validation · 401 unauthenticated · 403 wrong role/suspended · 404 not found
or not yours · 409 illegal transition/stock · 429 rate limited · 503 DB/config.

Public: `GET /api/health`, `GET /api/products` (search, category, store,
minPrice, maxPrice, inStock, minRating, sort, page, limit + facets),
`GET /api/products/featured|offers`, `GET /api/products/:slugOrId`,
`GET /api/products/:id/reviews`, `GET /api/stores`, `GET /api/stores/:slugOrId`,
`GET /api/categories`.

Customer (`Authorization: Bearer <jwt>`): `GET/POST/PATCH/DELETE /api/cart…`,
`POST /api/cart/validate`, `POST /api/coupons/validate`, `POST/GET /api/orders`,
`GET /api/orders/:id`, `POST /api/orders/:id/cancel`, wishlist CRUD +
`add-to-cart`, `POST /api/reviews`, `GET/PATCH /api/profile`,
`POST /api/payments/initiate`, `POST /api/ai/chat`.

Payments (gateway): `POST /api/payments/success|fail|cancel|ipn` (form posts;
server validates `val_id` and amount before marking paid, then redirects the
browser to `{CLIENT_URL}/checkout/success|fail|cancel?orderId=&tranId=`).

Manager: `GET /api/manager/overview`, `GET/PATCH /api/manager/store`,
`GET/POST/PATCH/DELETE /api/manager/products`, `GET /api/manager/orders`,
`PATCH /api/manager/orders/:id/status`
(`pending → confirmed → ready_for_delivery → out_for_delivery → delivered`, plus `cancelled`).

Admin: `GET /api/admin/overview`, `GET /api/admin/managers`,
`PATCH /api/admin/managers/:id/status`, `PUT /api/admin/managers/:id/store`,
store/category/coupon CRUD under `/api/admin/…`, `GET /api/admin/transactions?status=`,
`GET /api/admin/orders`, `GET/PATCH /api/admin/users`.

Money is integer poisha in storage; taka numbers only at the API boundary.
Orders are created per store (a multi-store cart splits into one order per
store, each with its own delivery fee and manager). Product images are stored
as URLs (upload happens client-side; paste/selection stores the URL).
