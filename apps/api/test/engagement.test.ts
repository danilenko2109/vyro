import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, assign, bootstrap, type TestCtx } from './helpers.js';
import { idem } from './fixtures.js';

let t: TestCtx;
type Who = { auth: Record<string, string>; membershipId: string };
let buyer: Awaited<ReturnType<typeof as>>;
let other: Awaited<ReturnType<typeof as>>;
let mgr: Awaited<ReturnType<typeof as>>;
let outsider: Awaited<ReturnType<typeof as>>;
let lead: Awaited<ReturnType<typeof as>>;

const post = (who: Who, url: string, body: object = {}) => t.http.post(`/api/v1${url}`).set(who.auth).set(idem()).send(body);
const get = (who: Who, url: string) => t.http.get(`/api/v1${url}`).set(who.auth);
const patch = (who: Who, url: string, body: object) => t.http.patch(`/api/v1${url}`).set(who.auth).send(body);
const notes = async (who: Who) => (await get(who, '/notifications')).body.data as Array<{ id: string; type: string; title: string; link: string; readAt: string | null }>;

async function ticket(who: Who = buyer, extra: object = {}) {
  const r = await post(who, '/support/tickets', { subject: 'Deposit not credited', category: 'finance', body: 'I sent a bank transfer two days ago.', ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data as { id: string; number: number; status: string; messages: Array<{ body: string; isInternal: boolean }> };
}

beforeAll(async () => {
  t = await bootstrap();
  buyer = await as(t, 'user');
  other = await as(t, 'user');
  mgr = await as(t, 'manager');
  outsider = await as(t, 'manager');
  lead = await as(t, 'support_manager');
  await assign(t, mgr.membershipId, buyer.membershipId);
});
afterAll(async () => { await t.app.close(); });

describe('support tickets', () => {
  it('customer opens a ticket, the assigned manager is notified, replies, and the customer is notified', async () => {
    const tk = await ticket();
    expect(tk.status).toBe('OPEN');
    expect(tk.messages).toHaveLength(1);
    expect((await notes(mgr)).some((n) => n.type === 'support.ticket' && n.link === `/work/support/${tk.id}`)).toBe(true);

    const r = await post(mgr, `/support/tickets/${tk.id}/messages`, { body: 'We found it, crediting today.' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data.status).toBe('WAITING_FOR_USER');
    expect(r.body.data.firstResponseAt).toBeTruthy();
    expect(r.body.data.assignee.membershipId).toBe(mgr.membershipId);
    const n = (await notes(buyer)).find((x) => x.type === 'support.reply');
    expect(n?.link).toBe(`/app/support/${tk.id}`);

    // Customer answers: back to OPEN
    const back = await post(buyer, `/support/tickets/${tk.id}/messages`, { body: 'Thanks, I will check tomorrow.' });
    expect(back.body.data.status).toBe('OPEN');
  });

  it('internal notes are hidden from the customer, and a customer cannot write one', async () => {
    const tk = await ticket();
    expect((await post(mgr, `/support/tickets/${tk.id}/messages`, { body: 'Bank statement shows nothing yet', internal: true })).status).toBe(201);
    const staffView = await get(mgr, `/support/tickets/${tk.id}`);
    expect(staffView.body.data.messages.some((m: { isInternal: boolean }) => m.isInternal)).toBe(true);
    expect(staffView.body.data.canReplyAsStaff).toBe(true);
    const mine = await get(buyer, `/support/tickets/${tk.id}`);
    expect(mine.body.data.messages.map((m: { body: string }) => m.body)).not.toContain('Bank statement shows nothing yet');
    expect(mine.body.data.status).toBe('OPEN'); // internal notes do not change the status
    expect((await post(buyer, `/support/tickets/${tk.id}/messages`, { body: 'x', internal: true })).status).toBe(403);
  });

  it('is invisible outside the viewer\'s scope', async () => {
    const tk = await ticket();
    for (const who of [other, outsider]) {
      expect((await get(who, `/support/tickets/${tk.id}`)).status).toBe(404);
      expect((await post(who, `/support/tickets/${tk.id}/messages`, { body: 'hi' })).status).toBe(404);
    }
    const otherList = await get(other, '/support/tickets');
    expect(otherList.body.data.map((x: { id: string }) => x.id)).not.toContain(tk.id);
    const mgrList = await get(mgr, '/support/tickets');
    expect(mgrList.body.data.map((x: { id: string }) => x.id)).toContain(tk.id);
    // Org-wide support lead sees it too
    expect((await get(lead, `/support/tickets/${tk.id}`)).status).toBe(200);
  });

  it('customers cannot manage tickets; staff can assign only people who answer tickets', async () => {
    const tk = await ticket();
    expect((await patch(buyer, `/support/tickets/${tk.id}`, { status: 'CLOSED' })).status).toBe(403);
    const bad = await patch(lead, `/support/tickets/${tk.id}`, { assigneeId: other.membershipId });
    expect(bad.status).toBe(400);
    const ok = await patch(lead, `/support/tickets/${tk.id}`, { assigneeId: outsider.membershipId, priority: 'HIGH' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.priority).toBe('HIGH');
    expect((await notes(outsider)).some((n) => n.title === `Ticket #${tk.number} assigned to you`)).toBe(true);
    // The assignee can now read and answer, although the customer is not assigned to them as a manager
    expect((await post(outsider, `/support/tickets/${tk.id}/messages`, { body: 'Taking a look.' })).status).toBe(201);

    const closed = await patch(lead, `/support/tickets/${tk.id}`, { status: 'CLOSED' });
    expect(closed.body.data.resolvedAt).toBeTruthy();
    expect((await post(buyer, `/support/tickets/${tk.id}/messages`, { body: 'one more thing' })).status).toBe(409);
    const audit = await t.prisma.auditLog.findMany({ where: { resourceId: tk.id, action: 'support.ticket_update' } });
    expect(audit).toHaveLength(2);
  });

  it('a related record must belong to the customer', async () => {
    const r = await post(buyer, '/support/tickets', { subject: 'About a campaign', category: 'campaign', body: 'Help', relatedType: 'campaign', relatedId: 'cmp_nonexistent' });
    expect(r.status).toBe(400);
    const half = await post(buyer, '/support/tickets', { subject: 'About a campaign', category: 'campaign', body: 'Help', relatedType: 'campaign' });
    expect(half.status).toBe(400);
  });

  it('the customer can mark their own ticket resolved, and reopen it by replying', async () => {
    const tk = await ticket();
    const r = await post(buyer, `/support/tickets/${tk.id}/resolve`);
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('RESOLVED');
    expect((await post(other, `/support/tickets/${tk.id}/resolve`)).status).toBe(404);
    const again = await post(buyer, `/support/tickets/${tk.id}/messages`, { body: 'It happened again.' });
    expect(again.body.data.status).toBe('OPEN');
    expect(again.body.data.resolvedAt).toBeNull();
  });
});

describe('notifications', () => {
  it('unread count, mark one read, mark all read; nobody can touch another person\'s notifications', async () => {
    const u = await as(t, 'user');
    await assign(t, mgr.membershipId, u.membershipId);
    const tk = await ticket(u);
    await post(mgr, `/support/tickets/${tk.id}/messages`, { body: 'Reply 1' });
    await post(u, `/support/tickets/${tk.id}/messages`, { body: 'Follow-up' });
    await post(mgr, `/support/tickets/${tk.id}/messages`, { body: 'Reply 2' });

    expect((await get(u, '/notifications/unread-count')).body.data.count).toBe(2);
    const list = await notes(u);
    expect(list).toHaveLength(2);
    expect((await post(other, `/notifications/${list[0]!.id}/read`)).status).toBe(404);
    expect((await post(u, `/notifications/${list[0]!.id}/read`)).status).toBe(200);
    expect((await get(u, '/notifications/unread-count')).body.data.count).toBe(1);
    const unread = await get(u, '/notifications?unread=true');
    expect(unread.body.data).toHaveLength(1);
    expect((await post(u, '/notifications/read-all')).body.data.updated).toBe(1);
    expect((await get(u, '/notifications/unread-count')).body.data.count).toBe(0);
  });

  it('paginates newest first', async () => {
    const u = await as(t, 'user');
    await assign(t, mgr.membershipId, u.membershipId);
    const tk = await ticket(u);
    for (let i = 0; i < 3; i++) await post(mgr, `/support/tickets/${tk.id}/messages`, { body: `Reply ${i}` });
    const p1 = await get(u, '/notifications?limit=2');
    expect(p1.body.data).toHaveLength(2);
    expect(p1.body.meta.nextCursor).toBeTruthy();
    const p2 = await get(u, `/notifications?limit=2&cursor=${p1.body.meta.nextCursor}`);
    expect(p2.body.data).toHaveLength(1);
    expect(p2.body.meta.nextCursor).toBeNull();
    expect(p2.body.data[0].id < p1.body.data[1].id).toBe(true);
  });

  it('a disabled preference stops that kind of notification', async () => {
    const u = await as(t, 'user');
    await assign(t, mgr.membershipId, u.membershipId);
    const prefs = await get(u, '/notifications/preferences');
    expect(prefs.body.data.find((p: { type: string }) => p.type === 'support.reply').channels[0].enabled).toBe(true);
    const put = await t.http.put('/api/v1/notifications/preferences').set(u.auth).send({ preferences: [{ type: 'support.reply', channel: 'IN_APP', enabled: false }] });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.data.find((p: { type: string }) => p.type === 'support.reply').channels[0].enabled).toBe(false);
    const bad = await t.http.put('/api/v1/notifications/preferences').set(u.auth).send({ preferences: [{ type: 'nope', channel: 'IN_APP', enabled: false }] });
    expect(bad.status).toBe(400);

    const tk = await ticket(u);
    await post(mgr, `/support/tickets/${tk.id}/messages`, { body: 'Reply' });
    expect(await notes(u)).toHaveLength(0);
  });

  it('domain events become notifications (offer access decision)', async () => {
    const admin = await as(t, 'admin');
    const u = await as(t, 'user');
    const advertiserId = (await post(admin, '/advertisers', { name: 'Notify Adv' })).body.data.id;
    const o = await post(admin, '/offers', {
      name: 'Notify offer', description: 'Offer for notification test.', advertiserId, payoutModel: 'CPL', payoutAmountMinor: '1500', currency: 'USD',
      conversionRequirements: 'Valid lead.', termsAndConditions: 'No incentive.', destinationUrl: 'https://advertiser.example/?c={click_id}',
      devices: ['desktop'], accessMode: 'REQUIRES_APPROVAL', geos: [{ countryCode: 'DE' }],
    });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect((await post(admin, `/offers/${o.body.data.id}/activate`)).status).toBe(200);
    const req = await post(u, `/offers/${o.body.data.id}/access-requests`, { message: 'Native DE' });
    expect(req.status, JSON.stringify(req.body)).toBe(201);
    expect((await post(admin, `/offer-access-requests/${req.body.data.id}/approve`)).status).toBe(200);
    const end = Date.now() + 5000;
    let found: { title: string; link: string } | undefined;
    while (!found && Date.now() < end) { found = (await notes(u)).find((n) => n.type === 'offer.access'); if (!found) await new Promise((r) => setTimeout(r, 50)); }
    expect(found?.title).toBe('Offer access granted');
    expect(found?.link).toBe(`/app/offers/${o.body.data.id}`);
  });
});
