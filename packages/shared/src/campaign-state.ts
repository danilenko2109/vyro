import type { PermissionCode } from './permissions';

export const CAMPAIGN_STATUSES = [
  'DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SCHEDULED',
  'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED', 'SUSPENDED',
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export type CampaignAction =
  | 'submit' | 'approve' | 'reject' | 'request_changes' | 'edit_rejected'
  | 'schedule' | 'activate' | 'pause' | 'resume' | 'complete' | 'cancel'
  | 'suspend' | 'reinstate';

export interface CampaignTransition {
  action: CampaignAction;
  from: readonly CampaignStatus[];
  to: CampaignStatus;
  permission: PermissionCode;
  reasonRequired: boolean;
  /** Side effects the backend must perform atomically with the transition. */
  effects?: readonly ('reserve_budget' | 'release_budget' | 'invalidate_links')[];
  /** System-only transitions (e.g. scheduler activating a SCHEDULED campaign) are still validated. */
  systemAllowed?: boolean;
}

export const CAMPAIGN_TRANSITIONS: readonly CampaignTransition[] = [
  { action: 'submit', from: ['DRAFT'], to: 'PENDING_REVIEW', permission: 'campaigns.submit', reasonRequired: false },
  { action: 'approve', from: ['PENDING_REVIEW'], to: 'APPROVED', permission: 'campaigns.approve', reasonRequired: false },
  { action: 'reject', from: ['PENDING_REVIEW'], to: 'REJECTED', permission: 'campaigns.approve', reasonRequired: true },
  { action: 'request_changes', from: ['PENDING_REVIEW'], to: 'DRAFT', permission: 'campaigns.approve', reasonRequired: true },
  { action: 'edit_rejected', from: ['REJECTED'], to: 'DRAFT', permission: 'campaigns.create', reasonRequired: false },
  { action: 'schedule', from: ['APPROVED'], to: 'SCHEDULED', permission: 'campaigns.pause', reasonRequired: false, effects: ['reserve_budget'] },
  { action: 'activate', from: ['APPROVED', 'SCHEDULED'], to: 'ACTIVE', permission: 'campaigns.pause', reasonRequired: false, effects: ['reserve_budget'], systemAllowed: true },
  { action: 'pause', from: ['ACTIVE'], to: 'PAUSED', permission: 'campaigns.pause', reasonRequired: false, effects: ['invalidate_links'], systemAllowed: true },
  { action: 'resume', from: ['PAUSED'], to: 'ACTIVE', permission: 'campaigns.pause', reasonRequired: false, effects: ['invalidate_links'] },
  { action: 'complete', from: ['ACTIVE', 'PAUSED'], to: 'COMPLETED', permission: 'campaigns.cancel', reasonRequired: false, effects: ['release_budget', 'invalidate_links'], systemAllowed: true },
  { action: 'cancel', from: ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SCHEDULED', 'ACTIVE', 'PAUSED'], to: 'CANCELLED', permission: 'campaigns.cancel', reasonRequired: true, effects: ['release_budget', 'invalidate_links'] },
  { action: 'suspend', from: ['SCHEDULED', 'ACTIVE', 'PAUSED'], to: 'SUSPENDED', permission: 'campaigns.suspend', reasonRequired: true, effects: ['invalidate_links'] },
  { action: 'reinstate', from: ['SUSPENDED'], to: 'PAUSED', permission: 'campaigns.suspend', reasonRequired: true },
];

export function findTransition(from: CampaignStatus, action: CampaignAction): CampaignTransition | undefined {
  return CAMPAIGN_TRANSITIONS.find((t) => t.action === action && t.from.includes(from));
}

export function availableActions(from: CampaignStatus): CampaignAction[] {
  return CAMPAIGN_TRANSITIONS.filter((t) => t.from.includes(from)).map((t) => t.action);
}
