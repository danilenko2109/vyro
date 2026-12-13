import { z } from 'zod';
import { BUYING_MODELS, DEVICES, countryCode, currencyCode, httpsUrl, id, minorAmount, positiveMinorAmount, reason } from './common';
import type { CampaignAction } from '../campaign-state';

const info = z.object({
  name: z.string().trim().min(3).max(140),
  offerId: id,
  description: z.string().trim().max(5000).nullable().optional(),
  internalNotes: z.string().trim().max(5000).nullable().optional(),
});

const targeting = z.object({
  countries: z.array(countryCode).max(250).default([]),
  regions: z.array(z.string().max(80)).max(500).default([]),
  cities: z.array(z.string().max(80)).max(1000).default([]),
  ageMin: z.number().int().min(13).max(99).nullable().optional(),
  ageMax: z.number().int().min(13).max(99).nullable().optional(),
  genders: z.array(z.enum(['female', 'male', 'other'])).max(3).default([]),
  devices: z.array(z.enum(DEVICES)).max(3).default([]),
  operatingSystems: z.array(z.string().max(40)).max(20).default([]),
  browsers: z.array(z.string().max(40)).max(20).default([]),
  languages: z.array(z.string().regex(/^[a-z]{2}$/)).max(50).default([]),
}).strict().refine((t) => t.ageMin == null || t.ageMax == null || t.ageMin <= t.ageMax, { message: 'Minimum age cannot exceed maximum age', path: ['ageMin'] });

const schedule = z.object({
  startAt: z.coerce.date().nullable().optional(),
  endAt: z.coerce.date().nullable().optional(),
  timezone: z.string().max(64).default('UTC'),
  /** weekday (0=Mon) → allowed hours [0..23] in the campaign time zone; null = always on */
  deliverySchedule: z.record(z.string().regex(/^[0-6]$/), z.array(z.number().int().min(0).max(23)).max(24)).nullable().optional(),
}).strict().refine((s) => !s.startAt || !s.endAt || s.endAt > s.startAt, { message: 'End must be after start', path: ['endAt'] });

const tracking = z.object({
  utm: z.object({ source: z.string().max(100).optional(), medium: z.string().max(100).optional(), campaign: z.string().max(100).optional(), content: z.string().max(100).optional(), term: z.string().max(100).optional() }).strict().default({}),
  subIds: z.object({ sub1: z.string().max(100).optional(), sub2: z.string().max(100).optional(), sub3: z.string().max(100).optional(), sub4: z.string().max(100).optional(), sub5: z.string().max(100).optional() }).strict().default({}),
  postbackUrl: httpsUrl.nullable().optional(),
  attributionModel: z.enum(['LAST_CLICK', 'FIRST_CLICK']).nullable().optional(),
  attributionWindowHours: z.number().int().min(1).max(24 * 90).nullable().optional(),
}).strict();

const pricing = z.object({
  buyingModel: z.enum(BUYING_MODELS),
  bidAmountMinor: minorAmount.nullable().optional(),
}).strict();

const budget = z.object({
  currency: currencyCode,
  totalBudgetMinor: positiveMinorAmount,
  dailyBudgetMinor: positiveMinorAmount.nullable().optional(),
  maxSpendMinor: positiveMinorAmount.nullable().optional(),
}).strict().refine((b) => !b.dailyBudgetMinor || BigInt(b.dailyBudgetMinor) <= BigInt(b.totalBudgetMinor), { message: 'Daily budget cannot exceed total budget', path: ['dailyBudgetMinor'] });

/** Draft creation needs only step 1; every other step can be saved later. */
export const CampaignCreate = info.extend({ trafficSourceId: id, buyingModel: z.enum(BUYING_MODELS).default('CPC') }).strict();

/** PATCH accepts any subset of wizard steps. */
export const CampaignPatch = z.object({
  info: info.partial().strict().optional(),
  trafficSourceId: id.optional(),
  targeting: targeting.optional(),
  schedule: schedule.optional(),
  creatives: z.array(z.object({ creativeId: id, destinationUrl: httpsUrl.nullable().optional() }).strict()).max(50).optional(),
  tracking: tracking.optional(),
  pricing: pricing.optional(),
  budget: budget.optional(),
}).strict();
export type CampaignPatch = z.infer<typeof CampaignPatch>;

export const CampaignTransitionBody = z.object({
  action: z.enum(['submit', 'approve', 'reject', 'request_changes', 'edit_rejected', 'schedule', 'activate', 'pause', 'resume', 'complete', 'cancel', 'suspend', 'reinstate'] satisfies CampaignAction[]),
  reason: reason.optional(),
}).strict();

export const CampaignListQuery = z.object({
  status: z.string().max(200).optional(), // comma-separated statuses
  offerId: id.optional(),
  ownerId: id.optional(),
  trafficSourceId: id.optional(),
  q: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().max(200).optional(),
}).strict();
