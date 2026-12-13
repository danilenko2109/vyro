# Phase reports

## Phase 1 — Discovery & architecture (done)
- **Implemented:** architecture, 8 ADRs, Prisma schema (≈60 tables), invariant migration (balanced double entry, immutable ledger & audit, non-negative wallet balances, money CHECKs), API spec, generated permission matrix, roadmap, monorepo skeleton.
- **Tests:** 12 unit tests in `packages/shared` (money, role bundles, campaign transitions).
- **Known issues:** the cached-balance trigger recomputes Σ entries per account at commit; fine for now, to be replaced with an incremental check plus nightly verification before high volume (Phase 5/11).

## Phase 2 — Design system (done)
- **Implemented:** semantic tokens from the spec palette, Inter Variable with tabular numerals, `AppShell` (sidebar, mobile drawer, top bar), `DataTable` (server sort, selection, keyboard row navigation, loading/empty/error, pagination), form controls with RHF + Zod (`Field` wires label/error/aria), buttons, `StatusBadge` for every domain status, `StatStrip` KPI row, `Panel`, `PageHeader`, `KeyValue`, dialogs incl. `ConfirmDialog` with mandatory reason, action menus, tabs, tooltip, toasts with request id, date-range presets, search and filter bar. Dev-only `/design` reference route (excluded from production bundles).
- **Files:** `apps/web/src/styles/index.css`, `apps/web/src/components/{ui,layout}/*`, `apps/web/src/routes/design/DesignSystemPage.tsx`.
- **Tests:** 8 component tests incl. axe accessibility check; desktop/mobile screenshots with no console errors.
- **Known issues:** charts are deferred to Phase 7 (built against real aggregated data).

## Phase 3 — Authentication & core backend (done)
- **Implemented:** NestJS 12 (native ESM) app; validated env config; request context with request ids; `{data, meta}` / `{error}` envelopes with stable codes; Zod validation; cursor pagination; idempotency interceptor (`Idempotency-Key`, replay, mismatch 409); Redis rate limiting; AES-256-GCM secrets; Prisma 7 with pg adapter; helmet, strict CORS, cookie parser; OpenAPI at `/api/docs` (non-production).
- **Auth:** register (into an organization by slug), email verification, login with timing-equalised failure, rate limits, refresh-token rotation in an HttpOnly SameSite=Strict cookie with reuse detection revoking the session family, CSRF header on refresh, logout, list/revoke sessions, password forgot/reset (no enumeration, revokes sessions), password change, TOTP MFA (setup/enable/disable/login challenge), step-up re-authentication for sensitive permissions.
- **Org & RBAC:** memberships, teams, manager assignments; roles as `(permission, scope)` bundles synced from `packages/shared`; global `AuthGuard` + `@RequirePermission`; `PolicyService` enforcing own/assigned/team/org/platform on concrete resources (out-of-scope → 404); platform scope only for platform staff; role changes with no-escalation, no self-change, Super Admin only for staff; CRM endpoints (list/search/filter, profile, update, suspend/reactivate with reason, assign manager, notes, roles); teams; roles/permissions; audit log query.
- **Audit:** append-only `audit_logs` (DB trigger blocks UPDATE/DELETE), secrets redacted, actor/IP/user agent/request id.
- **Seed:** permissions & roles, default organization, currencies, countries, 12 traffic sources, 5 unconfigured funnel stages, optional Super Admin from env. No demo business data.
- **Endpoints:** `/auth/*` (14), `/me`, `/users/*` (9), `/teams/*` (4), `/roles`, `/permissions`, `/audit-logs`, `/health`.
- **Tests:** 33 API integration tests against real Postgres + Redis (spec §22 authentication and permission scenarios), mutation-checked.
- **External dependencies:** SMTP (`SMTP_URL`) — without it emails are logged in development and reported `NOT_CONFIGURED` in production.
- **Known issues:** the guard performs 3 small DB queries per request (session, membership, grants); a short Redis cache with explicit invalidation is planned for Phase 11. Login while every membership is suspended succeeds but all API calls return `NO_MEMBERSHIP`; the UI will explain this state in Phase 7.

## Phase 4 — Marketing operations (done)
- **Implemented:** advertisers, affiliate networks, offer categories, configurable traffic sources; offers (create/edit with payout-model validation, GEO list with per-GEO payout override, restrictions, DRAFT→ACTIVE⇄PAUSED→ARCHIVED, catalog search/filter/sort/pagination, favorites, compare 2–4, access modes PUBLIC / REQUIRES_APPROVAL / PRIVATE with access requests decided by an in-scope reviewer); advertiser destination URL visible to staff only.
- **Creatives:** multipart upload, type detected from bytes (PNG/JPEG/GIF/WebP/MP4) with per-type size limits, SHA-256, dimensions; S3-compatible storage when configured, local disk in development only (refused in production without S3); preview via signed URL or authenticated stream; review by an in-scope reviewer, never your own.
- **Campaigns:** draft creation (offer access enforced), per-step PATCH with `If-Match` optimistic concurrency, final-review validation (required fields, offer GEO/device/traffic-source/age restrictions, restricted countries, creative approval, budget vs available balance), state machine from `packages/shared` with backend-only enforcement, reasons where required, approvals record, status history (actor, channel, reason, related ledger tx), internal vs customer-visible comments, staff edits limited to info/targeting/schedule/tracking after submission, no self-review.
- **Money:** activation/scheduling reserves the budget and completion/cancellation releases it, atomically with the status change, through the double-entry `LedgerService` (Phase 5 core pulled forward): balanced postings, idempotency keys, row locks in id order, DB-enforced non-negative balances.
- **Endpoints:** `/offers` (11), `/offer-access-requests` (4), `/advertisers` (3), `/networks` (3), `/offer-categories` (2), `/traffic-sources` (3), `/creatives` (5), `/campaigns` (9).
- **Tests:** 18 new (51 API tests total), including concurrent activation (5 parallel requests → one reservation), two campaigns racing for the same funds, idempotent replay and key reuse, scope checks, ledger immutability.
- **External dependencies:** S3-compatible object storage for production creatives; malware scanning hook not yet connected (needs ClamAV or a scanning service).
- **Known issues:** spend recognition (RESERVED → spend) arrives with spend imports in Phases 5/10; tracking links are generated in Phase 6; notifications for status changes are emitted as domain events and delivered from Phase 7/9.

## Phase 5 — Financial engine (done)
- **Implemented:**
  - Wallet view (available, reserved, pending/approved earnings, withdrawal hold, withdrawable, paid out) and a paginated ledger.
  - Financial summary: own wallet for buyers, the whole organization for finance staff.
  - Deposits by manual bank transfer. Payment details are an organization setting; until they are set, deposits answer `503 INTEGRATION_NOT_CONFIGURED`. A unique reference is generated per deposit. Confirmation is always four-eyes: finance person A records the bank reference, a different person B approves, and only then is the ledger credited, once.
  - Withdrawals:
    - Need a recent login (step-up), respect allowed methods and a minimum, and put funds on hold immediately.
    - Below the threshold (default 1,000 USD) one approval is enough; at or above it a second, different approver is needed.
    - Flow: processing → paid with a provider reference. Rejection or cancellation returns the hold through a ledger reversal.
    - The payout destination is stored encrypted and shown masked. Full status history is kept.
  - Manual adjustments (credit or debit) and deposit refunds: always four-eyes with `finance.adjust`, never on your own wallet. A refund can never exceed the deposit.
  - Spend recognition: moves money RESERVED → advertising spend, never beyond the reservation, idempotent, and emits a low-budget event.
  - Settlements: move approved earnings to the available balance, exactly once per period.
  - Generic approval queue (`/approvals`) shared by the web and, later, Telegram. Requests expire after 72 hours.
  - Reconciliation runs:
    - ledger integrity (cached balances vs entries, unbalanced transactions);
    - reservations vs campaign budgets;
    - bank or provider statement vs deposits and withdrawals.
    Discrepancies are stored as items that finance can resolve.
- **Files:** `apps/api/src/modules/finance/{finance,approvals,reconciliation}.service.ts`, `finance.controller.ts`, `apps/api/src/common/settings.service.ts`.
- **DB changes:** none (Phase 1 schema).
- **Endpoints:** `/wallets/*` (2), `/finance/ledger`, `/finance/summary`, `/deposits` (6 incl. confirm-manual, fail, refunds), `/withdrawals` (8), `/finance/adjustments`, `/campaigns/:id/spend`, `/finance/settlements` (2), `/approvals` (3), `/finance/reconciliations` (3), `/finance/settings/bank-instructions`.
- **Tests:** 14 new, 65 API tests in total, against real Postgres and Redis. They cover:
  - the deposit lifecycle, with idempotent retry and the four-eyes violation;
  - double approval that does not credit twice;
  - small and large withdrawal paths;
  - rejection and cancellation returning funds;
  - five concurrent withdrawals unable to overdraw;
  - step-up enforcement;
  - adjustments, including a debit larger than the balance being refused;
  - refunds over the limit;
  - spend beyond the reservation, with idempotent replay;
  - settlement exactly once;
  - reconciliation with a clean ledger and a statement mismatch;
  - ledger rows that cannot be changed in the DB.

  Mutation check: disabling the four-eyes check makes 3 tests fail.
- **External dependencies:**
  - A card, crypto or payment provider for automatic deposits and payouts. A provider adapter will be added when one is chosen; nothing pretends to be one today.
  - The organization's bank details, set by an administrator.
- **Business decisions:** the four-eyes threshold, minimum withdrawal and withdrawal methods are settings with conservative defaults. Withdrawal fees are not charged (`feeMinor` = 0) until fee rules are decided.
- **Known issues:** the nightly invariant check needs the job worker, so it ships with Phase 6. Until then the same checks run on demand as `ledger_integrity` reconciliation. Spend is entered manually until ad-platform imports exist (Phase 10).
