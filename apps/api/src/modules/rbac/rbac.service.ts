import { Injectable } from '@nestjs/common';
import { mergeGrants, scopeRank, type PermissionCode, type Scope, PERMISSIONS } from '@vyra/shared';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import type { Actor } from './actor.js';

const STEP_UP_WINDOW_MS = 10 * 60 * 1000;

@Injectable()
export class RbacService {
  constructor(private readonly prisma: PrismaService) {}

  /** Effective (permission → widest scope) for a membership, from all of its roles. */
  async grantsFor(membershipId: string, isPlatformStaff = false): Promise<Map<string, Scope>> {
    const rows = await this.prisma.membershipRole.findMany({
      where: { membershipId },
      select: { role: { select: { permissions: { select: { permissionCode: true, scope: true } } } } },
    });
    const grants = mergeGrants(
      rows.map((r) => Object.fromEntries(r.role.permissions.map((p) => [p.permissionCode, p.scope.toLowerCase() as Scope]))),
    );
    // Cross-tenant scope is only ever honoured for platform staff, whatever role a membership holds.
    if (!isPlatformStaff) for (const [k, v] of grants) if (v === 'platform') grants.set(k, 'org');
    return grants;
  }

  /** Guard-level check: the actor holds the permission at any scope. Resource scope is checked by PolicyService. */
  require(actor: Actor, permission: PermissionCode): Scope {
    const s = actor.grants.get(permission);
    if (!s) throw Errors.forbidden();
    const def = PERMISSIONS[permission] as { sensitive?: boolean };
    if (def.sensitive && actor.channel !== 'system') this.requireRecentAuth(actor);
    return s;
  }

  requireRecentAuth(actor: Actor) {
    if (!actor.authenticatedAt || Date.now() - actor.authenticatedAt.getTime() > STEP_UP_WINDOW_MS) throw Errors.stepUpRequired();
  }

  /** No privilege escalation: an actor may only hand out grants they hold themselves at the same or wider scope. */
  assertCanGrant(actor: Actor, grants: Array<{ permissionCode: string; scope: Scope }>) {
    for (const g of grants) {
      const own = actor.grants.get(g.permissionCode);
      if (!own || scopeRank[own] < scopeRank[g.scope]) {
        throw Errors.custom('PRIVILEGE_ESCALATION', 403, `You cannot grant ${g.permissionCode} at scope ${g.scope}`);
      }
    }
  }
}
