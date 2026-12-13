import { Injectable } from '@nestjs/common';
import type { PermissionCode } from '@vyra/shared';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import type { Actor } from './actor.js';
import { RbacService } from './rbac.service.js';

/**
 * Resource-level authorization. Every service that touches a membership-owned resource
 * (profile, campaign, wallet, ticket…) calls `assertMembershipAccess` with the owning membership,
 * or uses `membershipFilter` to scope list queries. Out-of-scope resources produce NOT_FOUND.
 */
@Injectable()
export class PolicyService {
  constructor(private readonly prisma: PrismaService, private readonly rbac: RbacService) {}

  async assertMembershipAccess(actor: Actor, permission: PermissionCode, target: { membershipId: string; organizationId: string }, what = 'Resource') {
    const scope = this.rbac.require(actor, permission);
    if (scope === 'platform') return;
    if (target.organizationId !== actor.organizationId) throw Errors.notFound(what);
    if (scope === 'org') return;
    if (target.membershipId === actor.membershipId) return; // narrower scopes always include the actor's own resources
    if (scope === 'own') throw Errors.notFound(what);
    const ids = await this.visibleMembershipIds(actor, scope);
    if (!ids.has(target.membershipId)) throw Errors.notFound(what);
  }

  /**
   * Prisma `where` fragment restricting a list to memberships the actor can see for this permission.
   * Returns `undefined` for org/platform scope (no extra restriction beyond organizationId).
   */
  async membershipFilter(actor: Actor, permission: PermissionCode): Promise<{ in: string[] } | undefined> {
    const scope = this.rbac.require(actor, permission);
    if (scope === 'org' || scope === 'platform') return undefined;
    if (scope === 'own') return { in: [actor.membershipId] };
    return { in: [...(await this.visibleMembershipIds(actor, scope))] };
  }

  /** assigned: me + my assigned customers. team: + my teammates + their assigned customers. */
  async visibleMembershipIds(actor: Actor, scope: 'assigned' | 'team'): Promise<Set<string>> {
    let managers = [actor.membershipId];
    if (scope === 'team') {
      const myTeams = await this.prisma.teamMember.findMany({ where: { membershipId: actor.membershipId }, select: { teamId: true } });
      const mates = await this.prisma.teamMember.findMany({
        where: { teamId: { in: myTeams.map((t) => t.teamId) }, membership: { organizationId: actor.organizationId } },
        select: { membershipId: true },
      });
      managers = [...new Set([actor.membershipId, ...mates.map((m) => m.membershipId)])];
    }
    const assigned = await this.prisma.managerAssignment.findMany({
      where: { organizationId: actor.organizationId, managerMembershipId: { in: managers }, endedAt: null },
      select: { customerMembershipId: true },
    });
    return new Set([...managers, ...assigned.map((a) => a.customerMembershipId)]);
  }
}
