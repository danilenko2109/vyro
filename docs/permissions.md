# VYRA — Permission matrix

Generated from `packages/shared/src/permissions.ts` (`pnpm --filter @vyra/shared gen:permissions-doc`). Do not edit by hand.

Cells show the **scope** the role grants: `own` (actor's own resources), `assigned` (customers assigned to the actor), `team` (actor's teams and their customers), `org` (whole organization), `platform` (all tenants). Empty = not granted. 🔒 = sensitive: requires recent re-authentication; high-value finance actions additionally require a second approver.

Roles are bundles of these grants. Organizations can create custom roles from the same permissions. Every check is enforced server-side against the concrete resource, so a Manager with `assigned` scope cannot open an unassigned customer even by guessing ids.

| Permission | User | Manager | Senior Manager | Finance Manager | Support Manager | Administrator | Super Administrator |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **users** ||||||||
| `users.read` — View user profiles and account status |  | assigned | team | org | org | org | platform |
| `users.update` — Edit user profile fields and tags |  | assigned | team |  |  | org | platform |
| `users.assign` — Assign or reassign customers to managers |  |  | team |  |  | org | platform |
| `users.suspend` 🔒 — Suspend or reactivate accounts |  |  | team |  |  | org | platform |
| `users.verify` — Mark accounts as verified (KYC/business checks) |  |  | team |  |  | org | platform |
| `users.notes` — Read and write internal notes about users |  | assigned | team | org | org | org | platform |
| **org** ||||||||
| `org.read` — View organization settings |  |  |  |  |  | org | platform |
| `org.manage` 🔒 — Edit organization settings and workspaces |  |  |  |  |  | org | platform |
| **team** ||||||||
| `team.read` — View team members, workload and activity |  | own | team |  |  | org | platform |
| `team.manage` — Create teams, add/remove members, create managers |  |  | team |  |  | org | platform |
| **roles** ||||||||
| `roles.read` — View roles and permission bundles |  |  |  |  |  | org | platform |
| `roles.manage` 🔒 — Create roles and grant/revoke roles |  |  |  |  |  | org | platform |
| **offers** ||||||||
| `offers.read` — Browse the offer catalog | org | org | org |  |  | org | platform |
| `offers.create` — Create offers |  |  | org |  |  | org | platform |
| `offers.update` — Edit, pause and archive offers; manage restrictions |  |  | org |  |  | org | platform |
| `offers.access.review` — Approve or reject offer access requests |  | assigned | team |  |  | org | platform |
| `creatives.review` — Approve or reject creatives |  | assigned | team |  |  | org | platform |
| `networks.read` — View advertisers and affiliate networks | org | org | org |  |  | org | platform |
| `networks.manage` — Create and edit advertisers and affiliate networks |  |  | org |  |  | org | platform |
| **campaigns** ||||||||
| `campaigns.read` — View campaigns and their performance | own | assigned | team | org | org | org | platform |
| `campaigns.create` — Create and edit draft campaigns | own |  |  |  |  | org | platform |
| `campaigns.submit` — Submit campaigns for review | own |  |  |  |  | org | platform |
| `campaigns.approve` — Approve, reject or request changes on campaigns |  | assigned | team |  |  | org | platform |
| `campaigns.pause` — Pause and resume campaigns | own | assigned | team |  |  | org | platform |
| `campaigns.cancel` — Cancel or complete campaigns | own | assigned | team |  |  | org | platform |
| `campaigns.suspend` — Suspend and reinstate campaigns (compliance) |  |  | team |  |  | org | platform |
| `campaigns.update` — Modify settings of non-draft campaigns |  | assigned | team |  |  | org | platform |
| `campaigns.comment` — Add internal comments | own | assigned | team |  |  | org | platform |
| **tracking** ||||||||
| `tracking.read` — View tracking links, clicks and postback logs | own | assigned | team |  |  | org | platform |
| `tracking.manage` — Create/revoke tracking links, configure postbacks | own |  |  |  |  | org | platform |
| `conversions.read` — View conversions | own | assigned | team | org |  | org | platform |
| `conversions.review` 🔒 — Approve, reject or reverse conversions |  |  | team | org |  | org | platform |
| `conversions.import` 🔒 — Import conversions manually (CSV) |  |  |  |  |  | org | platform |
| `funnel.manage` — Configure the five-stage conversion funnel |  |  |  |  |  | org | platform |
| **fraud** ||||||||
| `fraud.read` — View risk signals and cases |  | assigned | team | org |  | org | platform |
| `fraud.review` — Decide risk cases |  |  | team |  |  | org | platform |
| **finance** ||||||||
| `finance.read` — View wallets, ledger, deposits and withdrawals | own | assigned | team | org | org | org | platform |
| `finance.deposit` — Create deposit requests | own |  |  |  |  | org | platform |
| `finance.withdraw` — Request withdrawals | own |  |  |  |  | org | platform |
| `finance.approve` 🔒 — Approve or reject deposits/withdrawals (first approver) |  |  |  | org |  | org | platform |
| `finance.approve.second` 🔒 — Give the second approval on high-risk finance actions |  |  |  | org |  | org | platform |
| `finance.payout` 🔒 — Mark approved withdrawals as processing/paid |  |  |  | org |  | org | platform |
| `finance.adjust` 🔒 — Create manual ledger adjustments and refunds |  |  |  |  |  | org | platform |
| `finance.settle` 🔒 — Run settlements |  |  |  | org |  | org | platform |
| `finance.reconcile` — Run reconciliation and resolve discrepancies |  |  |  | org |  | org | platform |
| **analytics** ||||||||
| `analytics.read` — View analytics and reports | own | assigned | team | org |  | org | platform |
| `analytics.export` — Export reports (CSV/XLSX/PDF) | own | assigned | team | org |  | org | platform |
| **support** ||||||||
| `support.read` — View tickets | own | assigned | team | org | org | org | platform |
| `support.create` — Open tickets and reply as customer | own |  |  |  |  | org | platform |
| `support.reply` — Reply to customers and write internal notes |  | assigned | team | org | org | org | platform |
| `support.assign` — Assign tickets, change priority and status |  | assigned | team |  | org | org | platform |
| **operations** ||||||||
| `tasks.manage` — Create and manage tasks and reminders |  | own | team | own | own | org | platform |
| **integrations** ||||||||
| `integrations.read` — View integrations and health |  |  |  |  |  | org | platform |
| `integrations.manage` 🔒 — Configure integrations and credentials |  |  |  |  |  | org | platform |
| **settings** ||||||||
| `settings.manage` 🔒 — Configure currencies, GEO, traffic sources, limits |  |  |  |  |  | org | platform |
| **audit** ||||||||
| `audit.read` — Read audit logs |  |  | team | org |  | org | platform |
| **telegram** ||||||||
| `telegram.use` — Link Telegram and use the manager bot |  | own | own | own | own | org | platform |
| **notifications** ||||||||
| `notifications.manage` — Configure organization notification rules |  |  |  |  |  | org | platform |

## Additional rules enforced in services

- A user never acts on another user's resources through `own` scope, even inside the same organization.
- The person who requested a high-risk finance action cannot give its second approval (four-eyes).
- Nobody can grant a role containing permissions or scopes wider than their own (no privilege escalation).
- Telegram actions use the same checks; a revoked membership or Telegram link takes effect immediately.
- Exports apply the same scope as the underlying `*.read` permission.
