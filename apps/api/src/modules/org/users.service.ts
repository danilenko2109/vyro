import { Injectable } from '@nestjs/common';
import { PrismaService, Prisma } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { decodeCursor, encodeCursor, page } from '../../common/http.js';
import { AuditService } from '../audit/audit.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { Actor } from '../rbac/actor.js';

const memberSelect = {
  id: true, organizationId: true, status: true, title: true, createdAt: true,
  user: { select: { id: true, email: true, displayName: true, status: true, emailVerifiedAt: true, lastLoginAt: true, mfaEnabled: true } },
  roles: { select: { role: { select: { id: true, key: true, name: true } } } },
  managedBy: { where: { endedAt: null }, select: { managerMembershipId: true, isPrimary: true, manager: { select: { user: { select: { displayName: true } } } } } },
  tags: { select: { tag: { select: { id: true, name: true, color: true } } } },
} satisfies Prisma.MembershipSelect;

type MemberRow = Prisma.MembershipGetPayload<{ select: typeof memberSelect }>;

const present = (m: MemberRow) => ({
  membershipId: m.id,
  userId: m.user.id,
  email: m.user.email,
  displayName: m.user.displayName,
  title: m.title,
  accountStatus: m.user.status,
  membershipStatus: m.status,
  emailVerified: !!m.user.emailVerifiedAt,
  mfaEnabled: m.user.mfaEnabled,
  lastLoginAt: m.user.lastLoginAt,
  joinedAt: m.createdAt,
  roles: m.roles.map((r) => r.role),
  manager: m.managedBy.find((x) => x.isPrimary)
    ? { membershipId: m.managedBy.find((x) => x.isPrimary)!.managerMembershipId, displayName: m.managedBy.find((x) => x.isPrimary)!.manager.user.displayName }
    : null,
  tags: m.tags.map((t) => t.tag),
});

/** CRM over memberships. All reads and writes are scope-checked through PolicyService. */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  async list(actor: Actor, q: { q?: string; status?: string; managerId?: string; tagId?: string; role?: string; limit: number; cursor?: string }) {
    const visible = await this.policy.membershipFilter(actor, 'users.read');
    const where: Prisma.MembershipWhereInput = {
      organizationId: actor.organizationId,
      ...(visible ? { id: visible } : {}),
      ...(q.status ? { user: { status: q.status as never } } : {}),
      ...(q.q ? { OR: [{ user: { email: { contains: q.q, mode: 'insensitive' } } }, { user: { displayName: { contains: q.q, mode: 'insensitive' } } }] } : {}),
      ...(q.managerId ? { managedBy: { some: { managerMembershipId: q.managerId, endedAt: null } } } : {}),
      ...(q.tagId ? { tags: { some: { tagId: q.tagId } } } : {}),
      ...(q.role ? { roles: { some: { role: { key: q.role } } } } : {}),
    };
    const cursorId = decodeCursor(q.cursor);
    const rows = await this.prisma.membership.findMany({
      where: cursorId ? { AND: [where, { id: { lt: cursorId } }] } : where,
      select: memberSelect,
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    const more = rows.length > q.limit;
    const items = rows.slice(0, q.limit);
    return page(items.map(present), more ? encodeCursor(items[items.length - 1]!.id) : null, q.limit);
  }

  async get(actor: Actor, membershipId: string) {
    const m = await this.load(actor, membershipId, 'users.read');
    return present(m);
  }

  async update(actor: Actor, membershipId: string, patch: { displayName?: string; title?: string | null }) {
    const before = await this.load(actor, membershipId, 'users.update');
    await this.prisma.$transaction(async (tx) => {
      if (patch.displayName) await tx.user.update({ where: { id: before.user.id }, data: { displayName: patch.displayName } });
      if (patch.title !== undefined) await tx.membership.update({ where: { id: membershipId }, data: { title: patch.title } });
      await this.audit.record({ action: 'user.update', resourceType: 'membership', resourceId: membershipId, before: { displayName: before.user.displayName, title: before.title }, after: patch }, tx);
    });
    return this.get(actor, membershipId);
  }

  async setStatus(actor: Actor, membershipId: string, action: 'suspend' | 'reactivate', reason: string) {
    if (membershipId === actor.membershipId) throw Errors.forbidden('You cannot change your own account status');
    const m = await this.load(actor, membershipId, 'users.suspend');
    const status = action === 'suspend' ? 'SUSPENDED' : 'ACTIVE';
    await this.prisma.$transaction(async (tx) => {
      await tx.membership.update({ where: { id: membershipId }, data: { status } });
      if (action === 'suspend') {
        // Suspension ends access immediately in this organization; sessions are revoked if it was the only active membership.
        const others = await tx.membership.count({ where: { userId: m.user.id, status: 'ACTIVE', NOT: { id: membershipId } } });
        if (!others) await tx.userSession.updateMany({ where: { userId: m.user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'suspended' } });
      }
      await this.audit.record({ action: `user.${action}`, resourceType: 'membership', resourceId: membershipId, before: { status: m.status }, after: { status }, metadata: { reason } }, tx);
    });
    return this.get(actor, membershipId);
  }

  async assignManager(actor: Actor, customerMembershipId: string, managerMembershipId: string | null) {
    const customer = await this.load(actor, customerMembershipId, 'users.assign');
    if (managerMembershipId) {
      const manager = await this.prisma.membership.findFirst({
        where: { id: managerMembershipId, organizationId: actor.organizationId, status: 'ACTIVE' },
        include: { roles: { include: { role: { include: { permissions: true } } } } },
      });
      if (!manager) throw Errors.notFound('Manager');
      const canManage = manager.roles.some((r) => r.role.permissions.some((p) => p.permissionCode === 'users.read' && p.scope !== 'OWN'));
      if (!canManage) throw Errors.custom('NOT_A_MANAGER', 400, 'The selected member does not have a manager role');
      // The new manager must also be inside the actor's own scope (a senior manager assigns within their team).
      await this.policy.assertMembershipAccess(actor, 'users.assign', { membershipId: managerMembershipId, organizationId: manager.organizationId }, 'Manager');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.managerAssignment.updateMany({ where: { customerMembershipId, endedAt: null, isPrimary: true }, data: { endedAt: new Date() } });
      if (managerMembershipId) {
        await tx.managerAssignment.create({
          data: { id: newId('assignment'), organizationId: actor.organizationId, managerMembershipId, customerMembershipId, isPrimary: true, assignedById: actor.membershipId },
        });
      }
      await this.audit.record({ action: 'user.assign_manager', resourceType: 'membership', resourceId: customerMembershipId, before: { managerMembershipId: present(customer).manager?.membershipId ?? null }, after: { managerMembershipId } }, tx);
    });
    return this.get(actor, customerMembershipId);
  }

  async notes(actor: Actor, membershipId: string) {
    await this.load(actor, membershipId, 'users.notes');
    return this.prisma.internalNote.findMany({ where: { organizationId: actor.organizationId, subjectType: 'membership', subjectId: membershipId }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  async addNote(actor: Actor, membershipId: string, body: string) {
    await this.load(actor, membershipId, 'users.notes');
    const note = await this.prisma.internalNote.create({
      data: { id: newId('note'), organizationId: actor.organizationId, subjectType: 'membership', subjectId: membershipId, authorId: actor.membershipId, body },
    });
    await this.audit.record({ action: 'user.note_added', resourceType: 'membership', resourceId: membershipId, metadata: { noteId: note.id } });
    return note;
  }

  /** Replace role set of a membership. Protected by roles.manage + no-escalation + no self-change. */
  async setRoles(actor: Actor, membershipId: string, roleIds: string[]) {
    this.rbac.require(actor, 'roles.manage');
    if (membershipId === actor.membershipId) throw Errors.forbidden('You cannot change your own roles');
    const target = await this.load(actor, membershipId, 'users.read');
    const roles = await this.prisma.role.findMany({
      where: { id: { in: roleIds }, OR: [{ organizationId: null }, { organizationId: actor.organizationId }] },
      include: { permissions: true },
    });
    if (roles.length !== new Set(roleIds).size) throw Errors.notFound('Role');
    const currentRoles = await this.prisma.role.findMany({ where: { memberships: { some: { membershipId } } }, include: { permissions: true } });
    // Both what is granted and what is taken away must be within the actor's own authority.
    for (const r of [...roles, ...currentRoles]) {
      this.rbac.assertCanGrant(actor, r.permissions.map((p) => ({ permissionCode: p.permissionCode, scope: p.scope.toLowerCase() as never })));
    }
    if (roles.some((r) => r.key === 'super_admin')) {
      const user = await this.prisma.user.findUniqueOrThrow({ where: { id: target.user.id } });
      if (!user.isPlatformStaff) throw Errors.custom('PRIVILEGE_ESCALATION', 403, 'Super Administrator is reserved for platform staff');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.membershipRole.deleteMany({ where: { membershipId } });
      await tx.membershipRole.createMany({ data: roleIds.map((roleId) => ({ membershipId, roleId, grantedById: actor.membershipId })) });
      await this.audit.record({ action: 'user.roles_changed', resourceType: 'membership', resourceId: membershipId, before: { roles: currentRoles.map((r) => r.key) }, after: { roles: roles.map((r) => r.key) } }, tx);
    });
    return this.get(actor, membershipId);
  }

  private async load(actor: Actor, membershipId: string, permission: 'users.read' | 'users.update' | 'users.suspend' | 'users.assign' | 'users.notes') {
    const m = await this.prisma.membership.findUnique({ where: { id: membershipId }, select: memberSelect });
    if (!m) throw Errors.notFound('User');
    await this.policy.assertMembershipAccess(actor, permission, { membershipId: m.id, organizationId: m.organizationId }, 'User');
    return m;
  }
}
