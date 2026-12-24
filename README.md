# GreenBasket Server

**GreenBasket — Smart Grocery Marketplace & Delivery System** (Assignment 10, Category 07)

The API behind GreenBasket: customers browse grocery stores, search a live
catalogue, build a cart, and check out with Cash on Delivery or secure
online payment (Stripe Checkout; an SSLCommerz adapter is also included
and selected via `PAYMENT_PROVIDER`);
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
- Catalogue with text search, category/store/price/stock/rating filters, sorting, facets and pagination (MongoDB aggregation); seeded with a 138-product Bangladesh bazar catalogue (DAM price anchors, ~46 products per store, 10 categories incl. separate fish and meat counters)
- Server-side cart with per-store groups, delivery fees (free-over thresholds), coupon allocation, price-drift warnings and stock clamping
- Split-per-store orders, atomic stock reservation, legal-transition order pipeline (409 on illegal moves), append-only order events
- Online payments: Stripe Checkout sessions + signature-verified webhook (amount-checked, idempotent; the browser redirect is never trusted), or SSLCommerz initiation + server-side callback/IPN validation — selected by `PAYMENT_PROVIDER`; COD orders settle on delivery
- Aggregation-powered dashboards for all three roles (no JS-side reductions)
- Gemini grocery assistant grounded by live catalogue retrieval (cited products are intersected with real candidates)
- Bonus modules: wishlist, coupons, purchased-only reviews with rating aggregates
- Delivery slots with per-store capacity (`GET /api/delivery-slots`; atomic
  reservation on checkout, release on cancel and in the cron sweep)
- Buy Again aggregation (`GET /api/customer/buy-again`), saved lists CRUD
  (`/api/lists`, add back to cart) and order reorder (`POST /api/orders/:id/reorder`)
- Seeded 138-product catalogue uses the verified local image set paths served
  by the client
- Vercel-ready serverless deployment (rewrites + cron sweep for abandoned gateway payments)

## Extra features beyond the brief (and why)

- **Buy Again + Saved Lists (retention)** — `/api/customer/buy-again` aggregates
  order history (`timesBought`, usual quantity), `/api/lists` stores named
  reusable baskets, and `/api/orders/:id/reorder` validates stock and price
  drift before re-adding items. Server work is MongoDB aggregation and reuse of
  the cart validation rules.
- **Delivery Slots with capacity (local expectation)** — a slot config per store
  (`slotCapacity`) is checked with race-safe conditional reservation at order
  placement and released on cancellation/expiry, so the checkout picker never
  oversells a window.
- **Shoppable Recipes (meal inspiration → cart)** — the client maps six recipes
  to real catalogue slugs; the server's existing catalogue validation and cart
  endpoints support the tolerant bulk "add all ingredients" flow with no
  separate recipe storage.

The English ⇄ Bangla interface is client-side only (`greenbasket_client`), so
there are no server changes for it beyond serving the same catalogue data.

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
  must be the deployed client origin (no trailing slash); it is set to the
  live client URL, so production authenticated calls verify correctly.
- **`503` means "not configured".** `/api/ai/chat` without any Gemini key,
  and `/api/payments/initiate` without the selected gateway's credentials,
  return 503 by design. COD checkout is unaffected. Gemini calls fall back
  through `GEMINI_FALLBACK_API_KEY` and `GEMINI_FALLBACK_API_KEY_2` when a
  key hits quota/errors.

The full adapted checklist audit and troubleshooting table are in
[`postman/README.md`](postman/README.md).

## Environment

| Variable | Required | Notes |
| --- | --- | --- |
| `CLIENT_URL` | yes (prod) | Canonical client origin, no trailing slash; also JWT issuer/audience + JWKS base |
| `CORS_ORIGINS` | no | Extra comma-separated browser origins |
| `MONGODB_URI` | yes | Or `DB_USER`/`DB_PASSWORD`/`DB_HOST` fallback |
| `DB_NAME` | no | Default `greenbasketDB` |
| `GEMINI_API_KEY`, `GEMINI_FALLBACK_API_KEY`, `GEMINI_FALLBACK_API_KEY_2` | for AI | Ordered key chain; without any key `/api/ai/chat` returns 503 honestly |
| `GEMINI_MODEL` | no | Default `gemini-3.5-flash-lite` |
| `PAYMENT_PROVIDER` | for gateway | `stripe` or `sslcommerz`; falls back to whichever gateway has credentials |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` | for Stripe | Test keys (`sk_test_…`/`pk_test_…`) for sandbox; Checkout sessions in BDT |
| `STRIPE_WEBHOOK_SECRET`, `STRIPE_CURRENCY` | for Stripe | `whsec_…` from the webhook endpoint on `/api/payments/webhook/stripe`; currency default `BDT` |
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
`GET /api/orders/:id`, `POST /api/orders/:id/cancel`, `POST /api/orders/:id/reorder`,
`GET /api/customer/buy-again`, `GET/POST /api/lists…`, wishlist CRUD +
`add-to-cart`, `POST /api/reviews`, `GET/PATCH /api/profile`,
`POST /api/payments/initiate`, `POST /api/ai/chat`.

Public delivery slots: `GET /api/delivery-slots?storeIds=…` (available windows
and remaining capacity per store).

Payments (gateway): Stripe — `POST /api/payments/initiate` creates a
Checkout Session and returns its URL (browser redirects there; `success_url`
lands on `{CLIENT_URL}/checkout/success`, `cancel_url` on `/checkout/cancel`),
and `POST /api/payments/webhook/stripe` (signature-verified raw body) is the
authoritative paid marker. SSLCommerz — `POST /api/payments/success|fail|cancel|ipn`
(form posts; server validates `val_id` and amount before marking paid, then
redirects the browser to `{CLIENT_URL}/checkout/success|fail|cancel?orderId=&tranId=`).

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


## Bangla Language Support (client-side)

- **Language toggle**: English ⇄ Bangla pill button beside the theme toggle;
  translates the customer-facing UI through a client-side dictionary
  (`src/lib/i18n.ts`), sets `html lang` / `data-lang`, and persists the
  choice across visits.
- **Typography**: `[data-lang="bn"]` rules give the taller Bengali script a
  readable line box and preserve the heading hierarchy; the Bengali subsets
  of `Baloo_Da_2` and `Hind_Siliguri` are already loaded in the root layout.
- **Nav controls**: theme, language and cart controls share one 38px pill
  shape.

These features are implemented in the client repo (`greenbasket_client`)
and do not require server-side changes.
