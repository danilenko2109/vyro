import { Injectable } from '@nestjs/common';
import { applyBasisPoints } from '@vyra/shared';
import { PrismaService, type Tx } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { DomainEvents } from '../../common/events.js';
import { AuditService } from '../audit/audit.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { Actor } from '../rbac/actor.js';
import { LedgerService } from '../finance/ledger.service.js';
import { StatsService, type StatKey } from './stats.service.js';
import { RiskService, type Detector } from './risk.service.js';
import type { ConversionStatus, ConversionSource } from '../../generated/prisma/enums.js';

export const DEFAULT_ATTRIBUTION_WINDOW_HOURS = 720;
/** Conversions at or above this risk score are never auto-approved. */
export const HOLD_RISK_SCORE = 60;
const FAST_CONVERSION_MS = 10_000;

type Requested = 'PENDING' | 'APPROVED' | 'REJECTED';
interface NewConversion {
  organizationId: string; clickId: string | null; offerId: string | null; networkId: string | null; externalId: string | null; eventType: string; source: ConversionSource;
  requestedStatus: Requested; valueMinor: bigint | null; revenueMinor: bigint | null; currency: string | null; occurredAt: Date; windowHours: number; postbackId?: string;
}

const ALLOWED: Record<ConversionStatus, ConversionStatus[]> = { PENDING: ['APPROVED', 'REJECTED'], APPROVED: ['REVERSED'], REJECTED: [], REVERSED: [], PAID: [] };

/**
 * Conversions, attribution and earnings. Money moves only through the ledger:
 * pending → PENDING_EARNINGS; approved → APPROVED_EARNINGS; rejected/reversed → reversal or clawback.
 */
@Injectable()
export class ConversionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly stats: StatsService,
    private readonly risk: RiskService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
    private readonly rbac: RbacService,
    private readonly events: DomainEvents,
  ) {}

  /** Creates a conversion with last-click attribution (the click id the network echoed back). */
  async create(input: NewConversion) {
    const click = input.clickId ? await this.prisma.click.findFirst({ where: { id: input.clickId, organizationId: input.organizationId } }) : null;
    const offerId = click?.offerId ?? input.offerId;
    if (!offerId) throw Errors.custom('UNKNOWN_CLICK', 422, 'The click id is unknown and no offer was given');
    const offer = await this.prisma.offer.findFirst({ where: { id: offerId, organizationId: input.organizationId }, include: { geos: true } });
    if (!offer) throw Errors.custom('UNKNOWN_OFFER', 422, 'Unknown offer');

    const flags: Array<{ detector: Detector; score: number; evidence: Record<string, unknown> }> = [];
    let attributed = click;
    let explanation: string;
    if (!click) {
      explanation = input.clickId ? `Click ${input.clickId} not found` : 'No click id in the postback';
      flags.push({ detector: 'unattributed_conversion', score: 20, evidence: { clickId: input.clickId } });
    } else {
      const ageH = (input.occurredAt.getTime() - click.createdAt.getTime()) / 3_600_000;
      if (ageH > input.windowHours) {
        explanation = `Click is ${Math.round(ageH)}h old, outside the ${input.windowHours}h attribution window`;
        attributed = null;
      } else {
        explanation = `Last click ${click.id} at ${click.createdAt.toISOString()} (${input.windowHours}h window)`;
        const ms = input.occurredAt.getTime() - click.createdAt.getTime();
        if (ms < FAST_CONVERSION_MS) flags.push({ detector: 'fast_conversion', score: 40, evidence: { msAfterClick: ms } });
        if (click.isSuspicious) flags.push({ detector: 'suspicious_click_conversion', score: 40, evidence: { clickId: click.id } });
      }
    }
    if (input.currency && input.currency !== offer.currency) flags.push({ detector: 'currency_mismatch', score: 60, evidence: { postback: input.currency, offer: offer.currency } });

    const payout = computePayout(offer, attributed?.countryCode ?? null, input.valueMinor);
    const revenue = input.revenueMinor ?? payout;
    const riskScore = Math.min(100, flags.reduce((s, f) => s + f.score, 0));
    let status: ConversionStatus = input.requestedStatus;
    let statusReason: string | null = null;
    if (!attributed) { status = 'REJECTED'; statusReason = `Not attributable: ${explanation}`; }
    else if (status === 'APPROVED' && riskScore >= HOLD_RISK_SCORE) { status = 'PENDING'; statusReason = 'Held for review: risk checks flagged this conversion'; }

    const id = newId('conversion');
    const conv = await this.prisma.$transaction(async (tx) => {
      const c = await tx.conversion.create({
        data: {
          id, organizationId: input.organizationId, clickId: click?.id ?? null, campaignId: attributed?.campaignId ?? null, offerId: offer.id, ownerMembershipId: attributed?.ownerMembershipId ?? null,
          networkId: input.networkId, externalId: input.externalId, eventType: input.eventType, source: input.source, status: 'PENDING', valueMinor: input.valueMinor,
          payoutMinor: payout, revenueMinor: revenue, currency: offer.currency, riskScore, occurredAt: input.occurredAt,
        },
      });
      await tx.attribution.create({ data: { conversionId: id, model: 'LAST_CLICK', windowHours: input.windowHours, clickId: attributed?.id ?? null, clickAt: attributed?.createdAt ?? null, candidateClicks: click ? 1 : 0, explanation } });
      await tx.conversionEvent.create({ data: { id: newId('conversionEvent'), conversionId: id, fromStatus: null, toStatus: 'PENDING', source: sourceLabel(input.source), reason: input.postbackId ? `Postback ${input.postbackId}` : null } });
      for (const f of flags) await this.risk.signal(tx, { organizationId: input.organizationId, detector: f.detector, subjectType: 'conversion', subjectId: id, score: f.score, evidence: f.evidence });
      if (attributed) {
        const w = await this.ledger.ensureWallet(tx, input.organizationId, attributed.ownerMembershipId);
        const r = await this.ledger.post(tx, {
          organizationId: input.organizationId, type: 'EARNING_PENDING', idempotencyKey: `conversion:${id}:pending`, description: `Pending earning (${input.eventType})`,
          membershipId: attributed.ownerMembershipId, campaignId: attributed.campaignId, conversionId: id,
          legs: [
            { account: { type: 'NETWORK_RECEIVABLE', currency: offer.currency }, direction: 'D', amountMinor: payout },
            { account: { type: 'PENDING_EARNINGS', currency: offer.currency, walletId: w.id }, direction: 'C', amountMinor: payout },
          ],
        });
        await tx.conversionEvent.updateMany({ where: { conversionId: id }, data: { ledgerTxId: r.transaction.id } });
        await this.stats.bump(tx, this.statKey(c, attributed), { conversions: 1, revenueMinor: payout });
      }
      if (status !== 'PENDING') return this.applyTransition(tx, c, status, null, sourceLabel(input.source), statusReason);
      if (statusReason) return tx.conversion.update({ where: { id }, data: { statusReason } });
      return c;
    });
    this.events.emit({ type: 'conversion.created', organizationId: input.organizationId, payload: { conversionId: id, status: conv.status, ownerMembershipId: conv.ownerMembershipId, campaignId: conv.campaignId } });
    return conv;
  }

  /** Status change from a network postback (system) or a reviewer. */
  async transition(conversionId: string, to: ConversionStatus, actor: Actor | null, source: string, reason: string | null) {
    const res = await this.prisma.$transaction(async (tx) => {
      const [c] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM conversions WHERE id = ${conversionId} FOR UPDATE`;
      if (!c) throw Errors.notFound('Conversion');
      const conv = await tx.conversion.findUniqueOrThrow({ where: { id: conversionId } });
      if (conv.status === to) return { conversion: conv, changed: false };
      if (to === 'APPROVED' && !actor && conv.riskScore >= HOLD_RISK_SCORE) {
        return { conversion: await tx.conversion.update({ where: { id: conversionId }, data: { statusReason: 'Network approved; held for review because risk checks flagged it' } }), changed: false };
      }
      return { conversion: await this.applyTransition(tx, conv, to, actor, source, reason), changed: true };
    });
    if (res.changed) this.events.emit({ type: 'conversion.status_changed', organizationId: res.conversion.organizationId, payload: { conversionId, to, ownerMembershipId: res.conversion.ownerMembershipId } });
    return res;
  }

  private async applyTransition(tx: Tx, conv: Awaited<ReturnType<Tx['conversion']['findUniqueOrThrow']>>, to: ConversionStatus, actor: Actor | null, source: string, reason: string | null) {
    if (!ALLOWED[conv.status].includes(to)) throw Errors.custom('CONVERSION_INVALID_TRANSITION', 409, `A ${conv.status} conversion cannot become ${to}`);
    let ledgerTxId: string | null = null;
    if (conv.ownerMembershipId) {
      const w = await this.ledger.ensureWallet(tx, conv.organizationId, conv.ownerMembershipId);
      const base = { organizationId: conv.organizationId, membershipId: conv.ownerMembershipId, campaignId: conv.campaignId ?? undefined, conversionId: conv.id, actorId: actor?.membershipId };
      if (conv.status === 'PENDING' && to === 'APPROVED') {
        ledgerTxId = (await this.ledger.post(tx, { ...base, type: 'EARNING_APPROVE', idempotencyKey: `conversion:${conv.id}:approve`, description: `Approved earning (${conv.eventType})`,
          legs: [{ account: { type: 'PENDING_EARNINGS', currency: conv.currency, walletId: w.id }, direction: 'D', amountMinor: conv.payoutMinor }, { account: { type: 'APPROVED_EARNINGS', currency: conv.currency, walletId: w.id }, direction: 'C', amountMinor: conv.payoutMinor }] })).transaction.id;
      } else if (conv.status === 'PENDING' && to === 'REJECTED') {
        const pending = await tx.ledgerTransaction.findFirst({ where: { conversionId: conv.id, type: 'EARNING_PENDING', status: 'POSTED' } });
        if (pending) ledgerTxId = (await this.ledger.reverse(tx, conv.organizationId, pending.id, `conversion:${conv.id}:reject`, 'Conversion rejected', actor?.membershipId)).transaction.id;
      } else if (conv.status === 'APPROVED' && to === 'REVERSED') {
        // Claw back from approved earnings first; if they were already settled, from the available balance.
        const approved = (await tx.ledgerAccount.findFirst({ where: { walletId: w.id, type: 'APPROVED_EARNINGS', currency: conv.currency } }))?.balanceMinor ?? 0n;
        const fromApproved = approved < conv.payoutMinor ? approved : conv.payoutMinor;
        const rest = conv.payoutMinor - fromApproved;
        const legs = [
          ...(fromApproved > 0n ? [{ account: { type: 'APPROVED_EARNINGS' as const, currency: conv.currency, walletId: w.id }, direction: 'D' as const, amountMinor: fromApproved }] : []),
          ...(rest > 0n ? [{ account: { type: 'AVAILABLE' as const, currency: conv.currency, walletId: w.id }, direction: 'D' as const, amountMinor: rest }] : []),
          { account: { type: 'NETWORK_RECEIVABLE' as const, currency: conv.currency }, direction: 'C' as const, amountMinor: conv.payoutMinor },
        ];
        ledgerTxId = (await this.ledger.post(tx, { ...base, type: 'EARNING_REVERSE', idempotencyKey: `conversion:${conv.id}:reverse`, description: `Reversed earning (${conv.eventType})`, legs })).transaction.id;
      }
      if (conv.campaignId) {
        const click = conv.clickId ? await tx.click.findUnique({ where: { id: conv.clickId } }) : null;
        const key = this.statKey(conv, click ?? { campaignId: conv.campaignId, ownerMembershipId: conv.ownerMembershipId, countryCode: null, deviceType: null, trafficSourceId: (await tx.campaign.findUniqueOrThrow({ where: { id: conv.campaignId } })).trafficSourceId, createdAt: conv.occurredAt });
        if (to === 'APPROVED') await this.stats.bump(tx, key, { approvedConversions: 1, approvedRevenueMinor: conv.payoutMinor });
        if (to === 'REJECTED') await this.stats.bump(tx, key, { rejectedConversions: 1, revenueMinor: -conv.payoutMinor });
        if (to === 'REVERSED') await this.stats.bump(tx, key, { approvedConversions: -1, rejectedConversions: 1, approvedRevenueMinor: -conv.payoutMinor, revenueMinor: -conv.payoutMinor });
      }
    }
    const updated = await tx.conversion.update({ where: { id: conv.id }, data: { status: to, statusReason: reason, approvedAt: to === 'APPROVED' ? new Date() : conv.approvedAt } });
    await tx.conversionEvent.create({ data: { id: newId('conversionEvent'), conversionId: conv.id, fromStatus: conv.status, toStatus: to, actorId: actor?.membershipId ?? null, source, reason, ledgerTxId } });
    if (actor) await this.audit.record({ action: `conversion.${to.toLowerCase()}`, resourceType: 'conversion', resourceId: conv.id, before: { status: conv.status }, after: { status: to }, metadata: { reason } }, tx);
    return updated;
  }

  private statKey(c: { organizationId: string; offerId: string; networkId: string | null; currency: string; occurredAt: Date }, click: { campaignId: string; ownerMembershipId: string | null; countryCode: string | null; deviceType: string | null; trafficSourceId: string; createdAt: Date }): StatKey {
    return { organizationId: c.organizationId, date: c.occurredAt, campaignId: click.campaignId, offerId: c.offerId, ownerMembershipId: click.ownerMembershipId!, trafficSourceId: click.trafficSourceId, networkId: c.networkId, countryCode: click.countryCode, deviceType: click.deviceType, currency: c.currency };
  }

  // ───── API (reviewers and owners) ─────

  async list(a: Actor, q: { status?: ConversionStatus; campaignId?: string; limit: number; cursor?: string }) {
    const visible = await this.policy.membershipFilter(a, 'conversions.read');
    const rows = await this.prisma.conversion.findMany({
      where: { organizationId: a.organizationId, ...(visible ? { ownerMembershipId: visible } : {}), ...(q.status ? { status: q.status } : {}), ...(q.campaignId ? { campaignId: q.campaignId } : {}), ...(q.cursor ? { id: { lt: q.cursor } } : {}) },
      orderBy: { id: 'desc' }, take: q.limit + 1,
    });
    return { items: rows.slice(0, q.limit), next: rows.length > q.limit ? rows[q.limit - 1]!.id : null };
  }

  async get(a: Actor, id: string) {
    const c = await this.prisma.conversion.findFirst({ where: { id }, include: { attribution: true, events: { orderBy: { createdAt: 'asc' } } } });
    if (!c || !c.ownerMembershipId) {
      if (c && this.rbac.require(a, 'conversions.read') === 'org' && c.organizationId === a.organizationId) return c;
      throw Errors.notFound('Conversion');
    }
    await this.policy.assertMembershipAccess(a, 'conversions.read', { membershipId: c.ownerMembershipId, organizationId: c.organizationId }, 'Conversion');
    return c;
  }

  async review(a: Actor, id: string, to: 'APPROVED' | 'REJECTED' | 'REVERSED', reason?: string) {
    const c = await this.prisma.conversion.findFirst({ where: { id } });
    if (!c || !c.ownerMembershipId) throw Errors.notFound('Conversion');
    await this.policy.assertMembershipAccess(a, 'conversions.review', { membershipId: c.ownerMembershipId, organizationId: c.organizationId }, 'Conversion');
    if (c.ownerMembershipId === a.membershipId) throw Errors.forbidden('You cannot review your own conversions');
    if (to !== 'APPROVED' && !reason) throw Errors.reasonRequired();
    return (await this.transition(id, to, a, 'review', reason ?? null)).conversion;
  }
}

const sourceLabel = (s: ConversionSource) => ({ POSTBACK: 'postback', CONVERSION_API: 'api', WEBHOOK: 'webhook', IMPORT: 'import', MANUAL: 'manual' })[s];

/** Buyer payout from the offer terms; per-GEO overrides win over the base amount. */
export function computePayout(offer: { payoutModel: string; payoutAmountMinor: bigint | null; revSharePercentBp: number | null; geos: Array<{ countryCode: string; payoutOverrideMinor: bigint | null }> }, country: string | null, valueMinor: bigint | null) {
  const fixed = offer.geos.find((g) => g.countryCode === country)?.payoutOverrideMinor ?? offer.payoutAmountMinor ?? 0n;
  const share = offer.revSharePercentBp && valueMinor ? applyBasisPoints(valueMinor, offer.revSharePercentBp) : 0n;
  if (offer.payoutModel === 'REVSHARE') return share;
  if (offer.payoutModel === 'HYBRID') return fixed + share;
  return fixed;
}
