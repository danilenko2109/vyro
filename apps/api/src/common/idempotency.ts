import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata, UseInterceptors, applyDecorators } from '@nestjs/common';
import type { Request, Response } from 'express';
import { from, map, mergeMap, of, catchError, throwError, type Observable } from 'rxjs';
import { PrismaService } from './prisma.service.js';
import { Errors, AppError } from './errors.js';
import { sha256 } from './crypto.js';
import { ctx } from './request-context.js';

const TTL_MS = 24 * 3600 * 1000;

/**
 * Requires an `Idempotency-Key` header. The first request with a key stores its response; a retry
 * with the same key and body replays it; the same key with a different body is rejected (409).
 * Concurrent duplicates are blocked by the primary key on (scope, key).
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(c: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = c.switchToHttp().getRequest<Request>();
    const res = c.switchToHttp().getResponse<Response>();
    const key = req.header('idempotency-key');
    if (!key || !/^[\w-]{8,128}$/.test(key)) {
      throw Errors.custom('IDEMPOTENCY_KEY_REQUIRED', 400, 'Idempotency-Key header (8–128 chars) is required');
    }
    const actor = ctx()?.actor;
    const scope = `${actor?.userId ?? 'anon'}:${req.method}:${req.route?.path ?? req.path}`;
    const requestHash = sha256(JSON.stringify(req.body ?? {}) + '|' + JSON.stringify(req.params ?? {}));

    return from(this.claim(scope, key, requestHash)).pipe(
      mergeMap((replay) => {
        if (replay) {
          res.status(replay.code);
          res.setHeader('Idempotent-Replay', 'true');
          return of(replay.body);
        }
        return next.handle().pipe(
          mergeMap((body) =>
            from(
              this.prisma.idempotencyKey.update({
                where: { scope_key: { scope, key } },
                data: { responseCode: res.statusCode, responseBody: JSON.parse(JSON.stringify({ data: body ?? null })) as object, lockedUntil: null },
              }),
            ).pipe(map(() => body)),
          ),
          catchError((err) => {
            // Failed attempts release the key so the client can retry with the same key.
            return from(this.prisma.idempotencyKey.delete({ where: { scope_key: { scope, key } } }).catch(() => undefined)).pipe(mergeMap(() => throwError(() => err)));
          }),
        );
      }),
    );
  }

  private async claim(scope: string, key: string, requestHash: string): Promise<{ code: number; body: unknown } | null> {
    await this.prisma.idempotencyKey.deleteMany({ where: { scope, key, expiresAt: { lt: new Date() } } });
    try {
      await this.prisma.idempotencyKey.create({
        data: { scope, key, requestHash, lockedUntil: new Date(Date.now() + 60_000), expiresAt: new Date(Date.now() + TTL_MS) },
      });
      return null;
    } catch (e) {
      const existing = await this.prisma.idempotencyKey.findUnique({ where: { scope_key: { scope, key } } });
      if (!existing) throw e;
      if (existing.requestHash !== requestHash) {
        throw Errors.custom('IDEMPOTENCY_KEY_REUSED', 409, 'This Idempotency-Key was used with a different request');
      }
      if (existing.responseCode == null) {
        throw Errors.custom('REQUEST_IN_PROGRESS', 409, 'A request with this Idempotency-Key is still being processed');
      }
      // Stored body is already enveloped; unwrap so the envelope interceptor re-wraps consistently.
      return { code: existing.responseCode, body: (existing.responseBody as { data: unknown }).data };
    }
  }
}

export const IDEMPOTENT = 'idempotent';
export const Idempotent = () => applyDecorators(SetMetadata(IDEMPOTENT, true), UseInterceptors(IdempotencyInterceptor));
export { AppError };
