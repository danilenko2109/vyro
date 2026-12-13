import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue, type JobsOptions } from 'bullmq';
import { env, localMode } from '../config/env.js';

export const QUEUE = { clicks: 'clicks', postbacks: 'postbacks', maintenance: 'maintenance' } as const;
export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];

/** BullMQ needs its own connections (blocking commands), configured from REDIS_URL. */
export function bullConnection() {
  const u = new URL(env().REDIS_URL!);
  return {
    host: u.hostname, port: Number(u.port || 6379), db: Number(u.pathname.slice(1) || 0),
    username: u.username || undefined, password: u.password ? decodeURIComponent(u.password) : undefined,
    tls: u.protocol === 'rediss:' ? {} : undefined, maxRetriesPerRequest: null,
  };
}

export type LocalHandler = (data: unknown, job: { attemptsMade: number; attempts: number; name: string }) => Promise<unknown>;

/**
 * Producer side of the job queues. With Redis, jobs go to BullMQ and WorkerService consumes them
 * (separate process in production). In local mode (no REDIS_URL) jobs run in this process with the
 * same retry/backoff semantics; WorkerService registers the handlers.
 */
@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly log = new Logger('Queue');
  private readonly queues = new Map<QueueName, Queue>();
  private readonly local = new Map<QueueName, LocalHandler>();
  private readonly timers = new Set<NodeJS.Timeout>();

  queue(name: QueueName) {
    if (localMode()) throw new Error('BullMQ queues are not used in local mode');
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: bullConnection(), defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 5000 } });
      this.queues.set(name, q);
    }
    return q;
  }

  registerLocal(name: QueueName, handler: LocalHandler) { this.local.set(name, handler); }

  async add(name: QueueName, jobName: string, data: unknown, opts: JobsOptions = {}) {
    if (!localMode()) return this.queue(name).add(jobName, data, opts);
    const handler = this.local.get(name);
    if (!handler) throw new Error(`No local handler for queue ${name} (worker not started)`);
    const attempts = opts.attempts ?? 1;
    const backoff = typeof opts.backoff === 'object' ? opts.backoff.delay ?? 1000 : Number(opts.backoff ?? 1000);
    const run = (attemptsMade: number) => {
      const t = setTimeout(() => {
        this.timers.delete(t);
        handler(data, { attemptsMade, attempts, name: jobName }).catch((e: Error) => {
          if (attemptsMade + 1 < attempts) run(attemptsMade + 1);
          else this.log.warn(`${name} job ${jobName} failed after ${attempts} attempts: ${e.message}`);
        });
      }, attemptsMade === 0 ? 0 : backoff * 2 ** (attemptsMade - 1));
      this.timers.add(t);
    };
    run(0);
    return { id: opts.jobId ?? null };
  }

  async onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
    await Promise.all([...this.queues.values()].map((q) => q.close().catch(() => undefined)));
  }
}
