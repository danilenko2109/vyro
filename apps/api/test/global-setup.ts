import { execSync } from 'node:child_process';
import { connect } from 'node:net';
import pg from 'pg';
import { applyTestEnv, LOCAL_TEST_DB, LOCAL_TEST_DB_PORT } from './env.js';

const portOpen = (port: number) => new Promise<boolean>((resolve) => {
  const s = connect(port, '127.0.0.1');
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => { s.destroy(); resolve(false); });
});

/**
 * Default: starts Prisma's built-in local PostgreSQL for tests ("vyra-test", kept separate from your dev data).
 * With TEST_DATABASE_URL: creates that database if missing. Then applies migrations.
 */
export default async function setup() {
  applyTestEnv();
  if (process.env.DATABASE_URL === LOCAL_TEST_DB) {
    if (!(await portOpen(LOCAL_TEST_DB_PORT))) {
      execSync(`npx prisma dev --name vyra-test -d --port ${LOCAL_TEST_DB_PORT + 2} --db-port ${LOCAL_TEST_DB_PORT} --shadow-db-port ${LOCAL_TEST_DB_PORT + 1}`, { stdio: 'pipe', env: { ...process.env, PORT: String(LOCAL_TEST_DB_PORT + 2) } });
      for (let i = 0; i < 120 && !(await portOpen(LOCAL_TEST_DB_PORT)); i++) await new Promise((r) => setTimeout(r, 500));
    }
  } else {
    const url = new URL(process.env.DATABASE_URL!);
    const dbName = decodeURIComponent(url.pathname.slice(1));
    const admin = new URL(url); admin.pathname = '/postgres';
    const c = new pg.Client({ connectionString: admin.toString() });
    try {
      await c.connect();
    } catch (e) {
      throw new Error(`Cannot reach PostgreSQL at ${url.host} (${(e as Error).message}).`);
    }
    try {
      const exists = await c.query('select 1 from pg_database where datname = $1', [dbName]);
      if (!exists.rowCount) await c.query(`create database "${dbName.replace(/"/g, '""')}"`);
    } finally { await c.end(); }
  }
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
}
