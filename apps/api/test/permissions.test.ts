import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, assign, bootstrap, createMember, login, newOrg, type TestCtx } from './helpers.js';
import { SYSTEM_ROLE_ID } from '../src/modules/rbac/system-roles.js';
import { newId } from '../src/common/ids.js';

let t: TestCtx;
beforeAll(async () => { t = await bootstrap(); });
afterAll(async () => { await t.app.close(); });

describe('tenant isolation and ownership', () => {
  it('a user cannot read other users or the CRM', async () => {
    const u = await as(t, 'user');
    const other = await createMember(t, 'user');
    expect((await t.http.get('/api/v1/users').set(u.auth)).status).toBe(403);
    expect((await t.http.get(`/api/v1/users/${other.membershipId}`).set(u.auth)).status).toBe(403);
  });

  it('an admin of one organization cannot see members of another (404, not 403)', async () => {
    const orgB = await newOrg(t, 'other-co');
    const outsider = await createMember(t, 'user', { orgId: orgB.id });
    const admin = await as(t, 'admin');
    const res = await t.http.get(`/api/v1/users/${outsider.membershipId}`).set(admin.auth);
    expect(res.status).toBe(404);
    const list = await t.http.get('/api/v1/users?limit=200').set(admin.auth);
    expect(list.body.data.map((m: { membershipId: string }) => m.membershipId)).not.toContain(outsider.membershipId);
  });

  it('X-Organization-Id cannot be used to enter an organization without membership', async () => {
    const orgC = await newOrg(t, 'third-co');
    const admin = await as(t, 'admin');
    const res = await t.http.get('/api/v1/me').set(admin.auth).set('X-Organization-Id', orgC.id);
    expect(res.status).toBe(403);
  });

  it('platform scope is ignored for non-staff even if they hold the super_admin role', async () => {
    const orgD = await newOrg(t, 'fourth-co');
    const outsider = await createMember(t, 'user', { orgId: orgD.id });
    const fake = await as(t, 'super_admin', { platformStaff: false });
    expect((await t.http.get(`/api/v1/users/${outsider.membershipId}`).set(fake.auth)).status).toBe(404);
    const real = await as(t, 'super_admin', { platformStaff: true });
    expect((await t.http.get(`/api/v1/users/${outsider.membershipId}`).set(real.auth)).status).toBe(200);
  });
});

describe('manager scope', () => {
  it('a manager sees assigned customers only', async () => {
    const mgr = await as(t, 'manager');
    const mine = await createMember(t, 'user');
    const notMine = await createMember(t, 'user');
    await assign(t, mgr.membershipId, mine.membershipId);

    expect((await t.http.get(`/api/v1/users/${mine.membershipId}`).set(mgr.auth)).status).toBe(200);
    expect((await t.http.get(`/api/v1/users/${notMine.membershipId}`).set(mgr.auth)).status).toBe(404);
    const list = await t.http.get('/api/v1/users').set(mgr.auth);
    const ids = list.body.data.map((m: { membershipId: string }) => m.membershipId);
    expect(ids).toContain(mine.membershipId);
    expect(ids).not.toContain(notMine.membershipId);
  });

  it('ending an assignment removes access immediately', async () => {
    const mgr = await as(t, 'manager');
    const c = await createMember(t, 'user');
    await assign(t, mgr.membershipId, c.membershipId);
    expect((await t.http.get(`/api/v1/users/${c.membershipId}`).set(mgr.auth)).status).toBe(200);
    await t.prisma.managerAssignment.updateMany({ where: { customerMembershipId: c.membershipId }, data: { endedAt: new Date() } });
    expect((await t.http.get(`/api/v1/users/${c.membershipId}`).set(mgr.auth)).status).toBe(404);
  });

  it('a manager cannot reassign customers or suspend them', async () => {
    const mgr = await as(t, 'manager');
    const other = await createMember(t, 'manager');
    const c = await createMember(t, 'user');
    await assign(t, mgr.membershipId, c.membershipId);
    expect((await t.http.put(`/api/v1/users/${c.membershipId}/manager`).set(mgr.auth).send({ managerMembershipId: other.membershipId })).status).toBe(403);
    expect((await t.http.post(`/api/v1/users/${c.membershipId}/suspend`).set(mgr.auth).send({ reason: 'test reason' })).status).toBe(403);
  });

  it('a senior manager sees their team and its customers, and assigns within the team only', async () => {
    const senior = await as(t, 'senior_manager');
    const teammate = await createMember(t, 'manager');
    const outsiderMgr = await createMember(t, 'manager');
    const teamCustomer = await createMember(t, 'user');
    const foreignCustomer = await createMember(t, 'user');
    const teamId = newId('team');
    await t.prisma.team.create({ data: { id: teamId, organizationId: t.orgId, name: `Team ${teamId}` } });
    await t.prisma.teamMember.createMany({ data: [{ teamId, membershipId: senior.membershipId }, { teamId, membershipId: teammate.membershipId }] });
    await assign(t, teammate.membershipId, teamCustomer.membershipId);
    await assign(t, outsiderMgr.membershipId, foreignCustomer.membershipId);

    expect((await t.http.get(`/api/v1/users/${teamCustomer.membershipId}`).set(senior.auth)).status).toBe(200);
    expect((await t.http.get(`/api/v1/users/${foreignCustomer.membershipId}`).set(senior.auth)).status).toBe(404);
    // reassigning a team customer to a manager outside the team is refused
    expect((await t.http.put(`/api/v1/users/${teamCustomer.membershipId}/manager`).set(senior.auth).send({ managerMembershipId: outsiderMgr.membershipId })).status).toBe(404);
    // within the team it works and is audited
    const ok = await t.http.put(`/api/v1/users/${teamCustomer.membershipId}/manager`).set(senior.auth).send({ managerMembershipId: senior.membershipId });
    expect(ok.status).toBe(200);
    expect(ok.body.data.manager.membershipId).toBe(senior.membershipId);
    expect(await t.prisma.auditLog.count({ where: { action: 'user.assign_manager', resourceId: teamCustomer.membershipId } })).toBe(1);
  });
});

describe('role administration', () => {
  it('an admin can promote a user to manager; the change is audited and takes effect', async () => {
    const admin = await as(t, 'admin');
    const u = await createMember(t, 'user');
    const res = await t.http.put(`/api/v1/users/${u.membershipId}/roles`).set(admin.auth).send({ roleIds: [SYSTEM_ROLE_ID.manager] });
    expect(res.status).toBe(200);
    expect(res.body.data.roles.map((r: { key: string }) => r.key)).toEqual(['manager']);
    const { token } = await login(t, u.email);
    const me = await t.http.get('/api/v1/me').set('Authorization', `Bearer ${token}`);
    expect(me.body.data.permissions['campaigns.approve']).toBe('assigned');
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'user.roles_changed', resourceId: u.membershipId } });
    expect(audit.actorUserId).toBe(admin.userId);
  });

  it('nobody can grant Super Administrator to non-staff, or change their own roles', async () => {
    const admin = await as(t, 'admin');
    const u = await createMember(t, 'user');
    const sa = await t.http.put(`/api/v1/users/${u.membershipId}/roles`).set(admin.auth).send({ roleIds: [SYSTEM_ROLE_ID.super_admin] });
    expect(sa.status).toBe(403);
    const self = await t.http.put(`/api/v1/users/${admin.membershipId}/roles`).set(admin.auth).send({ roleIds: [SYSTEM_ROLE_ID.super_admin] });
    expect(self.status).toBe(403);
  });

  it('managers and finance managers cannot change roles', async () => {
    const mgr = await as(t, 'manager');
    const fin = await as(t, 'finance_manager');
    const u = await createMember(t, 'user');
    await assign(t, mgr.membershipId, u.membershipId);
    expect((await t.http.put(`/api/v1/users/${u.membershipId}/roles`).set(mgr.auth).send({ roleIds: [SYSTEM_ROLE_ID.admin] })).status).toBe(403);
    expect((await t.http.put(`/api/v1/users/${u.membershipId}/roles`).set(fin.auth).send({ roleIds: [SYSTEM_ROLE_ID.admin] })).status).toBe(403);
  });

  it('finance managers hold approval rights but not adjustment rights', async () => {
    const fin = await as(t, 'finance_manager');
    const me = await t.http.get('/api/v1/me').set(fin.auth);
    expect(me.body.data.permissions['finance.approve']).toBe('org');
    expect(me.body.data.permissions['finance.adjust']).toBeUndefined();
  });
});

describe('suspension and audit integrity', () => {
  it('suspending a member revokes their sessions', async () => {
    const admin = await as(t, 'admin');
    const victim = await as(t, 'user');
    expect((await t.http.post(`/api/v1/users/${victim.membershipId}/suspend`).set(admin.auth).send({ reason: 'policy violation' })).status).toBe(200);
    expect((await t.http.get('/api/v1/me').set(victim.auth)).status).toBe(401);
  });

  it('a reason is required to suspend', async () => {
    const admin = await as(t, 'admin');
    const u = await createMember(t, 'user');
    expect((await t.http.post(`/api/v1/users/${u.membershipId}/suspend`).set(admin.auth).send({})).status).toBe(400);
  });

  it('audit log rows cannot be modified or deleted', async () => {
    const row = await t.prisma.auditLog.findFirstOrThrow();
    await expect(t.prisma.auditLog.update({ where: { id: row.id }, data: { action: 'tampered' } })).rejects.toThrow(/IMMUTABLE_RECORD/);
    await expect(t.prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/IMMUTABLE_RECORD/);
  });

  it('every error carries a request id', async () => {
    const res = await t.http.get('/api/v1/users');
    expect(res.status).toBe(401);
    expect(res.body.error.requestId).toMatch(/^req_/);
    expect(res.headers['x-request-id']).toBe(res.body.error.requestId);
  });
});
