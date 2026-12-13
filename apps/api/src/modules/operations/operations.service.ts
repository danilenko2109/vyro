import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { DomainEvents } from '../../common/events.js';
import { AuditService } from '../audit/audit.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import { scopeOf, type Actor } from '../rbac/actor.js';
import type { RiskCaseStatus, TaskStatus } from '../../generated/prisma/enums.js';

const PERSON = { id: true, user: { select: { displayName: true, email: true } } } as const;

/**
 * Manager operations: personal tasks, customer tags, risk case review, the Work Panel summary and team workload.
 * Everything is scoped through PolicyService exactly like the customer-facing modules.
 */
@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService, private readonly policy: PolicyService, private readonly rbac: RbacService,
    private readonly audit: AuditService, private readonly events: DomainEvents,
  ) {}

  // ─── Tasks ───────────────────────────────────────────────────────────────

  async listTasks(a: Actor, q: { status?: TaskStatus; assigneeId?: string; due?: 'overdue' | 'today'; limit: number; cursor?: string }) {
    const visible = await this.policy.membershipFilter(a, 'tasks.manage');
    const now = new Date();
    const endOfDay = new Date(now); endOfDay.setUTCHours(23, 59, 59, 999);
    const assignee = q.assigneeId;
    const rows = await this.prisma.task.findMany({
      where: {
        organizationId: a.organizationId,
        ...(visible ? { assigneeId: visible } : {}),
        ...(assignee ? { AND: [{ assigneeId: assignee }] } : {}),
        ...(q.status ? { status: q.status } : { status: { in: ['OPEN', 'IN_PROGRESS'] } }),
        ...(q.due === 'overdue' ? { dueAt: { lt: now } } : q.due === 'today' ? { dueAt: { lte: endOfDay } } : {}),
        ...(q.cursor ? { id: { lt: q.cursor } } : {}),
      },
      orderBy: [{ id: 'desc' }], take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit);
    const people = await this.people(items.flatMap((t) => [t.assigneeId, t.createdById]));
    return { items: items.map((t) => this.presentTask(t, people)), next: rows.length > q.limit ? items[items.length - 1]!.id : null };
  }

  async createTask(a: Actor, input: { title: string; description?: string; assigneeId?: string; dueAt?: string; remindAt?: string; relatedType?: string; relatedId?: string }) {
    const assigneeId = input.assigneeId ?? a.membershipId;
    if (assigneeId !== a.membershipId) await this.assertAssignable(a, assigneeId);
    const id = newId('task');
    const t = await this.prisma.task.create({
      data: { id, organizationId: a.organizationId, assigneeId, createdById: a.membershipId, title: input.title, description: input.description ?? null, dueAt: input.dueAt ? new Date(input.dueAt) : null, remindAt: input.remindAt ? new Date(input.remindAt) : null, relatedType: input.relatedType ?? null, relatedId: input.relatedId ?? null },
    });
    await this.audit.record({ action: 'task.create', resourceType: 'task', resourceId: id, after: { title: t.title, assigneeId } });
    if (assigneeId !== a.membershipId) this.events.emit({ type: 'task.assigned', organizationId: a.organizationId, payload: { taskId: id, assigneeId, title: t.title } });
    return this.presentTask(t, await this.people([t.assigneeId, t.createdById]));
  }

  async updateTask(a: Actor, id: string, input: { title?: string; description?: string | null; status?: TaskStatus; dueAt?: string | null; remindAt?: string | null; assigneeId?: string }) {
    const t = await this.prisma.task.findUnique({ where: { id } });
    if (!t || t.organizationId !== a.organizationId) throw Errors.notFound('Task');
    await this.policy.assertMembershipAccess(a, 'tasks.manage', { membershipId: t.assigneeId, organizationId: t.organizationId }, 'Task');
    if (input.assigneeId && input.assigneeId !== t.assigneeId) await this.assertAssignable(a, input.assigneeId);
    const done = input.status === 'DONE' || input.status === 'CANCELLED';
    const u = await this.prisma.task.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.status ? { status: input.status, completedAt: done ? new Date() : null } : {}),
        ...(input.dueAt !== undefined ? { dueAt: input.dueAt ? new Date(input.dueAt) : null } : {}),
        ...(input.remindAt !== undefined ? { remindAt: input.remindAt ? new Date(input.remindAt) : null } : {}),
        ...(input.assigneeId ? { assigneeId: input.assigneeId } : {}),
      },
    });
    if (input.assigneeId && input.assigneeId !== t.assigneeId && input.assigneeId !== a.membershipId) this.events.emit({ type: 'task.assigned', organizationId: a.organizationId, payload: { taskId: id, assigneeId: input.assigneeId, title: u.title } });
    return this.presentTask(u, await this.people([u.assigneeId, u.createdById]));
  }

  /** Worker job: sends due reminders once. */
  async sendTaskReminders() {
    const due = await this.prisma.task.findMany({ where: { remindAt: { lte: new Date() }, status: { in: ['OPEN', 'IN_PROGRESS'] } }, take: 500 });
    for (const t of due) {
      const claimed = await this.prisma.task.updateMany({ where: { id: t.id, remindAt: t.remindAt }, data: { remindAt: null } });
      if (claimed.count) this.events.emit({ type: 'task.reminder', organizationId: t.organizationId, payload: { taskId: t.id, assigneeId: t.assigneeId, title: t.title } });
    }
    return { reminded: due.length };
  }

  private async assertAssignable(a: Actor, membershipId: string) {
    const m = await this.prisma.membership.findFirst({ where: { id: membershipId, organizationId: a.organizationId, status: 'ACTIVE' } });
    if (!m) throw Errors.validation({ assigneeId: 'Unknown team member' });
    await this.policy.assertMembershipAccess(a, 'tasks.manage', { membershipId, organizationId: a.organizationId }, 'Team member').catch(() => {
      throw Errors.validation({ assigneeId: 'You can only assign tasks to yourself or people in your team' });
    });
  }

  private presentTask(t: { id: string; title: string; description: string | null; status: TaskStatus; dueAt: Date | null; remindAt: Date | null; relatedType: string | null; relatedId: string | null; assigneeId: string; createdById: string; createdAt: Date; completedAt: Date | null }, people: Map<string, Person>) {
    return { id: t.id, title: t.title, description: t.description, status: t.status, dueAt: t.dueAt, remindAt: t.remindAt, related: t.relatedType ? { type: t.relatedType, id: t.relatedId } : null, assignee: people.get(t.assigneeId) ?? null, createdBy: people.get(t.createdById) ?? null, createdAt: t.createdAt, completedAt: t.completedAt, overdue: !!t.dueAt && t.dueAt < new Date() && !t.completedAt };
  }

  // ─── Tags ────────────────────────────────────────────────────────────────

  listTags(a: Actor) {
    this.rbac.require(a, 'users.read');
    return this.prisma.tag.findMany({ where: { organizationId: a.organizationId }, orderBy: { name: 'asc' }, select: { id: true, name: true, color: true, _count: { select: { memberships: true } } } });
  }

  async createTag(a: Actor, input: { name: string; color?: string }) {
    this.rbac.require(a, 'users.update');
    const id = newId('tag');
    try {
      const t = await this.prisma.tag.create({ data: { id, organizationId: a.organizationId, name: input.name, color: input.color ?? null } });
      await this.audit.record({ action: 'tag.create', resourceType: 'tag', resourceId: id, after: input });
      return t;
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw Errors.conflict('A tag with this name already exists');
      throw e;
    }
  }

  async setUserTags(a: Actor, membershipId: string, tagIds: string[]) {
    const m = await this.prisma.membership.findUnique({ where: { id: membershipId } });
    if (!m) throw Errors.notFound('User');
    await this.policy.assertMembershipAccess(a, 'users.update', { membershipId, organizationId: m.organizationId }, 'User');
    const tags = await this.prisma.tag.findMany({ where: { id: { in: tagIds }, organizationId: m.organizationId }, select: { id: true } });
    if (tags.length !== new Set(tagIds).size) throw Errors.validation({ tagIds: 'Unknown tag' });
    const before = await this.prisma.membershipTag.findMany({ where: { membershipId }, select: { tagId: true } });
    await this.prisma.$transaction([
      this.prisma.membershipTag.deleteMany({ where: { membershipId } }),
      this.prisma.membershipTag.createMany({ data: tags.map((t) => ({ membershipId, tagId: t.id })) }),
    ]);
    await this.audit.record({ action: 'user.tags_set', resourceType: 'membership', resourceId: membershipId, before: before.map((t) => t.tagId), after: tags.map((t) => t.id) });
    return this.prisma.tag.findMany({ where: { memberships: { some: { membershipId } } }, select: { id: true, name: true, color: true } });
  }

  // ─── Risk ────────────────────────────────────────────────────────────────

  /** Signals are scoped by the membership that owns the subject; org-level signals (no owner) need org scope. */
  private async riskOwnerFilter(a: Actor, permission: 'fraud.read' | 'fraud.review') {
    return this.policy.membershipFilter(a, permission);
  }

  private async subjectOwner(subjectType: string, subjectId: string): Promise<string | null> {
    if (subjectType === 'click') return (await this.prisma.click.findUnique({ where: { id: subjectId }, select: { ownerMembershipId: true } }))?.ownerMembershipId ?? null;
    if (subjectType === 'conversion') return (await this.prisma.conversion.findUnique({ where: { id: subjectId }, select: { ownerMembershipId: true } }))?.ownerMembershipId ?? null;
    if (subjectType === 'campaign') return (await this.prisma.campaign.findUnique({ where: { id: subjectId }, select: { ownerMembershipId: true } }))?.ownerMembershipId ?? null;
    if (subjectType === 'membership') return subjectId;
    return null;
  }

  private async assertSubjectAccess(a: Actor, permission: 'fraud.read' | 'fraud.review', organizationId: string, subjectType: string, subjectId: string) {
    const owner = await this.subjectOwner(subjectType, subjectId);
    if (owner) return this.policy.assertMembershipAccess(a, permission, { membershipId: owner, organizationId }, 'Risk item');
    const scope = this.rbac.require(a, permission);
    if (!(scope === 'platform' || (scope === 'org' && organizationId === a.organizationId))) throw Errors.notFound('Risk item');
  }

  async listSignals(a: Actor, q: { detector?: string; severity?: 'LOW' | 'MEDIUM' | 'HIGH'; open?: boolean; limit: number; cursor?: string }) {
    const visible = await this.riskOwnerFilter(a, 'fraud.read');
    const rows = await this.prisma.riskSignal.findMany({
      where: { organizationId: a.organizationId, ...(q.detector ? { detector: q.detector } : {}), ...(q.severity ? { severity: q.severity } : {}), ...(q.open ? { caseId: null } : {}), ...(q.cursor ? { id: { lt: q.cursor } } : {}) },
      orderBy: { id: 'desc' }, take: visible ? 1000 : q.limit + 1,
    });
    let filtered = rows;
    if (visible) {
      const allowed = new Set(visible.in);
      const owners = await Promise.all(rows.map((r) => this.subjectOwner(r.subjectType, r.subjectId)));
      filtered = rows.filter((_, i) => owners[i] && allowed.has(owners[i]!));
    }
    const items = filtered.slice(0, q.limit);
    return { items, next: filtered.length > q.limit ? items[items.length - 1]!.id : null };
  }

  async listCases(a: Actor, q: { status?: RiskCaseStatus; limit: number; cursor?: string }) {
    const scope = this.rbac.require(a, 'fraud.read');
    const rows = await this.prisma.riskCase.findMany({
      where: { organizationId: a.organizationId, ...(q.status ? { status: q.status } : { status: { in: ['OPEN', 'UNDER_REVIEW'] } }), ...(q.cursor ? { id: { lt: q.cursor } } : {}) },
      orderBy: { id: 'desc' }, take: scope === 'org' || scope === 'platform' ? q.limit + 1 : 1000, include: { _count: { select: { signals: true } } },
    });
    let filtered = rows;
    if (scope !== 'org' && scope !== 'platform') {
      const visible = await this.riskOwnerFilter(a, 'fraud.read');
      const allowed = new Set(visible!.in);
      const owners = await Promise.all(rows.map((r) => this.subjectOwner(r.subjectType, r.subjectId)));
      filtered = rows.filter((_, i) => owners[i] && allowed.has(owners[i]!));
    }
    const items = filtered.slice(0, q.limit);
    const people = await this.people(items.map((c) => c.assigneeId));
    return { items: items.map((c) => ({ ...c, signalCount: c._count.signals, _count: undefined, assignee: c.assigneeId ? people.get(c.assigneeId) ?? null : null })), next: filtered.length > q.limit ? items[items.length - 1]!.id : null };
  }

  async openCase(a: Actor, input: { signalIds: string[] }) {
    const signals = await this.prisma.riskSignal.findMany({ where: { id: { in: input.signalIds }, organizationId: a.organizationId } });
    if (signals.length !== new Set(input.signalIds).size) throw Errors.validation({ signalIds: 'Unknown signal' });
    const subjects = new Set(signals.map((s) => `${s.subjectType}:${s.subjectId}`));
    if (subjects.size !== 1) throw Errors.validation({ signalIds: 'All signals in a case must concern the same subject' });
    if (signals.some((s) => s.caseId)) throw Errors.conflict('Some signals already belong to a case');
    const s0 = signals[0]!;
    await this.assertSubjectAccess(a, 'fraud.review', a.organizationId, s0.subjectType, s0.subjectId);
    const id = newId('riskCase');
    await this.prisma.$transaction(async (tx) => {
      await tx.riskCase.create({ data: { id, organizationId: a.organizationId, subjectType: s0.subjectType, subjectId: s0.subjectId, status: 'UNDER_REVIEW', assigneeId: a.membershipId } });
      const r = await tx.riskSignal.updateMany({ where: { id: { in: input.signalIds }, caseId: null }, data: { caseId: id } });
      if (r.count !== signals.length) throw Errors.conflict('Some signals already belong to a case');
      await this.audit.record({ action: 'risk.case_open', resourceType: 'risk_case', resourceId: id, after: { signalIds: input.signalIds } }, tx);
    });
    return this.getCase(a, id);
  }

  async getCase(a: Actor, id: string) {
    const c = await this.prisma.riskCase.findUnique({ where: { id }, include: { signals: { orderBy: { createdAt: 'asc' } } } });
    if (!c || c.organizationId !== a.organizationId) throw Errors.notFound('Risk case');
    await this.assertSubjectAccess(a, 'fraud.read', c.organizationId, c.subjectType, c.subjectId);
    const notes = await this.prisma.internalNote.findMany({ where: { organizationId: c.organizationId, subjectType: 'risk_case', subjectId: id }, orderBy: { createdAt: 'asc' } });
    const people = await this.people([c.assigneeId, c.decidedById, ...notes.map((n) => n.authorId)]);
    return {
      ...c, assignee: c.assigneeId ? people.get(c.assigneeId) ?? null : null, decidedBy: c.decidedById ? people.get(c.decidedById) ?? null : null,
      notes: notes.map((n) => ({ id: n.id, body: n.body, createdAt: n.createdAt, author: people.get(n.authorId) ?? null })),
      canDecide: !!scopeOf(a, 'fraud.review') && (c.status === 'OPEN' || c.status === 'UNDER_REVIEW'),
    };
  }

  async addCaseNote(a: Actor, id: string, body: string) {
    const c = await this.getCase(a, id);
    this.rbac.require(a, 'fraud.review');
    await this.prisma.internalNote.create({ data: { id: newId('note'), organizationId: c.organizationId, subjectType: 'risk_case', subjectId: id, authorId: a.membershipId, body } });
    return this.getCase(a, id);
  }

  /** Decision is explainable: reason required, recorded with the actor, audited. Confirming does not auto-reject anything; follow-up actions (reverse conversions, suspend) are separate, permission-checked operations. */
  async decideCase(a: Actor, id: string, decision: 'CONFIRMED' | 'DISMISSED', reason: string) {
    const c = await this.prisma.riskCase.findUnique({ where: { id } });
    if (!c || c.organizationId !== a.organizationId) throw Errors.notFound('Risk case');
    await this.assertSubjectAccess(a, 'fraud.review', c.organizationId, c.subjectType, c.subjectId);
    if (c.status === 'CONFIRMED' || c.status === 'DISMISSED') throw Errors.custom('CASE_DECIDED', 409, 'This case has already been decided');
    await this.prisma.$transaction(async (tx) => {
      await tx.riskCase.update({ where: { id }, data: { status: decision, decision, decisionReason: reason, decidedById: a.membershipId, decidedAt: new Date() } });
      await this.audit.record({ action: 'risk.case_decide', resourceType: 'risk_case', resourceId: id, before: { status: c.status }, after: { status: decision, reason } }, tx);
    });
    return this.getCase(a, id);
  }

  // ─── Work Panel summary & team ────────────────────────────────────────────

  async summary(a: Actor) {
    const has = (p: Parameters<typeof scopeOf>[1]) => !!scopeOf(a, p);
    const scoped = async (p: Parameters<typeof scopeOf>[1]) => (has(p) ? this.policy.membershipFilter(a, p) : null);
    const org = a.organizationId;
    const since = new Date(Date.now() - 24 * 3600_000);
    const [users, camps, support, fin, tasks, conv] = await Promise.all([scoped('users.read'), scoped('campaigns.read'), scoped('support.read'), scoped('finance.read'), scoped('tasks.manage'), scoped('conversions.read')]);
    const owner = (f: { in: string[] } | undefined) => (f ? { in: f.in.filter((x) => x !== a.membershipId) } : undefined);
    const q = {
      assignedCustomers: users !== null ? this.prisma.managerAssignment.count({ where: { organizationId: org, managerMembershipId: a.membershipId, endedAt: null } }) : null,
      activeCampaigns: camps !== null ? this.prisma.campaign.count({ where: { organizationId: org, status: 'ACTIVE', ...(camps ? { ownerMembershipId: owner(camps) } : {}) } }) : null,
      pendingReviews: camps !== null && has('campaigns.approve') ? this.prisma.campaign.count({ where: { organizationId: org, status: 'PENDING_REVIEW', ...(camps ? { ownerMembershipId: owner(camps) } : {}) } }) : null,
      needsAttention: camps !== null ? this.prisma.campaign.count({ where: { organizationId: org, status: { in: ['SUSPENDED', 'PAUSED'] }, ...(camps ? { ownerMembershipId: owner(camps) } : {}) } }) : null,
      openTickets: support !== null && has('support.reply') ? this.prisma.supportTicket.count({ where: { organizationId: org, status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_FOR_INTERNAL'] }, ...(support ? { OR: [{ requesterId: owner(support) }, { assigneeId: a.membershipId }] } : {}) } }) : null,
      pendingWithdrawals: fin !== null && (has('finance.approve') || has('finance.payout')) ? this.prisma.withdrawal.count({ where: { organizationId: org, status: { in: ['REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'PROCESSING'] }, ...(fin ? { membershipId: owner(fin) } : {}) } }) : null,
      pendingDeposits: fin !== null && has('finance.approve') ? this.prisma.deposit.count({ where: { organizationId: org, status: { in: ['AWAITING_PAYMENT', 'PROCESSING'] }, ...(fin ? { membershipId: owner(fin) } : {}) } }) : null,
      pendingApprovals: has('finance.approve.second') || has('finance.approve') ? this.prisma.approvalRequest.count({ where: { organizationId: org, status: 'PENDING', NOT: { requestedById: a.membershipId } } }) : null,
      conversions24h: conv !== null ? this.prisma.conversion.count({ where: { organizationId: org, createdAt: { gte: since }, ...(conv ? { ownerMembershipId: owner(conv) } : {}) } }) : null,
      pendingConversions: conv !== null && has('conversions.review') ? this.prisma.conversion.count({ where: { organizationId: org, status: 'PENDING', ...(conv ? { ownerMembershipId: owner(conv) } : {}) } }) : null,
      myOpenTasks: tasks !== null ? this.prisma.task.count({ where: { organizationId: org, assigneeId: a.membershipId, status: { in: ['OPEN', 'IN_PROGRESS'] } } }) : null,
      overdueTasks: tasks !== null ? this.prisma.task.count({ where: { organizationId: org, assigneeId: a.membershipId, status: { in: ['OPEN', 'IN_PROGRESS'] }, dueAt: { lt: new Date() } } }) : null,
      pendingCreatives: has('creatives.review') ? this.prisma.creative.count({ where: { organizationId: org, status: 'PENDING_REVIEW' } }) : null,
      pendingAccessRequests: has('offers.access.review') ? this.prisma.offerAccessRequest.count({ where: { organizationId: org, status: 'PENDING' } }) : null,
      openRiskCases: has('fraud.read') ? this.prisma.riskCase.count({ where: { organizationId: org, status: { in: ['OPEN', 'UNDER_REVIEW'] } } }) : null,
    };
    const entries = await Promise.all(Object.entries(q).map(async ([k, v]) => [k, v === null ? null : await v] as const));
    return Object.fromEntries(entries) as Record<keyof typeof q, number | null>;
  }

  /** Workload per member the actor can see (team scope: teammates; org: everyone with a staff role). */
  async teamWorkload(a: Actor) {
    const scope = this.rbac.require(a, 'team.read');
    let ids: string[];
    if (scope === 'org' || scope === 'platform') {
      const staff = await this.prisma.membership.findMany({ where: { organizationId: a.organizationId, status: 'ACTIVE', roles: { some: { role: { key: { not: 'user' } } } } }, select: { id: true } });
      ids = staff.map((s) => s.id);
    } else if (scope === 'team') {
      const myTeams = await this.prisma.teamMember.findMany({ where: { membershipId: a.membershipId }, select: { teamId: true } });
      const mates = await this.prisma.teamMember.findMany({ where: { teamId: { in: myTeams.map((t) => t.teamId) } }, select: { membershipId: true } });
      ids = [...new Set([a.membershipId, ...mates.map((m) => m.membershipId)])];
    } else ids = [a.membershipId];
    const people = await this.people(ids);
    const now = new Date();
    const rows = await Promise.all(ids.map(async (id) => {
      const customers = (await this.prisma.managerAssignment.findMany({ where: { organizationId: a.organizationId, managerMembershipId: id, endedAt: null }, select: { customerMembershipId: true } })).map((c) => c.customerMembershipId);
      const [openTickets, pendingReviews, activeCampaigns, openTasks, overdueTasks, actions7d] = await Promise.all([
        this.prisma.supportTicket.count({ where: { organizationId: a.organizationId, assigneeId: id, status: { notIn: ['RESOLVED', 'CLOSED'] } } }),
        this.prisma.campaign.count({ where: { organizationId: a.organizationId, ownerMembershipId: { in: customers }, status: 'PENDING_REVIEW' } }),
        this.prisma.campaign.count({ where: { organizationId: a.organizationId, ownerMembershipId: { in: customers }, status: 'ACTIVE' } }),
        this.prisma.task.count({ where: { organizationId: a.organizationId, assigneeId: id, status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
        this.prisma.task.count({ where: { organizationId: a.organizationId, assigneeId: id, status: { in: ['OPEN', 'IN_PROGRESS'] }, dueAt: { lt: now } } }),
        this.prisma.auditLog.count({ where: { organizationId: a.organizationId, actorMembershipId: id, createdAt: { gte: new Date(Date.now() - 7 * 86400_000) } } }),
      ]);
      return { member: people.get(id) ?? { membershipId: id, displayName: 'Unknown' }, assignedCustomers: customers.length, openTickets, pendingReviews, activeCampaigns, openTasks, overdueTasks, actions7d };
    }));
    return rows.sort((x, y) => x.member.displayName.localeCompare(y.member.displayName));
  }

  private async people(ids: Array<string | null>) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    const ms = await this.prisma.membership.findMany({ where: { id: { in: unique } }, select: PERSON });
    return new Map<string, Person>(ms.map((m) => [m.id, { membershipId: m.id, displayName: m.user.displayName, email: m.user.email }]));
  }
}

interface Person { membershipId: string; displayName: string; email?: string }
