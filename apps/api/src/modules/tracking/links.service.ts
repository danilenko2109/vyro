import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService } from '../../common/redis.service.js';
import { DomainEvents } from '../../common/events.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { randomToken } from '../../common/crypto.js';
import { env } from '../../config/env.js';
import { AuditService } from '../audit/audit.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import type { Actor } from '../rbac/actor.js';

/** Everything the redirect needs, cached in Redis so a click costs no database round trip. */
export interface ResolvedLink {
  linkId: string; organizationId: string; campaignId: string; campaignStatus: string; offerId: string; ownerMembershipId: string; trafficSourceId: string;
  networkId: string | null; currency: string; destinationUrl: string; defaultSubs: Record<string, string>; active: boolean;
}

const CACHE_TTL = 60;
const cacheKey = (token: string) => `vyra:tl:${token}`;
export const trackingBase = () => (env().TRACKING_URL ?? env().API_URL).replace(/\/$/, '');

@Injectable()
export class LinksService implements OnModuleInit {
  private readonly log = new Logger('TrackingLinks');
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly events: DomainEvents,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
  ) {}

  onModuleInit() {
    // A paused/cancelled campaign must stop redirecting within moments, not after the cache TTL.
    this.events.on('campaign.status_changed', (e) => this.invalidateCampaign(String(e.payload.campaignId)));
  }

  private present(l: { id: string; token: string; label: string | null; defaultSubs: unknown; isActive: boolean; createdAt: Date; revokedAt: Date | null; campaignId: string }) {
    return { id: l.id, campaignId: l.campaignId, label: l.label, url: `${trackingBase()}/t/${l.token}`, defaultSubs: l.defaultSubs, isActive: l.isActive, createdAt: l.createdAt, revokedAt: l.revokedAt };
  }

  private async campaignFor(a: Actor, campaignId: string, permission: 'tracking.read' | 'tracking.manage') {
    const c = await this.prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!c) throw Errors.notFound('Campaign');
    await this.policy.assertMembershipAccess(a, permission, { membershipId: c.ownerMembershipId, organizationId: c.organizationId }, 'Campaign');
    return c;
  }

  async create(a: Actor, campaignId: string, input: { label?: string; defaultSubs?: Record<string, string> }) {
    const c = await this.campaignFor(a, campaignId, 'tracking.manage');
    if (['CANCELLED', 'COMPLETED', 'ARCHIVED', 'REJECTED'].includes(c.status)) throw Errors.custom('CAMPAIGN_CLOSED', 409, `Links cannot be created for a ${c.status} campaign`);
    const count = await this.prisma.trackingLink.count({ where: { campaignId, isActive: true } });
    if (count >= 50) throw Errors.custom('LIMIT_REACHED', 409, 'A campaign can have at most 50 active tracking links');
    const link = await this.prisma.trackingLink.create({ data: { id: newId('trackingLink'), organizationId: c.organizationId, campaignId, token: randomToken(16), label: input.label ?? null, defaultSubs: input.defaultSubs ?? {} } });
    await this.audit.record({ action: 'tracking_link.create', resourceType: 'campaign', resourceId: campaignId, metadata: { linkId: link.id } });
    return this.present(link);
  }

  async list(a: Actor, campaignId: string) {
    await this.campaignFor(a, campaignId, 'tracking.read');
    const rows = await this.prisma.trackingLink.findMany({ where: { campaignId }, orderBy: { createdAt: 'desc' } });
    return rows.map((r) => this.present(r));
  }

  async revoke(a: Actor, id: string) {
    const l = await this.prisma.trackingLink.findUnique({ where: { id } });
    if (!l) throw Errors.notFound('Tracking link');
    await this.campaignFor(a, l.campaignId, 'tracking.manage');
    const updated = await this.prisma.trackingLink.update({ where: { id }, data: { isActive: false, revokedAt: l.revokedAt ?? new Date() } });
    await this.redis.client.del(cacheKey(l.token)).catch(() => undefined);
    await this.audit.record({ action: 'tracking_link.revoke', resourceType: 'campaign', resourceId: l.campaignId, metadata: { linkId: id } });
    return this.present(updated);
  }

  async invalidateCampaign(campaignId: string) {
    const links = await this.prisma.trackingLink.findMany({ where: { campaignId }, select: { token: true } });
    if (links.length) await this.redis.client.del(...links.map((l) => cacheKey(l.token))).catch((e: Error) => this.log.warn(`cache invalidation failed: ${e.message}`));
  }

  async resolve(token: string): Promise<ResolvedLink | null> {
    if (!/^[A-Za-z0-9_-]{10,64}$/.test(token)) return null;
    const cached = await this.redis.client.get(cacheKey(token)).catch(() => null);
    if (cached) return cached === 'null' ? null : (JSON.parse(cached) as ResolvedLink);
    const l = await this.prisma.trackingLink.findUnique({ where: { token }, include: { campaign: { include: { offer: true } } } });
    const r: ResolvedLink | null = l
      ? {
          linkId: l.id, organizationId: l.organizationId, campaignId: l.campaignId, campaignStatus: l.campaign.status, offerId: l.campaign.offerId,
          ownerMembershipId: l.campaign.ownerMembershipId, trafficSourceId: l.campaign.trafficSourceId, networkId: l.campaign.offer.networkId,
          currency: l.campaign.currency, destinationUrl: l.campaign.offer.destinationUrl, defaultSubs: (l.defaultSubs ?? {}) as Record<string, string>, active: l.isActive,
        }
      : null;
    await this.redis.client.set(cacheKey(token), JSON.stringify(r), 'EX', CACHE_TTL).catch(() => undefined);
    return r;
  }
}
