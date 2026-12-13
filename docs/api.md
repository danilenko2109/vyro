# VYRA — REST API specification (v1)

Base path: `/api/v1`. The machine-readable OpenAPI 3.1 document is generated from the NestJS controllers and served at `/api/docs` (JSON at `/api/docs-json`) from Phase 3 on; this file defines the contract those controllers implement.

## Conventions

| Topic | Rule |
|---|---|
| Auth | `Authorization: Bearer <access JWT>` (15 min). Refresh via `POST /auth/refresh` with the `vyra_rt` HttpOnly cookie (rotated on every use; reuse revokes the whole session family). |
| Tenant | `X-Organization-Id` header selects the active organization; the server verifies membership. Missing → the user's default membership. |
| Success | `200/201 { "data": …, "meta"?: { "nextCursor": "…", "limit": 50, "total"?: n } }` |
| Errors | `4xx/5xx { "error": { "code": "CAMPAIGN_INVALID_TRANSITION", "message": "…", "details"?: {…}, "requestId": "…" } }` |
| Request id | Every response carries `X-Request-Id` (echoed if the client sends one). |
| Pagination | Cursor-based: `?limit=50&cursor=…`. `limit` ≤ 200. |
| Filtering | Explicit query params per endpoint (`status`, `from`, `to`, `offerId`, `q` …). Unknown params → 400. |
| Sorting | `?sort=-createdAt,name` limited to documented fields. |
| Money | `{ "amountMinor": "123450", "currency": "USD" }`. Amounts are **strings** of integer minor units (JSON numbers lose precision past 2^53). |
| Dates | ISO-8601 UTC. Reports accept `timezone` (IANA) for day bucketing. |
| Idempotency | `Idempotency-Key` header **required** on every money-moving POST and on creates marked ⓘ below. Same key + same body → stored response replayed; same key + different body → `409 IDEMPOTENCY_KEY_REUSED`. |
| Concurrency | Mutable aggregates (campaigns, offers) carry `version`; send `If-Match: <version>` on PATCH, mismatch → `409 VERSION_CONFLICT`. |
| Rate limits | `429 RATE_LIMITED` with `Retry-After`. |
| Step-up | Sensitive actions (🔒) return `403 STEP_UP_REQUIRED` unless the session re-authenticated within 10 minutes (`POST /auth/step-up`). |
| Four-eyes | High-risk finance actions return `202 { data: { approvalRequestId } }` until a second authorized person approves via `/approvals/{id}/approve`. |

Common error codes: `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND` (also returned for resources outside the actor's scope, so existence is not leaked), `CONFLICT`, `VERSION_CONFLICT`, `INSUFFICIENT_FUNDS`, `CAMPAIGN_INVALID_TRANSITION`, `REASON_REQUIRED`, `OFFER_ACCESS_REQUIRED`, `OFFER_RESTRICTION_VIOLATION`, `INTEGRATION_NOT_CONFIGURED`, `STEP_UP_REQUIRED`, `RATE_LIMITED`.

## Endpoints

Permission column: the permission checked; scope is resolved against the resource (see `docs/permissions.md`).

### /auth
| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | /auth/register | public | email, password (≥12 chars, breached-password check planned), displayName; creates user + personal org membership as `user`; sends verification email |
| POST | /auth/verify-email | public | `{ token }` |
| POST | /auth/login | public | rate-limited; returns access token + sets refresh cookie; `{ mfaRequired: true, challengeId }` when MFA enabled |
| POST | /auth/mfa/verify | public (challenge) | TOTP code |
| POST | /auth/refresh | cookie | rotates refresh token |
| POST | /auth/logout | auth | revokes current session |
| POST | /auth/password/forgot | public | always 202 (no account enumeration) |
| POST | /auth/password/reset | public | `{ token, password }`; revokes all sessions |
| POST | /auth/step-up | auth | password or TOTP |
| GET | /auth/sessions | auth | own sessions |
| DELETE | /auth/sessions/:id | auth | revoke one; `DELETE /auth/sessions` revokes all others |
| POST | /auth/mfa/setup · /auth/mfa/enable · /auth/mfa/disable 🔒 | auth | TOTP enrolment |

### /me
| GET | /me | auth | profile, memberships, effective permissions per org (for UI gating only; server still checks) |
| PATCH | /me | auth | displayName, locale, timezone |
| GET/PUT | /me/notification-preferences | auth | |

### /organizations, /teams, /roles, /users
| GET | /organizations/current | org.read | |
| PATCH | /organizations/current 🔒 | org.manage | |
| GET | /users | users.read | CRM directory: `q, status, managerId, tag, teamId` |
| GET | /users/:membershipId | users.read | profile, status, manager, stats |
| PATCH | /users/:membershipId | users.update | |
| POST | /users/:membershipId/suspend · /reactivate 🔒 | users.suspend | reason required |
| POST | /users/:membershipId/verify | users.verify | |
| PUT | /users/:membershipId/manager | users.assign | `{ managerMembershipId }` |
| GET/POST | /users/:membershipId/notes | users.notes | |
| PUT | /users/:membershipId/tags | users.update | |
| GET | /users/:membershipId/activity | users.read | audit + campaign + finance + support timeline |
| POST | /users/invite ⓘ | team.manage | invite staff/customers with role |
| GET/POST | /teams · PATCH/DELETE /teams/:id | team.read / team.manage | |
| PUT/DELETE | /teams/:id/members/:membershipId | team.manage | |
| GET | /teams/:id/workload | team.read | open tickets, approvals, tasks per member |
| GET | /roles · /permissions | roles.read | |
| POST/PATCH/DELETE | /roles/:id 🔒 | roles.manage | custom roles only |
| PUT/DELETE | /users/:membershipId/roles/:roleId 🔒 | roles.manage | no escalation beyond own grants |

### /offers, /networks, /advertisers, /creatives
| GET | /offers | offers.read | `q, categoryId, country, payoutModel, networkId, minPayout, device, trafficSource, favorite, sort` |
| GET | /offers/:id | offers.read | includes restrictions, geos, creatives, actor's access status |
| POST | /offers ⓘ | offers.create | |
| PATCH | /offers/:id | offers.update | If-Match |
| POST | /offers/:id/archive · /activate · /pause | offers.update | |
| GET | /offers/compare?ids=a,b,c | offers.read | ≤4 |
| PUT/DELETE | /offers/:id/favorite | offers.read | |
| POST | /offers/:id/access-requests | offers.read | buyer applies |
| GET | /offer-access-requests | offers.access.review | |
| POST | /offer-access-requests/:id/approve · /reject | offers.access.review | reason on reject |
| GET/POST/PATCH | /advertisers, /networks | networks.read / networks.manage | |
| GET | /offer-categories, /traffic-sources | offers.read | |
| POST | /creatives (multipart) | campaigns.create or offers.update | type/size validation, sha256, scan hook |
| GET | /creatives/:id/preview | campaigns.read / offers.read | short-lived signed URL |
| POST | /creatives/:id/approve · /reject | creatives.review | |

### /campaigns
| GET | /campaigns | campaigns.read | `status, offerId, ownerId, trafficSourceId, q, from, to` |
| POST | /campaigns ⓘ | campaigns.create | creates DRAFT (wizard can save after any step) |
| GET | /campaigns/:id | campaigns.read | full configuration + budget + availableActions |
| PATCH | /campaigns/:id | campaigns.create (draft) / campaigns.update | If-Match; step payloads: info, trafficSource, targeting, schedule, creatives, tracking, pricing, budget |
| POST | /campaigns/:id/validate | campaigns.read | final-review checks without submitting |
| POST | /campaigns/:id/transitions | per transition | `{ action, reason? }` → `submit, approve, reject, request_changes, schedule, activate, pause, resume, complete, cancel, suspend, reinstate`; activation reserves budget atomically (Idempotency-Key required) |
| GET | /campaigns/:id/history | campaigns.read | status history + approvals |
| GET/POST | /campaigns/:id/comments | campaigns.read / campaigns.comment | |
| GET | /campaigns/:id/performance | analytics.read | metrics by day |
| GET | /campaigns/:id/finance | finance.read | reserved, spent, released, ledger tx |
| POST | /campaigns/:id/spend ⓘ | finance.adjust (staff) | manual cost entry until ad-platform import is connected |

### /tracking, /clicks, /conversions, /postback
| GET/POST | /campaigns/:id/tracking-links | tracking.read / tracking.manage | |
| DELETE | /tracking-links/:id | tracking.manage | revoke |
| GET | **/t/:token** (no /api/v1 prefix) | public | click redirect, `?sub1..sub5&utm_*` |
| GET/POST | **/postback/:integrationKey** (no prefix) | public, verified | S2S postback; `click_id, event, payout, currency, txid, status, sig` |
| GET | /clicks | tracking.read | `campaignId, from, to` |
| GET | /conversions | conversions.read | `status, campaignId, offerId, from, to` |
| GET | /conversions/:id | conversions.read | events + attribution explanation |
| POST | /conversions/:id/approve · /reject · /reverse 🔒 | conversions.review | reason on reject/reverse; posts ledger tx |
| POST | /conversions/import (CSV) 🔒 | conversions.import | dry-run mode returns diff first |
| GET | /postbacks | tracking.read | raw log incl. rejected/duplicate |
| GET/PUT | /funnel/stages | analytics.read / funnel.manage | exactly 5 stages |
| GET | /funnel/report | analytics.read | stage counts + drop-off |

### /finance, /wallets, /deposits, /withdrawals
| GET | /wallets/me · /wallets/:membershipId | finance.read | available, reserved, pending, approved, withdrawable, paid per currency |
| GET | /finance/ledger | finance.read | transactions + entries, filters |
| GET | /finance/ledger/:txId | finance.read | |
| GET | /finance/summary | finance.read | dashboard figures |
| POST | /deposits ⓘ | finance.deposit | returns provider instructions or `INTEGRATION_NOT_CONFIGURED` |
| GET | /deposits · /deposits/:id | finance.read | |
| POST | /deposits/:id/cancel | finance.deposit (own) | |
| POST | /deposits/:id/confirm-manual 🔒 | finance.approve (+second approver) | for bank transfers verified by finance |
| POST | /webhooks/payments/:provider (no prefix) | signature | the only path that completes a provider deposit |
| POST | /withdrawals ⓘ 🔒 | finance.withdraw | moves funds to WITHDRAWAL_HOLD |
| GET | /withdrawals · /withdrawals/:id | finance.read | |
| POST | /withdrawals/:id/cancel | finance.withdraw (own, before approval) | |
| POST | /withdrawals/:id/review · /approve · /reject 🔒 | finance.approve | four-eyes above threshold |
| POST | /withdrawals/:id/processing · /paid 🔒 | finance.payout | `providerReference` required for paid |
| POST | /finance/adjustments ⓘ 🔒 | finance.adjust | always four-eyes |
| POST | /deposits/:id/refunds ⓘ 🔒 | finance.adjust | |
| POST | /finance/settlements ⓘ 🔒 | finance.settle | approved earnings → available, by period |
| GET/POST | /finance/reconciliations | finance.reconcile | run + list |
| PATCH | /finance/reconciliations/:id/items/:itemId | finance.reconcile | resolve/accept |
| GET | /approvals · POST /approvals/:id/approve · /reject 🔒 | permission named on the request | |

### /analytics
| GET | /analytics/summary | analytics.read | dashboard KPIs: `from, to, timezone` |
| GET | /analytics/timeseries | analytics.read | `metrics=clicks,conversions,revenue,spend&groupBy=day` |
| GET | /analytics/breakdown | analytics.read | `dimension=campaign|offer|network|country|trafficSource|buyer|manager|device|conversionStatus` |
| POST | /analytics/exports ⓘ | analytics.export | `{ report, format: csv|xlsx|pdf, params }` → async job |
| GET | /analytics/exports/:id | analytics.export | status + signed download URL |

Metric definitions (all server-side): CTR = clicks / impressions; CR = conversions / clicks; CPC = spend / clicks; CPM = spend / impressions × 1000; CPA = spend / conversions; EPC = revenue / clicks; EPM = revenue / impressions × 1000; ROAS = revenue / spend; gross profit = revenue − spend; net profit = approved revenue − spend − fees; ROI = net profit / spend. Revenue in buyer views = buyer payout; in platform views both payout and network revenue are shown.

### /support, /tasks, /notifications
| GET/POST | /support/tickets ⓘ | support.read / support.create | |
| GET | /support/tickets/:id | support.read | internal notes hidden from customers |
| POST | /support/tickets/:id/messages | support.create (own) / support.reply | `isInternal` only for staff |
| PATCH | /support/tickets/:id | support.assign | status, priority, assignee, category |
| GET | /support/metrics | support.read | first response time, resolution time |
| GET/POST/PATCH | /tasks | tasks.manage | |
| GET | /notifications | auth | `unread=true` |
| POST | /notifications/:id/read · /notifications/read-all | auth | |
| GET | /events (SSE) | auth | live updates: campaign status, notifications, balances |

### /integrations, /admin, /audit, /telegram
| GET | /integrations | integrations.read | status, last success, errors |
| POST/PATCH | /integrations/:id 🔒 | integrations.manage | credentials write-only |
| POST | /integrations/:id/test | integrations.manage | real connection test |
| POST | /integrations/:id/sync | integrations.manage | enqueue sync |
| GET | /integrations/:id/logs · /health | integrations.read | |
| GET | /audit-logs | audit.read | `actor, action, resourceType, resourceId, from, to` |
| GET/PUT | /admin/settings/:key 🔒 | settings.manage | currencies, GEO, traffic sources, categories, limits, approval thresholds |
| GET | /admin/overview | settings.manage | platform health |
| GET | /fraud/signals · /fraud/cases | fraud.read | |
| POST | /fraud/cases/:id/decide | fraud.review | reason required |
| POST | /telegram/link-token | telegram.use | returns deep link, 10 min TTL |
| DELETE | /telegram/link | auth | unlink |
| POST | /telegram/webhook/:secret | Telegram secret header | bot updates |
