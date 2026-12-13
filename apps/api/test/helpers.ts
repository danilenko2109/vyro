import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as argon2 from 'argon2';
import { generateSync } from 'otplib';
import { createApp } from '../src/bootstrap.js';
import { PrismaService } from '../src/common/prisma.service.js';
import { RedisService } from '../src/common/redis.service.js';
import { EmailService } from '../src/modules/identity/email.service.js';
import { SYSTEM_ROLE_ID } from '../src/modules/rbac/system-roles.js';
import { newId } from '../src/common/ids.js';
import { seed } from '../prisma/seed.js';
import type { RoleKey } from '@vyra/shared';

export const PASSWORD = 'correct-horse-battery-staple';

export interface TestCtx {
  app: INestApplication;
  http: ReturnType<typeof request>;
  prisma: PrismaService;
  email: EmailService;
  orgId: string;
}

export async function bootstrap(): Promise<TestCtx> {
  const app = await createApp();
  await app.init();
  const prisma = app.get(PrismaService);
  await resetDb(prisma);
  await app.get(RedisService).client.flushdb();
  const org = await seed(prisma, { orgSlug: 'vyra' });
  return { app, http: request(app.getHttpServer()), prisma, email: app.get(EmailService), orgId: org.id };
}

export async function resetDb(prisma: PrismaService) {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  // TRUNCATE does not fire row-level triggers, so immutable tables can be cleared between test files.
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

/** Creates an active, verified user with the given role in an organization (directly in the DB). */
export async function createMember(t: TestCtx, role: RoleKey, opts: { orgId?: string; email?: string; platformStaff?: boolean } = {}) {
  const email = opts.email ?? `${role}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const userId = newId('user');
  const membershipId = newId('membership');
  await t.prisma.user.create({
    data: { id: userId, email, displayName: `${role} user`, passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }), status: 'ACTIVE', emailVerifiedAt: new Date(), isPlatformStaff: !!opts.platformStaff },
  });
  await t.prisma.membership.create({ data: { id: membershipId, organizationId: opts.orgId ?? t.orgId, userId } });
  await t.prisma.membershipRole.create({ data: { membershipId, roleId: SYSTEM_ROLE_ID[role] } });
  return { userId, membershipId, email };
}

export async function login(t: TestCtx, email: string, password = PASSWORD) {
  const res = await t.http.post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
  const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('vyra_rt='))!;
  return { token: res.body.data.accessToken as string, cookie: cookie.split(';')[0]! };
}

export async function as(t: TestCtx, role: RoleKey, opts: Parameters<typeof createMember>[2] = {}) {
  const m = await createMember(t, role, opts);
  const { token, cookie } = await login(t, m.email);
  return { ...m, token, cookie, auth: { Authorization: `Bearer ${token}` } };
}

export async function assign(t: TestCtx, managerMembershipId: string, customerMembershipId: string, orgId = t.orgId) {
  await t.prisma.managerAssignment.create({ data: { id: newId('assignment'), organizationId: orgId, managerMembershipId, customerMembershipId } });
}

export async function newOrg(t: TestCtx, slug: string) {
  return t.prisma.organization.create({ data: { id: newId('org'), name: slug, slug } });
}

export const totp = (secret: string) => generateSync({ secret });
