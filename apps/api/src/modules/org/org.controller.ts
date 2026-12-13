import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZBody, ZQuery, decodeCursor, encodeCursor, page } from '../../common/http.js';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentActor, RequirePermission } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { PolicyService } from '../rbac/policy.service.js';
import { UsersService } from './users.service.js';

const ListQ = z.object({
  q: z.string().max(100).optional(), status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional(),
  managerId: z.string().max(64).optional(), tagId: z.string().max(64).optional(), role: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().max(200).optional(),
}).strict();
const PatchUser = z.object({ displayName: z.string().trim().min(2).max(80).optional(), title: z.string().trim().max(80).nullable().optional() }).strict();
const Reason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const AssignManager = z.object({ managerMembershipId: z.string().max(64).nullable() }).strict();
const Note = z.object({ body: z.string().trim().min(1).max(5000) }).strict();
const SetRoles = z.object({ roleIds: z.array(z.string().max(64)).min(1).max(10) }).strict();
const MePatch = z.object({ displayName: z.string().trim().min(2).max(80).optional(), locale: z.string().max(10).optional(), timezone: z.string().max(64).optional() }).strict();

@ApiTags('me')
@Controller('me')
export class MeController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get()
  async me(@CurrentActor() a: Actor) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: a.userId } });
    const memberships = await this.prisma.membership.findMany({
      where: { userId: a.userId, status: 'ACTIVE' },
      select: { id: true, organization: { select: { id: true, name: true, slug: true, baseCurrency: true } }, roles: { select: { role: { select: { key: true, name: true } } } } },
    });
    return {
      id: user.id, email: user.email, displayName: user.displayName, locale: user.locale, timezone: user.timezone,
      status: user.status, emailVerified: !!user.emailVerifiedAt, mfaEnabled: user.mfaEnabled,
      activeOrganizationId: a.organizationId, activeMembershipId: a.membershipId,
      memberships: memberships.map((m) => ({ membershipId: m.id, organization: m.organization, roles: m.roles.map((r) => r.role) })),
      // For UI gating only. Every action is still authorized on the server.
      permissions: Object.fromEntries(a.grants),
    };
  }

  @Patch()
  async update(@CurrentActor() a: Actor, @ZBody(MePatch) body: z.infer<typeof MePatch>) {
    if (body.timezone && !Intl.supportedValuesOf('timeZone').includes(body.timezone) && body.timezone !== 'UTC') throw Errors.validation({ timezone: 'Unknown time zone' });
    await this.prisma.user.update({ where: { id: a.userId }, data: body });
    await this.audit.record({ action: 'user.profile_update', resourceType: 'user', resourceId: a.userId, after: body });
    return this.me(a);
  }
}

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get() @RequirePermission('users.read')
  list(@CurrentActor() a: Actor, @ZQuery(ListQ) q: z.infer<typeof ListQ>) { return this.users.list(a, q); }

  @Get(':id') @RequirePermission('users.read')
  get(@CurrentActor() a: Actor, @Param('id') id: string) { return this.users.get(a, id); }

  @Patch(':id') @RequirePermission('users.update')
  update(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(PatchUser) b: z.infer<typeof PatchUser>) { return this.users.update(a, id, b); }

  @Post(':id/suspend') @HttpCode(200) @RequirePermission('users.suspend')
  suspend(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Reason) b: z.infer<typeof Reason>) { return this.users.setStatus(a, id, 'suspend', b.reason); }

  @Post(':id/reactivate') @HttpCode(200) @RequirePermission('users.suspend')
  reactivate(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Reason) b: z.infer<typeof Reason>) { return this.users.setStatus(a, id, 'reactivate', b.reason); }

  @Put(':id/manager') @RequirePermission('users.assign')
  assign(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(AssignManager) b: z.infer<typeof AssignManager>) { return this.users.assignManager(a, id, b.managerMembershipId); }

  @Get(':id/notes') @RequirePermission('users.notes')
  notes(@CurrentActor() a: Actor, @Param('id') id: string) { return this.users.notes(a, id); }

  @Post(':id/notes') @RequirePermission('users.notes')
  addNote(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Note) b: z.infer<typeof Note>) { return this.users.addNote(a, id, b.body); }

  @Put(':id/roles') @RequirePermission('roles.manage')
  setRoles(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(SetRoles) b: z.infer<typeof SetRoles>) { return this.users.setRoles(a, id, b.roleIds); }
}

const TeamDto = z.object({ name: z.string().trim().min(2).max(80), leadMembershipId: z.string().max(64).nullable().optional() }).strict();

@ApiTags('teams')
@Controller('teams')
export class TeamsController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly policy: PolicyService) {}

  @Get() @RequirePermission('team.read')
  async list(@CurrentActor() a: Actor) {
    const visible = await this.policy.membershipFilter(a, 'team.read');
    return this.prisma.team.findMany({
      where: { organizationId: a.organizationId, ...(visible ? { members: { some: { membershipId: visible } } } : {}) },
      include: { members: { select: { membershipId: true, membership: { select: { user: { select: { displayName: true, email: true } } } } } } },
      orderBy: { name: 'asc' },
    });
  }

  @Post() @RequirePermission('team.manage')
  async create(@CurrentActor() a: Actor, @ZBody(TeamDto) b: z.infer<typeof TeamDto>) {
    if (a.grants.get('team.manage') !== 'org' && a.grants.get('team.manage') !== 'platform') throw Errors.forbidden('Only organization administrators can create teams');
    const team = await this.prisma.team.create({ data: { id: newId('team'), organizationId: a.organizationId, name: b.name, leadMembershipId: b.leadMembershipId ?? null } });
    await this.audit.record({ action: 'team.create', resourceType: 'team', resourceId: team.id, after: team });
    return team;
  }

  @Put(':id/members/:membershipId') @RequirePermission('team.manage')
  async addMember(@CurrentActor() a: Actor, @Param('id') id: string, @Param('membershipId') membershipId: string) {
    const team = await this.teamInScope(a, id);
    const m = await this.prisma.membership.findFirst({ where: { id: membershipId, organizationId: a.organizationId } });
    if (!m) throw Errors.notFound('Member');
    await this.prisma.teamMember.upsert({ where: { teamId_membershipId: { teamId: team.id, membershipId } }, create: { teamId: team.id, membershipId }, update: {} });
    await this.audit.record({ action: 'team.member_added', resourceType: 'team', resourceId: team.id, after: { membershipId } });
    return { added: true };
  }

  @Delete(':id/members/:membershipId') @HttpCode(200) @RequirePermission('team.manage')
  async removeMember(@CurrentActor() a: Actor, @Param('id') id: string, @Param('membershipId') membershipId: string) {
    const team = await this.teamInScope(a, id);
    await this.prisma.teamMember.deleteMany({ where: { teamId: team.id, membershipId } });
    await this.audit.record({ action: 'team.member_removed', resourceType: 'team', resourceId: team.id, before: { membershipId } });
    return { removed: true };
  }

  /** Org-scope admins manage any team; team-scope (senior managers) only teams they belong to. */
  private async teamInScope(a: Actor, id: string) {
    const team = await this.prisma.team.findFirst({ where: { id, organizationId: a.organizationId }, include: { members: true } });
    if (!team) throw Errors.notFound('Team');
    const scope = a.grants.get('team.manage');
    if (scope !== 'org' && scope !== 'platform' && !team.members.some((m) => m.membershipId === a.membershipId)) throw Errors.notFound('Team');
    return team;
  }
}

@ApiTags('roles')
@Controller()
export class RolesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('roles') @RequirePermission('roles.read')
  roles(@CurrentActor() a: Actor) {
    return this.prisma.role.findMany({
      where: { OR: [{ organizationId: null }, { organizationId: a.organizationId }] },
      include: { permissions: { select: { permissionCode: true, scope: true } } },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });
  }

  @Get('permissions') @RequirePermission('roles.read')
  permissions() { return this.prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { code: 'asc' }] }); }
}

const AuditQ = z.object({
  action: z.string().max(80).optional(), resourceType: z.string().max(40).optional(), resourceId: z.string().max(64).optional(),
  actorUserId: z.string().max(64).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().max(200).optional(),
}).strict();

@ApiTags('audit')
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService, private readonly policy: PolicyService) {}

  @Get() @RequirePermission('audit.read')
  async list(@CurrentActor() a: Actor, @ZQuery(AuditQ) q: z.infer<typeof AuditQ>) {
    const visible = await this.policy.membershipFilter(a, 'audit.read');
    const cursorId = decodeCursor(q.cursor);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...(a.grants.get('audit.read') === 'platform' ? {} : { organizationId: a.organizationId }),
        ...(visible ? { actorMembershipId: visible } : {}),
        ...(q.action ? { action: q.action } : {}), ...(q.resourceType ? { resourceType: q.resourceType } : {}),
        ...(q.resourceId ? { resourceId: q.resourceId } : {}), ...(q.actorUserId ? { actorUserId: q.actorUserId } : {}),
        ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
        ...(cursorId ? { id: { lt: cursorId } } : {}),
      },
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    const more = rows.length > q.limit;
    const items = rows.slice(0, q.limit);
    return page(items, more ? encodeCursor(items[items.length - 1]!.id) : null, q.limit);
  }
}
