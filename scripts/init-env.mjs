// Creates apps/api/.env from .env.example with freshly generated secrets (only if it does not exist yet).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const target = new URL('../apps/api/.env', import.meta.url);
if (existsSync(target)) {
  console.log('apps/api/.env already exists, leaving it unchanged.');
  process.exit(0);
}
let text = readFileSync(new URL('../apps/api/.env.example', import.meta.url), 'utf8');
const key = () => randomBytes(32).toString('base64');
text = text
  .replace(/^JWT_ACCESS_SECRET=.*$/m, `JWT_ACCESS_SECRET=${key()}`)
  .replace(/^ENCRYPTION_KEY=.*$/m, `ENCRYPTION_KEY=${key()}`)
  .replace(/^IP_HASH_SALT=.*$/m, `IP_HASH_SALT=${randomBytes(16).toString('base64')}`);
writeFileSync(target, text);
console.log('Created apps/api/.env with new secrets.');
