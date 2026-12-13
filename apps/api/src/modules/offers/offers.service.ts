import { Injectable } from '@nestjs/common';
import { OfferCreate as OfferCreateSchema, type OfferCreate } from '@vyra/shared';
import { PrismaService, Prisma } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { decodeCursor, encodeCursor, page } from '../../common/http.js';
import { DomainEvents } from '../../common/events.js';
import { AuditService } from '../audit/audit.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { Actor } from '../rbac/actor.js';

const offerInclude = {
  advertiser: { select: { id: true, name: true } },
  network: { select: { id: true, name: true } },
  category: { select: { id: true, name: true, slug: true } },
  geos: { select: { countryCode: true, payoutOverrideMinor: true } },
  restrictions: { select: { id: true, kind: true, value: true, note: true } },
  creatives: { where: { status: 'APPROVED' as const, ownerMembershipId: null }, select: { id: true, name: true, mimeType: true, width: true, height: true } },
} satisfies Prisma.OfferInclude;
type OfferRow = Prisma.OfferGetPayload<{ include: typeof offerInclude }>;

export type AccessState = 'GRANTED' | 'PENDING' | 'REJECTED' | 'REVOKED' | 'REQUIRED';

@Injectable()
export class OffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
    private readonly rbac: RbacService,
    private readonly events: DomainEvents,
  ) {}

  /** Staff who can edit offers see every status; buyers see only ACTIVE, non-private (or granted) offers. */
  private isOfferStaff(a: Actor) {
    return a.grants.has('offers.update') || a.grants.has('offers.create');
  }

  async list(a: Actor, q: {
    q?: string; categoryId?: string; networkId?: string; country?: string; payoutModel?: string; device?: string; trafficSource?: string;
    minPayoutMinor?: string; status?: string; favorite?: string; sort: string; limit: number; cursor?: string;
  }) {
    this.rbac.require(a, 'offers.read');
    const staff = this.isOfferStaff(a);
    const where: Prisma.OfferWhereInput = {
      organizationId: a.organizationId,
      ...(staff ? (q.status ? { status: q.status as never } : { status: { not: 'ARCHIVED' } }) : {
        status: 'ACTIVE',
        OR: [{ accessMode: { not: 'PRIVATE' } }, { accessRequests: { some: { membershipId: a.membershipId, status: 'APPROVED' } } }],
      }),
      ...(q.q ? { AND: [{ OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { description: { contains: q.q, mode: 'insensitive' } }, ...(/^\d+$/.test(q.q) ? [{ publicId: Number(q.q) }] : [])] }] } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.networkId ? { networkId: q.networkId } : {}),
      ...(q.country ? { geos: { some: { countryCode: q.country } } } : {}),
      ...(q.payoutModel ? { payoutModel: q.payoutModel as never } : {}),
      ...(q.device ? { devices: { has: q.device } } : {}),
      ...(q.minPayoutMinor ? { payoutAmountMinor: { gte: BigInt(q.minPayoutMinor) } } : {}),
      ...(q.favorite === 'true' ? { favorites: { some: { membershipId: a.membershipId } } } : {}),
      ...(q.trafficSource ? { NOT: { restrictions: { some: { kind: 'TRAFFIC_SOURCE_FORBIDDEN', value: q.trafficSource } } } } : {}),
    };
    const orderBy: Prisma.OfferOrderByWithRelationInput[] =
      q.sort === 'payout' ? [{ payoutAmountMinor: 'asc' }, { id: 'desc' }] :
      q.sort === '-payout' ? [{ payoutAmountMinor: 'desc' }, { id: 'desc' }] :
      q.sort === 'name' ? [{ name: 'asc' }, { id: 'desc' }] :
      q.sort === 'createdAt' ? [{ id: 'asc' }] : [{ id: 'desc' }];
    // Offset cursor for non-id sorts keeps ordering stable without exposing internals.
    const skip = Number(decodeCursor(q.cursor) ?? 0) || 0;
    const [rows, total] = await Promise.all([
      this.prisma.offer.findMany({ where, include: offerInclude, orderBy, skip, take: q.limit + 1 }),
      this.prisma.offer.count({ where }),
    ]);
    const items = rows.slice(0, q.limit);
    const access = await this.accessMap(a, items.map((o) => o.id));
    const favs = new Set((await this.prisma.offerFavorite.findMany({ where: { membershipId: a.membershipId, offerId: { in: items.map((o) => o.id) } } })).map((f) => f.offerId));
    return page(
      items.map((o) => ({ ...this.present(o), access: this.accessState(o, access.get(o.id)), favorite: favs.has(o.id) })),
      rows.length > q.limit ? encodeCursor(String(skip + q.limit)) : null,
      q.limit,
      total,
    );
  }

  async get(a: Actor, id: string) {
    this.rbac.require(a, 'offers.read');
    const o = await this.loadVisible(a, id);
    const access = (await this.accessMap(a, [o.id])).get(o.id);
    const fav = await this.prisma.offerFavorite.findUnique({ where: { offerId_membershipId: { offerId: o.id, membershipId: a.membershipId } } });
    return this.withStaffFields(a, { ...this.present(o), access: this.accessState(o, access), favorite: !!fav }, o);
  }

  async compare(a: Actor, ids: string[]) {
    return Promise.all(ids.map((id) => this.get(a, id)));
  }

  async create(a: Actor, input: OfferCreate) {
    this.rbac.require(a, 'offers.create');
    await this.assertRefs(a, input);
    const id = newId('offer');
    await this.prisma.$transaction(async (tx) => {
      await tx.offer.create({
        data: {
          id, organizationId: a.organizationId, name: input.name, description: input.description, advertiserId: input.advertiserId,
          networkId: input.networkId ?? null, categoryId: input.categoryId ?? null, status: 'DRAFT', accessMode: input.accessMode,
          payoutModel: input.payoutModel, payoutAmountMinor: input.payoutAmountMinor ? BigInt(input.payoutAmountMinor) : null,
          revSharePercentBp: input.revSharePercentBp ?? null, currency: input.currency, conversionRequirements: input.conversionRequirements,
          termsAndConditions: input.termsAndConditions, destinationUrl: input.destinationUrl, devices: input.devices,
          attributionModel: input.attributionModel, attributionWindowHours: input.attributionWindowHours, holdPeriodDays: input.holdPeriodDays,
          createdById: a.membershipId,
          geos: { create: input.geos.map((g) => ({ countryCode: g.countryCode, payoutOverrideMinor: g.payoutOverrideMinor ? BigInt(g.payoutOverrideMinor) : null })) },
          restrictions: { create: input.restrictions.map((r) => ({ id: newId('restriction'), kind: r.kind, value: r.value, note: r.note })) },
        },
      });
      await this.audit.record({ action: 'offer.create', resourceType: 'offer', resourceId: id, after: input }, tx);
    });
    return this.get(a, id);
  }

  async update(a: Actor, id: string, input: Partial<OfferCreate>) {
    this.rbac.require(a, 'offers.update');
    const before = await this.loadOwnOrg(a, id);
    if (before.status === 'ARCHIVED') throw Errors.custom('OFFER_ARCHIVED', 409, 'Archived offers cannot be edited');
    await this.assertRefs(a, input);
    const merged = { payoutModel: input.payoutModel ?? before.payoutModel, payoutAmountMinor: input.payoutAmountMinor !== undefined ? input.payoutAmountMinor : before.payoutAmountMinor?.toString() ?? null, revSharePercentBp: input.revSharePercentBp !== undefined ? input.revSharePercentBp : before.revSharePercentBp };
    const check = OfferCreateSchema.safeParse({ ...this.toInput(before), ...input, ...merged });
    if (!check.success) throw Errors.validation({ issues: check.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });

    await this.prisma.$transaction(async (tx) => {
      const { geos, restrictions, payoutAmountMinor, ...rest } = input;
      await tx.offer.update({
        where: { id },
        data: { ...rest, ...(payoutAmountMinor !== undefined ? { payoutAmountMinor: payoutAmountMinor ? BigInt(payoutAmountMinor) : null } : {}) },
      });
      if (geos) {
        await tx.offerGeo.deleteMany({ where: { offerId: id } });
        await tx.offerGeo.createMany({ data: geos.map((g) => ({ offerId: id, countryCode: g.countryCode, payoutOverrideMinor: g.payoutOverrideMinor ? BigInt(g.payoutOverrideMinor) : null })) });
      }
      if (restrictions) {
        await tx.offerRestriction.deleteMany({ where: { offerId: id } });
        await tx.offerRestriction.createMany({ data: restrictions.map((r) => ({ id: newId('restriction'), offerId: id, kind: r.kind, value: r.value, note: r.note })) });
      }
      await this.audit.record({ action: 'offer.update', resourceType: 'offer', resourceId: id, before: this.toInput(before), after: input }, tx);
    });
    this.events.emit({ type: 'offer.updated', organizationId: a.organizationId, payload: { offerId: id } });
    return this.get(a, id);
  }

  async setStatus(a: Actor, id: string, status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED') {
    this.rbac.require(a, 'offers.update');
    const before = await this.loadOwnOrg(a, id);
    const allowed: Record<string, string[]> = { DRAFT: ['ACTIVE', 'ARCHIVED'], ACTIVE: ['PAUSED', 'ARCHIVED'], PAUSED: ['ACTIVE', 'ARCHIVED'], ARCHIVED: [] };
    if (!allowed[before.status]!.includes(status)) throw Errors.custom('OFFER_INVALID_TRANSITION', 409, `Offer cannot move from ${before.status} to ${status}`);
    if (status === 'ACTIVE' && !before.geos.length) throw Errors.custom('OFFER_INCOMPLETE', 409, 'Add at least one GEO before activating');
    await this.prisma.$transaction(async (tx) => {
      await tx.offer.update({ where: { id }, data: { status, archivedAt: status === 'ARCHIVED' ? new Date() : null } });
      await this.audit.record({ action: `offer.${status.toLowerCase()}`, resourceType: 'offer', resourceId: id, before: { status: before.status }, after: { status } }, tx);
    });
    this.events.emit({ type: 'offer.status_changed', organizationId: a.organizationId, payload: { offerId: id, from: before.status, to: status } });
    return this.get(a, id);
  }

  async setFavorite(a: Actor, id: string, on: boolean) {
    await this.loadVisible(a, id);
    if (on) await this.prisma.offerFavorite.upsert({ where: { offerId_membershipId: { offerId: id, membershipId: a.membershipId } }, create: { offerId: id, membershipId: a.membershipId }, update: {} });
    else await this.prisma.offerFavorite.deleteMany({ where: { offerId: id, membershipId: a.membershipId } });
    return { favorite: on };
  }

  // ───────────── access requests ─────────────

  async requestAccess(a: Actor, offerId: string, message?: string) {
    this.rbac.require(a, 'offers.read');
    const o = await this.loadVisible(a, offerId);
    if (o.accessMode === 'PUBLIC') throw Errors.custom('OFFER_ACCESS_NOT_NEEDED', 409, 'This offer is open to everyone');
    const existing = await this.prisma.offerAccessRequest.findUnique({ where: { offerId_membershipId: { offerId, membershipId: a.membershipId } } });
    if (existing && (existing.status === 'PENDING' || existing.status === 'APPROVED')) return existing;
    const req = existing
      ? await this.prisma.offerAccessRequest.update({ where: { id: existing.id }, data: { status: 'PENDING', message, decidedAt: null, decidedById: null, decisionReason: null } })
      : await this.prisma.offerAccessRequest.create({ data: { id: newId('accessRequest'), organizationId: a.organizationId, offerId, membershipId: a.membershipId, message } });
    await this.audit.record({ action: 'offer.access_requested', resourceType: 'offer_access_request', resourceId: req.id, after: { offerId } });
    this.events.emit({ type: 'offer.access_requested', organizationId: a.organizationId, payload: { requestId: req.id, offerId, membershipId: a.membershipId } });
    return req;
  }

  async listAccessRequests(a: Actor, status = 'PENDING') {
    const visible = await this.policy.membershipFilter(a, 'offers.access.review');
    return this.prisma.offerAccessRequest.findMany({
      where: { organizationId: a.organizationId, status: status as never, ...(visible ? { membershipId: visible } : {}) },
      include: { offer: { select: { id: true, publicId: true, name: true } } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
  }

  async decideAccess(a: Actor, requestId: string, decision: 'APPROVED' | 'REJECTED' | 'REVOKED', reason?: string) {
    const r = await this.prisma.offerAccessRequest.findFirst({ where: { id: requestId, organizationId: a.organizationId } });
    if (!r) throw Errors.notFound('Access request');
    await this.policy.assertMembershipAccess(a, 'offers.access.review', { membershipId: r.membershipId, organizationId: r.organizationId }, 'Access request');
    if (r.membershipId === a.membershipId) throw Errors.forbidden('You cannot decide your own access request');
    if (decision !== 'APPROVED' && !reason) throw Errors.reasonRequired();
    if (decision === 'REVOKED' ? r.status !== 'APPROVED' : r.status !== 'PENDING') throw Errors.custom('ACCESS_REQUEST_DECIDED', 409, 'This request is not open for that decision');
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.offerAccessRequest.update({ where: { id: r.id }, data: { status: decision, decidedById: a.membershipId, decisionReason: reason ?? null, decidedAt: new Date() } });
      await this.audit.record({ action: `offer.access_${decision.toLowerCase()}`, resourceType: 'offer_access_request', resourceId: r.id, before: { status: r.status }, after: { status: decision }, metadata: { reason } }, tx);
      return u;
    });
    this.events.emit({ type: 'offer.access_decided', organizationId: a.organizationId, payload: { requestId: r.id, offerId: r.offerId, membershipId: r.membershipId, decision } });
    return updated;
  }

  /** Used by campaigns: may this membership run traffic to this offer? */
  async assertCanUse(organizationId: string, offerId: string, membershipId: string) {
    const o = await this.prisma.offer.findFirst({ where: { id: offerId, organizationId }, include: offerInclude });
    if (!o) throw Errors.notFound('Offer');
    if (o.status !== 'ACTIVE') throw Errors.custom('OFFER_NOT_ACTIVE', 409, 'This offer is not currently available');
    if (o.accessMode !== 'PUBLIC') {
      const r = await this.prisma.offerAccessRequest.findUnique({ where: { offerId_membershipId: { offerId, membershipId } } });
      if (r?.status !== 'APPROVED') throw Errors.custom('OFFER_ACCESS_REQUIRED', 403, 'Request access to this offer before creating a campaign');
    }
    return o;
  }

  // ───────────── helpers ─────────────

  private async loadOwnOrg(a: Actor, id: string): Promise<OfferRow> {
    const o = await this.prisma.offer.findFirst({ where: { id, organizationId: a.organizationId }, include: offerInclude });
    if (!o) throw Errors.notFound('Offer');
    return o;
  }

  private async loadVisible(a: Actor, id: string): Promise<OfferRow> {
    const o = await this.loadOwnOrg(a, id);
    if (this.isOfferStaff(a)) return o;
    if (o.status !== 'ACTIVE') throw Errors.notFound('Offer');
    if (o.accessMode === 'PRIVATE') {
      const r = await this.prisma.offerAccessRequest.findUnique({ where: { offerId_membershipId: { offerId: id, membershipId: a.membershipId } } });
      if (r?.status !== 'APPROVED') throw Errors.notFound('Offer');
    }
    return o;
  }

  private async accessMap(a: Actor, offerIds: string[]) {
    const rows = await this.prisma.offerAccessRequest.findMany({ where: { membershipId: a.membershipId, offerId: { in: offerIds } } });
    return new Map(rows.map((r) => [r.offerId, r.status]));
  }

  private accessState(o: OfferRow, req?: string): AccessState {
    if (o.accessMode === 'PUBLIC') return 'GRANTED';
    if (req === 'APPROVED') return 'GRANTED';
    if (req === 'PENDING' || req === 'REJECTED' || req === 'REVOKED') return req;
    return 'REQUIRED';
  }

  private async assertRefs(a: Actor, input: Partial<OfferCreate>) {
    if (input.advertiserId && !(await this.prisma.advertiser.findFirst({ where: { id: input.advertiserId, organizationId: a.organizationId } }))) throw Errors.notFound('Advertiser');
    if (input.networkId && !(await this.prisma.affiliateNetwork.findFirst({ where: { id: input.networkId, organizationId: a.organizationId } }))) throw Errors.notFound('Affiliate network');
    if (input.categoryId && !(await this.prisma.offerCategory.findFirst({ where: { id: input.categoryId, organizationId: a.organizationId } }))) throw Errors.notFound('Category');
    if (input.currency && !(await this.prisma.currency.findFirst({ where: { code: input.currency, isEnabled: true } }))) throw Errors.validation({ currency: 'Currency is not enabled' });
  }

  private toInput(o: OfferRow) {
    return {
      name: o.name, description: o.description, advertiserId: o.advertiserId, networkId: o.networkId, categoryId: o.categoryId, accessMode: o.accessMode,
      payoutModel: o.payoutModel, payoutAmountMinor: o.payoutAmountMinor?.toString() ?? null, revSharePercentBp: o.revSharePercentBp, currency: o.currency,
      conversionRequirements: o.conversionRequirements, termsAndConditions: o.termsAndConditions, destinationUrl: o.destinationUrl, devices: o.devices as never,
      attributionModel: o.attributionModel, attributionWindowHours: o.attributionWindowHours, holdPeriodDays: o.holdPeriodDays,
      geos: o.geos.map((g) => ({ countryCode: g.countryCode, payoutOverrideMinor: g.payoutOverrideMinor?.toString() ?? null })),
      restrictions: o.restrictions.map((r) => ({ kind: r.kind, value: r.value, note: r.note ?? undefined })),
    };
  }

  private present(o: OfferRow) {
    return {
      id: o.id, publicId: o.publicId, name: o.name, description: o.description, status: o.status, accessMode: o.accessMode,
      advertiser: o.advertiser, network: o.network, category: o.category,
      payoutModel: o.payoutModel, payoutAmountMinor: o.payoutAmountMinor, revSharePercentBp: o.revSharePercentBp, currency: o.currency,
      conversionRequirements: o.conversionRequirements, termsAndConditions: o.termsAndConditions, devices: o.devices,
      attributionModel: o.attributionModel, attributionWindowHours: o.attributionWindowHours, holdPeriodDays: o.holdPeriodDays,
      geos: o.geos, restrictions: o.restrictions, creatives: o.creatives, createdAt: o.createdAt, updatedAt: o.updatedAt,
    };
  }

  /** Advertiser destination is staff-only; buyers send traffic through VYRA tracking links. */
  withStaffFields<T extends object>(a: Actor, o: T, row: { destinationUrl: string }) {
    return this.isOfferStaff(a) ? { ...o, destinationUrl: row.destinationUrl } : o;
  }
}
