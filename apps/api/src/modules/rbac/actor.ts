import type { PermissionCode, Scope } from '@vyra/shared';

/** The authenticated principal acting in one organization. Built per request (HTTP) or per update (Telegram). */
export interface Actor {
  userId: string;
  sessionId?: string;
  membershipId: string;
  organizationId: string;
  isPlatformStaff: boolean;
  grants: Map<string, Scope>;
  /** Last time the actor proved their identity (login, step-up). Used for sensitive actions. */
  authenticatedAt?: Date;
  channel: 'web' | 'telegram' | 'system' | 'api';
}

export const hasPermission = (a: Actor, p: PermissionCode) => a.grants.has(p);
export const scopeOf = (a: Actor, p: PermissionCode): Scope | undefined => a.grants.get(p);
