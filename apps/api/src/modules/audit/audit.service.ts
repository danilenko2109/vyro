import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../common/prisma.service.js';
import { ctx } from '../../common/request-context.js';
import { newId } from '../../common/ids.js';

export interface AuditInput {
  action: string;
  resourceType: string;
  resourceId?: string;
  organizationId?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
  /** Override actor (e.g. during login, before an actor exists). */
  actorUserId?: string;
}

const json = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))) as object));
const REDACT = /password|secret|token|hash|credential/i;
const redact = (v: unknown): unknown => {
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(redact);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, REDACT.test(k) ? '[redacted]' : redact(x)]));
};

/** Append-only audit trail. Pass the transaction client so the audit row commits atomically with the change. */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput, tx?: Tx) {
    const c = ctx();
    const a = c?.actor;
    await (tx ?? this.prisma).auditLog.create({
      data: {
        id: newId('audit'),
        organizationId: input.organizationId === undefined ? (a?.organizationId ?? null) : input.organizationId,
        actorUserId: input.actorUserId ?? a?.userId ?? null,
        actorMembershipId: a?.membershipId ?? null,
        actorChannel: a?.channel ?? c?.channel ?? 'system',
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        before: json(redact(input.before)),
        after: json(redact(input.after)),
        metadata: json(input.metadata),
        ipAddress: c?.ip ?? null,
        userAgent: c?.userAgent ?? null,
        requestId: c?.requestId ?? null,
      },
    });
  }
}
