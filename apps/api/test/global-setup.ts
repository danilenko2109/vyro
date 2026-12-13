import { execSync } from 'node:child_process';
import { applyTestEnv } from './env.js';

export default function setup() {
  applyTestEnv();
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
}
