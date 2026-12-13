# VYRA

Performance marketing and traffic arbitrage operating system: offers, campaigns, tracking and attribution, a double-entry financial ledger, analytics, a manager Work Panel and a Telegram manager bot, on one backend.

## Documentation
- [Architecture](docs/architecture.md) and [ADRs](docs/adr/README.md)
- [Database schema](apps/api/prisma/schema.prisma) + [invariant migration](apps/api/prisma/migrations)
- [API specification](docs/api.md)
- [Permission matrix](docs/permissions.md) (generated)
- [Roadmap and open decisions](docs/roadmap.md)

## Local development

Requirements: **Node.js 22+**, **pnpm 10** (`corepack enable` installs it), and **Docker** (for PostgreSQL 16, Redis 7 and MinIO). Without Docker, a local PostgreSQL 16 and Redis 7 on the default ports work too.

```bash
# 1. Infrastructure
docker compose up -d

# 2. Dependencies, apps/api/.env with generated secrets, shared package, Prisma client
pnpm bootstrap

# 3. (optional) first administrator: edit apps/api/.env
#    SEED_ADMIN_EMAIL=you@example.com
#    SEED_ADMIN_PASSWORD=at-least-12-characters

# 4. Database schema and reference data
pnpm db:migrate
pnpm db:seed

# 5. Run (three terminals)
pnpm dev:api     # http://localhost:4000/api/v1/health, API docs at http://localhost:4000/api/docs
pnpm dev:worker  # background jobs: click ingestion, postback processing, nightly checks
pnpm dev:web     # http://localhost:5173/design (design-system reference)
```

In development, emails (verification, password reset) are not sent; their links are printed in the `dev:api` terminal.

Tests: `pnpm test` (needs PostgreSQL and Redis from `docker compose up -d`; the API tests create and migrate their own `vyra_test` database on first run).

End-to-end test of the buyer journey (needs the three dev processes running):

```bash
pnpm exec playwright install chromium   # once
DATABASE_URL=postgresql://vyra:vyra@localhost:5432/vyra pnpm test:e2e
```

### What runs today
See [docs/roadmap.md](docs/roadmap.md) for phase status. Open http://localhost:5173 for the public site; register, and the user app (`/app`) is fully usable: offers, campaigns, creatives, tracking, reports, finance, notifications and support. Staff steps (approving campaigns, confirming deposits) are done through the API at `/api/docs` until the Work Panel (`/work`) arrives in Phase 8.

## Layout
- `apps/api` — NestJS modular monolith (API, tracking endpoints, Telegram webhook, workers)
- `apps/web` — React SPA: public site, `/app`, `/work`, `/admin`
- `packages/shared` — permissions, campaign state machine, money utilities, shared Zod schemas
