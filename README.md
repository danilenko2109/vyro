# VYRA

Performance marketing and traffic arbitrage operating system: offers, campaigns, tracking and attribution, a double-entry financial ledger, analytics, a manager Work Panel and a Telegram manager bot, on one backend.

## Documentation
- [Architecture](docs/architecture.md) and [ADRs](docs/adr/README.md)
- [Database schema](apps/api/prisma/schema.prisma) + [invariant migration](apps/api/prisma/migrations)
- [API specification](docs/api.md)
- [Permission matrix](docs/permissions.md) (generated)
- [Roadmap and open decisions](docs/roadmap.md)

## Running locally (Windows, macOS, Linux)

You only need **Node.js 22+** and **pnpm**. No Docker, no PostgreSQL or Redis installation.

1. Install Node.js 22 or newer from https://nodejs.org (the LTS installer is fine).
2. Install pnpm once: `npm install -g pnpm`
3. In the project folder:

```bash
pnpm install
pnpm start
```

The first `pnpm start` prepares everything by itself: it creates `apps/api/.env` with new secrets and an administrator account, builds what the apps need, starts the built-in local database (Prisma's `prisma dev`, data is kept between runs), applies the database schema and loads reference data. Then it prints:

- the website and app: http://localhost:5173
- the API documentation: http://localhost:4000/api/docs
- the administrator email and password (also stored in `apps/api/.env`)

Emails such as sign-up confirmation are not sent in local mode; their links appear in the terminal in the `[api]` lines. Press **Ctrl+C** to stop everything.

**Tests:** `pnpm test`. The API tests start their own separate local database automatically.

**End-to-end test** of the buyer journey, while `pnpm start` is running in another terminal:

```bash
pnpm exec playwright install chromium   # once
pnpm test:e2e                            # uses the local database by default
```

### Production-style setup (optional)

For production, or to run with a regular PostgreSQL and Redis (for example via `docker compose up -d`), set `DATABASE_URL`, `DATABASE_POOL_MAX` (e.g. 20) and `REDIS_URL` in `apps/api/.env`, and run the worker as a separate process with `pnpm dev:worker` / `start:worker`. Without `REDIS_URL`, background jobs (click ingestion, postbacks, nightly checks, reminders) run inside the API process. To run the API tests against your own PostgreSQL/Redis, set `TEST_DATABASE_URL` and `TEST_REDIS_URL`.

### What runs today
See [docs/roadmap.md](docs/roadmap.md) for phase status. Open http://localhost:5173 for the public site; register, and the user app (`/app`) is fully usable: offers, campaigns, creatives, tracking, reports, finance, notifications and support. Staff steps (approving campaigns, confirming deposits) are done through the API at `/api/docs` until the Work Panel (`/work`) arrives in Phase 8.

## Layout
- `apps/api` — NestJS modular monolith (API, tracking endpoints, Telegram webhook, workers)
- `apps/web` — React SPA: public site, `/app`, `/work`, `/admin`
- `packages/shared` — permissions, campaign state machine, money utilities, shared Zod schemas
