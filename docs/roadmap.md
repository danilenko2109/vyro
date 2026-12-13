# VYRA — Implementation roadmap

Each phase ends with: the monorepo builds, tests pass, migrations apply on a clean database, and a phase report (what was implemented, files, DB changes, endpoints, tests, known issues, remaining tasks). Status is updated in this file.

| # | Phase | Scope | Exit criteria | Status |
|---|---|---|---|---|
| 1 | Discovery & architecture | architecture, ADRs, Prisma schema + invariant migration, API spec, permission matrix, roadmap, monorepo skeleton | schema migrates on Postgres 16; shared package tests pass | **Done** |
| 2 | Design system | tokens (spec palette), Inter + tabular numerals, layout shells (public, app, work, admin), sidebar/nav, DataTable (sort/filter/paginate/keyboard), form controls with RHF+Zod, buttons, status badges, dialogs/confirm, toasts, skeletons, empty/error states | component gallery route renders every component; a11y checks (axe) pass; no hardcoded colors outside tokens | **Done** |
| 3 | Auth & core backend | NestJS app, config validation, Prisma service, request context, error/success envelopes, idempotency, rate limiting, auth (register, verify, login, refresh rotation, logout, reset, sessions, TOTP MFA, step-up), orgs/memberships/teams, RBAC guard + scope policies, audit log, seed of permissions & roles, OpenAPI | auth & permission test scenarios from spec §22 pass against a real Postgres | **Done** |
| 4 | Marketing operations | advertisers, networks, offers (catalog, filters, favorites, compare, access requests), creatives (upload to S3-compatible storage, review), traffic sources, campaign wizard API, state machine, approvals, comments, history | campaign lifecycle tests (draft → completed/cancelled) pass | **Done** |
| 5 | Financial engine | wallets, ledger posting service with locking, reservations/spend/release, deposits (manual bank transfer + provider adapter interface), withdrawals with four-eyes, adjustments, refunds, settlements, reconciliation jobs, nightly invariant check | finance tests incl. concurrent reservation race and duplicate request protection pass; DB triggers reject unbalanced/mutated ledger rows || Done (nightly invariant job moves to Phase 6 with the worker) |
| 6 | Tracking engine | tracking links, `/t/:token` redirect with Redis cache + queue, click worker, generic S2S postback + CSV import adapters, conversion review workflow, attribution (last/first click, window), dedupe, funnel config, fraud detectors + review queue, daily aggregation | tracking tests incl. duplicate postback, reversal, attribution window; redirect p99 measured || Done, except: CSV import → Phase 10; first-click model and funnel-stage config → Phase 8 (admin); risk review queue UI/API → Phase 8; redirect p99 load test → Phase 11 |
| 7 | User application | dashboard, offers, campaign wizard (9 steps) + workspace (8 tabs), tracking, analytics, finance, notifications, support, profile, settings | Playwright journeys: register → deposit (manual) → create campaign → approval → click → conversion → withdrawal | Done. Gaps: campaign workspace has 5 of 8 tabs (creatives, spend and per-campaign conversions live on their own pages); legal texts are drafts awaiting counsel |
| 8 | Work Panel (/work) | manager dashboard, CRM, campaign review queue, offer admin, finance ops, support inbox, team, tasks; Admin (/admin) control center | Playwright: manager approval flow; scope tests in UI and API | |
| 9 | Telegram bot | linking, menus, campaigns, offers, users, finance with confirmations + second approver, support, notifications, deep links | bot handler tests with a fake Telegram transport; live test requires bot token | |
| 10 | Analytics & integrations | reports + CSV/XLSX/PDF exports, integration framework UI & health, affiliate network adapters, ad-platform spend adapters, payment adapter(s) | adapters pass contract tests; real connections only where credentials are provided | |
| 11 | Testing & hardening | full test pass, security review, RLS defence-in-depth, load test of tracking, backup/restore drill | all acceptance criteria (§25) checked | |
| 12 | Deployment | Dockerfiles, compose for prod, CI/CD (GitHub Actions), monitoring, error reporting, backups, domain/SSL, webhook setup, runbooks | staging deployed | |

## Business decisions and external dependencies (need the owner)

| Item | Needed for | Default until decided |
|---|---|---|
| ~~GitHub repository~~ | all phases | resolved: danilenko2109/vyro |
| Who are the tenants: one operating company (single org) or SaaS for many arbitrage teams? | onboarding, billing | assumed: a tenant is an operator company; buyers register into it via its link (`organizationSlug`, default org otherwise) |
| Payment providers for deposits/withdrawals (e.g. card acquirer, crypto processor, bank transfer) | Phase 5/10 | manual bank-transfer flow with finance confirmation + four-eyes |
| Affiliate networks to integrate first (and API credentials) | Phase 10 | generic S2S postback + CSV import |
| Ad platforms for spend import (Meta/Google/TikTok app credentials) | Phase 10 | manual spend entry by staff |
| Telegram bot token (@BotFather) and bot username | Phase 9 | bot module built and tested with a fake transport |
| Email provider (SMTP/API) | Phase 3 | emails logged to console in development only |
| Object storage (S3-compatible) | Phase 4 | MinIO in docker-compose for development |
| Hosting target, domain, SSL | Phase 12 | docker-compose deployable to any VPS |
| Withdrawal four-eyes threshold, fees, hold periods, minimum withdrawal | Phase 5 | configurable settings with conservative defaults (four-eyes for all adjustments, withdrawals ≥ 1,000 USD) |
| The original five funnel stages | Phase 6 | admin-configurable, shipped as `stage_1…stage_5` |
| Legal: privacy policy, terms, cookie policy texts; operating company details | Phase 7 | drafts published at /legal/*, clearly marked, written from actual platform behaviour |
