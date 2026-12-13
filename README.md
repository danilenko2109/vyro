# VYRA

Performance marketing and traffic arbitrage operating system: offers, campaigns, tracking and attribution, a double-entry financial ledger, analytics, a manager Work Panel and a Telegram manager bot, on one backend.

## Documentation
- [Architecture](docs/architecture.md) and [ADRs](docs/adr/README.md)
- [Database schema](apps/api/prisma/schema.prisma) + [invariant migration](apps/api/prisma/migrations)
- [API specification](docs/api.md)
- [Permission matrix](docs/permissions.md) (generated)
- [Roadmap and open decisions](docs/roadmap.md)

## Local development
Requirements: Node 22+, pnpm 10, Docker (or local Postgres 16 + Redis 7).

```bash
docker compose up -d            # postgres, redis, minio
pnpm install
cp apps/api/.env.example apps/api/.env   # fill the three secrets
pnpm db:migrate
pnpm test
```

## Layout
- `apps/api` — NestJS modular monolith (API, tracking endpoints, Telegram webhook, workers)
- `apps/web` — React SPA: public site, `/app`, `/work`, `/admin`
- `packages/shared` — permissions, campaign state machine, money utilities, shared Zod schemas
