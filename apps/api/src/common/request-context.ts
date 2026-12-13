import { AsyncLocalStorage } from 'node:async_hooks';
import type { Actor } from '../modules/rbac/actor.js';

export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
  channel: 'web' | 'telegram' | 'system' | 'api';
  actor?: Actor;
}

export const requestContext = new AsyncLocalStorage<RequestContext>();
export const ctx = (): RequestContext | undefined => requestContext.getStore();

/** Run code (jobs, bot handlers) with a context, so audit and logs carry the actor. */
export const runWithContext = <T>(c: RequestContext, fn: () => T): T => requestContext.run(c, fn);
