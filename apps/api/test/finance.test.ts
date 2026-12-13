import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { as, bootstrap, type TestCtx } from './helpers.js';
import { activeCampaign, balance, fund, idem } from './fixtures.js';

let t: TestCtx;
let admin: Awaited<ReturnType<typeof as>>;
let fmA: Awaited<ReturnType<typeof as>>;
let fmB: Awaited<ReturnType<typeof as>>;
type Who = { auth: Record<string, string> };

const post = (who: Who, url: string, body: object = {}) => t.http.post(`/api/v1${url}`).set(who.auth).set(idem()).send(body);
const get = (who: Who, url: string) => t.http.get(`/api/v1${url}`).set(who.auth);
const approve = (who: Who, id: string) => post(who, `/approvals/${id}/approve`);
const DEST = { iban: 'DE89370400440532013000', holder: 'Test Buyer' };

beforeAll(async () => {
  t = await bootstrap();
  admin = await as(t, 'admin');
  fmA = await as(t, 'finance_manager');
  fmB = await as(t, 'finance_manager');
});
afterAll(async () => { await t.app.close(); });

describe('deposits', () => {
  it('are unavailable until the organization configures payment details', async () => {
    const buyer = await as(t, 'user');
    const r = await post(buyer, '/deposits', { amountMinor: '5000', currency: 'USD', method: 'bank_transfer' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('INTEGRATION_NOT_CONFIGURED');
  });

  it('manual bank transfer: confirmation needs a second finance person, then credits the wallet once', async () => {
    expect((await t.http.put('/api/v1/finance/settings/bank-instructions').set(admin.auth).send({ beneficiary: 'VYRA Ltd', iban: 'GB33BUKB20201555555555', bankName: 'Test Bank' })).status).toBe(200);
    const buyer = await as(t, 'user');
    const key = randomUUID();
    const body = { amountMinor: '25000', currency: 'USD', method: 'bank_transfer' };
    const d1 = await t.http.post('/api/v1/deposits').set(buyer.auth).set('Idempotency-Key', key).send(body);
    expect(d1.status, JSON.stringify(d1.body)).toBe(201);
    expect(d1.body.data.paymentInstructions).toMatchObject({ beneficiary: 'VYRA Ltd', reference: d1.body.data.providerReference });
    const d2 = await t.http.post('/api/v1/deposits').set(buyer.auth).set('Idempotency-Key', key).send(body);
    expect(d2.body.data.id).toBe(d1.body.data.id); // retry does not create a second deposit
    const id = d1.body.data.id as string;

    expect((await post(buyer, `/deposits/${id}/confirm-manual`, { bankReference: 'BANK-123' })).status).toBe(403);
    const req = await post(fmA, `/deposits/${id}/confirm-manual`, { bankReference: 'BANK-123' });
    expect(req.status, JSON.stringify(req.body)).toBe(202);
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(0n);
    expect((await post(fmA, `/deposits/${id}/confirm-manual`, { bankReference: 'BANK-123' })).body.error.code).toBe('APPROVAL_ALREADY_PENDING');

    const self = await approve(fmA, req.body.data.id);
    expect(self.body.error.code).toBe('FOUR_EYES_VIOLATION');
    const ok = await approve(fmB, req.body.data.id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(25_000n);
    expect((await approve(fmB, req.body.data.id)).body.error.code).toBe('APPROVAL_DECIDED');
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(25_000n);
    expect((await get(buyer, `/deposits/${id}`)).body.data.status).toBe('COMPLETED');

    const w = await get(buyer, '/wallets/me');
    expect(w.body.data.balances[0]).toMatchObject({ currency: 'USD', availableMinor: '25000', withdrawableMinor: '25000' });
  });

  it('buyers cannot see each other\'s deposits or wallets', async () => {
    const a = await as(t, 'user');
    const b = await as(t, 'user');
    const d = await post(a, '/deposits', { amountMinor: '5000', currency: 'USD', method: 'bank_transfer' });
    expect((await get(b, `/deposits/${d.body.data.id}`)).status).toBe(404);
    expect((await get(b, `/wallets/${a.membershipId}`)).status).toBe(404);
    expect((await get(b, '/deposits')).body.data.map((x: { id: string }) => x.id)).not.toContain(d.body.data.id);
  });

  it('refunds need a second approver and cannot exceed the deposit', async () => {
    const buyer = await as(t, 'user');
    const d = await post(buyer, '/deposits', { amountMinor: '10000', currency: 'USD', method: 'bank_transfer' });
    const req = await post(fmA, `/deposits/${d.body.data.id}/confirm-manual`, { bankReference: 'BANK-777' });
    await approve(fmB, req.body.data.id);
    expect((await post(fmA, `/deposits/${d.body.data.id}/refunds`, { amountMinor: '1000', reason: 'Customer request' })).status).toBe(403); // finance manager has no finance.adjust
    const adminB = await as(t, 'admin');
    expect((await post(admin, `/deposits/${d.body.data.id}/refunds`, { amountMinor: '20000', reason: 'Too much' })).body.error.code).toBe('REFUND_EXCEEDS_DEPOSIT');
    const rf = await post(admin, `/deposits/${d.body.data.id}/refunds`, { amountMinor: '4000', reason: 'Partial refund' });
    expect(rf.status, JSON.stringify(rf.body)).toBe(202);
    expect((await approve(admin, rf.body.data.approvalRequestId)).body.error.code).toBe('FOUR_EYES_VIOLATION');
    expect((await approve(adminB, rf.body.data.approvalRequestId)).status).toBe(200);
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(6_000n);
  });
});

describe('withdrawals', () => {
  it('small withdrawal: hold, single approval, processing, paid', async () => {
    const buyer = await as(t, 'user');
    await fund(t, buyer.membershipId, 50_000n);
    expect((await post(buyer, '/withdrawals', { amountMinor: '500', currency: 'USD', paymentMethod: 'bank_transfer', destination: DEST })).body.error.code).toBe('BELOW_MINIMUM');
    expect((await post(buyer, '/withdrawals', { amountMinor: '5000', currency: 'USD', paymentMethod: 'paypal', destination: DEST })).status).toBe(400);
    expect((await post(buyer, '/withdrawals', { amountMinor: '60000', currency: 'USD', paymentMethod: 'bank_transfer', destination: DEST })).body.error.code).toBe('INSUFFICIENT_FUNDS');

    const w = await post(buyer, '/withdrawals', { amountMinor: '20000', currency: 'USD', paymentMethod: 'bank_transfer', destination: DEST });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    expect(JSON.stringify(w.body)).not.toContain('0532013000'); // destination is masked
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(30_000n);
    expect(await balance(t, buyer.membershipId, 'WITHDRAWAL_HOLD')).toBe(20_000n);
    const id = w.body.data.id;
    expect((await post(buyer, `/withdrawals/${id}/approve`)).status).toBe(403);
    expect((await post(fmA, `/withdrawals/${id}/paid`, { providerReference: 'PAY-1' })).body.error.code).toBe('WITHDRAWAL_INVALID_TRANSITION');
    expect((await post(fmA, `/withdrawals/${id}/approve`)).body.data.status).toBe('APPROVED');
    expect((await post(fmA, `/withdrawals/${id}/processing`)).body.data.status).toBe('PROCESSING');
    const paid = await post(fmA, `/withdrawals/${id}/paid`, { providerReference: 'PAY-1' });
    expect(paid.body.data.status).toBe('PAID');
    expect(paid.body.data.history.map((h: { toStatus: string }) => h.toStatus)).toEqual(['REQUESTED', 'APPROVED', 'PROCESSING', 'PAID']);
    expect(await balance(t, buyer.membershipId, 'WITHDRAWAL_HOLD')).toBe(0n);
    expect((await get(buyer, '/wallets/me')).body.data.balances[0].paidMinor).toBe('20000');
  });

  it('large withdrawal needs a second, different approver', async () => {
    const buyer = await as(t, 'user');
    await fund(t, buyer.membershipId, 500_000n);
    const w = await post(buyer, '/withdrawals', { amountMinor: '150000', currency: 'USD', paymentMethod: 'usdt_trc20', destination: { address: 'TXyz1234567890abcdef' } });
    const first = await post(fmA, `/withdrawals/${w.body.data.id}/approve`);
    expect(first.body.data.status).toBe('SECOND_APPROVAL_REQUIRED');
    expect((await get(fmA, `/withdrawals/${w.body.data.id}`)).body.data.status).toBe('UNDER_REVIEW');
    expect((await approve(fmA, first.body.data.approvalRequestId)).body.error.code).toBe('FOUR_EYES_VIOLATION');
    const queue = await get(fmB, '/approvals');
    expect(queue.body.data.map((r: { id: string }) => r.id)).toContain(first.body.data.approvalRequestId);
    expect((await approve(fmB, first.body.data.approvalRequestId)).status).toBe(200);
    expect((await get(fmA, `/withdrawals/${w.body.data.id}`)).body.data.status).toBe('APPROVED');
  });

  it('rejection and cancellation return held funds', async () => {
    const buyer = await as(t, 'user');
    await fund(t, buyer.membershipId, 30_000n);
    const w1 = await post(buyer, '/withdrawals', { amountMinor: '10000', currency: 'USD', paymentMethod: 'bank_transfer', destination: DEST });
    const w2 = await post(buyer, '/withdrawals', { amountMinor: '10000', currency: 'USD', paymentMethod: 'bank_transfer', destination: DEST });
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(10_000n);
    expect((await post(fmA, `/withdrawals/${w1.body.data.id}/reject`, {})).status).toBe(400);
    expect((await post(fmA, `/withdrawals/${w1.body.data.id}/reject`, { reason: 'Name mismatch' })).body.data.status).toBe('REJECTED');
    expect((await post(buyer, `/withdrawals/${w2.body.data.id}/cancel`)).body.data.status).toBe('CANCELLED');
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(30_000n);
    expect(await balance(t, buyer.membershipId, 'WITHDRAWAL_HOLD')).toBe(0n);
    expect((await post(buyer, `/withdrawals/${w2.body.data.id}/cancel`)).body.error.code).toBe('WITHDRAWAL_NOT_CANCELLABLE');
  });

  it('concurrent withdrawals cannot overdraw the wallet', async () => {
    const buyer = await as(t, 'user');
    await fund(t, buyer.membershipId, 10_000n);
    const results = await Promise.all(Array.from({ length: 5 }, () => post(buyer, '/withdrawals', { amountMinor: '4000', currency: 'USD', paymentMethod: 'bank_transfer', destination: DEST })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status !== 201).every((r) => r.body.error.code === 'INSUFFICIENT_FUNDS')).toBe(true);
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(2_000n);
  });

  it('withdrawals need a recent login', async () => {
    const buyer = await as(t, 'user');
    await fund(t, buyer.membershipId, 10_000n);
    await t.prisma.userSession.updateMany({ where: { userId: buyer.userId }, data: { mfaVerifiedAt: new Date(Date.now() - 3600_000) } });
    const r = await post(buyer, '/withdrawals', { amountMinor: '2000', currency: 'USD', paymentMethod: 'bank_transfer', destination: DEST });
    expect(r.body.error?.code, JSON.stringify(r.body)).toBe('STEP_UP_REQUIRED');
  });
});

describe('adjustments, spend, settlement, reconciliation', () => {
  it('adjustments are four-eyes and cannot target your own wallet', async () => {
    const buyer = await as(t, 'user');
    const adminB = await as(t, 'admin');
    expect((await post(fmA, '/finance/adjustments', { membershipId: buyer.membershipId, amountMinor: '100', currency: 'USD', reason: 'Goodwill' })).status).toBe(403);
    expect((await post(admin, '/finance/adjustments', { membershipId: admin.membershipId, amountMinor: '100', currency: 'USD', reason: 'Self' })).status).toBe(403);
    const r = await post(admin, '/finance/adjustments', { membershipId: buyer.membershipId, amountMinor: '1500', currency: 'USD', reason: 'Compensation for outage' });
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(0n);
    expect((await approve(adminB, r.body.data.approvalRequestId)).status).toBe(200);
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(1_500n);
    const neg = await post(admin, '/finance/adjustments', { membershipId: buyer.membershipId, amountMinor: '-5000', currency: 'USD', reason: 'Clawback larger than balance' });
    const res = await approve(adminB, neg.body.data.approvalRequestId);
    expect(res.body.error.code).toBe('INSUFFICIENT_FUNDS');
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(1_500n);
  });

  it('spend draws from the reservation, never beyond it, and replays safely', async () => {
    const { campaignId, buyer } = await activeCampaign(t, admin, '30000');
    expect((await post(admin, `/campaigns/${campaignId}/spend`, { amountMinor: '40000', date: '2026-12-12' })).body.error.code).toBe('SPEND_EXCEEDS_RESERVATION');
    const key = randomUUID();
    const s1 = await t.http.post(`/api/v1/campaigns/${campaignId}/spend`).set(admin.auth).set('Idempotency-Key', key).send({ amountMinor: '12000', date: '2026-12-12' });
    expect(s1.status, JSON.stringify(s1.body)).toBe(201);
    const s2 = await t.http.post(`/api/v1/campaigns/${campaignId}/spend`).set(admin.auth).set('Idempotency-Key', key).send({ amountMinor: '12000', date: '2026-12-12' });
    expect(s2.headers['idempotent-replay']).toBe('true');
    expect(await balance(t, buyer.membershipId, 'RESERVED')).toBe(18_000n);
    const b = await t.prisma.campaignBudget.findUniqueOrThrow({ where: { campaignId } });
    expect(b.spentMinor).toBe(12_000n);
  });

  it('settlement moves approved earnings to available exactly once', async () => {
    const buyer = await as(t, 'user');
    expect((await post(fmA, '/finance/settlements', { membershipId: buyer.membershipId, currency: 'USD', periodStart: '2026-12-01', periodEnd: '2026-12-07' })).body.error.code).toBe('NOTHING_TO_SETTLE');
    const { LedgerService } = await import('../src/modules/finance/ledger.service.js');
    const ledger = t.app.get(LedgerService);
    await t.prisma.$transaction(async (tx) => {
      const w = await ledger.ensureWallet(tx, t.orgId, buyer.membershipId);
      await ledger.post(tx, { organizationId: t.orgId, type: 'EARNING_APPROVE', idempotencyKey: 'test-earn-1', description: 'Approved conversion', membershipId: buyer.membershipId,
        legs: [{ account: { type: 'NETWORK_RECEIVABLE', currency: 'USD' }, direction: 'D', amountMinor: 7000n }, { account: { type: 'APPROVED_EARNINGS', currency: 'USD', walletId: w.id }, direction: 'C', amountMinor: 7000n }] });
    });
    const s = await post(fmA, '/finance/settlements', { membershipId: buyer.membershipId, currency: 'USD', periodStart: '2026-12-01', periodEnd: '2026-12-07' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(await balance(t, buyer.membershipId, 'AVAILABLE')).toBe(7_000n);
    expect(await balance(t, buyer.membershipId, 'APPROVED_EARNINGS')).toBe(0n);
    expect((await post(fmA, '/finance/settlements', { membershipId: buyer.membershipId, currency: 'USD', periodStart: '2026-12-01', periodEnd: '2026-12-07' })).body.error.code).toBe('NOTHING_TO_SETTLE');
  });

  it('reconciliation: the ledger is consistent, and statement mismatches are reported', async () => {
    const integrity = await post(fmA, '/finance/reconciliations', { kind: 'ledger_integrity' });
    expect(integrity.status, JSON.stringify(integrity.body)).toBe(201);
    expect(integrity.body.data.items).toHaveLength(0);
    const reservations = await post(fmA, '/finance/reconciliations', { kind: 'campaign_reservations' });
    expect(reservations.body.data.items).toHaveLength(0);
    const stmt = await post(fmA, '/finance/reconciliations', { kind: 'payment_provider', periodStart: '2026-01-01', periodEnd: '2027-01-01', statement: [{ reference: 'BANK-123', amountMinor: '25000', currency: 'USD', direction: 'in' }, { reference: 'UNKNOWN-9', amountMinor: '100', currency: 'USD', direction: 'in' }] });
    expect(stmt.status, JSON.stringify(stmt.body)).toBe(201);
    const refs = stmt.body.data.items.map((i: { externalRef: string | null }) => i.externalRef);
    expect(refs).toContain('UNKNOWN-9');
    expect(refs).not.toContain('BANK-123');
  });

  it('ledger rows cannot be edited or deleted, even directly in the database', async () => {
    const e = await t.prisma.ledgerEntry.findFirstOrThrow();
    await expect(t.prisma.$executeRawUnsafe(`UPDATE ledger_entries SET "amountMinor" = 1 WHERE id = '${e.id}'`)).rejects.toThrow();
    await expect(t.prisma.$executeRawUnsafe(`DELETE FROM ledger_entries WHERE id = '${e.id}'`)).rejects.toThrow();
  });
});
