/**
 * Permission catalogue and system role bundles — the single source of truth.
 * The API seeds `permissions`, `roles` and `role_permissions` from this file,
 * and docs/permissions.md is generated from it (`pnpm gen:permissions-doc`).
 *
 * Scopes (narrowest → widest):
 *   own      – resources the actor owns (their campaigns, wallet, tickets)
 *   assigned – customers assigned to the actor via ManagerAssignment, and their resources
 *   team     – members of the actor's teams, and the customers assigned to them
 *   org      – everything in the organization (tenant)
 *   platform – cross-tenant (Super Administrator only)
 */
export const SCOPES = ['own', 'assigned', 'team', 'org', 'platform'] as const;
export type Scope = (typeof SCOPES)[number];

export const scopeRank: Record<Scope, number> = { own: 0, assigned: 1, team: 2, org: 3, platform: 4 };

interface PermissionDef {
  module: string;
  description: string;
  /** Sensitive permissions require recent re-authentication (MFA step-up when enabled). */
  sensitive?: boolean;
}

export const PERMISSIONS = {
  // Users & CRM
  'users.read': { module: 'users', description: 'View user profiles and account status' },
  'users.update': { module: 'users', description: 'Edit user profile fields and tags' },
  'users.assign': { module: 'users', description: 'Assign or reassign customers to managers' },
  'users.suspend': { module: 'users', description: 'Suspend or reactivate accounts', sensitive: true },
  'users.verify': { module: 'users', description: 'Mark accounts as verified (KYC/business checks)' },
  'users.notes': { module: 'users', description: 'Read and write internal notes about users' },
  // Organization & team
  'org.read': { module: 'org', description: 'View organization settings' },
  'org.manage': { module: 'org', description: 'Edit organization settings and workspaces', sensitive: true },
  'team.read': { module: 'team', description: 'View team members, workload and activity' },
  'team.manage': { module: 'team', description: 'Create teams, add/remove members, create managers' },
  'roles.read': { module: 'roles', description: 'View roles and permission bundles' },
  'roles.manage': { module: 'roles', description: 'Create roles and grant/revoke roles', sensitive: true },
  // Offers
  'offers.read': { module: 'offers', description: 'Browse the offer catalog' },
  'offers.create': { module: 'offers', description: 'Create offers' },
  'offers.update': { module: 'offers', description: 'Edit, pause and archive offers; manage restrictions' },
  'offers.access.review': { module: 'offers', description: 'Approve or reject offer access requests' },
  'creatives.review': { module: 'offers', description: 'Approve or reject creatives' },
  'networks.read': { module: 'offers', description: 'View advertisers and affiliate networks' },
  'networks.manage': { module: 'offers', description: 'Create and edit advertisers and affiliate networks' },
  // Campaigns
  'campaigns.read': { module: 'campaigns', description: 'View campaigns and their performance' },
  'campaigns.create': { module: 'campaigns', description: 'Create and edit draft campaigns' },
  'campaigns.submit': { module: 'campaigns', description: 'Submit campaigns for review' },
  'campaigns.approve': { module: 'campaigns', description: 'Approve, reject or request changes on campaigns' },
  'campaigns.pause': { module: 'campaigns', description: 'Pause and resume campaigns' },
  'campaigns.cancel': { module: 'campaigns', description: 'Cancel or complete campaigns' },
  'campaigns.suspend': { module: 'campaigns', description: 'Suspend and reinstate campaigns (compliance)' },
  'campaigns.update': { module: 'campaigns', description: 'Modify settings of non-draft campaigns' },
  'campaigns.comment': { module: 'campaigns', description: 'Add internal comments' },
  // Tracking
  'tracking.read': { module: 'tracking', description: 'View tracking links, clicks and postback logs' },
  'tracking.manage': { module: 'tracking', description: 'Create/revoke tracking links, configure postbacks' },
  'conversions.read': { module: 'tracking', description: 'View conversions' },
  'conversions.review': { module: 'tracking', description: 'Approve, reject or reverse conversions', sensitive: true },
  'conversions.import': { module: 'tracking', description: 'Import conversions manually (CSV)', sensitive: true },
  'funnel.manage': { module: 'tracking', description: 'Configure the five-stage conversion funnel' },
  'fraud.read': { module: 'fraud', description: 'View risk signals and cases' },
  'fraud.review': { module: 'fraud', description: 'Decide risk cases' },
  // Finance
  'finance.read': { module: 'finance', description: 'View wallets, ledger, deposits and withdrawals' },
  'finance.deposit': { module: 'finance', description: 'Create deposit requests' },
  'finance.withdraw': { module: 'finance', description: 'Request withdrawals' },
  'finance.approve': { module: 'finance', description: 'Approve or reject deposits/withdrawals (first approver)', sensitive: true },
  'finance.approve.second': { module: 'finance', description: 'Give the second approval on high-risk finance actions', sensitive: true },
  'finance.payout': { module: 'finance', description: 'Mark approved withdrawals as processing/paid', sensitive: true },
  'finance.adjust': { module: 'finance', description: 'Create manual ledger adjustments and refunds', sensitive: true },
  'finance.settle': { module: 'finance', description: 'Run settlements', sensitive: true },
  'finance.reconcile': { module: 'finance', description: 'Run reconciliation and resolve discrepancies' },
  // Analytics
  'analytics.read': { module: 'analytics', description: 'View analytics and reports' },
  'analytics.export': { module: 'analytics', description: 'Export reports (CSV/XLSX/PDF)' },
  // Support
  'support.read': { module: 'support', description: 'View tickets' },
  'support.create': { module: 'support', description: 'Open tickets and reply as customer' },
  'support.reply': { module: 'support', description: 'Reply to customers and write internal notes' },
  'support.assign': { module: 'support', description: 'Assign tickets, change priority and status' },
  // Operations
  'tasks.manage': { module: 'operations', description: 'Create and manage tasks and reminders' },
  // Platform
  'integrations.read': { module: 'integrations', description: 'View integrations and health' },
  'integrations.manage': { module: 'integrations', description: 'Configure integrations and credentials', sensitive: true },
  'settings.manage': { module: 'settings', description: 'Configure currencies, GEO, traffic sources, limits', sensitive: true },
  'audit.read': { module: 'audit', description: 'Read audit logs' },
  'telegram.use': { module: 'telegram', description: 'Link Telegram and use the manager bot' },
  'notifications.manage': { module: 'notifications', description: 'Configure organization notification rules' },
} as const satisfies Record<string, PermissionDef>;

export type PermissionCode = keyof typeof PERMISSIONS;
export const PERMISSION_CODES = Object.keys(PERMISSIONS) as PermissionCode[];

export type RoleKey =
  | 'user'
  | 'manager'
  | 'senior_manager'
  | 'finance_manager'
  | 'support_manager'
  | 'admin'
  | 'super_admin';

export interface RoleDef {
  name: string;
  description: string;
  grants: Partial<Record<PermissionCode, Scope>>;
}

const all = (scope: Scope): Partial<Record<PermissionCode, Scope>> =>
  Object.fromEntries(PERMISSION_CODES.map((c) => [c, scope]));

export const SYSTEM_ROLES: Record<RoleKey, RoleDef> = {
  user: {
    name: 'User',
    description: 'Media buyer: own account, offers, campaigns, finances and support.',
    grants: {
      'offers.read': 'org',
      'networks.read': 'org',
      'campaigns.read': 'own',
      'campaigns.create': 'own',
      'campaigns.submit': 'own',
      'campaigns.pause': 'own',
      'campaigns.cancel': 'own',
      'campaigns.comment': 'own',
      'tracking.read': 'own',
      'tracking.manage': 'own',
      'conversions.read': 'own',
      'finance.read': 'own',
      'finance.deposit': 'own',
      'finance.withdraw': 'own',
      'analytics.read': 'own',
      'analytics.export': 'own',
      'support.read': 'own',
      'support.create': 'own',
    },
  },
  manager: {
    name: 'Manager',
    description: 'Manages assigned customers and their operational workflows.',
    grants: {
      'users.read': 'assigned',
      'users.update': 'assigned',
      'users.notes': 'assigned',
      'team.read': 'own',
      'offers.read': 'org',
      'offers.access.review': 'assigned',
      'creatives.review': 'assigned',
      'networks.read': 'org',
      'campaigns.read': 'assigned',
      'campaigns.approve': 'assigned',
      'campaigns.pause': 'assigned',
      'campaigns.cancel': 'assigned',
      'campaigns.update': 'assigned',
      'campaigns.comment': 'assigned',
      'tracking.read': 'assigned',
      'conversions.read': 'assigned',
      'fraud.read': 'assigned',
      'finance.read': 'assigned',
      'analytics.read': 'assigned',
      'analytics.export': 'assigned',
      'support.read': 'assigned',
      'support.reply': 'assigned',
      'support.assign': 'assigned',
      'tasks.manage': 'own',
      'telegram.use': 'own',
    },
  },
  senior_manager: {
    name: 'Senior Manager',
    description: 'Oversees teams: everything a manager can do, across their teams, plus assignment and offers.',
    grants: {
      'users.read': 'team',
      'users.update': 'team',
      'users.assign': 'team',
      'users.verify': 'team',
      'users.notes': 'team',
      'users.suspend': 'team',
      'team.read': 'team',
      'team.manage': 'team',
      'offers.read': 'org',
      'offers.create': 'org',
      'offers.update': 'org',
      'offers.access.review': 'team',
      'creatives.review': 'team',
      'networks.read': 'org',
      'networks.manage': 'org',
      'campaigns.read': 'team',
      'campaigns.approve': 'team',
      'campaigns.pause': 'team',
      'campaigns.cancel': 'team',
      'campaigns.update': 'team',
      'campaigns.suspend': 'team',
      'campaigns.comment': 'team',
      'tracking.read': 'team',
      'conversions.read': 'team',
      'conversions.review': 'team',
      'fraud.read': 'team',
      'fraud.review': 'team',
      'finance.read': 'team',
      'analytics.read': 'team',
      'analytics.export': 'team',
      'support.read': 'team',
      'support.reply': 'team',
      'support.assign': 'team',
      'tasks.manage': 'team',
      'telegram.use': 'own',
      'audit.read': 'team',
    },
  },
  finance_manager: {
    name: 'Finance Manager',
    description: 'Processes authorized financial workflows across the organization.',
    grants: {
      'users.read': 'org',
      'users.notes': 'org',
      'campaigns.read': 'org',
      'conversions.read': 'org',
      'conversions.review': 'org',
      'finance.read': 'org',
      'finance.approve': 'org',
      'finance.approve.second': 'org',
      'finance.payout': 'org',
      'finance.settle': 'org',
      'finance.reconcile': 'org',
      'fraud.read': 'org',
      'analytics.read': 'org',
      'analytics.export': 'org',
      'support.read': 'org',
      'support.reply': 'org',
      'tasks.manage': 'own',
      'telegram.use': 'own',
      'audit.read': 'org',
      // NB: no finance.adjust — adjustments require Admin, plus a second approver.
    },
  },
  support_manager: {
    name: 'Support Manager',
    description: 'Handles support tickets and customer communication.',
    grants: {
      'users.read': 'org',
      'users.notes': 'org',
      'campaigns.read': 'org',
      'finance.read': 'org',
      'support.read': 'org',
      'support.reply': 'org',
      'support.assign': 'org',
      'tasks.manage': 'own',
      'telegram.use': 'own',
    },
  },
  admin: {
    name: 'Administrator',
    description: 'Manages most organization functions. Cannot act cross-tenant.',
    grants: { ...all('org') },
  },
  super_admin: {
    name: 'Super Administrator',
    description: 'Full platform control across tenants. Platform staff only.',
    grants: { ...all('platform') },
  },
};

/** Effective grants of a membership = widest scope per permission over all its roles. */
export function mergeGrants(roles: Array<Partial<Record<string, Scope>>>): Map<string, Scope> {
  const out = new Map<string, Scope>();
  for (const r of roles) {
    for (const [code, scope] of Object.entries(r)) {
      if (!scope) continue;
      const cur = out.get(code);
      if (!cur || scopeRank[scope] > scopeRank[cur]) out.set(code, scope);
    }
  }
  return out;
}
