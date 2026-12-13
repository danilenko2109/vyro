import {
  ArgumentsHost, CallHandler, Catch, ExceptionFilter, ExecutionContext, HttpException, Injectable, Logger,
  NestInterceptor, NestMiddleware, PipeTransform, createParamDecorator, Body, Query,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { map, type Observable } from 'rxjs';
import { ZodError, type ZodType } from 'zod';
import { ulid } from 'ulid';
import { AppError, Errors } from './errors.js';
import { ctx, requestContext } from './request-context.js';
import { Prisma } from '../generated/prisma/client.js';

/** Assigns/propagates X-Request-Id and opens the async request context. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const incoming = req.header('x-request-id');
    const requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : `req_${ulid().toLowerCase()}`;
    res.setHeader('X-Request-Id', requestId);
    requestContext.run({ requestId, ip: req.ip, userAgent: req.header('user-agent')?.slice(0, 300), channel: 'web' }, () => next());
  }
}

const ENVELOPE = Symbol('envelope');
export interface Page<T> { [ENVELOPE]: true; data: T[]; meta: { nextCursor: string | null; limit: number; total?: number } }
export const page = <T>(data: T[], nextCursor: string | null, limit: number, total?: number): Page<T> =>
  ({ [ENVELOPE]: true, data, meta: { nextCursor, limit, ...(total !== undefined ? { total } : {}) } });

/** Wraps handler results as `{ data }` (or `{ data, meta }` for pages). */
@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  intercept(_c: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      map((v) => {
        if (v && typeof v === 'object' && ENVELOPE in v) {
          const p = v as Page<unknown>;
          return { data: p.data, meta: p.meta };
        }
        return { data: v ?? null };
      }),
    );
  }
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('HTTP');
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId = ctx()?.requestId ?? (res.getHeader('X-Request-Id') as string | undefined);
    const err = toAppError(exception);
    if (err.status >= 500) this.log.error({ err: exception, requestId }, (exception as Error)?.message);
    if (err.code === 'RATE_LIMITED' && err.details?.retryAfterSec) res.setHeader('Retry-After', String(err.details.retryAfterSec));
    res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}), requestId },
    });
  }
}

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof ZodError) return Errors.validation({ issues: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code })) });
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === 'P2002') return Errors.conflict('A record with these values already exists', { target: e.meta?.target as string });
    if (e.code === 'P2025') return Errors.notFound();
  }
  if (e instanceof HttpException) {
    const status = e.getStatus();
    const code = status === 404 ? 'NOT_FOUND' : status === 401 ? 'UNAUTHENTICATED' : status === 403 ? 'FORBIDDEN' : status === 400 ? 'BAD_REQUEST' : 'HTTP_ERROR';
    return new AppError(code, status, e.message);
  }
  // Database invariant violations raised by triggers surface with a stable code prefix.
  const msg = (e as Error)?.message ?? '';
  const m = /(LEDGER_[A-Z_]+|IMMUTABLE_RECORD)/.exec(msg);
  if (m) return new AppError(m[1]!, 409, 'The operation violates a financial integrity rule');
  return new AppError('INTERNAL', 500, 'Unexpected server error');
}

class ZodPipe implements PipeTransform {
  constructor(private readonly schema: ZodType) {}
  transform(value: unknown) {
    return this.schema.parse(value ?? {});
  }
}
/** `@ZBody(schema)` validates and types the request body with Zod. Unknown keys are rejected by `.strict()` schemas. */
export const ZBody = (schema: ZodType) => Body(new ZodPipe(schema));
export const ZQuery = (schema: ZodType) => Query(new ZodPipe(schema));

export const ReqMeta = createParamDecorator((_d: unknown, c: ExecutionContext) => {
  const req = c.switchToHttp().getRequest<Request>();
  return { ip: req.ip, userAgent: req.header('user-agent') ?? undefined };
});

/** Cursor = opaque base64url of the last row id. */
export const encodeCursor = (id: string) => Buffer.from(id).toString('base64url');
export const decodeCursor = (c?: string) => (c ? Buffer.from(c, 'base64url').toString('utf8') : undefined);
