import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService } from '../../common/redis.service.js';
import { QueueService, QUEUE } from '../../common/queue.service.js';
import { newClickId } from '../../common/ids.js';
import { hashIp, sha256 } from '../../common/crypto.js';
import { env } from '../../config/env.js';
import { PolicyService } from '../rbac/policy.service.js';
import type { Actor } from '../rbac/actor.js';
import { LinksService, type ResolvedLink } from './links.service.js';
import { StatsService } from './stats.service.js';
import { RiskService } from './risk.service.js';
import { classifyUserAgent } from './user-agent.js';

export interface ClickRecord {
  id: string; organizationId: string; campaignId: string; offerId: string; trackingLinkId: string; ownerMembershipId: string; trafficSourceId: string;
  networkId: string | null; currency: string; subs: Record<string, string>; utm: Record<string, string> | null; countryCode: string | null;
  deviceType: string; os: string | null; browser: string | null; ipHash: string | null; userAgentHash: string | null; isUnique: boolean;
  suspicion: Array<{ detector: 'click_velocity' | 'bot_user_agent'; score: number; evidence: Record<string, unknown> }>; createdAt: string;
}

/** Clicks from one visitor (hashed IP) on one campaign within a minute before the click is flagged. */
export const VELOCITY_LIMIT_PER_MIN = 30;
const SUB_KEYS = ['sub1', 'sub2', 'sub3', 'sub4', 'sub5'] as const;
const clip = (v: unknown, n = 200) => (typeof v === 'string' && v.length ? v.slice(0, n) : undefined);

@Injectable()
export class ClicksService {
  private readonly log = new Logger('Clicks');
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queues: QueueService,
    private readonly links: LinksService,
    private readonly stats: StatsService,
    private readonly risk: RiskService,
    private readonly policy: PolicyService,
  ) {}

  /**
   * Redirect hot path: resolve the link from cache, classify the visit, queue the click for
   * persistence and return the advertiser URL. Returns null when the link must not redirect.
   */
  async handleRedirect(token: string, query: Record<string, unknown>, req: { ip?: string; userAgent?: string; headers: Record<string, unknown> }): Promise<string | null> {
    const link = await this.links.resolve(token);
    if (!link || !link.active || link.campaignStatus !== 'ACTIVE') return null;
    const id = newClickId();
    const subs: Record<string, string> = { ...link.defaultSubs };
    for (const k of SUB_KEYS) { const v = clip(query[k]); if (v) subs[k] = v; }
    const utmEntries = Object.entries(query).filter(([k]) => /^utm_[a-z_]{1,30}$/.test(k)).map(([k, v]) => [k, clip(v)] as const).filter(([, v]) => v);
    const ua = classifyUserAgent(req.userAgent);
    const ipHash = hashIp(req.ip) ?? null;
    const geoHeader = env().GEO_COUNTRY_HEADER?.toLowerCase();
    const country = geoHeader ? String(req.headers[geoHeader] ?? '').toUpperCase() : '';
    const suspicion: ClickRecord['suspicion'] = [];
    let isUnique = true;
    if (ipHash) {
      const r = this.redis.client;
      const minute = Math.floor(Date.now() / 60_000);
      const [uq, vel] = await Promise.all([
        r.set(`vyra:uq:${link.campaignId}:${ipHash}`, '1', 'EX', 86_400, 'NX').catch(() => 'OK'),
        r.multi().incr(`vyra:vel:${link.campaignId}:${ipHash}:${minute}`).expire(`vyra:vel:${link.campaignId}:${ipHash}:${minute}`, 120).exec().then((x) => Number(x?.[0]?.[1] ?? 0)).catch(() => 0),
      ]);
      isUnique = uq === 'OK';
      if (vel > VELOCITY_LIMIT_PER_MIN) suspicion.push({ detector: 'click_velocity', score: 40, evidence: { clicksThisMinute: vel, limit: VELOCITY_LIMIT_PER_MIN } });
    }
    if (ua.isBot) suspicion.push({ detector: 'bot_user_agent', score: 30, evidence: { deviceType: ua.deviceType } });

    const record: ClickRecord = {
      id, organizationId: link.organizationId, campaignId: link.campaignId, offerId: link.offerId, trackingLinkId: link.linkId, ownerMembershipId: link.ownerMembershipId,
      trafficSourceId: link.trafficSourceId, networkId: link.networkId, currency: link.currency, subs, utm: utmEntries.length ? Object.fromEntries(utmEntries) as Record<string, string> : null,
      countryCode: /^[A-Z]{2}$/.test(country) && country !== 'XX' ? country : null, deviceType: ua.deviceType, os: ua.os, browser: ua.browser, ipHash,
      userAgentHash: req.userAgent ? sha256(req.userAgent) : null, isUnique, suspicion, createdAt: new Date().toISOString(),
    };
    try {
      await this.queues.add(QUEUE.clicks, 'click', record, { jobId: id, attempts: 10, backoff: { type: 'exponential', delay: 1000 } });
    } catch (e) {
      // Queue unavailable: persist synchronously rather than lose the click.
      this.log.warn(`click queue unavailable, writing directly: ${(e as Error).message}`);
      await this.ingest(record);
    }
    return buildDestination(link, id, subs);
  }

  /** Persists one click and its aggregates. Idempotent on the click id (queue retries are safe). */
  async ingest(c: ClickRecord) {
    await this.prisma.$transaction(async (tx) => {
      const inserted = await tx.click.createMany({
        data: [{
          id: c.id, organizationId: c.organizationId, campaignId: c.campaignId, offerId: c.offerId, trackingLinkId: c.trackingLinkId, ownerMembershipId: c.ownerMembershipId,
          trafficSourceId: c.trafficSourceId, sub1: c.subs.sub1 ?? null, sub2: c.subs.sub2 ?? null, sub3: c.subs.sub3 ?? null, sub4: c.subs.sub4 ?? null, sub5: c.subs.sub5 ?? null,
          utm: c.utm ?? undefined, countryCode: c.countryCode, deviceType: c.deviceType, os: c.os, browser: c.browser, ipHash: c.ipHash, userAgentHash: c.userAgentHash,
          isUnique: c.isUnique, isSuspicious: c.suspicion.length > 0, createdAt: new Date(c.createdAt),
        }],
        skipDuplicates: true,
      });
      if (inserted.count === 0) return;
      await this.stats.bump(tx, { organizationId: c.organizationId, date: new Date(c.createdAt), campaignId: c.campaignId, offerId: c.offerId, ownerMembershipId: c.ownerMembershipId, trafficSourceId: c.trafficSourceId, networkId: c.networkId, countryCode: c.countryCode, deviceType: c.deviceType, currency: c.currency },
        { clicks: 1, uniqueClicks: c.isUnique ? 1 : 0 });
      for (const s of c.suspicion) await this.risk.signal(tx, { organizationId: c.organizationId, detector: s.detector, subjectType: 'click', subjectId: c.id, score: s.score, evidence: { ...s.evidence, campaignId: c.campaignId } });
    });
  }

  async list(a: Actor, q: { campaignId?: string; limit: number; cursor?: string }) {
    const visible = await this.policy.membershipFilter(a, 'tracking.read');
    const rows = await this.prisma.click.findMany({
      where: { organizationId: a.organizationId, ...(visible ? { ownerMembershipId: visible } : {}), ...(q.campaignId ? { campaignId: q.campaignId } : {}), ...(q.cursor ? { id: { lt: q.cursor } } : {}) },
      orderBy: { id: 'desc' }, take: q.limit + 1,
      // Hashed IP / UA stay server-side; they are for fraud checks only.
      select: { id: true, campaignId: true, offerId: true, trackingLinkId: true, sub1: true, sub2: true, sub3: true, sub4: true, sub5: true, utm: true, countryCode: true, deviceType: true, os: true, browser: true, isUnique: true, isSuspicious: true, createdAt: true },
    });
    return { items: rows.slice(0, q.limit), next: rows.length > q.limit ? rows[q.limit - 1]!.id : null };
  }
}

/** Fills the advertiser URL macros. Only identifiers the advertiser needs are passed; nothing is hidden or rewritten. */
export function buildDestination(link: Pick<ResolvedLink, 'destinationUrl' | 'campaignId' | 'offerId'>, clickId: string, subs: Record<string, string>) {
  const values: Record<string, string> = { click_id: clickId, clickid: clickId, campaign_id: link.campaignId, offer_id: link.offerId, ...Object.fromEntries(SUB_KEYS.map((k) => [k, subs[k] ?? ''])) };
  return link.destinationUrl.replace(/\{([a-z0-9_]+)\}/gi, (m, k: string) => (k.toLowerCase() in values ? encodeURIComponent(values[k.toLowerCase()]!) : m));
}
