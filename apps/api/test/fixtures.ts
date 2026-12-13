import { expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { as, assign, type TestCtx } from './helpers.js';
import { newId } from '../src/common/ids.js';
import { LedgerService } from '../src/modules/finance/ledger.service.js';

type Who = { auth: Record<string, string>; membershipId: string };

export const idem = () => ({ 'Idempotency-Key': randomUUID() });
// 1x1 transparent PNG
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** Credits a wallet directly through the ledger (test setup only; production deposits go through the four-eyes flow). */
export async function fund(t: TestCtx, membershipId: string, amount: bigint, currency = 'USD') {
  const ledger = t.app.get(LedgerService);
  await t.prisma.$transaction(async (tx) => {
    const w = await ledger.ensureWallet(tx, t.orgId, membershipId);
    await ledger.post(tx, {
      organizationId: t.orgId, type: 'DEPOSIT', idempotencyKey: `test-fund-${newId('deposit')}`, description: 'Test funding', membershipId,
      legs: [{ account: { type: 'PLATFORM_CASH', currency }, direction: 'D', amountMinor: amount }, { account: { type: 'AVAILABLE', currency, walletId: w.id }, direction: 'C', amountMinor: amount }],
    });
  });
}

export const balance = async (t: TestCtx, membershipId: string, type: string, currency = 'USD') =>
  (await t.prisma.ledgerAccount.findFirst({ where: { type: type as never, currency, wallet: { membershipId } } }))?.balanceMinor ?? 0n;

/** An ACTIVE campaign with the given budget reserved from a funded buyer. */
export async function activeCampaign(t: TestCtx, admin: Who, budget: string, extra: Record<string, unknown> = {}) {
  const advertiserId = (await t.http.post('/api/v1/advertisers').set(admin.auth).send({ name: `Adv ${randomUUID().slice(0, 6)}` })).body.data.id;
  const sources = (await t.http.get('/api/v1/traffic-sources').set(admin.auth)).body.data as Array<{ id: string; key: string }>;
  const offer = await t.http.post('/api/v1/offers').set(admin.auth).set(idem()).send({
    name: 'Loan lead DE', description: 'Personal loan application lead for Germany.', advertiserId, payoutModel: 'CPL', payoutAmountMinor: '1400', currency: 'USD',
    conversionRequirements: 'Completed application form.', termsAndConditions: 'No incentivised traffic.', destinationUrl: 'https://advertiser.example/landing?cid={click_id}&s1={sub1}',
    devices: ['mobile'], accessMode: 'PUBLIC', geos: [{ countryCode: 'DE' }], ...extra,
  });
  expect(offer.status).toBe(201);
  await t.http.post(`/api/v1/offers/${offer.body.data.id}/activate`).set(admin.auth);
  const buyer = await as(t, 'user');
  const mgr = await as(t, 'manager');
  await assign(t, mgr.membershipId, buyer.membershipId);
  const c = await t.http.post('/api/v1/campaigns').set(buyer.auth).set(idem()).send({ name: 'Spend test', offerId: offer.body.data.id, trafficSourceId: sources.find((s) => s.key === 'native')!.id, buyingModel: 'CPC' });
  const up = await t.http.post('/api/v1/creatives').set(buyer.auth).attach('file', PNG, 'b.png').field('name', 'B');
  await t.http.post(`/api/v1/creatives/${up.body.data.id}/approve`).set(mgr.auth);
  const patch = await t.http.patch(`/api/v1/campaigns/${c.body.data.id}`).set(buyer.auth).set('If-Match', String(c.body.data.version)).send({
    targeting: { countries: ['DE'], devices: ['mobile'] }, schedule: { startAt: new Date(Date.now() + 60_000).toISOString(), timezone: 'Europe/Berlin' },
    creatives: [{ creativeId: up.body.data.id }], tracking: { utm: { source: 'vyra' } }, pricing: { buyingModel: 'CPC', bidAmountMinor: '12' },
    budget: { currency: 'USD', totalBudgetMinor: budget, dailyBudgetMinor: budget },
  });
  expect(patch.status, JSON.stringify(patch.body)).toBe(200);
  await fund(t, buyer.membershipId, BigInt(budget));
  const act = (who: Who, action: string) => t.http.post(`/api/v1/campaigns/${c.body.data.id}/transitions`).set(who.auth).set(idem()).send({ action });
  await act(buyer, 'submit');
  await act(mgr, 'approve');
  const a = await act(buyer, 'activate');
  expect(a.body.data?.status, JSON.stringify(a.body)).toBe('ACTIVE');
  return { buyer, mgr, campaignId: c.body.data.id as string, offerId: offer.body.data.id as string };
}
