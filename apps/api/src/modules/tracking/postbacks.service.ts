import { Injectable, Logger } from '@nestjs/common';
import { decodeTime } from 'ulid';
import { parseDecimal } from '@vyra/shared';
import { PrismaService, Prisma } from '../../common/prisma.service.js';
import { QueueService, QUEUE } from '../../common/queue.service.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { Errors, AppError } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { decrypt, hmacHex, safeEqual, sha256 } from '../../common/crypto.js';
import { RiskService } from './risk.service.js';
import { ConversionsService, DEFAULT_ATTRIBUTION_WINDOW_HOURS } from './conversions.service.js';

type Params = Record<string, string>;
/** Raised when the click may still be in the ingest queue; the job is retried with backoff. */
export class ClickNotYetIngested extends Error {}

const STATUS_MAP: Record<string, 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVERSED'> = {
  pending: 'PENDING', hold: 'PENDING', '0': 'PENDING',
  approved: 'APPROVED', approve: 'APPROVED', confirmed: 'APPROVED', '1': 'APPROVED',
  rejected: 'REJECTED', reject: 'REJECTED', declined: 'REJECTED', '-1': 'REJECTED',
  reversed: 'REVERSED', chargeback: 'REVERSED', refunded: 'REVERSED',
};

/** Canonical string the network signs: params sorted by name, without `signature`, as k=v joined by &. */
export const canonicalPostback = (p: Params) => Object.keys(p).filter((k) => k !== 'signature').sort().map((k) => `${k}=${p[k]}`).join('&');

/**
 * Server-to-server conversion postbacks (spec 8.x). Every request is stored first (raw, for audit),
 * deduplicated by an idempotency key, then processed asynchronously by the worker.
 */
@Injectable()
export class PostbacksService {
  private readonly log = new Logger('Postbacks');
  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    private readonly rateLimit: RateLimitService,
    private readonly risk: RiskService,
    private readonly conversions: ConversionsService,
  ) {}

  async receive(key: string, raw: Record<string, unknown>, sourceIp: string | undefined) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(key)) throw Errors.notFound('Postback endpoint');
    const integ = await this.prisma.integration.findUnique({ where: { postbackKey: key }, include: { credentials: true, network: true } });
    if (!integ || integ.status === 'DISABLED') throw Errors.notFound('Postback endpoint');
    await this.rateLimit.hit(`pb:${integ.id}`, 1200, 60);
    const p: Params = {};
    for (const [k, v] of Object.entries(raw)) if (/^[a-z0-9_]{1,40}$/i.test(k) && (typeof v === 'string' || typeof v === 'number')) p[k.toLowerCase()] = String(v).slice(0, 500);
    const stored = Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'signature'));
    const config = (integ.config ?? {}) as { ipAllowlist?: string[]; defaultEvent?: string };

    const reject = async (reason: string, signatureValid: boolean | null, code: string, status: number) => {
      await this.prisma.$transaction(async (tx) => {
        const pb = await tx.postback.create({ data: { id: newId('postback'), organizationId: integ.organizationId, integrationId: integ.id, externalId: p.txid ?? p.transaction_id ?? null, idempotencyKey: `rejected:${newId('postback')}`, rawQuery: stored, sourceIp: sourceIp ?? null, signatureValid, status: 'REJECTED', errorMessage: reason, processedAt: new Date() } });
        await this.risk.signal(tx, { organizationId: integ.organizationId, detector: 'invalid_postback', subjectType: 'postback', subjectId: pb.id, score: 30, evidence: { reason, integrationId: integ.id } });
      });
      throw Errors.custom(code, status, reason);
    };

    if (config.ipAllowlist?.length && (!sourceIp || !config.ipAllowlist.includes(sourceIp))) await reject('Source IP is not on the allowlist', null, 'POSTBACK_FORBIDDEN', 403);
    const secretRow = integ.credentials.find((c) => c.key === 'postback_secret');
    let signatureValid: boolean | null = null;
    if (secretRow) {
      signatureValid = !!p.signature && safeEqual(hmacHex(decrypt(secretRow.valueEnc), canonicalPostback(p)), p.signature.toLowerCase());
      if (!signatureValid) await reject('Missing or invalid signature', false, 'POSTBACK_SIGNATURE_INVALID', 403);
    }
    const clickId = p.click_id ?? p.clickid ?? null;
    const txid = p.txid ?? p.transaction_id ?? null;
    if (!clickId && !txid) await reject('click_id or txid is required', signatureValid, 'POSTBACK_INVALID', 400);
    const event = (p.event ?? p.goal ?? config.defaultEvent ?? 'conversion').slice(0, 60);
    const status = STATUS_MAP[(p.status ?? 'pending').toLowerCase()];
    if (!status) await reject(`Unknown status "${p.status}"`, signatureValid, 'POSTBACK_INVALID', 400);
    const idem = sha256([integ.id, txid ?? `click:${clickId}`, event, status].join('|'));

    let id = newId('postback');
    try {
      await this.prisma.postback.create({ data: { id, organizationId: integ.organizationId, integrationId: integ.id, externalId: txid, idempotencyKey: idem, rawQuery: stored, sourceIp: sourceIp ?? null, signatureValid } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const first = await this.prisma.postback.findFirst({ where: { organizationId: integ.organizationId, idempotencyKey: idem } });
        return { id: first?.id ?? null, status: 'duplicate' as const };
      }
      throw e;
    }
    try {
      await this.queues.add(QUEUE.postbacks, 'postback', { postbackId: id }, { jobId: id, attempts: 6, backoff: { type: 'exponential', delay: 3000 } });
    } catch (e) {
      this.log.warn(`postback queue unavailable, processing inline: ${(e as Error).message}`);
      await this.process(id, true).catch(() => undefined);
    }
    return { id, status: 'accepted' as const };
  }

  /** Worker entry point. `final` = last retry: an unknown click is then treated as unattributed. */
  async process(postbackId: string, final: boolean) {
    const pb = await this.prisma.postback.findUnique({ where: { id: postbackId } });
    if (!pb || pb.status !== 'RECEIVED') return;
    const integ = pb.integrationId ? await this.prisma.integration.findUnique({ where: { id: pb.integrationId }, include: { network: true } }) : null;
    const p = pb.rawQuery as Params;
    const clickId = p.click_id ?? p.clickid ?? null;
    const txid = p.txid ?? p.transaction_id ?? null;
    const config = (integ?.config ?? {}) as { defaultEvent?: string; attributionWindowHours?: number };
    const event = (p.event ?? p.goal ?? config.defaultEvent ?? 'conversion').slice(0, 60);
    const status = STATUS_MAP[(p.status ?? 'pending').toLowerCase()]!;
    const networkId = integ?.network?.id ?? null;
    const started = Date.now();
    const done = async (s: 'PROCESSED' | 'DUPLICATE' | 'FAILED', conversionId: string | null, msg?: string) => {
      await this.prisma.postback.update({ where: { id: pb.id }, data: { status: s, conversionId, errorMessage: msg ?? null, processedAt: new Date() } });
      if (integ) {
        await this.prisma.integration.update({ where: { id: integ.id }, data: s === 'FAILED' ? { lastErrorAt: new Date(), lastError: msg ?? null } : { lastSuccessAt: new Date(), status: integ.status === 'NOT_CONFIGURED' || integ.status === 'FAILED' || integ.status === 'DEGRADED' ? 'CONNECTED' : integ.status } });
        await this.prisma.integrationLog.create({ data: { id: newId('integrationLog'), integrationId: integ.id, level: s === 'FAILED' ? 'error' : 'info', operation: 'postback', message: `${s.toLowerCase()}${msg ? `: ${msg}` : ''}`, durationMs: Date.now() - started, details: { postbackId: pb.id, conversionId } } });
      }
    };

    try {
      const existing = txid
        ? await this.prisma.conversion.findFirst({ where: { organizationId: pb.organizationId, networkId, externalId: txid, eventType: event } })
        : clickId ? await this.prisma.conversion.findFirst({ where: { organizationId: pb.organizationId, clickId, eventType: event } }) : null;
      if (existing) {
        if (status === 'PENDING' || existing.status === status) {
          if (!txid) await this.prisma.$transaction((tx) => this.risk.signal(tx, { organizationId: pb.organizationId, detector: 'duplicate_conversion', subjectType: 'conversion', subjectId: existing.id, score: 20, evidence: { postbackId: pb.id, clickId } }));
          return done('DUPLICATE', existing.id);
        }
        const r = await this.conversions.transition(existing.id, status, null, 'postback', `Network status ${p.status}`);
        return done(r.changed ? 'PROCESSED' : 'DUPLICATE', existing.id);
      }
      if (clickId && !final && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(clickId)) {
        const age = Date.now() - decodeTime(clickId);
        if (age >= 0 && age < 10 * 60_000 && !(await this.prisma.click.findUnique({ where: { id: clickId }, select: { id: true } }))) throw new ClickNotYetIngested(clickId);
      }
      const currency = p.currency?.toUpperCase().slice(0, 3) ?? null;
      const money = (v: string | undefined, cur: string | null) => { if (!v || !cur) return null; try { return parseDecimal(v, cur); } catch { return null; } };
      const offerCurrency = clickId ? (await this.prisma.click.findFirst({ where: { id: clickId, organizationId: pb.organizationId }, select: { offerId: true } }).then((c) => (c ? this.prisma.offer.findUnique({ where: { id: c.offerId }, select: { currency: true } }) : null)))?.currency ?? null : null;
      const cur = currency ?? offerCurrency;
      const conv = await this.conversions.create({
        organizationId: pb.organizationId, clickId, offerId: p.offer_id ?? null, networkId, externalId: txid, eventType: event, source: 'POSTBACK',
        requestedStatus: status === 'REVERSED' ? 'REJECTED' : status, valueMinor: money(p.amount ?? p.sale_amount, cur), revenueMinor: money(p.payout ?? p.revenue, cur), currency,
        occurredAt: new Date(), windowHours: config.attributionWindowHours ?? DEFAULT_ATTRIBUTION_WINDOW_HOURS, postbackId: pb.id,
      });
      return done('PROCESSED', conv.id);
    } catch (e) {
      if (e instanceof ClickNotYetIngested) throw e;
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return done('DUPLICATE', null, 'Conversion already recorded');
      const msg = e instanceof AppError ? e.message : 'Processing failed';
      if (!(e instanceof AppError)) this.log.error(`postback ${pb.id} failed: ${(e as Error).stack}`);
      await done('FAILED', null, msg);
      if (!(e instanceof AppError)) throw e;
    }
  }
}
