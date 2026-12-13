import { describe, expect, it } from 'vitest';
import { PERMISSION_CODES, SYSTEM_ROLES, mergeGrants } from '../src/permissions';
import { CAMPAIGN_TRANSITIONS, findTransition } from '../src/campaign-state';

describe('permission bundles', () => {
  it('only reference known permission codes', () => {
    for (const role of Object.values(SYSTEM_ROLES))
      for (const code of Object.keys(role.grants)) expect(PERMISSION_CODES).toContain(code);
  });
  it('managers are limited to assigned customers', () => {
    expect(SYSTEM_ROLES.manager.grants['users.read']).toBe('assigned');
    expect(SYSTEM_ROLES.manager.grants['campaigns.approve']).toBe('assigned');
  });
  it('finance managers cannot adjust balances', () => {
    expect(SYSTEM_ROLES.finance_manager.grants['finance.adjust']).toBeUndefined();
  });
  it('only super admin has platform scope', () => {
    for (const [key, role] of Object.entries(SYSTEM_ROLES))
      if (key !== 'super_admin') expect(Object.values(role.grants)).not.toContain('platform');
  });
  it('merges to widest scope', () => {
    const g = mergeGrants([{ 'users.read': 'assigned' }, { 'users.read': 'team' }]);
    expect(g.get('users.read')).toBe('team');
  });
});

describe('campaign transitions', () => {
  it('cannot activate a draft', () => {
    expect(findTransition('DRAFT', 'activate')).toBeUndefined();
  });
  it('rejection requires a reason', () => {
    expect(findTransition('PENDING_REVIEW', 'reject')?.reasonRequired).toBe(true);
  });
  it('every transition that can leave money reserved releases it on terminal states', () => {
    for (const t of CAMPAIGN_TRANSITIONS.filter((x) => x.to === 'COMPLETED' || x.to === 'CANCELLED'))
      expect(t.effects).toContain('release_budget');
  });
  it('terminal states have no outgoing transitions', () => {
    for (const s of ['COMPLETED', 'CANCELLED'] as const)
      expect(CAMPAIGN_TRANSITIONS.some((t) => t.from.includes(s))).toBe(false);
  });
});
