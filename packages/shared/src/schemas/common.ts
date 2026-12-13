import { z } from 'zod';

/** Integer minor units as a string (JSON-safe bigint). */
export const minorAmount = z.string().regex(/^\d{1,18}$/, 'Amount must be a whole number of minor units');
export const positiveMinorAmount = minorAmount.refine((v) => BigInt(v) > 0n, 'Amount must be greater than zero');
export const currencyCode = z.string().regex(/^[A-Z]{3}$/);
export const countryCode = z.string().regex(/^[A-Z]{2}$/);
export const httpsUrl = z.string().url().max(2000).refine((u) => /^https?:\/\//.test(u), 'Must be an http(s) URL');
export const id = z.string().min(3).max(64);
export const reason = z.string().trim().min(3).max(1000);

export const PAYOUT_MODELS = ['CPA', 'CPL', 'CPS', 'CPI', 'REVSHARE', 'HYBRID'] as const;
export const BUYING_MODELS = ['CPC', 'CPM', 'CPA', 'CPV', 'FLAT', 'OTHER'] as const;
export const DEVICES = ['desktop', 'mobile', 'tablet'] as const;
