import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly log = new Logger('Redis');
  readonly client: Redis;
  constructor() {
    this.client = new Redis(env().REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false });
    this.client.on('error', (e) => this.log.error(`Redis error: ${e.message}`));
  }
  async onModuleDestroy() {
    await this.client.quit().catch(() => undefined);
  }
}
