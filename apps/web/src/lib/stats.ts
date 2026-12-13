import { useQuery } from '@tanstack/react-query';
import { minorUnits } from '@vyra/shared';
import { api } from './api';
import type { StatsRow } from './types';

export type GroupBy = 'date' | 'campaign' | 'offer' | 'country' | 'device' | 'trafficSource';

export const useStats = (q: { from: string; to: string; groupBy: GroupBy; campaignId?: string }) =>
  useQuery({ queryKey: ['stats', q], queryFn: () => api<StatsRow[]>('/stats/daily', { query: q }) });

/** Rows for one currency, one entry per day in the range (days without traffic are zero, not missing). */
export function dailySeries(rows: StatsRow[] | undefined, currency: string, from: string, to: string) {
  if (!rows) return undefined;
  const byDay = new Map(rows.filter((r) => r.currency === currency).map((r) => [r.key, r]));
  const out: Array<{ date: string; clicks: number; conversions: number; revenue: number; spend: number }> = [];
  const scale = 10 ** minorUnits(currency);
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    const r = byDay.get(k);
    // Plotting only: chart coordinates are numbers; totals shown as text come from the API's exact strings.
    out.push({ date: k, clicks: Number(r?.clicks ?? 0), conversions: Number(r?.conversions ?? 0), revenue: Number(r?.approvedRevenueMinor ?? 0) / scale, spend: Number(r?.spendMinor ?? 0) / scale });
  }
  return out;
}

/** Sums API rows for one currency with exact integer arithmetic. */
export function totals(rows: StatsRow[] | undefined, currency: string) {
  const t = { clicks: 0n, uniqueClicks: 0n, conversions: 0n, approvedConversions: 0n, approvedRevenueMinor: 0n, revenueMinor: 0n, spendMinor: 0n, profitMinor: 0n };
  for (const r of rows ?? []) {
    if (r.currency !== currency) continue;
    for (const k of Object.keys(t) as Array<keyof typeof t>) t[k] += BigInt(r[k]);
  }
  return t;
}

/** "0.0123" → "1.23%". Ratios are computed by the API; this only formats them. */
export const ratioPercent = (r: string | null | undefined) => (r == null ? '—' : `${(Number(r) * 100).toFixed(2)}%`);
