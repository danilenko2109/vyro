import { describe, expect, it, vi, afterEach } from 'vitest';
import { dailySeries, ratioPercent, totals } from './stats';
import { payoutLabel } from './offers';
import { api, ApiError, fieldErrors, session } from './api';
import type { StatsRow } from './types';

const row = (key: string, over: Partial<StatsRow> = {}): StatsRow => ({ key, currency: 'USD', clicks: '10', uniqueClicks: '8', conversions: '2', approvedConversions: '1', rejectedConversions: '0', revenueMinor: '2800', approvedRevenueMinor: '1400', spendMinor: '500', profitMinor: '900', conversionRate: '0.2000', epcMinor: '280.0000', roi: '1.8000', ...over });

describe('stats helpers', () => {
  it('fills days without traffic with zeros and ignores other currencies', () => {
    const s = dailySeries([row('2026-12-02'), row('2026-12-02', { currency: 'EUR', clicks: '99' })], 'USD', '2026-12-01', '2026-12-03')!;
    expect(s.map((d) => [d.date, d.clicks])).toEqual([['2026-12-01', 0], ['2026-12-02', 10], ['2026-12-03', 0]]);
    expect(s[1]!.revenue).toBe(14);
  });
  it('sums exactly with bigint', () => {
    const t = totals([row('a', { approvedRevenueMinor: '9007199254740993' }), row('b', { approvedRevenueMinor: '1' })], 'USD');
    expect(t.approvedRevenueMinor).toBe(9007199254740994n);
  });
  it('formats server ratios without computing them', () => {
    expect(ratioPercent('0.2000')).toBe('20.00%');
    expect(ratioPercent(null)).toBe('—');
  });
});

describe('payout labels', () => {
  it('covers fixed, revshare and hybrid models', () => {
    expect(payoutLabel({ payoutModel: 'CPL', payoutAmountMinor: '1400', revSharePercentBp: null, currency: 'USD' })).toBe('$14.00 CPL');
    expect(payoutLabel({ payoutModel: 'REVSHARE', payoutAmountMinor: null, revSharePercentBp: 3000, currency: 'USD' })).toBe('30% RevShare');
    expect(payoutLabel({ payoutModel: 'HYBRID', payoutAmountMinor: '500', revSharePercentBp: 1000, currency: 'EUR' })).toBe('€5.00 + 10%');
  });
});

describe('api client', () => {
  afterEach(() => { vi.unstubAllGlobals(); session.set(null); });

  it('refreshes once on 401 and retries with the new token', async () => {
    session.set('old');
    const calls: Array<[string, RequestInit]> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      if (url.endsWith('/auth/refresh')) return new Response(JSON.stringify({ data: { accessToken: 'new' } }), { status: 200 });
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === 'Bearer new' ? new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }) : new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'expired' } }), { status: 401 });
    }));
    await expect(api('/me')).resolves.toEqual({ ok: true });
    expect(calls.map(([u]) => u)).toEqual(['/api/v1/me', '/api/v1/auth/refresh', '/api/v1/me']);
    expect((calls[1]![1].headers as Record<string, string>)['X-VYRA-CSRF']).toBe('1');
  });

  it('turns error envelopes into ApiError with field errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'VALIDATION_FAILED', message: 'bad', details: { issues: [{ path: 'email', message: 'Invalid email' }] }, requestId: 'req_1' } }), { status: 400 })));
    const err = (await api('/auth/register', { method: 'POST', body: {} }).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.requestId).toBe('req_1');
    expect(fieldErrors(err)).toEqual({ email: 'Invalid email' });
  });

  it('sends an Idempotency-Key when asked', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ data: {} }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    await api('/deposits', { method: 'POST', body: {}, idempotent: true });
    expect(((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
