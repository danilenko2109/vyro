import { z } from 'zod';
import { PAYOUT_MODELS, DEVICES, countryCode, currencyCode, httpsUrl, id, minorAmount } from './common';

export const RESTRICTION_KINDS = ['TRAFFIC_SOURCE_ALLOWED', 'TRAFFIC_SOURCE_FORBIDDEN', 'GEO_FORBIDDEN', 'DEVICE', 'AGE_MIN', 'OTHER'] as const;

const offerBase = z.object({
  name: z.string().trim().min(3).max(140),
  description: z.string().trim().min(10).max(10_000),
  advertiserId: id,
  networkId: id.nullable().optional(),
  categoryId: id.nullable().optional(),
  accessMode: z.enum(['PUBLIC', 'REQUIRES_APPROVAL', 'PRIVATE']).default('REQUIRES_APPROVAL'),
  payoutModel: z.enum(PAYOUT_MODELS),
  payoutAmountMinor: minorAmount.nullable().optional(),
  revSharePercentBp: z.number().int().min(0).max(10_000).nullable().optional(),
  currency: currencyCode,
  conversionRequirements: z.string().trim().min(3).max(5000),
  termsAndConditions: z.string().trim().min(3).max(20_000),
  destinationUrl: httpsUrl,
  devices: z.array(z.enum(DEVICES)).min(1),
  attributionModel: z.enum(['LAST_CLICK', 'FIRST_CLICK']).default('LAST_CLICK'),
  attributionWindowHours: z.number().int().min(1).max(24 * 90).default(720),
  holdPeriodDays: z.number().int().min(0).max(180).default(0),
  geos: z.array(z.object({ countryCode, payoutOverrideMinor: minorAmount.nullable().optional() })).min(1).max(250),
  restrictions: z.array(z.object({ kind: z.enum(RESTRICTION_KINDS), value: z.string().trim().min(1).max(200), note: z.string().max(500).optional() })).max(100).default([]),
});

/** Payout fields must match the payout model. */
function payoutRule(o: { payoutModel?: string; payoutAmountMinor?: string | null; revSharePercentBp?: number | null }, ctx: z.RefinementCtx) {
  if (!o.payoutModel) return;
  const fixed = o.payoutAmountMinor != null && BigInt(o.payoutAmountMinor) > 0n;
  const share = o.revSharePercentBp != null && o.revSharePercentBp > 0;
  if (o.payoutModel === 'REVSHARE' && !share) ctx.addIssue({ code: 'custom', path: ['revSharePercentBp'], message: 'RevShare offers need a percentage' });
  if (o.payoutModel === 'HYBRID' && !(fixed && share)) ctx.addIssue({ code: 'custom', path: ['payoutModel'], message: 'Hybrid offers need both a fixed payout and a percentage' });
  if (!['REVSHARE', 'HYBRID'].includes(o.payoutModel) && !fixed) ctx.addIssue({ code: 'custom', path: ['payoutAmountMinor'], message: 'A fixed payout amount is required' });
}

export const OfferCreate = offerBase.strict().superRefine(payoutRule);
export const OfferUpdate = offerBase.partial().strict().superRefine(payoutRule);
export type OfferCreate = z.infer<typeof OfferCreate>;

export const OfferListQuery = z.object({
  q: z.string().max(100).optional(),
  categoryId: id.optional(),
  networkId: id.optional(),
  country: countryCode.optional(),
  payoutModel: z.enum(PAYOUT_MODELS).optional(),
  device: z.enum(DEVICES).optional(),
  trafficSource: z.string().max(40).optional(),
  minPayoutMinor: minorAmount.optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED']).optional(),
  favorite: z.enum(['true', 'false']).optional(),
  sort: z.enum(['-createdAt', 'createdAt', '-payout', 'payout', 'name']).default('-createdAt'),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().max(200).optional(),
}).strict();
