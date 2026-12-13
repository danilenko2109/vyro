import 'dotenv/config';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { WorkerService } from './modules/tracking/worker.service.js';

(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) { return this.toString(); };

/** Background worker: click ingestion, postback processing, scheduled maintenance. */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  app.enableShutdownHooks();
  await app.get(WorkerService).start();
  new Logger('Worker').log('VYRA worker running');
}
void main();
