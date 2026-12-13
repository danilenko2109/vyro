import { Injectable } from '@nestjs/common';
import { availableActions, findTransition, type CampaignAction, type CampaignPatch, type CampaignStatus } from '@vyra/shared';
import { PrismaService, Prisma, type Tx } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { decodeCursor, encodeCursor, page } from '../../common/http.js';
import { DomainEvents } from '../../common/events.js';
import { AuditService } from '../audit/audit.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { Actor } from '../rbac/actor.js';
import { OffersService } from '../offers/offers.service.js';
import { LedgerService } from '../finance/ledger.service.js';

const include = {
  offer: { select: { id: true, publicId: true, name: true, payoutModel: true, payoutAmountMinor: true, revSharePercentBp: true, currency: true, status: true, devices: true, advertiser: { select: { id: true, name: true } }, network: { select: { id: true, name: true } } } },
  budget: true,
  targeting: true,
  creatives: { include: { creative: { select: { id: true, name: true, status: true, mimeType: true, width: true, height: true } } } },
} satisfies Prisma.CampaignInclude;
type CampaignRow = Prisma.CampaignGetPayload<{ include: typeof include }>;

export interface ValidationIssue { step: string; field?: string; code: string; message: string; blocking: boolean }

/** Fields staff may still change after submission (spec 9.3 "modify permitted campaign settings"). */
const POST_SUBMIT_EDITABLE: Array<keyof CampaignPatch> = ['info', 'targeting', 'schedule', 'tracking'];

@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
    private readonly rbac: RbacService,
    private readonly offers: OffersService,
    private readonly ledger: LedgerService,
    private readonly events: DomainEvents,
  ) {}

  // ───────────── queries ─────────────

  async list(a: Actor, q: { status?: string; offerId?: string; ownerId?: string; trafficSourceId?: string; q?: string; limit: number; cursor?: string }) {
    const visible = await this.policy.membershipFilter(a, 'campaigns.read');
    const statuses = q.status?.split(',').filter(Boolean);
    const cursorId = decodeCursor(q.cursor);
    const where: Prisma.CampaignWhereInput = {
      organizationId: a.organizationId,
      ...(visible ? { ownerMembershipId: visible } : {}),
      ...(statuses?.length ? { status: { in: statuses as CampaignStatus[] } } : {}),
      ...(q.offerId ? { offerId: q.offerId } : {}),
      ...(q.ownerId ? { ownerMembershipId: visible ? { in: visible.in.filter((x) => x === q.ownerId) } : q.ownerId } : {}),
      ...(q.trafficSourceId ? { trafficSourceId: q.trafficSourceId } : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, ...(/^\d+$/.test(q.q) ? [{ publicId: Number(q.q) }] : [])] } : {}),
      ...(cursorId ? { id: { lt: cursorId } } : {}),
    };
    const rows = await this.prisma.campaign.findMany({ where, include, orderBy: { id: 'desc' }, take: q.limit + 1 });
    const items = rows.slice(0, q.limit);
    return page(items.map((c) => this.present(a, c)), rows.length > q.limit ? encodeCursor(items[items.length - 1]!.id) : null, q.limit);
  }

  async get(a: Actor, id: string) {
    return this.present(a, await this.load(a, id, 'campaigns.read'));
  }

  async history(a: Actor, id: string) {
    await this.load(a, id, 'campaigns.read');
    const [status, approvals] = await Promise.all([
      this.prisma.campaignStatusHistory.findMany({ where: { campaignId: id }, orderBy: { createdAt: 'asc' } }),
      this.prisma.campaignApproval.findMany({ where: { campaignId: id }, orderBy: { createdAt: 'asc' } }),
    ]);
    return { status, approvals };
  }

  async comments(a: Actor, id: string) {
    await this.load(a, id, 'campaigns.read');
    const staff = this.isStaffFor(a);
    return this.prisma.campaignComment.findMany({ where: { campaignId: id, ...(staff ? {} : { isInternal: false }) }, orderBy: { createdAt: 'asc' } });
  }

  async addComment(a: Actor, id: string, body: string, isInternal: boolean) {
    const c = await this.load(a, id, 'campaigns.comment');
    const internal = this.isStaffFor(a) ? isInternal : false;
    const row = await this.prisma.campaignComment.create({ data: { id: newId('comment'), campaignId: c.id, authorId: a.membershipId, body, isInternal: internal } });
    await this.audit.record({ action: 'campaign.comment', resourceType: 'campaign', resourceId: c.id, metadata: { commentId: row.id, internal } });
    return row;
  }

  // ───────────── wizard ─────────────

  async create(a: Actor, input: { name: string; offerId: string; description?: string | null; internalNotes?: string | null; trafficSourceId: string; buyingModel: string }) {
    this.rbac.require(a, 'campaigns.create');
    const offer = await this.offers.assertCanUse(a.organizationId, input.offerId, a.membershipId);
    await this.assertTrafficSource(a.organizationId, input.trafficSourceId);
    const id = newId('campaign');
    await this.prisma.$transaction(async (tx) => {
      await tx.campaign.create({
        data: {
          id, organizationId: a.organizationId, ownerMembershipId: a.membershipId, offerId: offer.id, trafficSourceId: input.trafficSourceId,
          name: input.name, description: input.description ?? null, internalNotes: input.internalNotes ?? null,
          buyingModel: input.buyingModel as never, currency: offer.currency, status: 'DRAFT',
          targeting: { create: { countries: [], regions: [], cities: [], genders: [], devices: [], operatingSystems: [], browsers: [], languages: [] } },
        },
      });
      await this.history_(tx, id, null, 'DRAFT', a, 'Created');
      await this.audit.record({ action: 'campaign.create', resourceType: 'campaign', resourceId: id, after: input }, tx);
    });
    return this.get(a, id);
  }

  async patch(a: Actor, id: string, version: number | undefined, p: CampaignPatch) {
    const c = await this.load(a, id, 'campaigns.read');
    const ownerEditing = c.status === 'DRAFT' && c.ownerMembershipId === a.membershipId;
    if (ownerEditing) {
      this.rbac.require(a, 'campaigns.create');
    } else {
      await this.policy.assertMembershipAccess(a, 'campaigns.update', { membershipId: c.ownerMembershipId, organizationId: c.organizationId }, 'Campaign');
      if (!['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'SCHEDULED', 'PAUSED'].includes(c.status)) throw Errors.custom('CAMPAIGN_NOT_EDITABLE', 409, `Campaigns in ${c.status} cannot be edited`);
      if (c.status !== 'DRAFT') {
        const forbidden = (Object.keys(p) as Array<keyof CampaignPatch>).filter((k) => !POST_SUBMIT_EDITABLE.includes(k));
        if (forbidden.length) throw Errors.custom('CAMPAIGN_FIELD_LOCKED', 409, `After submission these settings are locked: ${forbidden.join(', ')}`);
      }
    }
    if (version !== undefined && version !== c.version) throw Errors.custom('VERSION_CONFLICT', 409, 'The campaign was changed by someone else. Reload and try again.', { currentVersion: c.version });

    if (p.info?.offerId && p.info.offerId !== c.offerId) await this.offers.assertCanUse(a.organizationId, p.info.offerId, c.ownerMembershipId);
    if (p.trafficSourceId) await this.assertTrafficSource(a.organizationId, p.trafficSourceId);
    if (p.creatives) await this.assertCreatives(c, p.creatives.map((x) => x.creativeId));
    if (p.budget) {
      const cur = await this.prisma.currency.findFirst({ where: { code: p.budget.currency, isEnabled: true } });
      if (!cur) throw Errors.validation({ 'budget.currency': 'Currency is not enabled' });
    }

    await this.prisma.$transaction(async (tx) => {
      const upd = await tx.campaign.updateMany({
        where: { id, version: c.version },
        data: {
          version: { increment: 1 },
          ...(p.info ? { name: p.info.name, description: p.info.description, internalNotes: p.info.internalNotes, ...(p.info.offerId ? { offerId: p.info.offerId } : {}) } : {}),
          ...(p.trafficSourceId ? { trafficSourceId: p.trafficSourceId } : {}),
          ...(p.schedule ? { startAt: p.schedule.startAt ?? null, endAt: p.schedule.endAt ?? null, timezone: p.schedule.timezone, deliverySchedule: (p.schedule.deliverySchedule ?? Prisma.DbNull) as never } : {}),
          ...(p.tracking ? { trackingConfig: { utm: p.tracking.utm, subIds: p.tracking.subIds, postbackUrl: p.tracking.postbackUrl ?? null }, attributionModel: p.tracking.attributionModel ?? null, attributionWindowHours: p.tracking.attributionWindowHours ?? null } : {}),
          ...(p.pricing ? { buyingModel: p.pricing.buyingModel, bidAmountMinor: p.pricing.bidAmountMinor ? BigInt(p.pricing.bidAmountMinor) : null } : {}),
        },
      });
      if (upd.count !== 1) throw Errors.custom('VERSION_CONFLICT', 409, 'The campaign was changed by someone else. Reload and try again.');
      if (p.targeting) {
        const t = { ...p.targeting, ageMin: p.targeting.ageMin ?? null, ageMax: p.targeting.ageMax ?? null };
        await tx.campaignTargeting.upsert({ where: { campaignId: id }, create: { campaignId: id, ...t }, update: t });
      }
      if (p.creatives) {
        await tx.campaignCreative.deleteMany({ where: { campaignId: id } });
        await tx.campaignCreative.createMany({ data: p.creatives.map((x) => ({ campaignId: id, creativeId: x.creativeId, destinationUrl: x.destinationUrl ?? null })) });
      }
      if (p.budget) {
        const b = {
          currency: p.budget.currency, totalBudgetMinor: BigInt(p.budget.totalBudgetMinor),
          dailyBudgetMinor: p.budget.dailyBudgetMinor ? BigInt(p.budget.dailyBudgetMinor) : null,
          maxSpendMinor: p.budget.maxSpendMinor ? BigInt(p.budget.maxSpendMinor) : null,
        };
        await tx.campaignBudget.upsert({ where: { campaignId: id }, create: { campaignId: id, ...b }, update: b });
        await tx.campaign.update({ where: { id }, data: { currency: p.budget.currency } });
      }
      await this.audit.record({ action: 'campaign.update', resourceType: 'campaign', resourceId: id, before: { version: c.version }, after: p }, tx);
    });
    return this.get(a, id);
  }

  /** Final-review checks (spec 5.3 step 9). Blocking issues prevent submission and activation. */
  async validate(a: Actor, id: string) {
    const c = await this.load(a, id, 'campaigns.read');
    return { issues: await this.issues(c), availableBalance: await this.available(c) };
  }

  private async issues(c: CampaignRow): Promise<ValidationIssue[]> {
    const out: ValidationIssue[] = [];
    const add = (step: string, code: string, message: string, field?: string, blocking = true) => out.push({ step, code, message, field, blocking });
    if (!c.name) add('info', 'REQUIRED', 'Campaign name is required', 'name');
    if (c.offer.status !== 'ACTIVE') add('info', 'OFFER_NOT_ACTIVE', 'The selected offer is not active');
    const offerFull = await this.prisma.offer.findUniqueOrThrow({ where: { id: c.offerId }, include: { geos: true, restrictions: true } });
    if (offerFull.accessMode !== 'PUBLIC') {
      const r = await this.prisma.offerAccessRequest.findUnique({ where: { offerId_membershipId: { offerId: c.offerId, membershipId: c.ownerMembershipId } } });
      if (r?.status !== 'APPROVED') add('info', 'OFFER_ACCESS_REQUIRED', 'Access to this offer has not been approved');
    }
    const source = await this.prisma.trafficSource.findUnique({ where: { id: c.trafficSourceId } });
    if (!source?.isEnabled) add('trafficSource', 'TRAFFIC_SOURCE_DISABLED', 'The traffic source is not available');
    const allowedSources = offerFull.restrictions.filter((r) => r.kind === 'TRAFFIC_SOURCE_ALLOWED').map((r) => r.value);
    const forbiddenSources = offerFull.restrictions.filter((r) => r.kind === 'TRAFFIC_SOURCE_FORBIDDEN').map((r) => r.value);
    if (source && (forbiddenSources.includes(source.key) || (allowedSources.length && !allowedSources.includes(source.key)))) {
      add('trafficSource', 'OFFER_RESTRICTION_VIOLATION', `The offer does not accept ${source.name} traffic`);
    }

    const t = c.targeting;
    if (!t?.countries.length) add('targeting', 'REQUIRED', 'Select at least one country', 'countries');
    const offerGeos = new Set(offerFull.geos.map((g) => g.countryCode));
    const forbiddenGeos = new Set(offerFull.restrictions.filter((r) => r.kind === 'GEO_FORBIDDEN').map((r) => r.value));
    const badGeos = (t?.countries ?? []).filter((cc) => !offerGeos.has(cc) || forbiddenGeos.has(cc));
    if (badGeos.length) add('targeting', 'OFFER_RESTRICTION_VIOLATION', `The offer does not accept traffic from: ${badGeos.join(', ')}`, 'countries');
    const restricted = await this.prisma.country.findMany({ where: { code: { in: t?.countries ?? [] }, OR: [{ isRestricted: true }, { isEnabled: false }] } });
    if (restricted.length) add('targeting', 'GEO_RESTRICTED', `Restricted GEO: ${restricted.map((r) => r.code).join(', ')}`, 'countries');
    const badDevices = (t?.devices ?? []).filter((d) => !c.offer.devices.includes(d));
    if (badDevices.length) add('targeting', 'OFFER_RESTRICTION_VIOLATION', `The offer does not support: ${badDevices.join(', ')}`, 'devices');
    const ageMin = offerFull.restrictions.find((r) => r.kind === 'AGE_MIN');
    if (ageMin && (t?.ageMin == null || t.ageMin < Number(ageMin.value))) add('targeting', 'AGE_RESTRICTION', `This offer requires an audience aged ${ageMin.value}+`, 'ageMin');

    if (!c.startAt) add('schedule', 'REQUIRED', 'Set a start date', 'startAt');
    if (c.endAt && c.endAt < new Date()) add('schedule', 'IN_PAST', 'The end date is in the past', 'endAt');

    if (!c.creatives.length) add('creatives', 'REQUIRED', 'Attach at least one creative');
    const unapproved = c.creatives.filter((x) => x.creative.status !== 'APPROVED');
    if (unapproved.length) add('creatives', 'CREATIVE_NOT_APPROVED', `${unapproved.length} creative(s) are not approved yet`, undefined, c.status !== 'DRAFT');

    if (!c.budget) add('budget', 'REQUIRED', 'Set a budget');
    else {
      if (c.budget.currency !== c.currency) add('budget', 'CURRENCY_MISMATCH', 'Budget currency differs from campaign currency');
      const available = await this.available(c);
      if (c.status === 'DRAFT' || c.status === 'PENDING_REVIEW' || c.status === 'APPROVED' || c.status === 'SCHEDULED') {
        if (c.budget.reservedMinor === 0n && available < c.budget.totalBudgetMinor) {
          add('budget', 'INSUFFICIENT_FUNDS', `Available balance is lower than the required budget`, 'totalBudgetMinor', c.status !== 'DRAFT');
        }
      }
    }
    return out;
  }

  // ───────────── state machine ─────────────

  async transition(a: Actor, id: string, action: CampaignAction, reason?: string, opts: { system?: boolean } = {}) {
    const c = await this.load(a, id, 'campaigns.read');
    const t = findTransition(c.status as CampaignStatus, action);
    if (!t) throw Errors.custom('CAMPAIGN_INVALID_TRANSITION', 409, `Cannot ${action.replace('_', ' ')} a campaign in status ${c.status}`, { status: c.status, allowed: availableActions(c.status as CampaignStatus) });
    if (opts.system ? !t.systemAllowed : false) throw Errors.forbidden();
    if (!opts.system) await this.policy.assertMembershipAccess(a, t.permission, { membershipId: c.ownerMembershipId, organizationId: c.organizationId }, 'Campaign');
    if (t.reasonRequired && !reason) throw Errors.reasonRequired();
    if (['approve', 'reject', 'request_changes', 'suspend', 'reinstate'].includes(action) && c.ownerMembershipId === a.membershipId && !opts.system) {
      throw Errors.forbidden('You cannot review your own campaign');
    }
    if (action === 'submit' || action === 'approve' || action === 'activate' || action === 'schedule') {
      const blocking = (await this.issues(c)).filter((i) => i.blocking);
      if (blocking.length) throw Errors.custom('CAMPAIGN_VALIDATION_FAILED', 422, 'The campaign is not ready', { issues: blocking });
    }
    if (action === 'schedule' && (!c.startAt || c.startAt <= new Date())) throw Errors.custom('CAMPAIGN_START_NOT_IN_FUTURE', 409, 'Scheduling needs a start date in the future; activate instead');

    const now = new Date();
    let ledgerTxId: string | undefined;
    await this.prisma.$transaction(async (tx) => {
      // Optimistic lock on status: concurrent transitions cannot both win.
      const upd = await tx.campaign.updateMany({
        where: { id, status: c.status },
        data: {
          status: t.to, version: { increment: 1 },
          ...(action === 'submit' ? { submittedAt: now } : {}),
          ...(action === 'approve' ? { approvedAt: now } : {}),
          ...(t.to === 'ACTIVE' && !c.activatedAt ? { activatedAt: now } : {}),
          ...(t.to === 'COMPLETED' ? { completedAt: now } : {}),
        },
      });
      if (upd.count !== 1) throw Errors.custom('VERSION_CONFLICT', 409, 'The campaign status changed meanwhile. Reload and try again.');

      if (t.effects?.includes('reserve_budget')) ledgerTxId = await this.reserve(tx, c, a);
      if (t.effects?.includes('release_budget')) ledgerTxId = await this.release(tx, c, a, action);

      if (['approve', 'reject', 'request_changes'].includes(action)) {
        await tx.campaignApproval.create({
          data: { id: newId('approval'), campaignId: id, reviewerId: a.membershipId, decision: action === 'approve' ? 'APPROVED' : action === 'reject' ? 'REJECTED' : 'CHANGES_REQUESTED', reason: reason ?? '' },
        });
      }
      await this.history_(tx, id, c.status as CampaignStatus, t.to, a, reason, ledgerTxId, opts.system);
      await this.audit.record({ action: `campaign.${action}`, resourceType: 'campaign', resourceId: id, before: { status: c.status }, after: { status: t.to }, metadata: { reason, ledgerTxId } }, tx);
    });
    this.events.emit({ type: 'campaign.status_changed', organizationId: c.organizationId, payload: { campaignId: id, from: c.status, to: t.to, action, actorMembershipId: a.membershipId, ownerMembershipId: c.ownerMembershipId, reason, effects: t.effects ?? [] } });
    return this.get(a, id);
  }

  /** Atomic with the status change. Reserving twice is impossible: idempotency key + campaign_budgets.reservedMinor + CHECK on balances. */
  private async reserve(tx: Tx, c: CampaignRow, a: Actor): Promise<string | undefined> {
    const b = await tx.campaignBudget.findUniqueOrThrow({ where: { campaignId: c.id } });
    if (b.reservedMinor > 0n) return undefined; // already reserved (e.g. SCHEDULED → ACTIVE)
    const wallet = await this.ledger.ensureWallet(tx, c.organizationId, c.ownerMembershipId);
    const amount = b.totalBudgetMinor - b.spentMinor;
    if (amount <= 0n) return undefined;
    const n = await tx.ledgerTransaction.count({ where: { campaignId: c.id, type: 'BUDGET_RESERVE' } });
    const r = await this.ledger.post(tx, {
      organizationId: c.organizationId, type: 'BUDGET_RESERVE', idempotencyKey: `campaign:${c.id}:reserve:${n + 1}`,
      description: `Budget reserved for campaign #${c.publicId}`, membershipId: c.ownerMembershipId, campaignId: c.id, actorId: a.membershipId,
      legs: [
        { account: { type: 'AVAILABLE', currency: b.currency, walletId: wallet.id }, direction: 'D', amountMinor: amount },
        { account: { type: 'RESERVED', currency: b.currency, walletId: wallet.id }, direction: 'C', amountMinor: amount },
      ],
    });
    await tx.campaignBudget.update({ where: { campaignId: c.id }, data: { reservedMinor: { increment: amount } } });
    return r.transaction.id;
  }

  private async release(tx: Tx, c: CampaignRow, a: Actor, action: string): Promise<string | undefined> {
    const b = await tx.campaignBudget.findUnique({ where: { campaignId: c.id } });
    if (!b || b.reservedMinor <= 0n) return undefined;
    const wallet = await this.ledger.ensureWallet(tx, c.organizationId, c.ownerMembershipId);
    const amount = b.reservedMinor;
    const r = await this.ledger.post(tx, {
      organizationId: c.organizationId, type: 'BUDGET_RELEASE', idempotencyKey: `campaign:${c.id}:release:${action}`,
      description: `Unused budget released (${action}) for campaign #${c.publicId}`, membershipId: c.ownerMembershipId, campaignId: c.id, actorId: a.membershipId,
      legs: [
        { account: { type: 'RESERVED', currency: b.currency, walletId: wallet.id }, direction: 'D', amountMinor: amount },
        { account: { type: 'AVAILABLE', currency: b.currency, walletId: wallet.id }, direction: 'C', amountMinor: amount },
      ],
    });
    await tx.campaignBudget.update({ where: { campaignId: c.id }, data: { reservedMinor: 0n, releasedMinor: { increment: amount } } });
    return r.transaction.id;
  }

  // ───────────── helpers ─────────────

  private async history_(tx: Tx, campaignId: string, from: CampaignStatus | null, to: CampaignStatus, a: Actor, reason?: string, relatedEvent?: string, system?: boolean) {
    await tx.campaignStatusHistory.create({
      data: { id: newId('statusHistory'), campaignId, fromStatus: from, toStatus: to, actorId: system ? null : a.membershipId, actorChannel: system ? 'system' : a.channel, reason: reason ?? null, relatedEvent: relatedEvent ?? null },
    });
  }

  private async load(a: Actor, id: string, permission: 'campaigns.read' | 'campaigns.comment') {
    const c = await this.prisma.campaign.findFirst({ where: { id }, include });
    if (!c) throw Errors.notFound('Campaign');
    await this.policy.assertMembershipAccess(a, permission, { membershipId: c.ownerMembershipId, organizationId: c.organizationId }, 'Campaign');
    return c;
  }

  private async available(c: CampaignRow): Promise<bigint> {
    const currency = c.budget?.currency ?? c.currency;
    const acc = await this.prisma.ledgerAccount.findFirst({ where: { organizationId: c.organizationId, type: 'AVAILABLE', currency, wallet: { membershipId: c.ownerMembershipId } } });
    return acc?.balanceMinor ?? 0n;
  }

  private async assertTrafficSource(organizationId: string, id: string) {
    const s = await this.prisma.trafficSource.findFirst({ where: { id, organizationId, isEnabled: true } });
    if (!s) throw Errors.notFound('Traffic source');
  }

  private async assertCreatives(c: CampaignRow, ids: string[]) {
    const rows = await this.prisma.creative.findMany({ where: { id: { in: ids }, organizationId: c.organizationId } });
    const ok = rows.filter((r) => r.ownerMembershipId === c.ownerMembershipId || (r.ownerMembershipId === null && r.offerId === c.offerId));
    if (ok.length !== new Set(ids).size) throw Errors.notFound('Creative');
  }

  private isStaffFor(a: Actor) {
    const s = a.grants.get('campaigns.read');
    return !!s && s !== 'own';
  }

  private present(a: Actor, c: CampaignRow) {
    const staff = this.isStaffFor(a);
    return {
      id: c.id, publicId: c.publicId, name: c.name, description: c.description, ...(staff || c.ownerMembershipId === a.membershipId ? { internalNotes: c.internalNotes } : {}),
      status: c.status, version: c.version, ownerMembershipId: c.ownerMembershipId, offer: c.offer, trafficSourceId: c.trafficSourceId,
      buyingModel: c.buyingModel, bidAmountMinor: c.bidAmountMinor, currency: c.currency,
      schedule: { startAt: c.startAt, endAt: c.endAt, timezone: c.timezone, deliverySchedule: c.deliverySchedule },
      tracking: { ...(c.trackingConfig as object), attributionModel: c.attributionModel, attributionWindowHours: c.attributionWindowHours },
      targeting: c.targeting && { countries: c.targeting.countries, regions: c.targeting.regions, cities: c.targeting.cities, ageMin: c.targeting.ageMin, ageMax: c.targeting.ageMax, genders: c.targeting.genders, devices: c.targeting.devices, operatingSystems: c.targeting.operatingSystems, browsers: c.targeting.browsers, languages: c.targeting.languages },
      creatives: c.creatives.map((x) => ({ ...x.creative, destinationUrl: x.destinationUrl })),
      budget: c.budget && { currency: c.budget.currency, totalBudgetMinor: c.budget.totalBudgetMinor, dailyBudgetMinor: c.budget.dailyBudgetMinor, maxSpendMinor: c.budget.maxSpendMinor, reservedMinor: c.budget.reservedMinor, spentMinor: c.budget.spentMinor, releasedMinor: c.budget.releasedMinor, remainingMinor: c.budget.totalBudgetMinor - c.budget.spentMinor },
      submittedAt: c.submittedAt, approvedAt: c.approvedAt, activatedAt: c.activatedAt, completedAt: c.completedAt, createdAt: c.createdAt, updatedAt: c.updatedAt,
      // Actions this actor may attempt now (UI hint; the server re-checks everything).
      availableActions: availableActions(c.status as CampaignStatus).filter((act) => a.grants.has(findTransition(c.status as CampaignStatus, act)!.permission)),
    };
  }
}
