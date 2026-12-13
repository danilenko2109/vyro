import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { as, assign, bootstrap, type TestCtx } from './helpers.js';
import { newId } from '../src/common/ids.js';
import { LedgerService } from '../src/modules/finance/ledger.service.js';

let t: TestCtx;
let admin: Awaited<ReturnType<typeof as>>;
let advertiserId: string;
let sourceNative: string;
let sourcePush: string;

const idem = () => ({ 'Idempotency-Key': randomUUID() });
// 1x1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

beforeAll(async () => {
  t = await bootstrap();
  admin = await as(t, 'admin');
  advertiserId = (await t.http.post('/api/v1/advertisers').set(admin.auth).send({ name: 'Acme Finance' })).body.data.id;
  const sources = (await t.http.get('/api/v1/traffic-sources').set(admin.auth)).body.data as Array<{ id: string; key: string }>;
  sourceNative = sources.find((s) => s.key === 'native')!.id;
  sourcePush = sources.find((s) => s.key === 'push')!.id;
});
afterAll(async () => { await t.app.close(); });

async function makeOffer(overrides: Record<string, unknown> = {}, activate = true) {
  const res = await t.http.post('/api/v1/offers').set(admin.auth).set(idem()).send({
    name: 'Loan lead DE', description: 'Personal loan application lead for Germany.', advertiserId, payoutModel: 'CPL', payoutAmountMinor: '1400', currency: 'USD',
    conversionRequirements: 'Completed application form with valid phone.', termsAndConditions: 'No incentivised traffic.', destinationUrl: 'https://advertiser.example/landing?cid={click_id}',
    devices: ['desktop', 'mobile'], accessMode: 'PUBLIC', geos: [{ countryCode: 'DE' }, { countryCode: 'AT' }],
    restrictions: [{ kind: 'TRAFFIC_SOURCE_FORBIDDEN', value: 'push' }], ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  if (activate) expect((await t.http.post(`/api/v1/offers/${res.body.data.id}/activate`).set(admin.auth)).status).toBe(200);
  return res.body.data as { id: string };
}

async function fund(membershipId: string, amount: bigint) {
  const ledger = t.app.get(LedgerService);
  await t.prisma.$transaction(async (tx) => {
    const w = await ledger.ensureWallet(tx, t.orgId, membershipId);
    await ledger.post(tx, {
      organizationId: t.orgId, type: 'DEPOSIT', idempotencyKey: `test-fund-${newId('deposit')}`, description: 'Test funding', membershipId,
      legs: [{ account: { type: 'PLATFORM_CASH', currency: 'USD' }, direction: 'D', amountMinor: amount }, { account: { type: 'AVAILABLE', currency: 'USD', walletId: w.id }, direction: 'C', amountMinor: amount }],
    });
  });
}

const balance = async (membershipId: string, type: 'AVAILABLE' | 'RESERVED') =>
  (await t.prisma.ledgerAccount.findFirst({ where: { type, currency: 'USD', wallet: { membershipId } } }))?.balanceMinor ?? 0n;

async function approvedCreative(buyer: { auth: Record<string, string>; membershipId: string }, reviewer: { auth: Record<string, string> }) {
  const up = await t.http.post('/api/v1/creatives').set(buyer.auth).attach('file', PNG, 'banner.png').field('name', 'Banner 1');
  expect(up.status, JSON.stringify(up.body)).toBe(201);
  expect(up.body.data).toMatchObject({ mimeType: 'image/png', width: 1, height: 1, status: 'PENDING_REVIEW' });
  expect((await t.http.post(`/api/v1/creatives/${up.body.data.id}/approve`).set(reviewer.auth)).status).toBe(200);
  return up.body.data.id as string;
}

/** A buyer with an assigned manager and a complete, submittable draft. */
async function readyDraft(budget = '50000') {
  const buyer = await as(t, 'user');
  const mgr = await as(t, 'manager');
  await assign(t, mgr.membershipId, buyer.membershipId);
  const offer = await makeOffer();
  const created = await t.http.post('/api/v1/campaigns').set(buyer.auth).set(idem()).send({ name: 'DE native Q1', offerId: offer.id, trafficSourceId: sourceNative, buyingModel: 'CPC' });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.data.id as string;
  const creativeId = await approvedCreative(buyer, mgr);
  const patch = await t.http.patch(`/api/v1/campaigns/${id}`).set(buyer.auth).set('If-Match', String(created.body.data.version)).send({
    targeting: { countries: ['DE'], devices: ['mobile'] },
    schedule: { startAt: new Date(Date.now() + 60_000).toISOString(), timezone: 'Europe/Berlin' },
    creatives: [{ creativeId }],
    tracking: { utm: { source: 'vyra' }, subIds: { sub1: 'native-feed' } },
    pricing: { buyingModel: 'CPC', bidAmountMinor: '12' },
    budget: { currency: 'USD', totalBudgetMinor: budget, dailyBudgetMinor: '10000' },
  });
  expect(patch.status, JSON.stringify(patch.body)).toBe(200);
  return { buyer, mgr, offer, id };
}

const act = (who: { auth: Record<string, string> }, id: string, action: string, reason?: string) =>
  t.http.post(`/api/v1/campaigns/${id}/transitions`).set(who.auth).set(idem()).send({ action, ...(reason ? { reason } : {}) });

describe('offers', () => {
  it('buyers only see active, non-private offers; staff see drafts', async () => {
    const draft = await makeOffer({ name: 'Draft offer' }, false);
    const priv = await makeOffer({ name: 'Private offer', accessMode: 'PRIVATE' });
    const open = await makeOffer({ name: 'Open offer' });
    const buyer = await as(t, 'user');
    expect((await t.http.get(`/api/v1/offers/${draft.id}`).set(buyer.auth)).status).toBe(404);
    expect((await t.http.get(`/api/v1/offers/${priv.id}`).set(buyer.auth)).status).toBe(404);
    expect((await t.http.get(`/api/v1/offers/${draft.id}`).set(admin.auth)).status).toBe(200);
    const list = await t.http.get('/api/v1/offers?country=DE&payoutModel=CPL').set(buyer.auth);
    const ids = list.body.data.map((o: { id: string }) => o.id);
    expect(ids).not.toContain(draft.id);
    expect(ids).not.toContain(priv.id);
    expect(ids).toContain(open.id);
    expect(list.body.data[0].destinationUrl).toBeUndefined();
  });

  it('validates payout fields against the payout model', async () => {
    const res = await t.http.post('/api/v1/offers').set(admin.auth).set(idem()).send({
      name: 'Bad revshare', description: 'RevShare without a percentage.', advertiserId, payoutModel: 'REVSHARE', currency: 'USD',
      conversionRequirements: 'Deposit', termsAndConditions: 'Terms', destinationUrl: 'https://a.example', devices: ['desktop'], geos: [{ countryCode: 'DE' }],
    });
    expect(res.status).toBe(400);
  });

  it('access-restricted offers need an approved request before a campaign can be created', async () => {
    const offer = await makeOffer({ name: 'Approval offer', accessMode: 'REQUIRES_APPROVAL' });
    const buyer = await as(t, 'user');
    const mgr = await as(t, 'manager');
    await assign(t, mgr.membershipId, buyer.membershipId);
    const body = { name: 'Try early', offerId: offer.id, trafficSourceId: sourceNative };
    expect((await t.http.post('/api/v1/campaigns').set(buyer.auth).set(idem()).send(body)).body.error.code).toBe('OFFER_ACCESS_REQUIRED');
    const req = await t.http.post(`/api/v1/offers/${offer.id}/access-requests`).set(buyer.auth).send({ message: 'Native traffic, DE' });
    expect(req.status).toBe(201);
    const other = await as(t, 'manager');
    expect((await t.http.post(`/api/v1/offer-access-requests/${req.body.data.id}/approve`).set(other.auth).send({})).status).toBe(404);
    expect((await t.http.post(`/api/v1/offer-access-requests/${req.body.data.id}/approve`).set(mgr.auth).send({})).status).toBe(200);
    expect((await t.http.post('/api/v1/campaigns').set(buyer.auth).set(idem()).send(body)).status).toBe(201);
  });
});

describe('creatives', () => {
  it('rejects files whose bytes are not an allowed format, regardless of name', async () => {
    const buyer = await as(t, 'user');
    const res = await t.http.post('/api/v1/creatives').set(buyer.auth).attach('file', Buffer.from('<?php echo 1; ?>'), 'banner.png');
    expect(res.status).toBe(415);
  });

  it('only a reviewer in scope can approve, and not their own creative', async () => {
    const buyer = await as(t, 'user');
    const up = await t.http.post('/api/v1/creatives').set(buyer.auth).attach('file', PNG, 'b.png');
    expect((await t.http.post(`/api/v1/creatives/${up.body.data.id}/approve`).set(buyer.auth)).status).toBe(403);
    const stranger = await as(t, 'manager');
    expect((await t.http.post(`/api/v1/creatives/${up.body.data.id}/approve`).set(stranger.auth)).status).toBe(404);
    const preview = await t.http.get(`/api/v1/creatives/${up.body.data.id}/preview`).set(buyer.auth);
    expect(preview.status).toBe(200);
    expect(preview.headers['content-type']).toBe('image/png');
  });
});

describe('campaign lifecycle', () => {
  it('draft creation, validation and submission', async () => {
    const buyer = await as(t, 'user');
    const offer = await makeOffer();
    const c = await t.http.post('/api/v1/campaigns').set(buyer.auth).set(idem()).send({ name: 'Empty draft', offerId: offer.id, trafficSourceId: sourceNative });
    expect(c.body.data.status).toBe('DRAFT');
    const v = await t.http.post(`/api/v1/campaigns/${c.body.data.id}/validate`).set(buyer.auth);
    const codes = v.body.data.issues.map((i: { code: string }) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['REQUIRED']));
    const submit = await act(buyer, c.body.data.id, 'submit');
    expect(submit.status).toBe(422);
    expect(submit.body.error.code).toBe('CAMPAIGN_VALIDATION_FAILED');
  });

  it('flags offer restrictions: forbidden traffic source and non-offer GEO', async () => {
    const { buyer, id } = await readyDraft();
    const cur = (await t.http.get(`/api/v1/campaigns/${id}`).set(buyer.auth)).body.data;
    await t.http.patch(`/api/v1/campaigns/${id}`).set(buyer.auth).set('If-Match', String(cur.version)).send({ trafficSourceId: sourcePush, targeting: { countries: ['DE', 'US'] } });
    const v = await t.http.post(`/api/v1/campaigns/${id}/validate`).set(buyer.auth);
    const msgs = v.body.data.issues.filter((i: { code: string }) => i.code === 'OFFER_RESTRICTION_VIOLATION').map((i: { message: string }) => i.message).join(' | ');
    expect(msgs).toContain('Push Notifications');
    expect(msgs).toContain('US');
  });

  it('optimistic concurrency: a stale If-Match is rejected', async () => {
    const { buyer, id } = await readyDraft();
    const res = await t.http.patch(`/api/v1/campaigns/${id}`).set(buyer.auth).set('If-Match', '1').send({ info: { name: 'Renamed' } });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('a user cannot see or act on another user\'s campaign', async () => {
    const { id } = await readyDraft();
    const other = await as(t, 'user');
    expect((await t.http.get(`/api/v1/campaigns/${id}`).set(other.auth)).status).toBe(404);
    expect((await act(other, id, 'submit')).status).toBe(404);
  });

  it('approval: only the assigned manager, with funds available; rejection needs a reason', async () => {
    const { buyer, mgr, id } = await readyDraft('50000');
    await fund(buyer.membershipId, 100_000n);
    expect((await act(buyer, id, 'submit')).body.data.status).toBe('PENDING_REVIEW');
    expect((await act(buyer, id, 'approve')).status).toBe(403); // buyers lack campaigns.approve
    const stranger = await as(t, 'manager');
    expect((await act(stranger, id, 'approve')).status).toBe(404);
    expect((await act(mgr, id, 'reject')).body.error.code).toBe('REASON_REQUIRED');
    const ok = await act(mgr, id, 'approve');
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('APPROVED');
    const hist = (await t.http.get(`/api/v1/campaigns/${id}/history`).set(buyer.auth)).body.data;
    expect(hist.status.map((h: { toStatus: string }) => h.toStatus)).toEqual(['DRAFT', 'PENDING_REVIEW', 'APPROVED']);
    expect(hist.approvals[0]).toMatchObject({ decision: 'APPROVED', reviewerId: mgr.membershipId });
  });

  it('rejection and request-changes send the campaign back for editing', async () => {
    const { buyer, mgr, id } = await readyDraft();
    await fund(buyer.membershipId, 100_000n);
    await act(buyer, id, 'submit');
    expect((await act(mgr, id, 'request_changes', 'Use the approved landing page')).body.data.status).toBe('DRAFT');
    await act(buyer, id, 'submit');
    expect((await act(mgr, id, 'reject', 'Creative misleading')).body.data.status).toBe('REJECTED');
    expect((await act(buyer, id, 'edit_rejected')).body.data.status).toBe('DRAFT');
  });

  it('activation reserves the budget atomically; pause/resume; cancel releases it', async () => {
    const { buyer, mgr, id } = await readyDraft('50000');
    await fund(buyer.membershipId, 80_000n);
    await act(buyer, id, 'submit');
    await act(mgr, id, 'approve');
    const activated = await act(buyer, id, 'activate');
    expect(activated.status, JSON.stringify(activated.body)).toBe(200);
    expect(activated.body.data.budget.reservedMinor).toBe('50000');
    expect(await balance(buyer.membershipId, 'AVAILABLE')).toBe(30_000n);
    expect(await balance(buyer.membershipId, 'RESERVED')).toBe(50_000n);

    expect((await act(mgr, id, 'pause')).body.data.status).toBe('PAUSED');
    expect((await act(buyer, id, 'resume')).body.data.status).toBe('ACTIVE');
    expect(await balance(buyer.membershipId, 'RESERVED')).toBe(50_000n); // resume does not reserve twice

    expect((await act(buyer, id, 'cancel')).body.error.code).toBe('REASON_REQUIRED');
    const cancelled = await act(buyer, id, 'cancel', 'Offer paused by advertiser');
    expect(cancelled.body.data.status).toBe('CANCELLED');
    expect(await balance(buyer.membershipId, 'AVAILABLE')).toBe(80_000n);
    expect(await balance(buyer.membershipId, 'RESERVED')).toBe(0n);
    const txs = await t.prisma.ledgerTransaction.findMany({ where: { campaignId: id }, include: { entries: true }, orderBy: { postedAt: 'asc' } });
    expect(txs.map((x) => x.type)).toEqual(['BUDGET_RESERVE', 'BUDGET_RELEASE']);
    for (const x of txs) {
      const d = x.entries.filter((e) => e.direction === 'D').reduce((s, e) => s + e.amountMinor, 0n);
      const c = x.entries.filter((e) => e.direction === 'C').reduce((s, e) => s + e.amountMinor, 0n);
      expect(d).toBe(c);
    }
    expect((await act(buyer, id, 'resume')).body.error.code).toBe('CAMPAIGN_INVALID_TRANSITION');
  });

  it('insufficient funds block activation and nothing is reserved', async () => {
    const { buyer, mgr, id } = await readyDraft('50000');
    await fund(buyer.membershipId, 60_000n);
    await act(buyer, id, 'submit');
    await act(mgr, id, 'approve');
    // money leaves between approval and activation
    const ledger = t.app.get(LedgerService);
    await t.prisma.$transaction(async (tx) => {
      const w = await ledger.ensureWallet(tx, t.orgId, buyer.membershipId);
      await ledger.post(tx, { organizationId: t.orgId, type: 'WITHDRAWAL_HOLD', idempotencyKey: `t-${newId('withdrawal')}`, description: 'hold', legs: [
        { account: { type: 'AVAILABLE', currency: 'USD', walletId: w.id }, direction: 'D', amountMinor: 20_000n },
        { account: { type: 'WITHDRAWAL_HOLD', currency: 'USD', walletId: w.id }, direction: 'C', amountMinor: 20_000n },
      ] });
    });
    const res = await act(buyer, id, 'activate');
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.error.details)).toContain('INSUFFICIENT_FUNDS');
    expect(await balance(buyer.membershipId, 'RESERVED')).toBe(0n);
    expect((await t.http.get(`/api/v1/campaigns/${id}`).set(buyer.auth)).body.data.status).toBe('APPROVED');
  });

  it('concurrent activation requests reserve the budget exactly once', async () => {
    const { buyer, mgr, id } = await readyDraft('40000');
    await fund(buyer.membershipId, 100_000n);
    await act(buyer, id, 'submit');
    await act(mgr, id, 'approve');
    const results = await Promise.all(Array.from({ length: 5 }, () => act(buyer, id, 'activate')));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await balance(buyer.membershipId, 'RESERVED')).toBe(40_000n);
    expect(await balance(buyer.membershipId, 'AVAILABLE')).toBe(60_000n);
    expect(await t.prisma.ledgerTransaction.count({ where: { campaignId: id, type: 'BUDGET_RESERVE' } })).toBe(1);
  });

  it('two campaigns cannot reserve the same funds', async () => {
    const a = await readyDraft('60000');
    await fund(a.buyer.membershipId, 100_000n);
    const offer2 = await makeOffer();
    const c2 = await t.http.post('/api/v1/campaigns').set(a.buyer.auth).set(idem()).send({ name: 'Second', offerId: offer2.id, trafficSourceId: sourceNative });
    const cur = (await t.http.get(`/api/v1/campaigns/${a.id}`).set(a.buyer.auth)).body.data;
    await t.http.patch(`/api/v1/campaigns/${c2.body.data.id}`).set(a.buyer.auth).send({
      targeting: { countries: ['DE'] }, schedule: { startAt: new Date(Date.now() + 60_000).toISOString() },
      creatives: cur.creatives.map((x: { id: string }) => ({ creativeId: x.id })), budget: { currency: 'USD', totalBudgetMinor: '60000' },
    });
    for (const id of [a.id, c2.body.data.id]) { await act(a.buyer, id, 'submit'); await act(a.mgr, id, 'approve'); }
    const [r1, r2] = await Promise.all([act(a.buyer, a.id, 'activate'), act(a.buyer, c2.body.data.id, 'activate')]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409].sort((x, y) => x - y));
    expect(await balance(a.buyer.membershipId, 'RESERVED')).toBe(60_000n);
    expect(await balance(a.buyer.membershipId, 'AVAILABLE')).toBe(40_000n);
  });

  it('a retried transition with the same Idempotency-Key replays instead of acting twice', async () => {
    const { buyer, id } = await readyDraft();
    const key = randomUUID();
    const r1 = await t.http.post(`/api/v1/campaigns/${id}/transitions`).set(buyer.auth).set('Idempotency-Key', key).send({ action: 'submit' });
    const r2 = await t.http.post(`/api/v1/campaigns/${id}/transitions`).set(buyer.auth).set('Idempotency-Key', key).send({ action: 'submit' });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r2.body.data.status).toBe('PENDING_REVIEW');
    const reused = await t.http.post(`/api/v1/campaigns/${id}/transitions`).set(buyer.auth).set('Idempotency-Key', key).send({ action: 'cancel', reason: 'different body' });
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('managers cannot review their own campaigns; staff edits after submission are limited', async () => {
    const { buyer, mgr, id } = await readyDraft();
    await fund(buyer.membershipId, 100_000n);
    await act(buyer, id, 'submit');
    const cur = (await t.http.get(`/api/v1/campaigns/${id}`).set(mgr.auth)).body.data;
    const locked = await t.http.patch(`/api/v1/campaigns/${id}`).set(mgr.auth).set('If-Match', String(cur.version)).send({ budget: { currency: 'USD', totalBudgetMinor: '1' } });
    expect(locked.body.error.code).toBe('CAMPAIGN_FIELD_LOCKED');
    const ok = await t.http.patch(`/api/v1/campaigns/${id}`).set(mgr.auth).set('If-Match', String(cur.version)).send({ info: { internalNotes: 'Checked landing compliance' } });
    expect(ok.status).toBe(200);
    // buyer no longer edits after submission
    expect((await t.http.patch(`/api/v1/campaigns/${id}`).set(buyer.auth).send({ info: { name: 'x y z' } })).status).toBe(403);
    // internal comments are hidden from the buyer
    await t.http.post(`/api/v1/campaigns/${id}/comments`).set(mgr.auth).send({ body: 'internal only', isInternal: true });
    await t.http.post(`/api/v1/campaigns/${id}/comments`).set(mgr.auth).send({ body: 'please confirm GEO', isInternal: false });
    const seen = (await t.http.get(`/api/v1/campaigns/${id}/comments`).set(buyer.auth)).body.data.map((c: { body: string }) => c.body);
    expect(seen).toEqual(['please confirm GEO']);
  });

  it('the ledger rejects mutation of posted entries', async () => {
    const e = await t.prisma.ledgerEntry.findFirstOrThrow();
    await expect(t.prisma.ledgerEntry.update({ where: { id: e.id }, data: { amountMinor: 1n } })).rejects.toThrow(/IMMUTABLE_RECORD/);
  });
});

