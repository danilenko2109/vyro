import { Injectable } from '@nestjs/common';
import { PrismaService, Prisma, type Tx } from '../../common/prisma.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import type { Actor } from '../rbac/actor.js';

export interface StatKey { organizationId: string; date: Date; campaignId: string; offerId: string; ownerMembershipId: string; trafficSourceId: string; networkId?: string | null; countryCode?: string | null; deviceType?: string | null; currency: string }
export interface StatDelta { clicks?: number; uniqueClicks?: number; conversions?: number; approvedConversions?: number; rejectedConversions?: number; revenueMinor?: bigint; approvedRevenueMinor?: bigint; spendMinor?: bigint }

const COLS = ['clicks', 'uniqueClicks', 'conversions', 'approvedConversions', 'rejectedConversions', 'revenueMinor', 'approvedRevenueMinor', 'spendMinor'] as const;
const day = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/**
 * Daily aggregates, updated incrementally in the same transaction as the event they count
 * (click, conversion status change, spend), so reports never drift from the raw rows.
 */
@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService, private readonly policy: PolicyService) {}

  async bump(tx: Tx, k: StatKey, d: StatDelta) {
    const v = COLS.map((c) => BigInt(d[c] ?? 0));
    if (v.every((x) => x === 0n)) return;
    await tx.$executeRaw`
      INSERT INTO daily_stats ("organizationId","date","campaignId","offerId","ownerMembershipId","trafficSourceId","networkId","countryCode","deviceType","currency",
        "clicks","uniqueClicks","conversions","approvedConversions","rejectedConversions","revenueMinor","approvedRevenueMinor","spendMinor","updatedAt")
      VALUES (${k.organizationId}, ${day(k.date)}::date, ${k.campaignId}, ${k.offerId}, ${k.ownerMembershipId}, ${k.trafficSourceId}, ${k.networkId ?? ''}, ${k.countryCode ?? ''}, ${k.deviceType ?? ''}, ${k.currency},
        ${v[0]}, ${v[1]}, ${v[2]}, ${v[3]}, ${v[4]}, ${v[5]}, ${v[6]}, ${v[7]}, now())
      ON CONFLICT ("organizationId","date","campaignId","countryCode","deviceType") DO UPDATE SET
        "clicks" = daily_stats."clicks" + EXCLUDED."clicks",
        "uniqueClicks" = daily_stats."uniqueClicks" + EXCLUDED."uniqueClicks",
        "conversions" = daily_stats."conversions" + EXCLUDED."conversions",
        "approvedConversions" = daily_stats."approvedConversions" + EXCLUDED."approvedConversions",
        "rejectedConversions" = daily_stats."rejectedConversions" + EXCLUDED."rejectedConversions",
        "revenueMinor" = daily_stats."revenueMinor" + EXCLUDED."revenueMinor",
        "approvedRevenueMinor" = daily_stats."approvedRevenueMinor" + EXCLUDED."approvedRevenueMinor",
        "spendMinor" = daily_stats."spendMinor" + EXCLUDED."spendMinor",
        "updatedAt" = now()`;
  }

  /** Aggregated report with derived metrics computed here, never in the browser. */
  async report(a: Actor, q: { from: string; to: string; groupBy: 'date' | 'campaign' | 'offer' | 'country' | 'device' | 'trafficSource'; campaignId?: string }) {
    const visible = await this.policy.membershipFilter(a, 'analytics.read');
    const col = { date: Prisma.sql`"date"::text`, campaign: Prisma.sql`"campaignId"`, offer: Prisma.sql`"offerId"`, country: Prisma.sql`"countryCode"`, device: Prisma.sql`"deviceType"`, trafficSource: Prisma.sql`"trafficSourceId"` }[q.groupBy];
    const rows = await this.prisma.$queryRaw<Array<{ key: string; currency: string; clicks: bigint; uniqueClicks: bigint; conversions: bigint; approvedConversions: bigint; rejectedConversions: bigint; revenueMinor: bigint; approvedRevenueMinor: bigint; spendMinor: bigint }>>`
      SELECT ${col} AS key, currency, SUM(clicks)::bigint AS "clicks", SUM("uniqueClicks")::bigint AS "uniqueClicks", SUM(conversions)::bigint AS "conversions",
        SUM("approvedConversions")::bigint AS "approvedConversions", SUM("rejectedConversions")::bigint AS "rejectedConversions",
        SUM("revenueMinor")::bigint AS "revenueMinor", SUM("approvedRevenueMinor")::bigint AS "approvedRevenueMinor", SUM("spendMinor")::bigint AS "spendMinor"
      FROM daily_stats WHERE "organizationId" = ${a.organizationId} AND "date" BETWEEN ${q.from}::date AND ${q.to}::date
        ${visible ? Prisma.sql`AND "ownerMembershipId" = ANY(${visible.in})` : Prisma.empty}
        ${q.campaignId ? Prisma.sql`AND "campaignId" = ${q.campaignId}` : Prisma.empty}
      GROUP BY 1, 2 ORDER BY 1`;
    return rows.map((r) => ({
      ...r,
      profitMinor: r.approvedRevenueMinor - r.spendMinor,
      // Ratios as decimal strings with 4 places: CR = conversions / clicks, EPC = revenue / click (minor units), ROI = profit / spend.
      conversionRate: r.clicks > 0n ? ratio(r.conversions, r.clicks) : null,
      epcMinor: r.clicks > 0n ? ratio(r.revenueMinor, r.clicks) : null,
      roi: r.spendMinor > 0n ? ratio(r.approvedRevenueMinor - r.spendMinor, r.spendMinor) : null,
    }));
  }
}

function ratio(n: bigint, d: bigint) {
  const scaled = (n * 10_000n) / d; // truncated to 4 decimals
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  return `${neg ? '-' : ''}${abs / 10_000n}.${(abs % 10_000n).toString().padStart(4, '0')}`;
}
