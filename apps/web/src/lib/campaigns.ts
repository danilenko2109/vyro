import { findTransition, type CampaignAction, type CampaignStatus } from '@vyra/shared';

export const ACTION_LABEL: Record<string, string> = {
  submit: 'Submit for review', approve: 'Approve', reject: 'Reject', request_changes: 'Request changes', edit_rejected: 'Edit and resubmit',
  schedule: 'Schedule', activate: 'Launch now', pause: 'Pause', resume: 'Resume', complete: 'Mark completed', cancel: 'Cancel campaign', suspend: 'Suspend', reinstate: 'Reinstate',
};
/** Actions that reviewers take; the owner's view hides them even if the role also allows them. */
export const REVIEW_ACTIONS = new Set(['approve', 'reject', 'request_changes', 'suspend', 'reinstate']);
export const DANGER_ACTIONS = new Set(['cancel', 'reject', 'suspend']);

export const reasonRequired = (status: string, action: string) => !!findTransition(status as CampaignStatus, action as CampaignAction)?.reasonRequired;

export const EDITABLE_STATUSES = new Set(['DRAFT']);

export const STEPS = [
  { key: 'basics', label: 'Basics' },
  { key: 'targeting', label: 'Targeting' },
  { key: 'schedule', label: 'Schedule' },
  { key: 'creatives', label: 'Creatives' },
  { key: 'tracking', label: 'Tracking' },
  { key: 'budget', label: 'Pricing & budget' },
  { key: 'review', label: 'Review & submit' },
] as const;
export type StepKey = (typeof STEPS)[number]['key'];
