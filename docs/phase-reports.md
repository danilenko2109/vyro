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

## Phase 6 — Tracking engine (done, with items moved to later phases)
- **Tracking links:**
  - Created per campaign with a random, unguessable token and optional default sub-ids; revocable. At most 50 active links per campaign.
  - Scope rules: buyers manage their own links, staff see links within their scope.
  - URL: `{TRACKING_URL}/t/{token}`.
- **Redirect `/t/:token`:**
  - The link is resolved from Redis (60 s cache). A campaign status change or a link revocation drops the cache immediately, so a paused campaign stops redirecting at once.
  - Captures `sub1..sub5` and `utm_*`, a coarse device/OS/browser class, and country from a trusted CDN header when configured.
  - The IP is stored only as a salted HMAC.
  - Uniqueness is tracked per visitor and campaign per 24 h. Click velocity and bot user agents are flagged but never blocked.
  - The click is queued (BullMQ); if the queue is down it is written directly, so it is never lost.
  - The advertiser URL macros `{click_id} {sub1..5} {campaign_id} {offer_id}` are filled in. Nothing is hidden: the referrer and traffic source are not rewritten (spec §16.5).
- **Worker (`pnpm dev:worker` / `start:worker`):**
  - Click ingestion, idempotent on the click id, with daily aggregates updated in the same transaction.
  - Postback processing with retries.
  - Hourly expiry of stale approval requests.
  - Nightly ledger and reservation invariant check (03:00 UTC); a gap raises a HIGH risk signal.
- **Postbacks `/postback/:key` (GET or POST):**
  - Per-integration key, optional IP allowlist, optional HMAC-SHA256 signature (required once a secret is generated), rate limit.
  - The raw request is stored before processing, and duplicates are detected by an idempotency key.
  - Status mapping covers pending, approved, rejected and reversed/chargeback.
  - A postback that arrives before its click has been ingested is retried; on the last attempt it fails without paying anyone.
- **Conversions:**
  - Last-click attribution through the echoed click id, with a configurable window (default 720 h); the attribution explanation is stored.
  - Payout comes from the offer, with per-GEO overrides, RevShare and Hybrid.
  - Ledger flow: pending → `PENDING_EARNINGS`, approved → `APPROVED_EARNINGS`, rejected → reversal. Reversed claws back from approved earnings first, then from the available balance.
  - Risk signals: fast conversion, conversion from a suspicious click, currency mismatch, unattributed conversion, duplicate conversion, invalid postback. A score ≥ 60 is never auto-approved and is held for review.
  - Reviewers approve, reject or reverse with a reason. Owners cannot review their own conversions.
- **Integrations (generic S2S):**
  - Create, configure, disable, and rotate the secret (shown once, stored encrypted).
  - The postback URL template and log are visible.
  - Status stays `NOT_CONFIGURED` until a real postback has been processed.
- **Stats:** `GET /stats/daily` grouped by date, campaign, offer, country, device or traffic source. CR, EPC, profit and ROI are computed on the server. Spend recorded in Phase 5 now feeds the stats.
- **Files:** `apps/api/src/modules/tracking/*`, `apps/api/src/common/queue.service.ts`, `apps/api/src/worker.ts`.
- **DB changes:** none (Phase 1 schema).
- **Endpoints:**
  - Public: `/t/:token`, `/postback/:key`.
  - Under `/api/v1`: `campaigns/:id/tracking-links` (2), `tracking-links/:id/revoke`, `clicks`, `conversions` (5), `stats/daily`, `integrations` (5), `postbacks`.
- **Tests:** 10 new (75 API tests in total) against real Postgres, Redis and BullMQ workers. They cover:
  - redirect and click capture;
  - immediate stop on pause or revoke;
  - scope isolation;
  - flood and bot flags;
  - pending → approved with a duplicate postback;
  - unknown click not paid;
  - risky conversion held;
  - review flows, including a chargeback after settlement;
  - signature enforcement;
  - the queue race;
  - a clean nightly invariant run.

  Mutation-checked: removing the risk hold, or the cache invalidation, makes tests fail.
- **External dependencies:**
  - A tracking domain (`TRACKING_URL`) and a CDN that sets a country header (`GEO_COUNTRY_HEADER`). Without it, country is unknown; no GeoIP database is bundled.
  - The networks' postback setup (they need the URL and, optionally, the secret).
- **Moved / known issues:**
  - CSV conversion import → Phase 10.
  - First-click model and the five-stage funnel configuration → Phase 8 (admin).
  - Risk case review API and UI → Phase 8.
  - Redirect p99 load test → Phase 11.
  - Platform margin (network revenue minus buyer payout) is stored on each conversion and in stats, but booked in the ledger only when network settlements are imported (Phase 10).

## Phase 7 — User application and public site (done, with the gaps listed below)
- **Screens (`/app`, React):**
  - Sign-in with a 2FA step, registration, email confirmation, password reset.
  - Dashboard with a 30-day spend/revenue chart, offers catalog with filters and favourites, offer details with access requests.
  - Campaigns: offer and traffic source are chosen when the draft is created; the wizard then covers basics, targeting, schedule, creatives, tracking, budget and review, saving each step with optimistic version checks.
  - Campaign workspace: overview with lifecycle actions, tracking links, performance, history, comments.
  - Creatives, reports, conversions, finance (balances, ledger, deposits with bank instructions, withdrawals with step-up confirmation), settings (profile, password, 2FA, sessions, notification preferences).
  - Notifications: bell with unread count (polled every 30 s while the tab is visible), recent list, full page with filters.
  - Support: ticket list, new ticket, conversation, reply, mark as solved; replying reopens a solved ticket.
- **Backend added in part 2 (`apps/api/src/modules/engagement`):**
  - Notifications built from domain events: campaign status and review, low budget, deposits, withdrawals, conversion approval/rejection/reversal, offer access decisions, support replies. Each is stored with an in-app delivery record and honours per-type preferences.
  - Support tickets with scopes: customers see their own; managers see tickets of their assigned customers; support leads see the organisation. Internal notes are never returned to customers and customers cannot write them. First-response time is recorded, the first staff reply takes the ticket, assignment is audited and limited to people who can answer tickets.
- **Endpoints (new):** `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET|PUT /notifications/preferences`, `POST|GET /support/tickets`, `GET|PATCH /support/tickets/:id`, `POST /support/tickets/:id/messages`, `POST /support/tickets/:id/resolve`, `GET /support/agents`, `GET /reference`.
- **DB changes:** none (Phase 1 schema).
- **Tests:**
  - API: 10 new (85 in total), including scope isolation of tickets, hidden internal notes, assignment rules, preference opt-out, pagination and event-driven notifications. Mutation-checked: returning internal notes to customers fails a test.
  - Web: 15 unit tests (API client, auth refresh, money and stats helpers, UI accessibility).
  - End-to-end (`pnpm test:e2e`, Playwright against the running stack): register → confirm email → deposit with two finance approvals → creative → full wizard → staff approval → launch → tracking link → clicks → network postback → approved conversion visible → support ticket with staff reply and notification → withdrawal with step-up. Passes repeatedly against the dev database.
  - Manual check of every new screen at 1440 px and 390 px: no horizontal overflow, no console errors.
- **Known issues and remaining work:**
  - Campaign workspace has 5 tabs; creatives, spend and per-campaign conversions are on their own pages for now. A per-campaign spend/finance tab comes with Phase 10 spend import.
  - Notification links for staff point to `/work/...`, which is built in Phase 8.
  - Support attachments are not enabled: uploads need malware scanning (an external service decision).
  - Notifications by Telegram arrive with the bot (Phase 9); by email once an email provider is configured.

### Phase 7, part 3 — Public website
- **Pages:** home (`/`) with the spec hero, product overview, key capabilities, how it works, security and reliability, FAQ and a final call to action; `/features` (eight feature areas); `/how-it-works` (nine steps); `/networks`; `/legal/privacy`, `/legal/terms`, `/legal/cookies`.
- **Accuracy rules followed:**
  - Every claim on the site matches what the code does today (checked against the services: audit of sign-ins, four-eyes rules, budget release, postback verification).
  - `/networks` lists only the server-to-server postback integration, the only one built and tested.
  - Telegram operations is marked "In development".
  - No charts or numbers on the marketing pages, so nothing there is invented.
- **Legal pages** are drafts written from the actual behaviour (one strictly necessary cookie `vyra_rt`, hashed visitor IPs, no analytics or third-party cookies, so no consent banner is needed). They carry a visible "Draft pending legal review" notice; the operating company, contacts, retention periods, fees and liability terms are left for counsel and are marked in brackets.
- **Registration** links to the terms and privacy policy.
- **Tests:** 4 new web tests (19 in total), including an axe accessibility check of the home page (it caught a definition-list structure error, now fixed). The end-to-end journey still passes. All seven pages checked at 1440 px and 390 px: no overflow, no console errors.
- **Needs the owner:** company details and legal review of the three legal texts.
