// One-command local start for VYRA. Needs only Node.js 22+ and pnpm: no Docker, no PostgreSQL or Redis installs.
//
//   pnpm install
//   pnpm start
//
// What it does: creates apps/api/.env on first run (secrets + an admin account), builds the shared package and
// Prisma client if needed, starts Prisma's built-in local PostgreSQL (`prisma dev`), applies migrations, seeds
// reference data, then runs the API (with background jobs in-process) and the web app. Ctrl+C stops everything.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const api = fileURLToPath(new URL('../apps/api/', import.meta.url));
const envFile = fileURLToPath(new URL('../apps/api/.env', import.meta.url));
const isWin = process.platform === 'win32';
const DB_PORT = 51214;
const LOCAL_DB_URL = `postgres://postgres:postgres@localhost:${DB_PORT}/template1?sslmode=disable`;
const children = [];

const say = (m) => console.log(`\x1b[35m[vyra]\x1b[0m ${m}`);

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: isWin, ...opts });
  if (r.status !== 0) { say(`"${cmd} ${args.join(' ')}" failed.`); shutdown(1); }
}

function startChild(label, cmd, args, opts = {}) {
  // POSIX: own process group, so Ctrl+C stops grandchildren (vite, nest) too. Windows uses taskkill /T.
  const p = spawn(cmd, args, { shell: isWin, detached: !isWin, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  const prefix = `\x1b[36m[${label}]\x1b[0m `;
  const pipe = (stream, out) => { let buf = ''; stream.on('data', (d) => { buf += d; const lines = buf.split(/\r?\n/); buf = lines.pop(); for (const l of lines) out.write(prefix + l + '\n'); }); };
  pipe(p.stdout, process.stdout); pipe(p.stderr, process.stderr);
  p.on('exit', (code) => { if (!stopping) { say(`${label} stopped (exit code ${code}).`); shutdown(code ?? 1); } });
  children.push(p);
  return p;
}

let stopping = false;
let dbStarted = false;
// PORT is overridden so prisma dev's own HTTP port never collides with the API port from .env.
const dbEnv = { ...process.env, PORT: '51213' };
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const p of children) {
    if (p.exitCode !== null) continue;
    if (isWin) spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    else { try { process.kill(-p.pid, 'SIGTERM'); } catch { /* already gone */ } }
  }
  if (dbStarted) {
    say('Stopping the local database…');
    spawnSync('npx', ['prisma', 'dev', 'stop', 'vyra'], { cwd: api, shell: isWin, stdio: 'ignore', env: dbEnv });
  }
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

const waitForPort = (port, timeoutMs = 90_000) => new Promise((resolve, reject) => {
  const end = Date.now() + timeoutMs;
  const tryOnce = () => {
    const s = connect(port, '127.0.0.1');
    s.once('connect', () => { s.destroy(); resolve(); });
    s.once('error', () => { s.destroy(); if (Date.now() > end) reject(new Error(`port ${port} did not open`)); else setTimeout(tryOnce, 500); });
  };
  tryOnce();
});

// 1. apps/api/.env with secrets and an admin account (first run only)
if (!existsSync(envFile)) {
  const key = () => randomBytes(32).toString('base64');
  const adminPassword = randomBytes(9).toString('base64url');
  let text = readFileSync(fileURLToPath(new URL('../apps/api/.env.example', import.meta.url)), 'utf8');
  text = text
    .replace(/^JWT_ACCESS_SECRET=.*$/m, `JWT_ACCESS_SECRET=${key()}`)
    .replace(/^ENCRYPTION_KEY=.*$/m, `ENCRYPTION_KEY=${key()}`)
    .replace(/^IP_HASH_SALT=.*$/m, `IP_HASH_SALT=${randomBytes(16).toString('base64')}`)
    .replace(/^SEED_ADMIN_EMAIL=.*$/m, 'SEED_ADMIN_EMAIL=admin@vyra.local')
    .replace(/^SEED_ADMIN_PASSWORD=.*$/m, `SEED_ADMIN_PASSWORD=${adminPassword}`);
  writeFileSync(envFile, text);
  say('Created apps/api/.env with new secrets and an administrator account.');
}
const envText = readFileSync(envFile, 'utf8');
const envVal = (k) => envText.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1]?.trim() ?? '';
const usesLocalDb = envVal('DATABASE_URL').includes(`localhost:${DB_PORT}`);

// 2. Build what the apps import
if (!existsSync(fileURLToPath(new URL('../packages/shared/dist/index.js', import.meta.url)))) {
  say('Building the shared package (first run)…');
  run('pnpm', ['--filter', '@vyra/shared', 'build'], { cwd: root });
}
if (!existsSync(fileURLToPath(new URL('../apps/api/src/generated/prisma/client.ts', import.meta.url)))) {
  say('Generating the database client (first run)…');
  run('pnpm', ['--filter', '@vyra/api', 'prisma:generate'], { cwd: root });
}

// 3. Database
if (usesLocalDb) {
  say('Starting the built-in local database (data is kept between runs)…');
  // Runs in the background (-d); stopped again on Ctrl+C. A server left running from an earlier session is reused.
  run('npx', ['prisma', 'dev', '--name', 'vyra', '-d', '--port', '51213', '--db-port', String(DB_PORT), '--shadow-db-port', '51215'], { cwd: api, env: dbEnv, stdio: 'ignore' });
  dbStarted = true;
  await waitForPort(DB_PORT).catch((e) => { say(`The local database did not start: ${e.message}`); shutdown(1); });
} else {
  say('Using the database from DATABASE_URL in apps/api/.env.');
}
say('Applying database migrations…');
run('npx', ['prisma', 'migrate', 'deploy'], { cwd: api });
say('Loading reference data…');
run('pnpm', ['--filter', '@vyra/api', 'seed'], { cwd: root });

// 4. Apps
startChild('api', 'pnpm', ['--filter', '@vyra/api', 'dev'], { cwd: root });
startChild('web', 'pnpm', ['--filter', '@vyra/web', 'dev'], { cwd: root });
await waitForPort(5173).catch(() => undefined);
await waitForPort(Number(envVal('PORT') || 4000), 180_000).catch(() => undefined);
console.log('');
say('VYRA is running:');
say('  Website and app:  http://localhost:5173');
say('  API docs:         http://localhost:4000/api/docs');
if (envVal('SEED_ADMIN_EMAIL')) say(`  Administrator:    ${envVal('SEED_ADMIN_EMAIL')} / ${envVal('SEED_ADMIN_PASSWORD')}`);
say('  Emails (sign-up confirmation, password reset) are printed here in the [api] lines.');
say('Press Ctrl+C to stop.');
