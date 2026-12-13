# VYRA — Architecture

Status: Phase 1 baseline (2026-12-13). This document is the source of truth for how VYRA is put together. Decisions with trade-offs are recorded as ADRs in `docs/adr/`.

## 1. Discovery (Phase 1, step 1)

There was no existing repository, codebase, database or configuration for VYRA when work started. Everything below is greenfield, so there is no prior functionality to preserve or migrate.

## 2. System overview

VYRA is a **modular monolith** (ADR-001): one NestJS backend process exposes the versioned REST API, the tracking endpoints and the Telegram webhook, and the same codebase runs as a separate **worker** process for queues. All UIs and the Telegram bot go through the same service layer, so validation, permissions and audit logging exist exactly once.

```
                ┌────────────────────────────── Clients ──────────────────────────────┐
                │  Public site + User app + Work Panel (/work) + Admin (/admin)       │
                │  one React SPA, route-level code splitting (ADR-003)                │
                │  Telegram (managers) ── Bot API webhook                              │
                └───────────────┬───────────────────────────────┬──────────────────────┘
                                │ HTTPS /api/v1 (JSON)          │ /t/:token (redirect) /postback
                ┌───────────────▼───────────────────────────────▼──────────────────────┐
                │ apps/api  (NestJS modular monolith)                                   │
                │  HTTP layer: guards (auth, tenant, permission), validation, request  │
                │  id, idempotency, rate limit, error envelope                          │
                │  Domain modules: identity · org · rbac · offers · campaigns ·         │
                │  tracking · finance(ledger) · analytics · support · notifications ·   │
                │  integrations · fraud · audit · telegram                               │
                │  Persistence: Prisma → PostgreSQL (source of truth)                   │
                └───────┬───────────────────────┬───────────────────────┬──────────────┘
                        │                       │                       │
                 PostgreSQL 16            Redis 7 (cache, rate     Object storage (S3-
                 (OLTP + ledger +         limits, BullMQ queues,   compatible) for creatives
                 aggregates)              locks, link cache)       and attachments
                        ▲
                ┌───────┴──────────────────────────────────────────────────────────────┐
                │ apps/api worker entrypoint (same code, `main.worker.ts`)              │
                │  click ingestion batches · conversion processing · aggregation ·     │
                │  network sync · notifications delivery · reconciliation · webhooks    │
                └──────────────────────────────────────────────────────────────────────┘
```

### Repository layout

```
apps/
  api/            NestJS API + worker + Telegram bot module
    prisma/       schema.prisma, migrations, seed
    src/modules/  one folder per domain module
  web/            React + Vite SPA (public, /app, /work, /admin)
packages/
  shared/         Zod schemas, permission codes, enums, money utilities shared by api and web
docs/             architecture, schema notes, API spec, permission matrix, roadmap, ADRs
```

## 3. Module breakdown

Each backend module owns its tables. Other modules call its exported service, never its tables directly (enforced by convention and code review; the folder boundary makes it visible).

| Module | Owns | Responsibilities | Depends on |
|---|---|---|---|
| `identity` | User, UserSession, UserVerification, MfaFactor | registration, login, argon2id hashing, JWT access + rotating refresh tokens, email verification, password reset, TOTP MFA, session revocation, login rate limiting | audit, notifications |
| `org` | Organization, Workspace, Team, Membership, ManagerAssignment | tenants, workspaces, teams, membership, manager↔customer assignment | rbac, audit |
| `rbac` | Role, Permission, RolePermission, MembershipRole | permission bundles, scope resolution (`own` / `assigned` / `team` / `org` / `platform`), `@RequirePermission` guard, policy helpers for resource checks | — |
| `audit` | AuditLog | append-only audit trail for every mutating and sensitive action; actor, IP, request id, before/after diff | — |
| `offers` | Advertiser, AffiliateNetwork, Offer, OfferCategory, OfferGeo, OfferRestriction, Creative, OfferAccessRequest, OfferFavorite, TrafficSource | offer catalog, access requests, creatives, configurable traffic sources | org, rbac, audit, storage |
| `campaigns` | Campaign, CampaignBudget, CampaignTargeting, CampaignCreative, CampaignApproval, CampaignStatusHistory, CampaignComment | 9-step wizard backend, state machine with server-validated transitions, approvals with reasons | offers, finance, tracking, audit, notifications |
| `finance` | Wallet, LedgerAccount, LedgerTransaction, LedgerEntry, Deposit, Withdrawal, Settlement, Refund, FinancialAdjustment, Reconciliation, ReconciliationItem, ApprovalRequest | double-entry immutable ledger, wallets as views over ledger accounts, reservations, deposits, withdrawals, four-eyes approvals, reconciliation | payments adapters, audit, notifications |
| `tracking` | TrackingLink, Click, Conversion, ConversionEvent, Attribution, Postback, TrackingEvent, FunnelStage | link generation, click redirect, S2S postbacks, conversion review workflow, attribution (last/first click, window), dedupe via idempotency keys, configurable 5-stage funnel | campaigns, finance, fraud |
| `fraud` | RiskSignal, RiskCase | signal detectors (duplicate clicks, click velocity, CR anomalies, repeated identifiers, GEO anomalies, spend spikes, reconciliation gaps), review queue with evidence and decisions | tracking, finance |
| `analytics` | DailyStat (pre-aggregated), ReportExport | metric definitions, rollups, report queries, CSV/XLSX/PDF exports with permission checks | tracking, finance, campaigns |
| `support` | SupportTicket, SupportMessage, Attachment | ticket inbox, assignment, statuses, internal notes, SLA timers | notifications, storage |
| `operations` | Task, InternalNote, Tag | manager task queue, reminders, CRM notes and tags | org |
| `notifications` | Notification, NotificationPreference, NotificationDelivery | central dispatch to in-app, Telegram, email, webhook; preferences, retries, read state | telegram, email adapter |
| `integrations` | Integration, IntegrationCredential (encrypted), WebhookEndpoint, WebhookEvent, IntegrationLog, NetworkSync | adapter registry (affiliate networks, ad platforms, payment providers), credential vault (AES-256-GCM envelope), health monitoring, retries | — |
| `telegram` | TelegramAccount, TelegramLinkToken, TelegramConversation, PendingConfirmation | account linking with one-time tokens, Telegraf webhook, menus, multi-step conversations, confirmations and second-approver flow, calling the same services as HTTP | every operational module |
| `settings` | PlatformSetting, Currency, Country, OfferCategory (shared) | configurable reference data and limits | — |

### Cross-cutting infrastructure (`apps/api/src/common`)

- **Request context**: `AsyncLocalStorage` carries request id, actor, active organization and IP into services, audit and logs.
- **Error envelope**: `{ error: { code, message, details?, requestId } }`, stable machine codes (`CAMPAIGN_INVALID_TRANSITION`, `INSUFFICIENT_FUNDS`, …).
- **Success envelope**: `{ data, meta? }`, cursor pagination `meta: { nextCursor, limit }`.
- **Idempotency**: `Idempotency-Key` header on all money-moving and create endpoints; stored in `IdempotencyKey` with request hash and the stored response.
- **Validation**: Zod schemas from `packages/shared`, the same schemas power the React forms.
- **Logging**: pino structured JSON with request id; Sentry-compatible error reporting adapter (DSN optional).
- **Metrics**: Prometheus `/metrics` (request latency, error rate, queue depth, tracking latency, webhook delivery).

## 4. Key designs

### 4.1 Tenancy and authorization (ADR-002)

- `Organization` is the tenant. Every tenant-owned row carries `organizationId` and every query goes through a repository helper that injects it from the request context. Postgres row-level security is planned as defence in depth in Phase 11.
- A `User` is a global identity; `Membership` binds a user to an organization. Roles attach to memberships, so the same person can be a buyer in one org and a manager in another.
- A **role is a bundle of `(permission, scope)` grants**. Scopes: `own` (resources owned by the actor), `assigned` (customers assigned to the actor via `ManagerAssignment`), `team` (members of the actor's teams and their customers), `org` (whole organization), `platform` (cross-tenant, Super Admin only).
- Authorization is two-step: the guard checks the actor holds the permission at any scope; the service resolves the target resource and calls `policy.assert(actor, permission, resource)` which checks the scope against ownership/assignment/team. A Manager with `users.read@assigned` cannot read an unassigned customer.
- Sensitive actions (finance approvals, adjustments, role changes, credential changes) also require recent re-authentication (MFA step-up when enabled) and, above a configurable threshold, a second approver (`ApprovalRequest`, four-eyes).

### 4.2 Financial engine (ADR-004)

- Money is `BigInt` in minor units plus an ISO-4217 `currency` on every row. No floats anywhere; `packages/shared/money` provides arithmetic and formatting.
- **Double-entry ledger**: `LedgerTransaction` groups ≥2 `LedgerEntry` rows; for each currency `Σ debits = Σ credits`, enforced by a deferred constraint trigger in Postgres, not only in code.
- **Immutability**: a trigger rejects `UPDATE`/`DELETE` on `ledger_entries` and posted `ledger_transactions`. Reversals are new compensating transactions linked by `reversesId`.
- **Accounts**: each wallet has typed ledger accounts per currency: `AVAILABLE`, `RESERVED`, `PENDING_EARNINGS`, `APPROVED_EARNINGS`, `WITHDRAWAL_HOLD`. Platform-side accounts: `PLATFORM_CASH` (clearing for deposits/withdrawals per provider), `ADVERTISING_SPEND`, `NETWORK_RECEIVABLE`, `FEES_REVENUE`, `ADJUSTMENTS`. Wallet "balances" are the cached `balance` of these accounts, updated in the same DB transaction as the entries, and verifiable by recomputing from entries (nightly invariant job).
- **Concurrency**: postings lock the affected account rows with `SELECT … FOR UPDATE` in a deterministic order (by id) to avoid deadlocks; a `CHECK (balance >= 0)` on user-side accounts makes double reservation impossible even under races.
- Flows (all atomic, idempotent):
  - Deposit completed (only on verified provider webhook): Dr `PLATFORM_CASH` / Cr user `AVAILABLE`.
  - Campaign reservation on activation: Dr user `AVAILABLE` / Cr user `RESERVED`.
  - Spend recognition (from ad-platform cost import or manual cost entry): Dr user `RESERVED` / Cr `ADVERTISING_SPEND`.
  - Budget release on completion/cancel: Dr `RESERVED` / Cr `AVAILABLE`.
  - Conversion pending: Dr `NETWORK_RECEIVABLE` / Cr user `PENDING_EARNINGS`; approved: Dr `PENDING_EARNINGS` / Cr `APPROVED_EARNINGS`; rejected/reversed: compensating entries.
  - Settlement (earnings become withdrawable): Dr `APPROVED_EARNINGS` / Cr `AVAILABLE`.
  - Withdrawal requested: Dr `AVAILABLE` / Cr `WITHDRAWAL_HOLD`; paid: Dr `WITHDRAWAL_HOLD` / Cr `PLATFORM_CASH`; rejected: reverse the hold.
- **Reconciliation** compares ledger against provider records, network settlement reports, conversion payouts and spend imports, creating `ReconciliationItem` discrepancies for manual review.

### 4.3 Tracking and attribution (ADR-005)

- Tracking links use an opaque random token (`/t/{token}`), never database ids. Token → campaign config is cached in Redis (invalidated on campaign change).
- Click path (target p99 < 30 ms in-process): look up token in Redis, validate campaign `ACTIVE`, generate a ULID click id, push the click to a Redis stream / BullMQ, `302` to the destination with macros (`{click_id}`, `{sub1..5}`) substituted. Inactive or unknown links go to a neutral fallback page, never to the advertiser.
- A worker batches clicks into the partitioned `clicks` table (monthly range partitions planned in Phase 6) and updates aggregates. No reporting queries run on the redirect path.
- Postbacks `/postback/{integrationKey}?click_id=…&event=…&payout=…&txid=…`: signature or shared-secret verification per network, idempotency on `(networkId, externalId)`, stored raw in `Postback`, then processed asynchronously into `Conversion` with status `PENDING`. Nothing is payable until approved by the review workflow or the network's own status update.
- Attribution: last click (default) or first click within a configurable window per offer/campaign; result stored in `Attribution` for explainability.
- Funnel: `FunnelStage` rows (exactly five per organization, admin-configurable names, identifiers, event mapping, ordering). No original business rules are assumed; the defaults ship as `stage_1 … stage_5` until configured.

### 4.4 Campaign state machine

```
DRAFT ─submit→ PENDING_REVIEW ─approve→ APPROVED ─(start in future)→ SCHEDULED ─start→ ACTIVE
                     │ reject→ REJECTED ─edit→ DRAFT          APPROVED ─activate→ ACTIVE
                     └ request changes→ DRAFT
ACTIVE ⇄ PAUSED     ACTIVE|PAUSED ─complete→ COMPLETED
any pre-COMPLETED ─cancel→ CANCELLED      ACTIVE|PAUSED|SCHEDULED ─suspend(staff)→ SUSPENDED ─reinstate→ PAUSED
```

Transitions are a single table in `packages/shared` (`campaignTransitions`) with the required permission and whether a reason is mandatory; the backend is the only enforcer. Every transition writes `CampaignStatusHistory` and an audit entry. Activation reserves budget in the same DB transaction.

### 4.5 Telegram bot (ADR-006)

- Runs as a module in the API (webhook `POST /api/v1/telegram/webhook/{secret}` with `X-Telegram-Bot-Api-Secret-Token` verification). It calls the same services with an actor built from the linked membership, so permissions and audit are identical.
- Linking: the manager presses "Connect Telegram" in the Work Panel, gets a single-use token (hashed at rest, 10-minute TTL) as a `t.me/<bot>?start=<token>` deep link; the bot binds the numeric Telegram user id. Usernames are never trusted. Bot sessions expire and are revoked when access is revoked.
- Sensitive actions show a confirmation screen; high-risk finance actions create an `ApprovalRequest` that a second authorized person must confirm (web or Telegram).

### 4.6 Integrations (ADR-007)

Adapter interfaces: `AffiliateNetworkAdapter` (fetch offers, fetch conversions, verify postback), `AdPlatformAdapter` (fetch spend), `PaymentProviderAdapter` (create deposit, verify webhook, payout, refund). Credentials are encrypted with AES-256-GCM using a key from the environment (KMS in production). An adapter whose credentials are not configured shows status `NOT_CONFIGURED`; nothing is marketed or displayed as working until a real connection test passes. A built-in **Generic S2S postback** adapter and **CSV import** adapter work without third-party credentials.

## 5. Non-functional

- Security headers via helmet, strict CORS allow-list, cookies `HttpOnly; Secure; SameSite=Lax` for the refresh token, access token in memory, CSRF double-submit for cookie-authenticated refresh.
- Rate limits (Redis): login 5/min/IP+email, API 600/min/user, tracking separate.
- Uploads: MIME sniffing + size limits + ClamAV hook (adapter; marked as requiring infrastructure).
- Observability: request latency, error rate, queue depth, DB slow queries, tracking latency, webhook delivery health.
- Data protection: IPs stored truncated/hashed for analytics after 30 days (configurable retention), data deletion requests workflow, cookie consent on public site.

## 6. What VYRA will not do

Per spec 16.5: no cloaking, no traffic source concealment, no fake conversions, no attribution manipulation, no bypassing advertiser restrictions. Fraud controls are transparent, explainable and auditable.
