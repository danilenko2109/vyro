import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { as, bootstrap, createMember, login, PASSWORD, totp, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => { t = await bootstrap(); });
afterAll(async () => { await t.app.close(); });

const tokenFrom = (text: string, path: string) => new RegExp(`${path}\\?token=([\\w-]+)`).exec(text)?.[1];

describe('registration and email verification', () => {
  it('registers into the default organization as a User and verifies email', async () => {
    const res = await t.http.post('/api/v1/auth/register').send({ email: 'New.Buyer@Example.com', password: PASSWORD, displayName: 'New Buyer' });
    expect(res.status).toBe(201);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email: 'new.buyer@example.com' }, include: { memberships: { include: { roles: true } } } });
    expect(user.status).toBe('PENDING_VERIFICATION');
    expect(user.passwordHash).not.toContain(PASSWORD);
    expect(user.memberships[0]!.roles[0]!.roleId).toBe('role_sys_user');

    const mail = t.email.outbox.find((m) => m.to === 'new.buyer@example.com')!;
    const token = tokenFrom(mail.text, 'verify-email')!;
    expect((await t.http.post('/api/v1/auth/verify-email').send({ token })).status).toBe(200);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).status).toBe('ACTIVE');
    // single use
    expect((await t.http.post('/api/v1/auth/verify-email').send({ token })).body.error.code).toBe('TOKEN_INVALID');
  });

  it('does not reveal whether an email is already registered', async () => {
    const m = await createMember(t, 'user');
    const res = await t.http.post('/api/v1/auth/register').send({ email: m.email, password: PASSWORD, displayName: 'Dup' });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ email: m.email, verificationSent: true });
  });

  it('rejects weak passwords and unknown fields', async () => {
    const weak = await t.http.post('/api/v1/auth/register').send({ email: 'w@example.com', password: 'short', displayName: 'W' + 'x' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_FAILED');
    const extra = await t.http.post('/api/v1/auth/register').send({ email: 'x@example.com', password: PASSWORD, displayName: 'X user', isPlatformStaff: true });
    expect(extra.status).toBe(400);
  });
});

describe('login', () => {
  it('valid login returns an access token and sets an HttpOnly refresh cookie', async () => {
    const m = await createMember(t, 'user');
    const res = await t.http.post('/api/v1/auth/login').send({ email: m.email.toUpperCase(), password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTypeOf('string');
    const cookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
    expect(cookie).toMatch(/vyra_rt=.+HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(res.body.data.refreshToken).toBeUndefined();
    const me = await t.http.get('/api/v1/me').set('Authorization', `Bearer ${res.body.data.accessToken}`);
    expect(me.body.data.email).toBe(m.email);
  });

  it('invalid login: wrong password and unknown email give the same error', async () => {
    const m = await createMember(t, 'user');
    const a = await t.http.post('/api/v1/auth/login').send({ email: m.email, password: 'wrong-password-123' });
    const b = await t.http.post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password-123' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(b.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(await t.prisma.auditLog.count({ where: { action: 'auth.login_failed' } })).toBeGreaterThanOrEqual(2);
  });

  it('rate-limits repeated attempts on one account', async () => {
    const m = await createMember(t, 'user');
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await t.http.post('/api/v1/auth/login').send({ email: m.email, password: 'nope-nope-nope' })).status);
    expect(codes.slice(0, 5).every((c) => c === 401)).toBe(true);
    expect(codes[6]).toBe(429);
  });

  it('suspended accounts cannot log in', async () => {
    const m = await createMember(t, 'user');
    await t.prisma.user.update({ where: { id: m.userId }, data: { status: 'SUSPENDED' } });
    const res = await t.http.post('/api/v1/auth/login').send({ email: m.email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });
});

describe('sessions', () => {
  it('rejects requests without a token and with an expired token', async () => {
    expect((await t.http.get('/api/v1/me')).status).toBe(401);
    const m = await createMember(t, 'user');
    const { token } = await login(t, m.email);
    const sid = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).sid;
    const expired = await new SignJWT({ sid, pur: 'access' })
      .setProtectedHeader({ alg: 'HS256' }).setIssuer('vyra').setSubject(m.userId)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600).setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new Uint8Array(Buffer.from(process.env.JWT_ACCESS_SECRET!, 'base64')));
    const res = await t.http.get('/api/v1/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });

  it('an expired refresh session cannot be refreshed', async () => {
    const m = await createMember(t, 'user');
    const { cookie } = await login(t, m.email);
    await t.prisma.userSession.updateMany({ where: { userId: m.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await t.http.post('/api/v1/auth/refresh').set('Cookie', cookie).set('X-VYRA-CSRF', '1');
    expect(res.status).toBe(401);
  });

  it('logout revokes the session immediately', async () => {
    const u = await as(t, 'user');
    expect((await t.http.post('/api/v1/auth/logout').set(u.auth)).status).toBe(200);
    expect((await t.http.get('/api/v1/me').set(u.auth)).status).toBe(401);
    expect((await t.http.post('/api/v1/auth/refresh').set('Cookie', u.cookie).set('X-VYRA-CSRF', '1')).status).toBe(401);
  });

  it('a session revoked from another device stops working', async () => {
    const m = await createMember(t, 'user');
    const a = await login(t, m.email);
    const b = await login(t, m.email);
    const list = await t.http.get('/api/v1/auth/sessions').set('Authorization', `Bearer ${a.token}`);
    expect(list.body.data).toHaveLength(2);
    const other = list.body.data.find((s: { current: boolean }) => !s.current);
    expect((await t.http.delete(`/api/v1/auth/sessions/${other.id}`).set('Authorization', `Bearer ${a.token}`)).status).toBe(200);
    expect((await t.http.get('/api/v1/me').set('Authorization', `Bearer ${b.token}`)).status).toBe(401);
    expect((await t.http.get('/api/v1/me').set('Authorization', `Bearer ${a.token}`)).status).toBe(200);
  });

  it('refresh rotates the token; replaying an old refresh token revokes the whole family', async () => {
    const u = await as(t, 'user');
    const r1 = await t.http.post('/api/v1/auth/refresh').set('Cookie', u.cookie).set('X-VYRA-CSRF', '1');
    expect(r1.status).toBe(200);
    const newCookie = (r1.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('vyra_rt='))!.split(';')[0]!;
    expect(newCookie).not.toBe(u.cookie);
    // replay of the first token (theft scenario)
    const replay = await t.http.post('/api/v1/auth/refresh').set('Cookie', u.cookie).set('X-VYRA-CSRF', '1');
    expect(replay.status).toBe(401);
    // the legitimate new token is now revoked too
    expect((await t.http.post('/api/v1/auth/refresh').set('Cookie', newCookie).set('X-VYRA-CSRF', '1')).status).toBe(401);
    expect(await t.prisma.auditLog.count({ where: { action: 'auth.refresh_reuse_detected', actorUserId: u.userId } })).toBe(1);
  });

  it('refresh requires the CSRF header', async () => {
    const u = await as(t, 'user');
    expect((await t.http.post('/api/v1/auth/refresh').set('Cookie', u.cookie)).status).toBe(403);
  });
});

describe('password recovery', () => {
  it('resets the password through an emailed single-use link and revokes existing sessions', async () => {
    const u = await as(t, 'user');
    const res = await t.http.post('/api/v1/auth/password/forgot').send({ email: u.email });
    expect(res.status).toBe(202);
    const unknown = await t.http.post('/api/v1/auth/password/forgot').send({ email: 'ghost@example.com' });
    expect(unknown.status).toBe(202);
    expect(unknown.body).toEqual(res.body);

    const mail = t.email.outbox.filter((m) => m.to === u.email && m.subject.includes('Reset')).pop()!;
    const token = tokenFrom(mail.text, 'reset-password')!;
    const newPassword = 'another-strong-passphrase';
    expect((await t.http.post('/api/v1/auth/password/reset').send({ token, password: newPassword })).status).toBe(200);
    expect((await t.http.get('/api/v1/me').set(u.auth)).status).toBe(401);
    expect((await t.http.post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD })).status).toBe(401);
    expect((await t.http.post('/api/v1/auth/login').send({ email: u.email, password: newPassword })).status).toBe(200);
    expect((await t.http.post('/api/v1/auth/password/reset').send({ token, password: 'yet-another-passphrase' })).status).toBe(400);
  });

  it('expired reset links are rejected', async () => {
    const u = await createMember(t, 'user');
    await t.http.post('/api/v1/auth/password/forgot').send({ email: u.email });
    const token = tokenFrom(t.email.outbox.filter((m) => m.to === u.email).pop()!.text, 'reset-password')!;
    await t.prisma.userVerification.updateMany({ where: { userId: u.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await t.http.post('/api/v1/auth/password/reset').send({ token, password: 'another-strong-passphrase' });
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });
});

describe('two-factor authentication and step-up', () => {
  it('enrols TOTP, then requires the code at login', async () => {
    const u = await as(t, 'user');
    const setup = await t.http.post('/api/v1/auth/mfa/setup').set(u.auth);
    const secret = setup.body.data.secret as string;
    expect(setup.body.data.otpauthUri).toContain('otpauth://totp/VYRA');
    expect((await t.http.post('/api/v1/auth/mfa/enable').set(u.auth).send({ code: '000000' })).status).toBe(400);
    expect((await t.http.post('/api/v1/auth/mfa/enable').set(u.auth).send({ code: totp(secret) })).status).toBe(200);
    const stored = await t.prisma.user.findUniqueOrThrow({ where: { id: u.userId } });
    expect(stored.mfaSecretEnc).not.toContain(secret);

    const step1 = await t.http.post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD });
    expect(step1.body.data).toMatchObject({ mfaRequired: true });
    expect(step1.body.data.accessToken).toBeUndefined();
    const bad = await t.http.post('/api/v1/auth/mfa/verify').send({ challengeToken: step1.body.data.challengeToken, code: '123456' });
    expect(bad.status).toBe(401);
    const ok = await t.http.post('/api/v1/auth/mfa/verify').send({ challengeToken: step1.body.data.challengeToken, code: totp(secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.data.accessToken).toBeTypeOf('string');
  });

  it('sensitive actions need a recent step-up', async () => {
    const admin = await as(t, 'admin');
    const target = await createMember(t, 'user');
    await t.prisma.userSession.updateMany({ where: { userId: admin.userId }, data: { mfaVerifiedAt: new Date(Date.now() - 3600_000) } });
    const blocked = await t.http.post(`/api/v1/users/${target.membershipId}/suspend`).set(admin.auth).send({ reason: 'chargeback fraud' });
    expect(blocked.body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await t.http.post('/api/v1/auth/step-up').set(admin.auth).send({ password: PASSWORD })).status).toBe(200);
    const ok = await t.http.post(`/api/v1/users/${target.membershipId}/suspend`).set(admin.auth).send({ reason: 'chargeback fraud' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.membershipStatus).toBe('SUSPENDED');
  });
});
