import { Injectable } from '@nestjs/common';
import { RedisService } from './redis.service.js';
import { Errors } from './errors.js';

/** Fixed-window counters in Redis. If Redis is unavailable it fails open (logged) rather than locking every user out. */
@Injectable()
export class RateLimitService {
  constructor(private readonly redis: RedisService) {}

  async hit(key: string, limit: number, windowSec: number): Promise<void> {
    const k = `rl:${key}`;
    let count: number;
    let ttl: number;
    try {
      const res = await this.redis.client.multi().incr(k).expire(k, windowSec, 'NX').ttl(k).exec();
      count = Number(res?.[0]?.[1] ?? 0);
      ttl = Number(res?.[2]?.[1] ?? windowSec);
    } catch {
      return; // Redis unavailable: do not block legitimate traffic; the error is logged by RedisService.
    }
    if (count > limit) throw Errors.rateLimited(ttl > 0 ? ttl : windowSec);
  }

  async reset(key: string) {
    await this.redis.client.del(`rl:${key}`).catch(() => undefined);
  }
}
