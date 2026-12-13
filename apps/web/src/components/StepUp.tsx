import { useRef, useState } from 'react';
import { Button, Dialog, Field, Input, InlineAlert } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

/**
 * Wraps a sensitive request: if the server answers STEP_UP_REQUIRED, asks for the password (or the
 * 2FA code) and retries once. The server decides when re-authentication is needed.
 */
export function useStepUp() {
  const mfa = useAuth((s) => s.me?.mfaEnabled);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ run: () => Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void } | null>(null);

  async function run<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e) {
      if (!(e instanceof ApiError && e.code === 'STEP_UP_REQUIRED')) throw e;
      return new Promise<T>((resolve, reject) => { pending.current = { run: fn, resolve: resolve as (v: unknown) => void, reject }; setValue(''); setError(null); setOpen(true); });
    }
  }

  async function confirm() {
    setBusy(true); setError(null);
    try {
      await api('/auth/step-up', { method: 'POST', body: mfa ? { code: value } : { password: value } });
      setOpen(false);
      const p = pending.current!;
      p.run().then(p.resolve, p.reject);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Verification failed'); } finally { setBusy(false); }
  }

  const dialog = (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { setOpen(false); pending.current?.reject(new ApiError(403, 'STEP_UP_CANCELLED', 'Cancelled')); } }} size="sm"
      title="Confirm it's you" description="For your security, confirm your identity to continue."
      footer={<><Button variant="ghost" onClick={() => { setOpen(false); pending.current?.reject(new ApiError(403, 'STEP_UP_CANCELLED', 'Cancelled')); }}>Cancel</Button><Button loading={busy} onClick={confirm} disabled={!value}>Confirm</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void confirm(); }} className="flex flex-col gap-3">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {mfa
          ? <Field label="Authentication code"><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} /></Field>
          : <Field label="Password"><Input type="password" autoComplete="current-password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} /></Field>}
      </form>
    </Dialog>
  );
  return { run, dialog };
}
