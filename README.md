# Dropshipping Seller Discovery Platform

Monorepo (pnpm + Turborepo): Fastify API, Next.js App Router UI, PostgreSQL + Prisma, BullMQ + Redis, Playwright scrapers with proxy rotation.

## Prerequisites

- Node.js 20+
- PostgreSQL 15+
- Redis 7+
- `npx pnpm@9` (or a global pnpm 9 install)

## Setup

```bash
cd c:\ext
npx pnpm@9 install
copy .env.example .env
# Edit .env: DATABASE_URL, REDIS_URL, NEXT_PUBLIC_API_URL, INTERNAL_API_KEY
```

Generate Prisma client and run migrations:

```bash
npx pnpm@9 run db:generate
npx pnpm@9 --filter @repo/db exec prisma migrate dev --name init
npx pnpm@9 run db:seed
```

Build shared packages and apps:

```bash
npx pnpm@9 run build
```

Run unit tests (Vitest):

```bash
npx pnpm@9 test
```

## Development

**Environment:** Put a single `.env` in the **repo root** (`c:\ext\.env`). API, worker, and Next.js load it automatically (no manual `export` in PowerShell).

**One terminal — API + worker + web** (recommended):

```bash
npx pnpm@9 dev:stack
```

- API: `http://localhost:3001`
- Web: `http://localhost:3000`
- Worker: BullMQ consumers (needs Redis)

**Or three terminals:**

```bash
npx pnpm@9 --filter api dev
npx pnpm@9 --filter api worker
npx pnpm@9 --filter web dev
```

**Or** Turbo dev only (packages that define `dev`; use `dev:stack` for the full app):

```bash
npx pnpm@9 dev
```

Production worker after build: `node apps/api/dist/worker.js` (set `NODE_ENV=production` and load `.env`).

## Add seller (UI + API)

- **POST `/sellers`** — JSON `{ "profileUrl": "https://www.ebay.com/usr/...", "name": "optional" }`  
  Saves the seller and enqueues **`onboard-seller`**: fetch listings, **top 10 by sales**, create products, enqueue **match-product** per item.

Matching rules (see `packages/config` / `MatchingService`):

- Each marketplace listing must score above **`minSourceListingScore`** vs the source product title.
- If **both** Amazon and eBay candidates pass, their titles must be similar enough (**`minCrossPlatformListingScore`**); otherwise **neither** is stored (avoids pairing two different SKUs).  
- Photo-level matching is not implemented yet; titles drive alignment.

## Internal scraper endpoints

Protected by header `X-Internal-API-Key: <INTERNAL_API_KEY>`:

- `POST /internal/sellers/discover` — body `{ "query": "search terms" }`
- `POST /internal/sellers/:id/products/sync` — scrape seller storefront listings

## Environment variables

See `.env.example` for `DATABASE_URL`, `REDIS_URL`, `PROXY_LIST`, `NEXT_PUBLIC_API_URL`, `INTERNAL_API_KEY`, and optional `SCRAPER_HEADLESS`.

## Compliance

Scraping third-party sites may violate their terms. Use conservative concurrency, respect robots policies where applicable, and consider official APIs for production Amazon/eBay data.
