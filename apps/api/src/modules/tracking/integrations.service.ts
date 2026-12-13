import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { encrypt, randomToken } from '../../common/crypto.js';
import { AuditService } from '../audit/audit.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { Actor } from '../rbac/actor.js';
import { trackingBase } from './links.service.js';

/**
 * Generic server-to-server postback integrations. Provider-specific connectors (Everflow, CAKE,
 * ad platforms) arrive in Phase 10 and reuse this record. Status starts NOT_CONFIGURED and becomes
 * CONNECTED only after a real postback has been processed.
 */
@Injectable()
export class IntegrationsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly rbac: RbacService) {}

  private present(i: { id: string; kind: string; provider: string; name: string; status: string; config: unknown; postbackKey: string | null; lastSuccessAt: Date | null; lastErrorAt: Date | null; lastError: string | null; createdAt: Date }, hasSecret: boolean, networkId: string | null) {
    return {
      id: i.id, kind: i.kind, provider: i.provider, name: i.name, status: i.status, config: i.config, networkId, signatureRequired: hasSecret,
      postbackUrl: i.postbackKey ? `${trackingBase()}/postback/${i.postbackKey}?click_id={click_id}&txid={transaction_id}&event={event}&status={status}&payout={payout}&currency={currency}${hasSecret ? '&signature={hmac_sha256}' : ''}` : null,
      lastSuccessAt: i.lastSuccessAt, lastErrorAt: i.lastErrorAt, lastError: i.lastError, createdAt: i.createdAt,
    };
  }

  async list(a: Actor) {
    this.rbac.require(a, 'integrations.read');
    const rows = await this.prisma.integration.findMany({ where: { organizationId: a.organizationId }, include: { credentials: { select: { key: true } }, network: { select: { id: true } } }, orderBy: { createdAt: 'desc' } });
    return rows.map((r) => this.present(r, r.credentials.some((c) => c.key === 'postback_secret'), r.network?.id ?? null));
  }

  async get(a: Actor, id: string) {
    this.rbac.require(a, 'integrations.read');
    const r = await this.prisma.integration.findFirst({ where: { id, organizationId: a.organizationId }, include: { credentials: { select: { key: true } }, network: { select: { id: true } }, logs: { orderBy: { createdAt: 'desc' }, take: 50 } } });
    if (!r) throw Errors.notFound('Integration');
    return { ...this.present(r, r.credentials.some((c) => c.key === 'postback_secret'), r.network?.id ?? null), logs: r.logs };
  }

  async createPostbackIntegration(a: Actor, input: { name: string; networkId?: string; defaultEvent?: string; attributionWindowHours?: number; ipAllowlist?: string[] }) {
    this.rbac.require(a, 'integrations.manage');
    if (input.networkId) {
      const n = await this.prisma.affiliateNetwork.findFirst({ where: { id: input.networkId, organizationId: a.organizationId } });
      if (!n) throw Errors.notFound('Network');
      if (n.integrationId) throw Errors.custom('NETWORK_ALREADY_CONNECTED', 409, 'This network already has an integration');
    }
    const id = newId('integration');
    const config = { defaultEvent: input.defaultEvent ?? 'conversion', attributionWindowHours: input.attributionWindowHours ?? 720, ipAllowlist: input.ipAllowlist ?? [] };
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.integration.create({ data: { id, organizationId: a.organizationId, kind: 'AFFILIATE_NETWORK', provider: 'generic_s2s', name: input.name, config, postbackKey: randomToken(24) } });
      if (input.networkId) await tx.affiliateNetwork.update({ where: { id: input.networkId }, data: { integrationId: id } });
      await this.audit.record({ action: 'integration.create', resourceType: 'integration', resourceId: id, after: { name: input.name, provider: 'generic_s2s', networkId: input.networkId ?? null } }, tx);
      return r;
    });
    return this.present(row, false, input.networkId ?? null);
  }

  async updateConfig(a: Actor, id: string, input: { name?: string; defaultEvent?: string; attributionWindowHours?: number; ipAllowlist?: string[]; disabled?: boolean }) {
    this.rbac.require(a, 'integrations.manage');
    const r = await this.prisma.integration.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!r) throw Errors.notFound('Integration');
    const prev = (r.config ?? {}) as Record<string, unknown>;
    const config = { ...prev, ...(input.defaultEvent ? { defaultEvent: input.defaultEvent } : {}), ...(input.attributionWindowHours ? { attributionWindowHours: input.attributionWindowHours } : {}), ...(input.ipAllowlist ? { ipAllowlist: input.ipAllowlist } : {}) };
    const status = input.disabled === true ? 'DISABLED' : input.disabled === false && r.status === 'DISABLED' ? 'NOT_CONFIGURED' : r.status;
    await this.prisma.integration.update({ where: { id }, data: { name: input.name ?? r.name, config, status } });
    await this.audit.record({ action: 'integration.update', resourceType: 'integration', resourceId: id, before: { config: prev, status: r.status }, after: { config, status } });
    return this.get(a, id);
  }

  /** Generates (or rotates) the HMAC secret. Shown once; stored encrypted. */
  async rotatePostbackSecret(a: Actor, id: string) {
    this.rbac.require(a, 'integrations.manage');
    const r = await this.prisma.integration.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!r) throw Errors.notFound('Integration');
    const secret = randomToken(32);
    await this.prisma.integrationCredential.upsert({
      where: { integrationId_key: { integrationId: id, key: 'postback_secret' } },
      create: { id: newId('credential'), integrationId: id, key: 'postback_secret', valueEnc: encrypt(secret) },
      update: { valueEnc: encrypt(secret), rotatedAt: new Date() },
    });
    await this.audit.record({ action: 'integration.secret_rotated', resourceType: 'integration', resourceId: id });
    return { secret, algorithm: 'HMAC-SHA256', signs: 'all query parameters except signature, sorted by name, joined as name=value with &' };
  }

  async postbackLog(a: Actor, q: { integrationId?: string; status?: string; limit: number }) {
    this.rbac.require(a, 'integrations.read');
    return this.prisma.postback.findMany({ where: { organizationId: a.organizationId, ...(q.integrationId ? { integrationId: q.integrationId } : {}), ...(q.status ? { status: q.status as never } : {}) }, orderBy: { receivedAt: 'desc' }, take: q.limit });
  }
}
