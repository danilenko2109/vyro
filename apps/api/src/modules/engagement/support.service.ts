import { Injectable } from '@nestjs/common';
import type { PermissionCode } from '@vyra/shared';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { AuditService } from '../audit/audit.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import { scopeOf, type Actor } from '../rbac/actor.js';
import { NotificationsService } from './notifications.service.js';
import type { TicketPriority, TicketStatus } from '../../generated/prisma/enums.js';

export const TICKET_CATEGORIES = ['account', 'campaign', 'finance', 'tracking', 'offer', 'technical', 'other'] as const;
const CLOSED: TicketStatus[] = ['RESOLVED', 'CLOSED'];

export interface CreateTicket { subject: string; category: (typeof TICKET_CATEGORIES)[number]; priority?: TicketPriority; body: string; relatedType?: 'campaign' | 'withdrawal' | 'deposit' | 'conversion' | 'offer'; relatedId?: string }
export interface TicketQuery { status?: TicketStatus; mine?: boolean; assignedToMe?: boolean; limit: number; cursor?: string }

/**
 * Support tickets. The requester is a membership; staff see tickets of customers inside their
 * `support.read` scope (own < assigned < team < org). Internal notes are never returned to someone
 * who cannot reply as staff, and a customer can never write one.
 */
@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService, private readonly policy: PolicyService, private readonly rbac: RbacService,
    private readonly audit: AuditService, private readonly notifications: NotificationsService,
  ) {}

  async create(a: Actor, input: CreateTicket) {
    this.rbac.require(a, 'support.create');
    if (!!input.relatedType !== !!input.relatedId) throw Errors.validation({ relatedId: 'Give both the related type and id, or neither' });
    if (input.relatedType) await this.assertRelatedOwned(a, input.relatedType, input.relatedId!);
    const id = newId('ticket');
    const t = await this.prisma.$transaction(async (tx) => {
      const t = await tx.supportTicket.create({
        data: { id, organizationId: a.organizationId, requesterId: a.membershipId, subject: input.subject, category: input.category, priority: input.priority ?? 'NORMAL', relatedType: input.relatedType ?? null, relatedId: input.relatedId ?? null },
      });
      await tx.supportMessage.create({ data: { id: newId('message'), ticketId: id, authorId: a.membershipId, body: input.body, channel: a.channel === 'telegram' ? 'telegram' : 'web' } });
      await this.audit.record({ action: 'support.ticket_create', resourceType: 'support_ticket', resourceId: id, after: { subject: input.subject, category: input.category } }, tx);
      return t;
    });
    await this.notifyStaff(t, `New ticket #${t.publicId}`, input.subject);
    return this.get(a, id);
  }

  async list(a: Actor, q: TicketQuery) {
    const visible = await this.policy.membershipFilter(a, 'support.read');
    const rows = await this.prisma.supportTicket.findMany({
      where: {
        organizationId: a.organizationId,
        ...(visible ? { OR: [{ requesterId: visible }, { assigneeId: a.membershipId }] } : {}),
        ...(q.mine ? { requesterId: a.membershipId } : {}),
        ...(q.assignedToMe ? { assigneeId: a.membershipId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.cursor ? { id: { lt: q.cursor } } : {}),
      },
      orderBy: { id: 'desc' }, take: q.limit + 1,
      include: { messages: { where: { isInternal: false }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true, authorId: true } } },
    });
    const items = rows.slice(0, q.limit);
    const people = await this.people(items.flatMap((t) => [t.requesterId, t.assigneeId]));
    return {
      items: items.map((t) => ({ ...this.present(t, people), lastMessageAt: t.messages[0]?.createdAt ?? t.createdAt, awaitingReplyFrom: t.messages[0]?.authorId === t.requesterId ? 'support' : 'customer' })),
      next: rows.length > q.limit ? items[items.length - 1]!.id : null,
    };
  }

  async get(a: Actor, id: string) {
    const t = await this.load(a, id);
    const staff = this.isStaffOn(a, t);
    const messages = await this.prisma.supportMessage.findMany({ where: { ticketId: id, ...(staff ? {} : { isInternal: false }) }, orderBy: { createdAt: 'asc' } });
    const people = await this.people([t.requesterId, t.assigneeId, ...messages.map((m) => m.authorId)]);
    return {
      ...this.present(t, people),
      messages: messages.map((m) => ({ id: m.id, body: m.body, isInternal: m.isInternal, channel: m.channel, createdAt: m.createdAt, author: people.get(m.authorId) ?? null, fromSupport: m.authorId !== t.requesterId })),
      // UI hints only; every action is re-authorized.
      canReplyAsStaff: staff, canManage: staff && this.canOn(a, 'support.assign'),
    };
  }

  async reply(a: Actor, id: string, input: { body: string; internal?: boolean }) {
    const t = await this.load(a, id);
    const asRequester = t.requesterId === a.membershipId;
    if (asRequester) {
      if (input.internal) throw Errors.forbidden('Internal notes are for support staff');
      this.rbac.require(a, 'support.create');
      if (t.status === 'CLOSED') throw Errors.custom('TICKET_CLOSED', 409, 'This ticket is closed. Open a new ticket instead.');
    } else if (!(t.assigneeId === a.membershipId && a.grants.has('support.reply'))) {
      await this.policy.assertMembershipAccess(a, 'support.reply', { membershipId: t.requesterId, organizationId: t.organizationId }, 'Ticket');
    }
    const now = new Date();
    const status: TicketStatus | undefined = input.internal ? undefined : asRequester ? (t.status === 'WAITING_FOR_USER' || t.status === 'RESOLVED' ? 'OPEN' : undefined) : (t.status === 'CLOSED' ? undefined : 'WAITING_FOR_USER');
    await this.prisma.$transaction(async (tx) => {
      await tx.supportMessage.create({ data: { id: newId('message'), ticketId: id, authorId: a.membershipId, body: input.body, isInternal: !!input.internal, channel: a.channel === 'telegram' ? 'telegram' : 'web' } });
      await tx.supportTicket.update({
        where: { id },
        data: {
          ...(status ? { status, ...(status === 'OPEN' ? { resolvedAt: null } : {}) } : {}),
          ...(!asRequester && !input.internal && !t.firstResponseAt ? { firstResponseAt: now } : {}),
          ...(!asRequester && !t.assigneeId && !input.internal ? { assigneeId: a.membershipId } : {}),
        },
      });
    });
    if (input.internal) {
      if (t.assigneeId && t.assigneeId !== a.membershipId) await this.notifications.notify({ membershipId: t.assigneeId, category: 'SUPPORT', type: 'support.ticket', title: `Internal note on #${t.publicId}`, body: t.subject, link: `/work/support/${id}` });
    } else if (asRequester) {
      await this.notifyStaff(t, `New message on #${t.publicId}`, t.subject);
    } else {
      await this.notifications.notify({ membershipId: t.requesterId, category: 'SUPPORT', type: 'support.reply', title: `Support replied to #${t.publicId}`, body: t.subject, link: `/app/support/${id}` });
    }
    return this.get(a, id);
  }

  /** Staff: change status, priority or assignee. */
  async manage(a: Actor, id: string, input: { status?: TicketStatus; priority?: TicketPriority; assigneeId?: string | null }) {
    const t = await this.load(a, id);
    await this.policy.assertMembershipAccess(a, 'support.assign', { membershipId: t.requesterId, organizationId: t.organizationId }, 'Ticket');
    if (input.assigneeId) {
      const m = await this.prisma.membership.findFirst({ where: { id: input.assigneeId, organizationId: t.organizationId, status: 'ACTIVE' } });
      if (!m) throw Errors.validation({ assigneeId: 'Unknown team member' });
      const grants = await this.rbac.grantsFor(m.id);
      if (!grants.has('support.reply')) throw Errors.validation({ assigneeId: 'This person cannot answer tickets' });
    }
    const data = {
      ...(input.status ? { status: input.status, resolvedAt: CLOSED.includes(input.status) ? (t.resolvedAt ?? new Date()) : null } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : {}),
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.supportTicket.update({ where: { id }, data });
      await this.audit.record({ action: 'support.ticket_update', resourceType: 'support_ticket', resourceId: id, before: { status: t.status, priority: t.priority, assigneeId: t.assigneeId }, after: input }, tx);
    });
    if (input.assigneeId && input.assigneeId !== a.membershipId && input.assigneeId !== t.assigneeId) {
      await this.notifications.notify({ membershipId: input.assigneeId, category: 'SUPPORT', type: 'support.ticket', title: `Ticket #${t.publicId} assigned to you`, body: t.subject, link: `/work/support/${id}` });
    }
    if (input.status && CLOSED.includes(input.status) && !CLOSED.includes(t.status)) {
      await this.notifications.notify({ membershipId: t.requesterId, category: 'SUPPORT', type: 'support.reply', title: `Ticket #${t.publicId} resolved`, body: `${t.subject}. Reply if you still need help.`, link: `/app/support/${id}` });
    }
    return this.get(a, id);
  }

  /** Requester marks their own ticket solved. */
  async resolveOwn(a: Actor, id: string) {
    const t = await this.load(a, id);
    if (t.requesterId !== a.membershipId) throw Errors.notFound('Ticket');
    if (CLOSED.includes(t.status)) return this.get(a, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.supportTicket.update({ where: { id }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
      await this.audit.record({ action: 'support.ticket_resolve', resourceType: 'support_ticket', resourceId: id, before: { status: t.status }, after: { status: 'RESOLVED' } }, tx);
    });
    return this.get(a, id);
  }

  /** Members who can be assigned tickets (for the staff UI). */
  async agents(a: Actor) {
    this.rbac.require(a, 'support.assign');
    const ms = await this.prisma.membership.findMany({
      where: { organizationId: a.organizationId, status: 'ACTIVE', roles: { some: { role: { permissions: { some: { permissionCode: 'support.reply' } } } } } },
      select: { id: true, user: { select: { displayName: true, email: true } } }, orderBy: { createdAt: 'asc' }, take: 500,
    });
    return ms.map((m) => ({ membershipId: m.id, displayName: m.user.displayName, email: m.user.email }));
  }

  // ---------------------------------------------------------------------------------------------

  private async load(a: Actor, id: string) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (!t || t.organizationId !== a.organizationId && !a.isPlatformStaff) throw Errors.notFound('Ticket');
    if (t.assigneeId === a.membershipId && a.grants.has('support.reply')) return t;
    await this.policy.assertMembershipAccess(a, 'support.read', { membershipId: t.requesterId, organizationId: t.organizationId }, 'Ticket');
    return t;
  }

  /** Staff view: the actor answers this ticket rather than having opened it. */
  private isStaffOn(a: Actor, t: { requesterId: string }) {
    return t.requesterId !== a.membershipId && this.canOn(a, 'support.reply');
  }

  private canOn(a: Actor, p: PermissionCode) {
    const s = scopeOf(a, p);
    return !!s && s !== 'own';
  }

  private async assertRelatedOwned(a: Actor, type: NonNullable<CreateTicket['relatedType']>, id: string) {
    const own = { organizationId: a.organizationId, id };
    const found =
      type === 'campaign' ? await this.prisma.campaign.findFirst({ where: { ...own, ownerMembershipId: a.membershipId }, select: { id: true } })
      : type === 'withdrawal' ? await this.prisma.withdrawal.findFirst({ where: { ...own, membershipId: a.membershipId }, select: { id: true } })
      : type === 'deposit' ? await this.prisma.deposit.findFirst({ where: { ...own, membershipId: a.membershipId }, select: { id: true } })
      : type === 'conversion' ? await this.prisma.conversion.findFirst({ where: { ...own, ownerMembershipId: a.membershipId }, select: { id: true } })
      : await this.prisma.offer.findFirst({ where: { ...own }, select: { id: true } });
    if (!found) throw Errors.validation({ relatedId: 'Not found among your records' });
  }

  /** Assignee if set; otherwise the requester's active managers. */
  private async notifyStaff(t: { id: string; organizationId: string; requesterId: string; assigneeId: string | null; publicId: number }, title: string, body: string) {
    const to = t.assigneeId ? [t.assigneeId]
      : (await this.prisma.managerAssignment.findMany({ where: { organizationId: t.organizationId, customerMembershipId: t.requesterId, endedAt: null }, select: { managerMembershipId: true } })).map((m) => m.managerMembershipId);
    for (const m of to) if (m !== t.requesterId) await this.notifications.notify({ membershipId: m, category: 'SUPPORT', type: 'support.ticket', title, body, link: `/work/support/${t.id}` });
  }

  private async people(ids: Array<string | null>) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    const ms = await this.prisma.membership.findMany({ where: { id: { in: unique } }, select: { id: true, user: { select: { displayName: true } } } });
    return new Map(ms.map((m) => [m.id, { membershipId: m.id, displayName: m.user.displayName }]));
  }

  private present(t: { id: string; publicId: number; subject: string; category: string; priority: TicketPriority; status: TicketStatus; requesterId: string; assigneeId: string | null; relatedType: string | null; relatedId: string | null; firstResponseAt: Date | null; resolvedAt: Date | null; createdAt: Date; updatedAt: Date }, people: Map<string, { membershipId: string; displayName: string }>) {
    return {
      id: t.id, number: t.publicId, subject: t.subject, category: t.category, priority: t.priority, status: t.status,
      requester: people.get(t.requesterId) ?? null, assignee: t.assigneeId ? people.get(t.assigneeId) ?? null : null,
      related: t.relatedType ? { type: t.relatedType, id: t.relatedId } : null,
      firstResponseAt: t.firstResponseAt, resolvedAt: t.resolvedAt, createdAt: t.createdAt, updatedAt: t.updatedAt,
    };
  }
}
