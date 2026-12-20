# GreenBasket Server — Requirement Matrix

Server-side traceability for `Assignment-10_CAT_0007.docx`.
Status key: **Verified** = exercised end-to-end against a locally seeded MongoDB
with a fake JWKS issuer and fake SSLCommerz gateway (71 assertions, all passing).
**Implemented, live-credential pending** = code complete and contract-tested, but the
real third-party account (Gemini key / SSLCommerz sandbox) was not available in this
environment. **Client phase** = owned by the frontend build that consumes this API.

| Brief requirement | Server slice | Endpoint(s) | Status |
| --- | --- | --- | --- |
| Mongo credentials via env; no secrets client-side (G4/G5, Deployment) | SV0 | `config/db.ts`, `.env.example` | Verified (local Mongo; Atlas pending deploy) |
| Featured products dynamic (P6) | SV1 | `GET /api/products/featured` | Verified |
| Special offers with discount (P7) | SV1 | `GET /api/products/offers` | Verified |
| Shop: all products + category filter (P11) | SV1 | `GET /api/products?category=&store=&search=&minPrice=&maxPrice=&inStock=&minRating=&sort=&page=&limit=` | Verified |
| Challenge 2: advanced search/filter | SV1 | same as above (+ facets) | Verified |
| Challenge 4: pagination | SV1 | `page`/`limit` + `totalPages`, filters preserved | Verified |
| Product details data incl. store info (P12) | SV1 | `GET /api/products/:slugOrId` | Verified |
| Login/register/Google/password rules (A1–A4) | SV2 + client | Server verifies Better Auth JWTs via JWKS; password rules enforced in client's auth config | Implemented (client-owned) |
| Challenge 1: JWT + RBAC | SV2 | `verifyToken` (DB role wins) + `requireRole`; wrong role → 403, suspended → 403 | Verified (incl. claim-vs-DB role tests) |
| Admin overview 8 stats (D1) | SV6 | `GET /api/admin/overview` (aggregation) | Verified |
| Admin manage managers activate/deactivate (D2) | SV2 | `GET /api/admin/managers`, `PATCH …/:id/status` | Verified |
| Admin transactions + status filter (D3) | SV5 | `GET /api/admin/transactions?status=` | Verified |
| Admin profile (D4) | SV2 | `GET/PATCH /api/profile` | Verified |
| Manager overview 8 stats (D5) | SV6 | `GET /api/manager/overview` (aggregation) | Verified |
| Manager products edit/delete, own store only (D6) | SV1/SV8 | `/api/manager/products` CRUD (soft-archive delete) | Verified (cross-store → 404) |
| Manager add product + image + category + stock (D7) | SV1/SV8 | `POST /api/manager/products` (image stored as URL) | Verified |
| Manager order pipeline (D8) | SV4 | `GET /api/manager/orders`, `PATCH …/:id/status` (legal transitions only) | Verified |
| Manager profile (D9) | SV2 | `GET/PATCH /api/profile` | Verified |
| Manager store scoping (D10) | SV2–SV8 | storeId from DB user row on every manager route | Verified |
| Customer overview (D11) | SV6 | `GET /api/customer/overview` (aggregation) | Verified |
| My Cart +/−, remove, totals (D12) | SV3 | `/api/cart…` server-side cart, pricing service | Verified |
| Delivery address form then checkout (D13) | SV4 | `POST /api/orders` requires `delivery{name,phone,address}` | Verified (400 without) |
| Subtotal/discount/delivery/total calculation | SV3 | `services/pricing.ts` (integer poisha) | Verified |
| SSLCommerz/STRIPE gateway + success/fail/cancel callbacks (D14) | SV5 | `POST /api/payments/initiate`, `…/success|fail|cancel|ipn` (val_id validation, amount check) | Verified vs fake gateway; **live sandbox pending creds** |
| Store tran id / Paid-Unpaid / time (D14) | SV5 | `payments` collection + admin transactions | Verified |
| COD path (Overview) | SV4/SV5 | `paymentMethod: "cod"`, paid row created on delivery | Verified |
| Cart cleared after order (D15) | SV4 | placement clears cart | Verified |
| My Orders + cancel (D16) | SV4 | `GET /api/orders`, `POST /api/orders/:id/cancel` | Verified |
| Profile management (D17) | SV2 | `GET/PATCH /api/profile` | Verified |
| Challenge 3: aggregation analytics (D18) | SV6 | `module/analytics` pipelines only | Verified |
| AI Gemini assistant (mandatory) | SV7 | `POST /api/ai/chat` (retrieval-grounded), `GET /api/ai/health` | Implemented; retrieval runtime-checked, **live model pending API key** |
| AI loading/errors/limits (AI3) | SV7 | 429 rate-limit contract, 502/503 error contracts | Verified (unconfigured path) |
| Empty/error data contracts (X1–X5) | SV0–SV4 | `{error}` envelope; empty lists return `items: []` with totals | Verified (client rendering is client phase) |
| Bonus: wishlist (B1) | SV8 | `/api/wishlist…` + add-to-cart | Verified |
| Bonus: coupons, backend discounts (B2) | SV3/SV8 | `/api/admin/coupons`, `/api/coupons/validate`, redemption limits | Verified |
| Bonus: reviews, purchased-only (B3) | SV8 | `POST /api/reviews`, `GET /api/products/:id/reviews` | Verified |
| Deployment: no CORS/404/504, callbacks work, reload-safe | SV0/SV5/SV9 | CORS allow-list, 404 envelope, health probe, `vercel.json` cron | Implemented; production deploy pending |
| README with name/purpose/live URL/features/packages (G3) | SV9 | `README.md` (live URLs to fill at deploy) | Implemented |
| ≥12 meaningful server commits (G1/G2) | SV0–SV9 | Conventional commits per slice | In progress — see git log |
| Navbar/footer/hero/animations/responsive design (P1–P10, G6) | Client phase | — | Client phase |
