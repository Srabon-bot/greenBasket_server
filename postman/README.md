# GreenBasket Postman Pack

API test evidence for GreenBasket (Assignment 10, Category 07), adapted from
`Assignment 10 Helper Doc.docx` §§12–17 (modular pattern guide). The helper
tutorial is written in plain JavaScript against a single Product module;
GreenBasket already implements the same pattern in TypeScript across 12
modules, so this pack maps the tutorial's intent — *prove every route,
including the failures* — onto the real API instead of copy-pasting its code.

| File | Purpose |
|---|---|
| `greenbasket.postman_collection.json` | 83 requests in 6 folders, with status assertions and capture scripts |
| `greenbasket-local.postman_environment.json` | `baseUrl = http://localhost:5050` |
| `greenbasket-production.postman_environment.json` | `baseUrl = https://greenbasket-server-rho.vercel.app` |

No real tokens or secrets are stored in these files. Import an environment,
paste your own JWTs into `customerToken` / `managerToken` / `adminToken`
(Postman marks them secret-type), and run folders in order **01 → 02 → 03 → 04**.
Capture scripts fill `productId`, `orderId`, `tranId`, `managerProductId`,
`storeId`, `managerId` from responses as you go.

## Folder map (Helper §§13–14 adapted)

| Folder | Covers |
|---|---|
| 01 · Health & Public Catalogue | Helper §13.1 server check + public reads: health, product list (search/filter/sort/pagination), featured, offers, detail, categories, stores, reviews, AI health |
| 02 · Customer | Profile, overview, cart add/qty/validate, coupon validate, COD order placement, my orders, wishlist, review, AI chat |
| 03 · Store Manager | Overview, my store, own-store product CRUD (= Helper §13.2–13.6, corrected permissions), order status pipeline |
| 04 · Admin | Overview, managers activate/deactivate + store assignment, users, stores/categories/coupons CRUD, orders, transactions + status filter |
| 05 · Payments | SSLCommerz initiate + tran lookup; callback/IPN request **shapes only** |
| 06 · Negative Tests | Helper §14 adapted: 401 without token, 403 wrong role, 400 invalid/empty body, 404 missing or foreign-store resource, optional suspended-account 403 |

Permission corrections vs the helper tutorial (deliberate, brief-driven):

- Helper: any logged-in user may create/update products; only an `admin`
  token-claim may delete. GreenBasket: **public read**, **manager CRUD on
  their own store only** (`/api/manager/products`), admin manages users,
  stores, categories and coupons.
- Helper `verifyAdmin` trusts `role` from the JWT payload. GreenBasket
  verifies the JWT, then reads role/status/`storeId` from the **database
  user row** — a token claiming `admin` gains nothing, and suspending a
  manager blocks their next request immediately.
- Helper `DELETE` hard-deletes. GreenBasket manager delete **archives**
  (`status: "archived"`) so order history stays intact.
- Helper creation spreads `{...req.body}` into Mongo. GreenBasket validates
  every body with Zod schemas, so clients cannot inject `storeId`, prices,
  stock or rating fields.

## Running it

Prerequisites:

1. **Local:** `npm run seed` once, then `npm run dev` (port 5050). JWTs still
   require a Better Auth client issuing them (JWKS at
   `{CLIENT_URL}/api/auth/jwks`) — public folders run without any client;
   authenticated folders need tokens minted as described below.
2. **Demo accounts:** register through the client when it exists, then promote
   and assign with `npm run user:set-role` (see server README). The manager
   token must belong to a manager **with a store assigned**, or manager
   product/store requests return 409.
3. **Sequencing inside the collection:** run folder 01 first (captures
   `productId`). Inside 02, do not run “Cancel order (disposable order only)”
   on the shared `orderId` before folder 03 — a cancelled order cannot be
   confirmed. A review returns 201 only after a manager has walked that order
   to `delivered`; until then 403 is the correct answer and is accepted by
   the test script.
4. **Payments folder is documentation, not a button.** Never POST the
   callback shapes manually to production: the server re-validates `val_id`
   with SSLCommerz and checks the amount before marking anything paid.
   Initiate returns 503 until `SSLCOMMERZ_*` env vars are configured, and
   400 for COD orders — both are correct, tested states.

## Checklist audit (Helper §17, adapted) — run 2026-12-21

| Helper checklist item | GreenBasket equivalent | Result |
|---|---|---|
| Entry file at root (`server.js`) | `src/server.ts` (compiled `dist/src/server.js`) + Vercel entry `api/index.ts` | ✅ Adapted |
| `src/app.js` | `src/app.ts` — CORS allow-list, parsers, `/api` mounts for all 12 modules | ✅ |
| `src/config/db.js` exports connection | `src/config/db.ts` — cached promise pool, `DB_NAME` env (default `greenbasketDB`, **not** the helper's hardcoded `mpp`) | ✅ |
| Middleware: database, verifyToken, verifyAdmin | `databaseMiddleware` gates `/api`; `verifyToken` (JWKS + issuer/audience + DB user); `authorize.ts` (`verifyAdmin` = admin-role guard on the DB role) | ✅ Stronger than tutorial |
| `module/product` model/controller/route | Present, plus store/category/user/coupon/cart/order/payment/analytics/ai/wishlist/review modules, same 3-file pattern | ✅ |
| Import paths + `.js` extensions | TS ESM: local imports keep `.js` specifiers (`./controller.js` → `controller.ts`) | ✅ |
| `npm install -D nodemon`, `dev`/`start` scripts | `nodemon` is a devDependency; `npm run dev` = `nodemon --exec tsx src/server.ts` | ✅ |
| Server starts (`npm run dev`) | Typecheck + build pass (`npm run typecheck`, `npm run build`) | ✅ |
| Postman positive CRUD passes | This collection; folder 01 executed against production 2026-12-21 — 11/11 requests returned their asserted status (health, root, list, featured, offers, detail, categories, stores, reviews, AI health) | ✅ Public / ⏳ Authenticated* |
| Negative tests 401/403/400/404 | Folder 06; the 8 no-token/missing-resource requests executed against production all passed (401 on manager/admin/cart/AI, 404 slug/id/route) | ✅ Public negatives / ⏳ Role negatives* |
| — (beyond helper) | `GET /api/health` → `{status:"ok", db:"ok"}` in production | ✅ |

\* **Blocked, honestly:** authenticated Postman runs need real Better Auth
JWTs, which need the deployed client and a production `CLIENT_URL` pointing
at it (currently still the localhost placeholder for JWT/JWKS purposes).
Authenticated behaviour was verified earlier against a local fake-JWKS
issuer (71 assertions; see `docs/REQUIREMENT-MATRIX.md`, local-only). The
same applies to live credentials: `GET /api/ai/health` currently reports
`configured:false` (chat then returns 503 by design) and SSLCommerz initiate
returns 503 until store credentials are set in Vercel env.

## Troubleshooting (Helper §16, mapped to GreenBasket)

| Symptom | Check |
|---|---|
| `Cannot find module … .js` / `ERR_MODULE_NOT_FOUND` | Relative import depth and the `.js` extension — TypeScript ESM here imports `./model.js` even though the file is `model.ts` |
| `nodemon is not recognized` | Run from the repo root after `npm install`; use `npm run dev` (tsx), not `node server.js` |
| `MongoDB connection failed` | `MONGODB_URI` (or `DB_USER`/`DB_PASSWORD`/`DB_HOST`), network access for your IP, and `DB_NAME` — production is `greenbasketDB`, not the tutorial's `mpp` |
| `JWT Invalid or expired` / unexpected 401 in production | Header must be `Authorization: Bearer <token>`; `CLIENT_URL` must be the exact Better Auth origin (no trailing slash) because it is used as JWT issuer, audience and JWKS base (`/api/auth/jwks`). Until the client is deployed this is a known pending config, not a code bug |
| `403 Insufficient permissions` on manager/admin routes | The **DB role** decides, not the token claim. Promote/assign via `npm run user:set-role`, then log in again. Suspended/inactive DB users also get 403 |
| `409 No store is assigned…` on manager routes | Assign a store: Admin → “Assign store to manager”, or `npm run user:set-role -- --store=<slug>` |
| `409` on order status change | Illegal transition. Legal: `pending → confirmed → ready_for_delivery → out_for_delivery → delivered`, plus `cancelled` from `pending`/`confirmed` only |
| `400` on update with `{}` | Empty updates are rejected on purpose (profile, product, store, category, coupon patches) |
| `400 invalid product id` vs helper's 400 | Cart/wishlist/payment bodies validate 24-hex ids → 400. The public `GET /api/products/:slugOrId` resolves slug **or** id, so unknown values are 404 by design |
| `req.body undefined` | Postman: Body → raw → JSON. Payment callbacks are the exception: they are `application/x-www-form-urlencoded` posts from the gateway |
| `503` from `/api/ai/chat` or `/api/payments/initiate` | Feature not configured on the server (`GEMINI_API_KEY` / `SSLCOMMERZ_*` missing). This is intentional and documented; COD checkout still works |
| `404` fetching another store's product as manager | Correct behaviour: foreign-store resources are hidden as 404 so existence is not leaked |

## What this pack deliberately does not do

- It does not add the helper's exact JS files, routes at `/products`, open
  CORS, or token-claim admin checks — each would break the deployed
  `/api` contract or the brief's RBAC rules (see table above).
- It does not commit tokens, the Mongo URI, gateway credentials, or a Gemini
  key. Environment files contain placeholders only; keep real values in
  Postman vaults or local environment copies, never in git.
