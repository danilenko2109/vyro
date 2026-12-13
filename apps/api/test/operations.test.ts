import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, assign, bootstrap, type TestCtx } from './helpers.js';
import { idem } from './fixtures.js';
import { newId } from '../src/common/ids.js';
import { OperationsService } from '../src/modules/operations/operations.service.js';

let t: TestCtx;
type Who = { auth: Record<string, string>; membershipId: string };
let mgr: Awaited<ReturnType<typeof as>>;
let mgr2: Awaited<ReturnType<typeof as>>;
let senior: Awaited<ReturnType<typeof as>>;
let buyer: Awaited<ReturnType<typeof as>>;
let stranger: Awaited<ReturnType<typeof as>>;
let admin: Awaited<ReturnType<typeof as>>;

const post = (who: Who, url: string, body: object = {}) => t.http.post(`/api/v1${url}`).set(who.auth).set(idem()).send(body);
const get = (who: Who, url: string) => t.http.get(`/api/v1${url}`).set(who.auth);
const patch = (who: Who, url: string, body: object) => t.http.patch(`/api/v1${url}`).set(who.auth).send(body);

beforeAll(async () => {
  t = await bootstrap();
  mgr = await as(t, 'manager');
  mgr2 = await as(t, 'manager');
  senior = await as(t, 'senior_manager');
  buyer = await as(t, 'user');
  stranger = await as(t, 'user');
  admin = await as(t, 'admin');
  await assign(t, mgr.membershipId, buyer.membershipId);
  const team = newId('team');
  await t.prisma.team.create({ data: { id: team, organizationId: t.orgId, name: 'Desk A' } });
  await t.prisma.teamMember.createMany({ data: [{ teamId: team, membershipId: senior.membershipId }, { teamId: team, membershipId: mgr.membershipId }] });
});
afterAll(async () => { await t.app.close(); });

describe('tasks', () => {
  it('own tasks; a manager cannot assign to someone else, a senior manager can assign within the team', async () => {
    const mine = await post(mgr, '/tasks', { title: 'Call buyer about budget', dueAt: new Date(Date.now() - 3600_000).toISOString() });
    expect(mine.status, JSON.stringify(mine.body)).toBe(201);
    expect(mine.body.data.overdue).toBe(true);
    expect((await post(mgr, '/tasks', { title: 'For you', assigneeId: mgr2.membershipId })).status).toBe(400);
    const assigned = await post(senior, '/tasks', { title: 'Review DE campaigns', assigneeId: mgr.membershipId });
    expect(assigned.status).toBe(201);
    expect((await post(senior, '/tasks', { title: 'Outside team', assigneeId: mgr2.membershipId })).status).toBe(400);
    await new Promise((r) => setTimeout(r, 300)); // notifications are created by an async event handler
    const n = await t.prisma.notification.findFirst({ where: { type: 'task.assigned', title: 'New task assigned to you' }, orderBy: { createdAt: 'desc' } });
    expect(n?.body).toBe('Review DE campaigns');

    const list = await get(mgr, '/tasks');
    expect(list.body.data.map((x: { title: string }) => x.title)).toEqual(expect.arrayContaining(['Call buyer about budget', 'Review DE campaigns']));
    expect((await get(mgr2, '/tasks')).body.data).toHaveLength(0);
    expect((await patch(mgr2, `/tasks/${mine.body.data.id}`, { status: 'DONE' })).status).toBe(404);
    const done = await patch(mgr, `/tasks/${mine.body.data.id}`, { status: 'DONE' });
    expect(done.body.data.completedAt).toBeTruthy();
    expect((await get(mgr, '/tasks?due=overdue')).body.data).toHaveLength(0);
    expect((await get(buyer, '/tasks')).status).toBe(403);
  });

  it('reminders fire once', async () => {
    const r = await post(mgr2, '/tasks', { title: 'Reminder test', remindAt: new Date(Date.now() - 1000).toISOString() });
    const ops = t.app.get(OperationsService);
    await ops.sendTaskReminders();
    await ops.sendTaskReminders();
    await new Promise((res) => setTimeout(res, 200));
    const ns = await t.prisma.notification.findMany({ where: { userId: mgr2.userId, title: 'Task reminder' } });
    expect(ns).toHaveLength(1);
    expect((await t.prisma.task.findUnique({ where: { id: r.body.data.id } }))!.remindAt).toBeNull();
  });
});

describe('tags', () => {
  it('managers tag their assigned customers only; names are unique', async () => {
    const tag = await post(mgr, '/tags', { name: 'VIP', color: '#35d6b0' });
    expect(tag.status).toBe(201);
    expect((await post(mgr, '/tags', { name: 'VIP' })).status).toBe(409);
    const set = await t.http.put(`/api/v1/users/${buyer.membershipId}/tags`).set(mgr.auth).send({ tagIds: [tag.body.data.id] });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body.data[0].name).toBe('VIP');
    expect((await t.http.put(`/api/v1/users/${stranger.membershipId}/tags`).set(mgr.auth).send({ tagIds: [tag.body.data.id] })).status).toBe(404);
    expect((await get(mgr, `/users?tagId=${tag.body.data.id}`)).body.data.map((u: { membershipId?: string; id?: string }) => u.membershipId ?? u.id)).toContain(buyer.membershipId);
  });
});

describe('risk cases', () => {
  async function signal(ownerMembershipId: string) {
    const camp = newId('campaign');
    // A risk signal about a membership subject (scope is resolved through the owning membership)
    return t.prisma.riskSignal.create({ data: { id: newId('riskSignal'), organizationId: t.orgId, detector: 'click_velocity', severity: 'MEDIUM', subjectType: 'membership', subjectId: ownerMembershipId, score: 55, evidence: { clicksPerMin: 80, ref: camp } } });
  }

  it('scoped visibility; case opening, notes and an explained decision', async () => {
    const s1 = await signal(buyer.membershipId);
    const s2 = await signal(stranger.membershipId);
    const visible = (await get(mgr, '/risk/signals')).body.data.map((s: { id: string }) => s.id);
    expect(visible).toContain(s1.id);
    expect(visible).not.toContain(s2.id);
    // Plain managers can read but not decide
    expect((await post(mgr, '/risk/cases', { signalIds: [s1.id] })).status).toBe(403);
    const c = await post(admin, '/risk/cases', { signalIds: [s1.id] });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body.data.status).toBe('UNDER_REVIEW');
    expect((await post(admin, '/risk/cases', { signalIds: [s1.id] })).status).toBe(409);
    const both = await post(admin, '/risk/cases', { signalIds: [s1.id, s2.id] });
    expect(both.status).toBe(400);
    await post(admin, `/risk/cases/${c.body.data.id}/notes`, { body: 'Velocity from one IP range, likely a bot test.' });
    expect((await post(admin, `/risk/cases/${c.body.data.id}/decide`, { decision: 'DISMISSED' })).status).toBe(400);
    const d = await post(admin, `/risk/cases/${c.body.data.id}/decide`, { decision: 'DISMISSED', reason: 'Buyer confirmed a QA test burst' });
    expect(d.status).toBe(200);
    expect(d.body.data.decidedBy.membershipId).toBe(admin.membershipId);
    expect(d.body.data.notes).toHaveLength(1);
    expect((await post(admin, `/risk/cases/${c.body.data.id}/decide`, { decision: 'CONFIRMED', reason: 'again' })).status).toBe(409);
    expect((await get(mgr, `/risk/cases/${c.body.data.id}`)).status).toBe(200);
    expect((await get(mgr2, `/risk/cases/${c.body.data.id}`)).status).toBe(404);
    const audit = await t.prisma.auditLog.findFirst({ where: { action: 'risk.case_decide', resourceId: c.body.data.id } });
    expect(audit).toBeTruthy();
  });
});

describe('work summary and team', () => {
  it('summary only includes what the actor may see; buyers get no staff counters', async () => {
    const s = await get(mgr, '/work/summary');
    expect(s.status).toBe(200);
    expect(s.body.data.assignedCustomers).toBe(1);
    expect(typeof s.body.data.pendingReviews).toBe('number');
    expect(s.body.data.pendingApprovals).toBeNull();
    const b = await get(buyer, '/work/summary');
    expect(b.body.data.pendingReviews).toBeNull();
    expect(b.body.data.assignedCustomers).toBeNull();
  });

  it('team workload: senior sees the team, a manager sees only themselves', async () => {
    const team = await get(senior, '/work/team');
    expect(team.status).toBe(200);
    const ids = team.body.data.map((r: { member: { membershipId: string } }) => r.member.membershipId);
    expect(ids).toEqual(expect.arrayContaining([senior.membershipId, mgr.membershipId]));
    expect(ids).not.toContain(mgr2.membershipId);
    const me = await get(mgr, '/work/team');
    expect(me.body.data.map((r: { member: { membershipId: string } }) => r.member.membershipId)).toEqual([mgr.membershipId]);
    expect(team.body.data.find((r: { member: { membershipId: string } }) => r.member.membershipId === mgr.membershipId).assignedCustomers).toBe(1);
  });
});
