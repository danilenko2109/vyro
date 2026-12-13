import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue, type JobsOptions } from 'bullmq';
import { env } from '../config/env.js';

export const QUEUE = { clicks: 'clicks', postbacks: 'postbacks', maintenance: 'maintenance' } as const;
export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];

/** BullMQ needs its own connections (blocking commands), configured from REDIS_URL. */
export function bullConnection() {
  const u = new URL(env().REDIS_URL);
  return {
    host: u.hostname, port: Number(u.port || 6379), db: Number(u.pathname.slice(1) || 0),
    username: u.username || undefined, password: u.password ? decodeURIComponent(u.password) : undefined,
    tls: u.protocol === 'rediss:' ? {} : undefined, maxRetriesPerRequest: null,
  };
}

/** Producer side of the job queues. Consumers live in WorkerService (separate process in production). */
@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly queues = new Map<QueueName, Queue>();

  queue(name: QueueName) {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: bullConnection(), defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 5000 } });
      this.queues.set(name, q);
    }
    return q;
  }

  add(name: QueueName, jobName: string, data: unknown, opts: JobsOptions = {}) {
    return this.queue(name).add(jobName, data, opts);
  }

  async onModuleDestroy() {
    await Promise.all([...this.queues.values()].map((q) => q.close().catch(() => undefined)));
  }
}
