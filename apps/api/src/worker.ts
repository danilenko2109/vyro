import 'dotenv/config';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { WorkerService } from './modules/tracking/worker.service.js';

(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) { return this.toString(); };

/** Background worker: click ingestion, postback processing, scheduled maintenance. */
async function main() {
  if (!process.env.REDIS_URL) {
    new Logger('Worker').log('REDIS_URL is not set: local mode runs background jobs inside the API process, so this worker is not needed.');
    return;
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  app.enableShutdownHooks();
  await app.get(WorkerService).start();
  new Logger('Worker').log('VYRA worker running');
}
void main();
