import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { env, localMode } from '../config/env.js';
import { MemoryRedis } from './memory-redis.js';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly log = new Logger('Redis');
  /** Real Redis when REDIS_URL is set; an in-process store in local mode. */
  readonly client: Redis;
  constructor() {
    if (localMode()) {
      this.client = new MemoryRedis() as unknown as Redis;
      return;
    }
    this.client = new Redis(env().REDIS_URL!, { maxRetriesPerRequest: 2, lazyConnect: false });
    this.client.on('error', (e) => this.log.error(`Redis error: ${e.message}`));
  }
  async onModuleDestroy() {
    await this.client.quit().catch(() => undefined);
  }
}
