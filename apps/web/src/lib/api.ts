/**
 * HTTP client for the VYRA API. The access token lives only in memory; the refresh token is an
 * HttpOnly cookie the browser sends to /api/v1/auth/refresh. All authorization happens on the server.
 */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: Record<string, unknown>, public requestId?: string) {
    super(message);
  }
}

export interface Page<T> { data: T[]; meta: { nextCursor: string | null; limit: number; total?: number } }

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

export const session = {
  set(token: string | null) { accessToken = token; },
  get: () => accessToken,
  /** Called when the session cannot be renewed (UI returns to the sign-in page). */
  onExpired(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); },
};

export async function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const r = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'X-VYRA-CSRF': '1' } });
      if (!r.ok) { accessToken = null; return false; }
      accessToken = ((await r.json()) as { data: { accessToken: string } }).data.accessToken;
      return true;
    } catch { return false; } finally { setTimeout(() => { refreshing = null; }, 0); }
  })();
  return refreshing;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Adds an Idempotency-Key so a retried click cannot create the same thing twice. */
  idempotent?: boolean | string;
  ifMatch?: string | number;
  form?: FormData;
  signal?: AbortSignal;
}

async function raw(path: string, o: RequestOptions, retry = true): Promise<unknown> {
  const qs = o.query ? Object.entries(o.query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&') : '';
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  if (o.idempotent) headers['Idempotency-Key'] = typeof o.idempotent === 'string' ? o.idempotent : crypto.randomUUID();
  if (o.ifMatch !== undefined) headers['If-Match'] = String(o.ifMatch);
  const res = await fetch(`/api/v1${path}${qs ? `?${qs}` : ''}`, {
    method: o.method ?? 'GET', headers, credentials: 'include', signal: o.signal,
    body: o.form ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined),
  });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refreshSession()) return raw(path, o, false);
    listeners.forEach((l) => l());
  }
  const text = await res.text();
  const json = text ? (JSON.parse(text) as { data?: unknown; meta?: unknown; error?: { code: string; message: string; details?: Record<string, unknown>; requestId?: string } }) : {};
  if (!res.ok) {
    const e = json.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? `Request failed (${res.status})`, e?.details, e?.requestId ?? res.headers.get('x-request-id') ?? undefined);
  }
  return json;
}

export async function api<T>(path: string, o: RequestOptions = {}): Promise<T> {
  return ((await raw(path, o)) as { data: T }).data;
}

export async function apiPage<T>(path: string, o: RequestOptions = {}): Promise<Page<T>> {
  return (await raw(path, o)) as Page<T>;
}

/** Field errors from a VALIDATION_FAILED response, keyed by field path. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_FAILED') return {};
  const d = err.details ?? {};
  if (Array.isArray(d.issues)) return Object.fromEntries((d.issues as Array<{ path: string; message: string }>).map((i) => [i.path, i.message]));
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, String(v)]));
}

/** Authenticated binary download (e.g. creative previews), returned as an object URL. */
export async function apiBlobUrl(path: string): Promise<string> {
  const go = () => fetch(`/api/v1${path}`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}, credentials: 'include' });
  let res = await go();
  if (res.status === 401 && (await refreshSession())) res = await go();
  if (!res.ok) throw new ApiError(res.status, 'HTTP_ERROR', `Download failed (${res.status})`);
  return URL.createObjectURL(await res.blob());
}
