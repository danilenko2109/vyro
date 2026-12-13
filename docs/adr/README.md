# Architecture Decision Records

Each record: context, decision, consequences. New decisions are appended; superseded ones are marked, never deleted.

## ADR-001 — Modular monolith on NestJS

**Context.** The spec lists ~15 domains but warns against premature microservices. Financial operations need cross-module atomic transactions (campaign activation + budget reservation).
**Decision.** One NestJS application, one PostgreSQL database, strict module folders. Two entrypoints from the same code: `main.ts` (HTTP + tracking + Telegram webhook) and `main.worker.ts` (BullMQ consumers).
**Consequences.** Atomic cross-module transactions are simple. Tracking and analytics are isolated behind queues and their own tables so they can be extracted later without touching callers.

## ADR-002 — Tenancy via Organization + Membership; scoped permission grants

**Context.** Managers must not see every customer just because they are managers; roles must be bundles, not hardcoded rules.
**Decision.** Users are global; `Membership(userId, organizationId)` carries roles. Roles hold `(permission, scope)` grants with scopes `own < assigned < team < org < platform`. Services assert scope on the concrete resource.
**Consequences.** Custom roles per organization are possible. Every tenant-owned table has `organization_id` and composite indexes that start with it.

## ADR-003 — One React SPA for public site, user app, Work Panel and Admin

**Context.** The spec names separate Web, Manager and Admin frontends sharing one design system and one API.
**Decision.** A single Vite app with route-level code splitting: `/` (public), `/app`, `/work`, `/admin`. Bundles for `/work` and `/admin` load only after auth and are never shipped to the public site's initial chunk.
**Consequences.** One design system, one API client, one build. If the public site later needs SSR/SEO beyond prerendering, it can move to its own app without affecting the others.

## ADR-004 — Integer minor units and a Postgres-enforced double-entry ledger

**Decision.** `BigInt` minor units + `currency CHAR(3)`; balance invariants and immutability enforced by database triggers and CHECK constraints, not only by application code; cached account balances updated in the same transaction with row locks.
**Consequences.** Every money change is traceable to a balanced transaction; reversal is always a compensating transaction.

## ADR-005 — Asynchronous click ingestion

**Decision.** The redirect endpoint does a cached lookup and enqueues; a worker persists clicks in batches. Conversions are processed asynchronously from stored raw postbacks.
**Consequences.** Click data appears in reports with seconds of delay; the redirect path stays fast and is unaffected by reporting load. If Redis is unavailable, the endpoint falls back to a direct insert and logs a degradation event.

## ADR-006 — Telegram bot inside the API process (webhook mode)

**Decision.** Telegraf in webhook mode, mounted in the API, calling domain services with a membership-derived actor.
**Consequences.** Zero duplicated business logic; the bot cannot do anything the web cannot do for the same person.

## ADR-007 — Adapters with explicit NOT_CONFIGURED state

**Decision.** Third-party integrations are adapters behind interfaces; each reports `NOT_CONFIGURED`, `CONNECTED`, `DEGRADED` or `FAILED` from real connection tests. No simulated integration is presented as real. A `sandbox` adapter exists only for automated tests and is labelled as such in any UI that can see it.

## ADR-008 — Prisma 7 with the pg driver adapter; raw SQL migrations for invariants

**Decision.** Prisma schema is the model of record; migrations add triggers, CHECK constraints and partial indexes Prisma cannot express via raw SQL in the generated migration files.
