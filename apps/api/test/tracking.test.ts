import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ulid } from 'ulid';
import { as, bootstrap, type TestCtx } from './helpers.js';
import { activeCampaign, balance, idem } from './fixtures.js';
import { WorkerService } from '../src/modules/tracking/worker.service.js';
import { PostbacksService, ClickNotYetIngested, canonicalPostback } from '../src/modules/tracking/postbacks.service.js';
import { hmacHex } from '../src/common/crypto.js';
import { VELOCITY_LIMIT_PER_MIN } from '../src/modules/tracking/clicks.service.js';

let t: TestCtx;
let admin: Awaited<ReturnType<typeof as>>;
let fm: Awaited<ReturnType<typeof as>>;
let pbKey: string;
let integrationId: string;
type Who = { auth: Record<string, string> };
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function click(token: string, query = '', ua = MOBILE_UA) {
  const r = await t.http.get(`/t/${token}${query}`).set('User-Agent', ua);
  expect(r.status, r.text).toBe(302);
  const clickId = new URL(r.headers.location as string).searchParams.get('cid')!;
  await waitFor(() => t.prisma.click.findUnique({ where: { id: clickId } }));
  return { clickId, location: r.headers.location as string };
}

const postback = (params: Record<string, string>, key = pbKey) => t.http.get(`/postback/${key}`).query(params);
const conversionFor = (clickId: string, status?: string) => waitFor(async () => {
  const c = await t.prisma.conversion.findFirst({ where: { clickId } });
  return c && (!status || c.status === status) ? c : null;
});

async function setup() {
  const camp = await activeCampaign(t, admin, '50000');
  const link = await t.http.post(`/api/v1/campaigns/${camp.campaignId}/tracking-links`).set(camp.buyer.auth).send({ label: 'Main', defaultSubs: { sub2: 'feed-a' } });
  expect(link.status, JSON.stringify(link.body)).toBe(201);
  const token = (link.body.data.url as string).split('/t/')[1]!;
  return { ...camp, linkId: link.body.data.id as string, token };
}

beforeAll(async () => {
  t = await bootstrap();
  await t.app.get(WorkerService).start({ schedule: false });
  admin = await as(t, 'admin');
  fm = await as(t, 'finance_manager');
  const integ = await t.http.post('/api/v1/integrations/postback').set(admin.auth).send({ name: 'Test network S2S' });
  expect(integ.status, JSON.stringify(integ.body)).toBe(201);
  expect(integ.body.data.status).toBe('NOT_CONFIGURED');
  integrationId = integ.body.data.id;
  pbKey = (integ.body.data.postbackUrl as string).split('/postback/')[1]!.split('?')[0]!;
});
afterAll(async () => { await t.app.close(); });

describe('tracking links and redirects', () => {
  it('redirects to the advertiser with a click id, records the click and counts it once per visitor', async () => {
    const { token, campaignId, buyer } = await setup();
    const { clickId, location } = await click(token, '?sub1=creative-7&utm_source=native');
    expect(location).toBe(`https://advertiser.example/landing?cid=${clickId}&s1=creative-7`);
    const row = await t.prisma.click.findUniqueOrThrow({ where: { id: clickId } });
    expect(row).toMatchObject({ campaignId, sub1: 'creative-7', sub2: 'feed-a', deviceType: 'mobile', os: 'iOS', isUnique: true, isSuspicious: false });
    expect(row.ipHash).not.toContain('127.0.0.1');
    const second = await click(token);
    expect((await t.prisma.click.findUniqueOrThrow({ where: { id: second.clickId } })).isUnique).toBe(false);

    const today = new Date().toISOString().slice(0, 10);
    const stats = await t.http.get(`/api/v1/stats/daily?from=${today}&to=${today}&groupBy=campaign`).set(buyer.auth);
    expect(stats.status, JSON.stringify(stats.body)).toBe(200);
    expect(stats.body.data.find((r: { key: string }) => r.key === campaignId)).toMatchObject({ clicks: '2', uniqueClicks: '1', conversions: '0', conversionRate: '0.0000' });
    const clicks = await t.http.get(`/api/v1/clicks?campaignId=${campaignId}`).set(buyer.auth);
    expect(clicks.body.data).toHaveLength(2);
    expect(clicks.body.data[0].ipHash).toBeUndefined();
  });

  it('stops redirecting at once when the campaign is paused or the link revoked', async () => {
    const { token, campaignId, mgr, buyer, linkId } = await setup();
    await click(token); // warms the cache
    const pause = await t.http.post(`/api/v1/campaigns/${campaignId}/transitions`).set(mgr.auth).set(idem()).send({ action: 'pause' });
    expect(pause.body.data.status).toBe('PAUSED');
    await waitFor(async () => (await t.http.get(`/t/${token}`)).status === 404);
    await t.http.post(`/api/v1/campaigns/${campaignId}/transitions`).set(buyer.auth).set(idem()).send({ action: 'resume' });
    await waitFor(async () => (await t.http.get(`/t/${token}`).set('User-Agent', MOBILE_UA)).status === 302);
    expect((await t.http.post(`/api/v1/tracking-links/${linkId}/revoke`).set(buyer.auth)).body.data.isActive).toBe(false);
    expect((await t.http.get(`/t/${token}`)).status).toBe(404);
    expect((await t.http.get('/t/not-a-real-token-123')).status).toBe(404);
  });

  it('other buyers cannot see or manage someone else\'s links', async () => {
    const { campaignId, linkId } = await setup();
    const other = await as(t, 'user');
    expect((await t.http.get(`/api/v1/campaigns/${campaignId}/tracking-links`).set(other.auth)).status).toBe(404);
    expect((await t.http.post(`/api/v1/tracking-links/${linkId}/revoke`).set(other.auth)).status).toBe(404);
  });

  it('flags click floods and bots without blocking the redirect', async () => {
    const { token } = await setup();
    const results = await Promise.all(Array.from({ length: VELOCITY_LIMIT_PER_MIN + 3 }, () => t.http.get(`/t/${token}`).set('User-Agent', MOBILE_UA)));
    expect(results.every((r) => r.status === 302)).toBe(true);
    await waitFor(async () => (await t.prisma.riskSignal.count({ where: { detector: 'click_velocity' } })) >= 3);
    const bot = await click(token, '', 'python-requests/2.32');
    expect((await t.prisma.click.findUniqueOrThrow({ where: { id: bot.clickId } })).isSuspicious).toBe(true);
  });
});

describe('postbacks and conversions', () => {
  it('pending then approved postback: attributed conversion, earnings move pending → approved, duplicates ignored', async () => {
    const { token, buyer, campaignId } = await setup();
    const { clickId } = await click(token);
    await new Promise((r) => setTimeout(r, 10)); // not needed for logic; keeps timestamps ordered
    const txid = `TX-${randomUUID()}`;
    const r1 = await postback({ click_id: clickId, txid, event: 'lead', status: 'pending', payout: '15.00', currency: 'USD' });
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    expect(r1.body.data.status).toBe('accepted');
    const conv = await conversionFor(clickId);
    expect(conv).toMatchObject({ campaignId, ownerMembershipId: buyer.membershipId, status: 'PENDING', payoutMinor: 1400n, revenueMinor: 1500n, eventType: 'lead' });
    expect(await balance(t, buyer.membershipId, 'PENDING_EARNINGS')).toBe(1400n);

    expect((await postback({ click_id: clickId, txid, event: 'lead', status: 'pending', payout: '15.00', currency: 'USD' })).body.data.status).toBe('duplicate');

    await postback({ click_id: clickId, txid, event: 'lead', status: 'approved', payout: '15.00', currency: 'USD' });
    await conversionFor(clickId, 'APPROVED');
    expect(await balance(t, buyer.membershipId, 'PENDING_EARNINGS')).toBe(0n);
    expect(await balance(t, buyer.membershipId, 'APPROVED_EARNINGS')).toBe(1400n);
    expect(await t.prisma.conversion.count({ where: { clickId } })).toBe(1);

    const detail = await t.http.get(`/api/v1/conversions/${conv.id}`).set(buyer.auth);
    expect(detail.body.data.attribution).toMatchObject({ model: 'LAST_CLICK', clickId, windowHours: 720 });
    expect(detail.body.data.events.map((e: { toStatus: string }) => e.toStatus)).toEqual(['PENDING', 'APPROVED']);
    expect((await t.http.get(`/api/v1/integrations/${integrationId}`).set(admin.auth)).body.data.status).toBe('CONNECTED');

    const today = new Date().toISOString().slice(0, 10);
    const s = (await t.http.get(`/api/v1/stats/daily?from=${today}&to=${today}&campaignId=${campaignId}`).set(buyer.auth)).body.data[0];
    expect(s).toMatchObject({ clicks: '1', conversions: '1', approvedConversions: '1', approvedRevenueMinor: '1400', conversionRate: '1.0000' });
  });

  it('unknown clicks are not paid; risky conversions are held for review instead of auto-approved', async () => {
    const r = await postback({ click_id: 'unknown-click', txid: `TX-${randomUUID()}`, status: 'approved' });
    const pb = await waitFor(() => t.prisma.postback.findFirst({ where: { id: r.body.data.id, status: { not: 'RECEIVED' } } }));
    expect(pb).toMatchObject({ status: 'FAILED', conversionId: null, errorMessage: 'The click id is unknown and no offer was given' });

    const { token, buyer } = await setup();
    const bot = await click(token, '', 'HeadlessChrome/120');
    await postback({ click_id: bot.clickId, txid: `TX-${randomUUID()}`, status: 'approved' });
    const held = await conversionFor(bot.clickId);
    expect(held.status).toBe('PENDING');
    expect(held.riskScore).toBeGreaterThanOrEqual(60);
    expect(held.statusReason).toMatch(/Held for review/);
    expect(await balance(t, buyer.membershipId, 'APPROVED_EARNINGS')).toBe(0n);
    expect(await t.prisma.riskSignal.count({ where: { subjectId: held.id } })).toBeGreaterThanOrEqual(2);
  });

  it('reviewers approve, reject (with reason) or reverse; owners cannot review their own', async () => {
    const { token, buyer } = await setup();
    const a = await click(token);
    const b = await click(token);
    await postback({ click_id: a.clickId, txid: `TX-${randomUUID()}` });
    await postback({ click_id: b.clickId, txid: `TX-${randomUUID()}` });
    const ca = await conversionFor(a.clickId);
    const cb = await conversionFor(b.clickId);
    expect(await balance(t, buyer.membershipId, 'PENDING_EARNINGS')).toBe(2800n);

    expect((await t.http.post(`/api/v1/conversions/${ca.id}/approve`).set(buyer.auth).send({})).status).toBe(403);
    expect((await t.http.post(`/api/v1/conversions/${cb.id}/reject`).set(fm.auth).send({})).status).toBe(400);
    expect((await t.http.post(`/api/v1/conversions/${cb.id}/reject`).set(fm.auth).send({ reason: 'Duplicate lead' })).body.data.status).toBe('REJECTED');
    expect((await t.http.post(`/api/v1/conversions/${ca.id}/approve`).set(fm.auth).send({})).body.data.status).toBe('APPROVED');
    expect(await balance(t, buyer.membershipId, 'PENDING_EARNINGS')).toBe(0n);
    expect(await balance(t, buyer.membershipId, 'APPROVED_EARNINGS')).toBe(1400n);
    expect((await t.http.post(`/api/v1/conversions/${cb.id}/approve`).set(fm.auth).send({})).body.error.code).toBe('CONVERSION_INVALID_TRANSITION');

    // Settle, then a network chargeback claws the payout back from the available balance.
    await t.http.post('/api/v1/finance/settlements').set(fm.auth).set(idem()).send({ membershipId: buyer.membershipId, currency: 'USD', periodStart: '2026-12-01', periodEnd: '2026-12-31' });
    const availBefore = await balance(t, buyer.membershipId, 'AVAILABLE');
    expect((await t.http.post(`/api/v1/conversions/${ca.id}/reverse`).set(fm.auth).send({ reason: 'Network chargeback' })).body.data.status).toBe('REVERSED');
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(availBefore - 1400n);
  });

  it('signed postbacks: once a secret exists, unsigned or forged requests are rejected', async () => {
    const { token } = await setup();
    const { clickId } = await click(token);
    const sec = await t.http.post(`/api/v1/integrations/${integrationId}/postback-secret`).set(admin.auth);
    expect(sec.status).toBe(201);
    const params = { click_id: clickId, txid: `TX-${randomUUID()}`, status: 'pending' };
    expect((await postback(params)).body.error.code).toBe('POSTBACK_SIGNATURE_INVALID');
    expect((await postback({ ...params, signature: 'deadbeef' })).status).toBe(403);
    const ok = await postback({ ...params, signature: hmacHex(sec.body.data.secret, canonicalPostback(params)) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    await conversionFor(clickId);
    expect(await t.prisma.postback.count({ where: { status: 'REJECTED', integrationId } })).toBe(2);
    expect((await postback(params, 'x'.repeat(32))).status).toBe(404);
  });

  it('a postback that beats its click through the queue is retried, then fails without paying anyone on the last attempt', async () => {
    const svc = t.app.get(PostbacksService);
    const pb = await t.prisma.postback.create({ data: { id: `pbk_${ulid().toLowerCase()}`, organizationId: t.orgId, integrationId, idempotencyKey: randomUUID(), rawQuery: { click_id: ulid(), txid: `TX-${randomUUID()}` } } });
    await expect(svc.process(pb.id, false)).rejects.toBeInstanceOf(ClickNotYetIngested);
    await svc.process(pb.id, true);
    const after = await t.prisma.postback.findUniqueOrThrow({ where: { id: pb.id } });
    expect(after).toMatchObject({ status: 'FAILED', conversionId: null }); // never paid without a known click
  });

  it('nightly invariant check finds no gaps after all of the above', async () => {
    const r = await t.app.get(WorkerService).nightlyInvariants();
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((x) => x.discrepancies === 0)).toBe(true);
  });
});
