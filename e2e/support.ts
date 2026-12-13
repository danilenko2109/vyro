import { randomUUID } from 'node:crypto';
import pg from 'pg';

export const API = `${process.env.E2E_API_URL ?? 'http://localhost:4000'}/api/v1`;
export const TRACK = process.env.E2E_API_URL ?? 'http://localhost:4000';
export const PASSWORD = 'e2e-password-12345';
export const RUN = Date.now().toString(36);

/** 1x1 PNG used as a creative. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

export async function sql<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL (same as apps/api/.env) to run the e2e tests');
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try { return (await c.query(text, values)).rows as T[]; } finally { await c.end(); }
}

export async function call<T = any>(method: string, path: string, token?: string, body?: unknown): Promise<T> {
  const r = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as { data?: T };
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(j)}`);
  return j.data as T;
}

export const login = async (email: string) => (await call<{ accessToken: string }>('POST', '/auth/login', undefined, { email, password: PASSWORD })).accessToken;

/** Test setup only: confirms the email address the way the emailed link would. */
export const confirmEmail = (email: string) => sql(`update users set "emailVerifiedAt" = now(), status = 'ACTIVE' where email = $1`, [email]);

/**
 * Test setup only: creates a staff member in the template user's organization with a system role,
 * reusing the template's password hash (in production an admin invites staff from the admin panel).
 * Going through the database keeps the run under the per-IP sign-up rate limit.
 */
export async function staff(role: 'admin' | 'finance_manager', name: string, templateEmail: string) {
  const email = `e2e-${role}-${RUN}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const [tpl] = await sql<{ passwordHash: string; organizationId: string }>(
    `select u."passwordHash", m."organizationId" from users u join memberships m on m."userId" = u.id where u.email = $1`, [templateEmail]);
  const [r] = await sql<{ id: string }>(`select id from roles where key = $1 and "organizationId" is null`, [role]);
  const suffix = randomUUID().replace(/-/g, '').slice(0, 26);
  const userId = `usr_e2e${suffix}`, membershipId = `mem_e2e${suffix}`;
  await sql(`insert into users (id, email, "displayName", "passwordHash", status, "emailVerifiedAt", "updatedAt") values ($1, $2, $3, $4, 'ACTIVE', now(), now())`, [userId, email, name, tpl!.passwordHash]);
  await sql(`insert into memberships (id, "organizationId", "userId", "updatedAt") values ($1, $2, $3, now())`, [membershipId, tpl!.organizationId, userId]);
  await sql(`insert into membership_roles ("membershipId", "roleId") values ($1, $2)`, [membershipId, r!.id]);
  return { email, token: await login(email) };
}
