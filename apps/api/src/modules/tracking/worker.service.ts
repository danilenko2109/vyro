import { ModuleRef } from '@nestjs/core';
import { localMode } from '../../config/env.js';
import { OperationsService } from '../operations/operations.service.js';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Worker, type Job } from 'bullmq';
import { PrismaService } from '../../common/prisma.service.js';
import { QueueService, QUEUE, bullConnection } from '../../common/queue.service.js';
import { ReconciliationService } from '../finance/reconciliation.service.js';
import { ClicksService, type ClickRecord } from './clicks.service.js';
import { PostbacksService } from './postbacks.service.js';
import { RiskService } from './risk.service.js';

/**
 * Queue consumers. Runs in the worker process (`pnpm start:worker`); the API only enqueues.
 * Scheduled jobs: nightly ledger/reservation invariant check, hourly expiry of stale approval requests.
 */
@Injectable()
export class WorkerService implements OnModuleDestroy {
  private readonly log = new Logger('Worker');
  private workers: Worker[] = [];
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    private readonly clicks: ClicksService,
    private readonly postbacks: PostbacksService,
    private readonly recon: ReconciliationService,
    private readonly risk: RiskService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async start({ schedule = true } = {}) {
    if (localMode()) return this.startLocal({ schedule });
    const connection = bullConnection();
    this.workers = [
      new Worker(QUEUE.clicks, (job: Job<ClickRecord>) => this.clicks.ingest(job.data), { connection, concurrency: 50 }),
      new Worker(QUEUE.postbacks, (job: Job<{ postbackId: string }>) => this.postbacks.process(job.data.postbackId, job.attemptsMade + 1 >= (job.opts.attempts ?? 1)), { connection, concurrency: 10 }),
      new Worker(QUEUE.maintenance, (job) => this.maintenance(job.name), { connection, concurrency: 1 }),
    ];
    for (const w of this.workers) w.on('failed', (job, err) => this.log.warn(`${w.name} job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`));
    if (schedule) {
      const q = this.queues.queue(QUEUE.maintenance);
      await q.upsertJobScheduler('nightly-invariants', { pattern: '0 3 * * *', tz: 'UTC' }, { name: 'nightly-invariants' });
      await q.upsertJobScheduler('expire-approvals', { every: 3_600_000 }, { name: 'expire-approvals' });
      await q.upsertJobScheduler('task-reminders', { every: 60_000 }, { name: 'task-reminders' });
    }
    this.log.log('Workers started');
  }

  /** Local mode: same handlers, run in this process; schedules via timers. */
  private startLocal({ schedule }: { schedule: boolean }) {
    this.queues.registerLocal(QUEUE.clicks, (d) => this.clicks.ingest(d as ClickRecord));
    this.queues.registerLocal(QUEUE.postbacks, (d, job) => this.postbacks.process((d as { postbackId: string }).postbackId, job.attemptsMade + 1 >= job.attempts));
    this.queues.registerLocal(QUEUE.maintenance, (_d, job) => this.maintenance(job.name));
    if (schedule) {
      const every = (ms: number, name: string) => { const t = setInterval(() => void this.maintenance(name).catch((e: Error) => this.log.warn(`${name}: ${e.message}`)), ms); t.unref(); this.timers.push(t); };
      every(3_600_000, 'expire-approvals');
      every(60_000, 'task-reminders');
      let lastNightly = '';
      const nightly = setInterval(() => {
        const now = new Date();
        const day = now.toISOString().slice(0, 10);
        if (now.getUTCHours() >= 3 && lastNightly !== day) { lastNightly = day; void this.maintenance('nightly-invariants').catch((e: Error) => this.log.warn(`nightly-invariants: ${e.message}`)); }
      }, 60_000);
      nightly.unref(); this.timers.push(nightly);
    }
    this.log.log('Background jobs running in-process (local mode, no Redis)');
  }

  async maintenance(name: string) {
    if (name === 'nightly-invariants') return this.nightlyInvariants();
    if (name === 'expire-approvals') {
      const r = await this.prisma.approvalRequest.updateMany({ where: { status: 'PENDING', expiresAt: { lt: new Date() } }, data: { status: 'EXPIRED' } });
      return { expired: r.count };
    }
    if (name === 'task-reminders') return this.moduleRef.get(OperationsService, { strict: false }).sendTaskReminders();
    this.log.warn(`Unknown maintenance job ${name}`);
  }

  /** Verifies ledger and reservation invariants for every organization; gaps raise HIGH risk signals. */
  async nightlyInvariants() {
    const orgs = await this.prisma.organization.findMany({ select: { id: true } });
    const out: Array<{ organizationId: string; kind: string; discrepancies: number }> = [];
    for (const o of orgs) {
      for (const kind of ['ledger_integrity', 'campaign_reservations'] as const) {
        const r = await this.recon.run(null, o.id, kind);
        out.push({ organizationId: o.id, kind, discrepancies: r.items.length });
        if (r.items.length) await this.prisma.$transaction((tx) => this.risk.signal(tx, { organizationId: o.id, detector: 'reconciliation_gap', subjectType: 'reconciliation', subjectId: r.id, score: 80, evidence: { kind, discrepancies: r.items.length } }));
      }
    }
    return out;
  }

  async onModuleDestroy() {
    for (const t of this.timers) clearInterval(t);
    await Promise.all(this.workers.map((w) => w.close().catch(() => undefined)));
  }
}
