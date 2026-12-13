import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap.js';
import { env } from './config/env.js';

async function main() {
  const app = await createApp();
  await app.listen(env().PORT);
  new Logger('Bootstrap').log(`VYRA API listening on :${env().PORT}`);
}
void main();
