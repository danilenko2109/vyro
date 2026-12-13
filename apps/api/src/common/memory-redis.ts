/**
 * In-process stand-in for the few Redis commands VYRA uses (get/set EX NX/del/incr/expire NX/ttl/multi/ping).
 * Used when REDIS_URL is not set: single-process local installs. Not shared between processes, so it is
 * only correct when the API and worker run in one process (which local mode does).
 */
type Entry = { v: string; exp: number | null };

export class MemoryRedis {
  private store = new Map<string, Entry>();

  private live(k: string): Entry | undefined {
    const e = this.store.get(k);
    if (e && e.exp !== null && e.exp <= Date.now()) { this.store.delete(k); return undefined; }
    return e;
  }

  async ping() { return 'PONG'; }
  async get(k: string) { return this.live(k)?.v ?? null; }

  async set(k: string, v: string, ...args: Array<string | number>) {
    let exp: number | null = null;
    let nx = false;
    for (let i = 0; i < args.length; i++) {
      const a = String(args[i]).toUpperCase();
      if (a === 'EX') exp = Date.now() + Number(args[++i]) * 1000;
      else if (a === 'PX') exp = Date.now() + Number(args[++i]);
      else if (a === 'NX') nx = true;
    }
    if (nx && this.live(k)) return null;
    this.store.set(k, { v, exp });
    return 'OK';
  }

  async del(...keys: string[]) { let n = 0; for (const k of keys) if (this.store.delete(k)) n++; return n; }

  incrSync(k: string) { const e = this.live(k); const n = Number(e?.v ?? 0) + 1; this.store.set(k, { v: String(n), exp: e?.exp ?? null }); return n; }
  expireSync(k: string, sec: number, mode?: string) {
    const e = this.live(k);
    if (!e) return 0;
    if (mode === 'NX' && e.exp !== null) return 0;
    e.exp = Date.now() + sec * 1000; return 1;
  }
  ttlSync(k: string) { const e = this.live(k); if (!e) return -2; return e.exp === null ? -1 : Math.ceil((e.exp - Date.now()) / 1000); }

  multi() {
    const ops: Array<() => unknown> = [];
    const chain = {
      incr: (k: string) => { ops.push(() => this.incrSync(k)); return chain; },
      expire: (k: string, sec: number, mode?: string) => { ops.push(() => this.expireSync(k, sec, mode)); return chain; },
      ttl: (k: string) => { ops.push(() => this.ttlSync(k)); return chain; },
      exec: async () => ops.map((op) => [null, op()] as [null, unknown]),
    };
    return chain;
  }

  async flushdb() { this.store.clear(); return 'OK'; }
  async quit() { this.store.clear(); return 'OK'; }
  on() { return this; }
}
