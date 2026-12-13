import { localMode } from '../../config/env.js';
import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService } from '../../common/redis.service.js';
import { EmailService } from '../identity/email.service.js';
import { Public } from '../rbac/decorators.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService, private readonly email: EmailService) {}

  /** Liveness + dependency status. Reports real checks only. */
  @Public() @Get()
  async health() {
    const check = async (fn: () => Promise<unknown>) => {
      const t = Date.now();
      try { await fn(); return { status: 'up', latencyMs: Date.now() - t }; } catch (e) { return { status: 'down', error: (e as Error).message }; }
    };
    const [database, redis] = await Promise.all([check(() => this.prisma.$queryRaw`SELECT 1`), localMode() ? Promise.resolve({ status: 'not_used (local mode)' }) : check(() => this.redis.client.ping())]);
    return { status: database.status === 'up' ? 'ok' : 'degraded', database, redis, email: this.email.status };
  }
}
