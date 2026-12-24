<div align="center">

# GreenBasket — API

REST API for the GreenBasket smart grocery marketplace, built with Express, TypeScript, MongoDB Atlas, Stripe and Gemini.

[![Live API](https://img.shields.io/badge/Live%20API-greenbasket--server--rho.vercel.app-15182b?style=for-the-badge&logo=vercel&logoColor=white)](https://greenbasket-server-rho.vercel.app)
&nbsp;
[![Live Site](https://img.shields.io/badge/Live%20Site-greenbasket--client--nine.vercel.app-ffb81c?style=for-the-badge&logo=nextdotjs&logoColor=black)](https://greenbasket-client-nine.vercel.app)
&nbsp;
[![Client Repo](https://img.shields.io/badge/Client%20Repo-greenBasket--client-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Srabon-bot/greenBasket_client)

</div>

---

## Overview

REST API for the GreenBasket marketplace — catalogue search with MongoDB aggregation, server-side cart, split-per-store orders, Stripe/COD checkout, delivery slots, buy-again lists, role-based dashboards (customer, manager, admin), and a retrieval-grounded Gemini assistant.

- **Live API:** <https://greenbasket-server-rho.vercel.app> (health: `/api/health`)
- **Live site:** <https://greenbasket-client-nine.vercel.app>

## Key Features

- **Auth & RBAC** — Better Auth JWKS verification with DB-authoritative roles (`customer`, `manager`, `admin`); manager store scoping derived from the user row.
- **Catalogue** — 138-product Bangladesh bazar catalogue; search, category/store/price/stock/rating filters, sorting, facets, pagination; local verified image paths.
- **Cart & orders** — per-store cart groups, coupons, price-drift and stock clamping, atomic stock reservation, legal status transitions, append-only order events.
- **Payments** — Stripe Checkout with signature-verified idempotent webhook; SSLCommerz adapter also available via `PAYMENT_PROVIDER`; COD settles on delivery.
- **Dashboards & AI** — aggregation-only analytics for all three roles, and a Gemini assistant grounded in live catalogue retrieval.
- **Bonuses** — wishlist, coupons, purchased-only reviews and ratings.

## Extra Features

- **Buy Again + Saved Lists** — `/api/customer/buy-again` aggregates order history (times bought, usual quantity); `/api/lists` stores named reusable baskets; `/api/orders/:id/reorder` re-validates stock and price drift. *Why: grocery is a retention business.*
- **Delivery Slots with capacity** — per-store slot capacity with race-safe conditional reservation on order placement and release on cancel/cron. *Why: time-window delivery is the local checkout expectation.*
- **Shoppable Recipes support** — the client maps six recipes to real catalogue slugs; existing catalogue validation and cart endpoints power the bulk add. *Why: meal inspiration turns into a basket.*
- **English ⇄ Bangla UI** — client-side only; the API serves the same catalogue data in English and the client translates names and UI.


## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 20+ |
| Framework | Express |
| Language | TypeScript — strict |
| Database | MongoDB Atlas — native driver & aggregations |
| Auth | JWT via `jose` with remote JWKS, role middlewares |
| Payments | Stripe Checkout + raw webhooks; SSLCommerz adapter |
| AI | Google Gemini (`@google/genai`) with fallback key chain |
| Hosting | Vercel — serverless + cron sweep |

**npm packages used:** runtime `express`, `cors`, `dotenv`, `mongodb`, `jose`, `zod`, `@google/genai`; dev `typescript`, `tsx`, `nodemon`, `@types/express`, `@types/cors`, `@types/node`.

## Endpoints

### Public

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Deployment health check |
| `GET` | `/api/products` | Search / filter / sort / paginate + facets |
| `GET` | `/api/products/featured` | Featured rail |
| `GET` | `/api/products/offers` | Active discounts |
| `GET` | `/api/products/:slugOrId` | Product detail + store |
| `GET` | `/api/products/:id/reviews` | Product reviews |
| `GET` | `/api/stores` · `/api/stores/:slugOrId` | Store directory / storefront |
| `GET` | `/api/categories` | Categories + counts |
| `GET` | `/api/delivery-slots` | Available slots per store |

### Customer

| Method | Path | Description |
|---|---|---|
| `GET/POST/PATCH/DELETE` | `/api/cart…` | Server-side cart, validate, coupon validate |
| `POST/GET` | `/api/orders` | Place / list orders (COD or gateway) |
| `GET` | `/api/orders/:id` | Order detail |
| `POST` | `/api/orders/:id/cancel` · `/reorder` | Cancel before dispatch / rebuild order |
| `GET` | `/api/customer/buy-again` | Usual quantities from history |
| `GET/POST` | `/api/lists…` | Saved bazar lists |
| `GET/POST/PATCH/DELETE` | `/api/wishlist…` | Wishlist |
| `POST` | `/api/reviews` · `/api/payments/initiate` · `/api/ai/chat` | Review, payment, assistant |
| `GET/PATCH` | `/api/profile` | Profile |

### Manager & Admin

| Method | Path | Role | Description |
|---|---|---|---|
| `GET` | `/api/manager/overview` | Manager | 8 store stats |
| `GET/PATCH` | `/api/manager/store` | Manager | Own store settings |
| `GET/POST/PATCH/DELETE` | `/api/manager/products` | Manager | Own-store product CRUD |
| `GET` | `/api/manager/orders` · `PATCH …/:id/status` | Manager | Order pipeline |
| `GET` | `/api/admin/overview` | Admin | Platform stats |
| `GET/PATCH` | `/api/admin/managers…` | Admin | Manager activation / store assignment |
| `GET/PATCH` | `/api/admin/transactions` · `/orders` | Admin | Transactions & orders |
| `GET/POST/PATCH/DELETE` | `/api/admin/stores…` · `coupons…` · `categories…` | Admin | Platform CRUD |
| `POST` | `/api/payments/webhook/stripe` | Signature | Authoritative paid marker |

## Getting Started

```bash
npm install
cp .env.example .env   # fill MONGODB_URI, CLIENT_URL, gateway/AI keys
npm run seed           # categories, stores, 138 products, coupons, indexes
npm run dev            # http://localhost:5050
```

The Postman collection and troubleshooting notes live in [`postman/`](postman/README.md). Secrets (`MONGODB_URI`, Stripe/SSLCommerz keys, Gemini keys, `CRON_SECRET`) are configured only through environment variables.

---

## Authentication & Security

Better Auth mints JWTs verified server-side with `jose` against the client's JWKS endpoint (`${CLIENT_URL}/api/auth/jwks`). Admin-only actions check the `admin` role; manager routes derive the store from the DB user row so cross-store access returns 404. Suspended accounts receive 403 on the next request. Stripe webhooks are signature-verified against the raw body and idempotent; SSLCommerz callbacks validate `val_id` and amount. Cron routes require a secret bearer token.
