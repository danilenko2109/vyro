import { Injectable } from '@nestjs/common';
import type { PermissionCode } from '@vyra/shared';
import { PrismaService, type Tx } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { SettingsService } from '../../common/settings.service.js';
import { DomainEvents } from '../../common/events.js';
import { AuditService } from '../audit/audit.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { Actor } from '../rbac/actor.js';

type Executor = (tx: Tx, request: { id: string; organizationId: string; resourceId: string; payload: Record<string, unknown>; requestedById: string }, approver: Actor) => Promise<unknown>;

/**
 * Four-eyes approvals for high-risk actions. The requester records intent; a different person
 * holding the required permission approves, which executes the registered action atomically.
 * Usable from the web and from Telegram (same service, same checks).
 */
@Injectable()
export class ApprovalsService {
  private readonly executors = new Map<string, Executor>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly rbac: RbacService,
    private readonly settings: SettingsService,
    private readonly events: DomainEvents,
  ) {}

  register(action: string, exec: Executor) {
    this.executors.set(action, exec);
  }

  async request(tx: Tx, a: Actor, input: { action: string; resourceType: string; resourceId: string; payload: Record<string, unknown>; requiredPermission: PermissionCode }) {
    if (!this.executors.has(input.action)) throw new Error(`No executor registered for ${input.action}`);
    const open = await tx.approvalRequest.findFirst({ where: { organizationId: a.organizationId, action: input.action, resourceId: input.resourceId, status: 'PENDING' } });
    if (open) throw Errors.custom('APPROVAL_ALREADY_PENDING', 409, 'A second approval is already pending for this item', { approvalRequestId: open.id });
    const ttl = await this.settings.get(a.organizationId, 'finance.approval_request_ttl_hours', tx);
    const r = await tx.approvalRequest.create({
      data: {
        id: newId('approvalRequest'), organizationId: a.organizationId, action: input.action, resourceType: input.resourceType, resourceId: input.resourceId,
        payload: JSON.parse(JSON.stringify(input.payload, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))), requestedById: a.membershipId,
        requiredPermission: input.requiredPermission, expiresAt: new Date(Date.now() + ttl * 3600_000),
      },
    });
    await this.audit.record({ action: 'approval.requested', resourceType: input.resourceType, resourceId: input.resourceId, metadata: { approvalRequestId: r.id, action: input.action } }, tx);
    this.events.emit({ type: 'approval.requested', organizationId: a.organizationId, payload: { approvalRequestId: r.id, action: input.action, resourceId: input.resourceId } });
    return r;
  }

  async list(a: Actor, status = 'PENDING') {
    const codes = [...a.grants.keys()];
    return this.prisma.approvalRequest.findMany({
      where: { organizationId: a.organizationId, status: status as never, requiredPermission: { in: codes } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
  }

  async decide(a: Actor, id: string, decision: 'APPROVED' | 'REJECTED', reason?: string) {
    const r = await this.prisma.approvalRequest.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!r) throw Errors.notFound('Approval request');
    this.rbac.require(a, r.requiredPermission as PermissionCode);
    this.rbac.requireRecentAuth(a);
    if (r.requestedById === a.membershipId) throw Errors.custom('FOUR_EYES_VIOLATION', 403, 'A different person must give the second approval');
    if (r.status !== 'PENDING') throw Errors.custom('APPROVAL_DECIDED', 409, 'This request was already decided');
    if (r.expiresAt < new Date()) {
      await this.prisma.approvalRequest.update({ where: { id }, data: { status: 'EXPIRED' } });
      throw Errors.custom('APPROVAL_EXPIRED', 409, 'This approval request has expired');
    }
    if (decision === 'REJECTED' && !reason) throw Errors.reasonRequired();
    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.approvalRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: decision, decidedById: a.membershipId, decisionReason: reason ?? null, decidedAt: new Date() } });
      if (claimed.count !== 1) throw Errors.custom('APPROVAL_DECIDED', 409, 'This request was already decided');
      let out: unknown = null;
      if (decision === 'APPROVED') out = await this.executors.get(r.action)!(tx, { id: r.id, organizationId: r.organizationId, resourceId: r.resourceId, payload: r.payload as Record<string, unknown>, requestedById: r.requestedById }, a);
      await this.audit.record({ action: `approval.${decision.toLowerCase()}`, resourceType: r.resourceType, resourceId: r.resourceId, metadata: { approvalRequestId: id, action: r.action, reason } }, tx);
      return out;
    });
    this.events.emit({ type: 'approval.decided', organizationId: a.organizationId, payload: { approvalRequestId: id, action: r.action, decision, resourceId: r.resourceId } });
    return { approvalRequestId: id, decision, result };
  }
}
