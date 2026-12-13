import { execSync } from 'node:child_process';
import pg from 'pg';
import { applyTestEnv } from './env.js';

/** Creates the test database on first run (needs PostgreSQL running, e.g. `docker compose up -d`), then applies migrations. */
export default async function setup() {
  applyTestEnv();
  const url = new URL(process.env.DATABASE_URL!);
  const dbName = decodeURIComponent(url.pathname.slice(1));
  const admin = new URL(url); admin.pathname = '/postgres';
  const c = new pg.Client({ connectionString: admin.toString() });
  try {
    await c.connect();
  } catch (e) {
    throw new Error(`Cannot reach PostgreSQL at ${url.host} (${(e as Error).message}). Start it with \`docker compose up -d\`.`);
  }
  try {
    const exists = await c.query('select 1 from pg_database where datname = $1', [dbName]);
    if (!exists.rowCount) await c.query(`create database "${dbName.replace(/"/g, '""')}"`);
  } finally { await c.end(); }
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
}
