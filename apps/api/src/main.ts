import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap.js';
import { env, localMode } from './config/env.js';
import { WorkerService } from './modules/tracking/worker.service.js';

async function main() {
  const app = await createApp();
  await app.listen(env().PORT);
  const log = new Logger('Bootstrap');
  log.log(`VYRA API listening on :${env().PORT}`);
  // Local mode (no REDIS_URL): background jobs run inside the API process, no separate worker needed.
  if (localMode()) await app.get(WorkerService).start();
}
void main();
