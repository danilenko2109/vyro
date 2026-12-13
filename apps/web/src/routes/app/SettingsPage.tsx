import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import QRCode from 'qrcode';
import { Badge, Button, Dialog, ErrorState, Field, InlineAlert, Input, NativeSelect, PageHeader, Panel, Skeleton, toast, toastError } from '@/components/ui';
import { useStepUp } from '@/components/StepUp';
import { api, ApiError, fieldErrors } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';

interface SessionRow { id: string; userAgent: string | null; ipAddress: string | null; createdAt: string; lastUsedAt: string; current: boolean }

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid max-w-3xl grid-cols-1 gap-5">
        <Profile />
        <Password />
        <TwoFactor />
        <Sessions />
        <NotificationPrefs />
      </div>
    </>
  );
}

function Profile() {
  const { me, reloadMe } = useAuth();
  const zones = useMemo(() => ['UTC', ...Intl.supportedValuesOf('timeZone')], []);
  const [name, setName] = useState(me!.displayName);
  const [tz, setTz] = useState(me!.timezone);
  const save = useMutation({ mutationFn: () => api('/me', { method: 'PATCH', body: { displayName: name.trim(), timezone: tz } }), onSuccess: async () => { await reloadMe(); toast.success('Profile saved'); }, onError: (e) => toastError(e) });
  return (
    <Panel title="Profile">
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
        <Field label="Email" hint={me!.emailVerified ? 'Confirmed' : 'Not confirmed yet'}><Input value={me!.email} readOnly /></Field>
        <Field label="Time zone" hint="Used for dates in reports and notifications"><NativeSelect value={tz} onChange={(e) => setTz(e.target.value)}>{zones.map((z) => <option key={z}>{z}</option>)}</NativeSelect></Field>
        <div className="sm:col-span-2"><Button type="submit" loading={save.isPending}>Save profile</Button></div>
      </form>
    </Panel>
  );
}

const pwSchema = z.object({ currentPassword: z.string().min(1, 'Enter your current password'), newPassword: z.string().min(12, 'Use at least 12 characters').max(128), confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

function Password() {
  const form = useForm({ resolver: zodResolver(pwSchema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });
  const onSubmit = form.handleSubmit(async ({ confirm: _c, ...v }) => {
    try { await api('/auth/password/change', { method: 'POST', body: v }); form.reset(); toast.success('Password changed. Other sessions were signed out.'); } catch (e) {
      const fe = fieldErrors(e);
      if (Object.keys(fe).length) for (const [k, m] of Object.entries(fe)) form.setError(k as 'newPassword', { message: m });
      else form.setError('currentPassword', { message: e instanceof ApiError ? e.message : 'Change failed' });
    }
  });
  return (
    <Panel title="Password">
      <form onSubmit={onSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
        <Field label="Current password" error={form.formState.errors.currentPassword?.message} className="sm:col-span-2"><Input type="password" autoComplete="current-password" {...form.register('currentPassword')} /></Field>
        <Field label="New password" error={form.formState.errors.newPassword?.message}><Input type="password" autoComplete="new-password" {...form.register('newPassword')} /></Field>
        <Field label="Repeat new password" error={form.formState.errors.confirm?.message}><Input type="password" autoComplete="new-password" {...form.register('confirm')} /></Field>
        <div className="sm:col-span-2"><Button type="submit" loading={form.formState.isSubmitting}>Change password</Button></div>
      </form>
    </Panel>
  );
}

function TwoFactor() {
  const { me, reloadMe } = useAuth();
  const stepUp = useStepUp();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [disableOpen, setDisableOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (setup) void QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 192 }).then(setQr); else setQr(null); }, [setup]);
  const begin = useMutation({ mutationFn: () => stepUp.run(() => api<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST' })), onSuccess: setSetup, onError: (e) => { if (!(e instanceof ApiError && e.code === 'STEP_UP_CANCELLED')) toastError(e); } });
  const enable = useMutation({
    mutationFn: () => api('/auth/mfa/enable', { method: 'POST', body: { code } }),
    onSuccess: async () => { setSetup(null); setCode(''); await reloadMe(); toast.success('Two-factor authentication is on'); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Verification failed'),
  });
  const disable = useMutation({
    mutationFn: () => api('/auth/mfa/disable', { method: 'POST', body: { code } }),
    onSuccess: async () => { setDisableOpen(false); setCode(''); await reloadMe(); toast.success('Two-factor authentication is off'); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Verification failed'),
  });
  return (
    <Panel title="Two-factor authentication" description="Protects sign-in and sensitive actions such as withdrawals with a code from an authenticator app."
      actions={me!.mfaEnabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}>
      {me!.mfaEnabled ? (
        <Button variant="secondary" onClick={() => { setError(null); setCode(''); setDisableOpen(true); }}>Turn off</Button>
      ) : setup ? (
        <form onSubmit={(e) => { e.preventDefault(); setError(null); enable.mutate(); }} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start gap-5">
            {qr ? <img src={qr} alt="QR code for your authenticator app" className="size-48 rounded-md bg-white p-1" /> : <Skeleton className="size-48" />}
            <div className="min-w-0 flex-1 text-sm text-fg-muted">
              <p>Scan the code with an authenticator app, or enter this key manually:</p>
              <code className="mt-2 block break-all rounded-sm bg-elevated px-2 py-1 text-fg">{setup.secret}</code>
            </div>
          </div>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Field label="6-digit code" className="max-w-48"><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
          <div className="flex gap-2"><Button type="submit" loading={enable.isPending} disabled={code.length !== 6}>Turn on</Button><Button type="button" variant="ghost" onClick={() => setSetup(null)}>Cancel</Button></div>
        </form>
      ) : (
        <Button onClick={() => begin.mutate()} loading={begin.isPending}>Set up</Button>
      )}
      <Dialog open={disableOpen} onOpenChange={setDisableOpen} size="sm" title="Turn off two-factor authentication?" description="Enter a current code from your authenticator app."
        footer={<><Button variant="ghost" onClick={() => setDisableOpen(false)}>Cancel</Button><Button variant="danger" loading={disable.isPending} disabled={code.length !== 6} onClick={() => { setError(null); disable.mutate(); }}>Turn off</Button></>}>
        {error && <div className="mb-3"><InlineAlert tone="danger">{error}</InlineAlert></div>}
        <Field label="6-digit code"><Input inputMode="numeric" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
      </Dialog>
      {stepUp.dialog}
    </Panel>
  );
}

function Sessions() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['sessions'], queryFn: () => api<SessionRow[]>('/auth/sessions') });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }), onError: (e) => toastError(e) });
  const revokeOthers = useMutation({ mutationFn: () => api('/auth/sessions', { method: 'DELETE' }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sessions'] }); toast.success('Signed out of other devices'); }, onError: (e) => toastError(e) });
  return (
    <Panel title="Active sessions" actions={(list.data?.length ?? 0) > 1 ? <Button size="sm" variant="secondary" loading={revokeOthers.isPending} onClick={() => revokeOthers.mutate()}>Sign out other devices</Button> : undefined}>
      {list.isLoading ? <Skeleton className="h-16" /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <ul className="divide-y divide-border">
          {list.data?.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate text-fg">{describeUa(s.userAgent)} {s.current && <Badge tone="accent">This device</Badge>}</p>
                <p className="text-xs text-fg-subtle">{s.ipAddress ?? 'Unknown IP'} · last active {formatDateTime(s.lastUsedAt)}</p>
              </div>
              {!s.current && <Button size="sm" variant="ghost" loading={revoke.isPending && revoke.variables === s.id} onClick={() => revoke.mutate(s.id)}>Sign out</Button>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function describeUa(ua: string | null) {
  if (!ua) return 'Unknown device';
  const browser = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'Browser';
  const os = /windows/i.test(ua) ? 'Windows' : /iphone|ipad/i.test(ua) ? 'iOS' : /android/i.test(ua) ? 'Android' : /mac os/i.test(ua) ? 'macOS' : /linux/i.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ` on ${os}` : ''}`;
}

interface Pref { type: string; label: string; category: string; channels: Array<{ channel: string; enabled: boolean; available: boolean }> }

function NotificationPrefs() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications', 'preferences'], queryFn: () => api<Pref[]>('/notifications/preferences') });
  // Optimistic: the switch flips at once (local state) and falls back to the server value if the save fails.
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const settle = (type: string) => setPending(({ [type]: _, ...rest }) => rest);
  const save = useMutation({
    mutationFn: (p: { type: string; enabled: boolean }) => api<Pref[]>('/notifications/preferences', { method: 'PUT', body: { preferences: [{ type: p.type, channel: 'IN_APP', enabled: p.enabled }] } }),
    onSuccess: (d, p) => { qc.setQueryData(['notifications', 'preferences'], d); settle(p.type); },
    onError: (e, p) => { settle(p.type); toastError(e); },
  });
  return (
    <Panel title="Notifications" description="Choose what appears in your notification bell. Telegram delivery becomes available once you link the VYRA bot.">
      {q.isLoading ? <Skeleton className="h-32" /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <ul className="flex flex-col divide-y divide-border">
          {q.data!.map((p) => {
            const inApp = p.channels.find((c) => c.channel === 'IN_APP');
            return (
              <li key={p.type} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                <label htmlFor={`pref-${p.type}`} className="text-sm">{p.label}</label>
                <input id={`pref-${p.type}`} type="checkbox" role="switch" className="size-4 accent-[var(--color-accent)]" checked={pending[p.type] ?? !!inApp?.enabled}
                  onChange={(e) => { const v = e.target.checked; setPending((x) => ({ ...x, [p.type]: v })); save.mutate({ type: p.type, enabled: v }); }} />
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
