import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useSearchParams } from 'react-router';
import { Button, Field, Input, InlineAlert, Skeleton } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { AuthLayout } from './AuthLayout';

export function VerifyEmailPage() {
  const token = useSearchParams()[0].get('token');
  const [state, setState] = useState<'pending' | 'ok' | 'error'>('pending');
  const [msg, setMsg] = useState('');
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    if (!token) { setState('error'); setMsg('The link is incomplete.'); return; }
    api('/auth/verify-email', { method: 'POST', body: { token } }).then(() => setState('ok')).catch((e) => { setState('error'); setMsg(e instanceof ApiError ? e.message : 'Verification failed'); });
  }, [token]);
  return (
    <AuthLayout title="Email confirmation">
      {state === 'pending' && <Skeleton className="h-10" />}
      {state === 'ok' && <div className="flex flex-col gap-4"><InlineAlert tone="success">Your email is confirmed.</InlineAlert><Button asChild><Link to="/login">Sign in</Link></Button></div>}
      {state === 'error' && <div className="flex flex-col gap-4"><InlineAlert tone="danger" title="This link cannot be used">{msg} Sign in to request a new link.</InlineAlert><Button asChild variant="secondary"><Link to="/login">Sign in</Link></Button></div>}
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [done, setDone] = useState(false);
  const form = useForm({ resolver: zodResolver(z.object({ email: z.string().trim().email('Enter a valid email') })), defaultValues: { email: '' } });
  const onSubmit = form.handleSubmit(async (v) => { await api('/auth/password/forgot', { method: 'POST', body: v }).catch(() => undefined); setDone(true); });
  return (
    <AuthLayout title="Reset your password" footer={<Link className="text-accent hover:underline" to="/login">Back to sign in</Link>}>
      {done ? (
        <InlineAlert tone="info">If an account exists for that email, a reset link is on its way. It expires in 1 hour.</InlineAlert>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <Field label="Email" error={form.formState.errors.email?.message}><Input type="email" autoComplete="email" autoFocus {...form.register('email')} /></Field>
          <Button type="submit" loading={form.formState.isSubmitting}>Send reset link</Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const token = useSearchParams()[0].get('token') ?? '';
  const [state, setState] = useState<'form' | 'ok'>('form');
  const [error, setError] = useState<string | null>(null);
  const form = useForm({
    resolver: zodResolver(z.object({ password: z.string().min(12, 'Use at least 12 characters').max(128), confirm: z.string() }).refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] })),
    defaultValues: { password: '', confirm: '' },
  });
  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try { await api('/auth/password/reset', { method: 'POST', body: { token, password: v.password } }); setState('ok'); } catch (e) { setError(e instanceof ApiError ? e.message : 'Reset failed'); }
  });
  return (
    <AuthLayout title="Choose a new password">
      {state === 'ok' ? (
        <div className="flex flex-col gap-4"><InlineAlert tone="success">Password changed. You were signed out on all devices.</InlineAlert><Button asChild><Link to="/login">Sign in</Link></Button></div>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Field label="New password" hint="At least 12 characters" error={form.formState.errors.password?.message}><Input type="password" autoComplete="new-password" autoFocus {...form.register('password')} /></Field>
          <Field label="Repeat password" error={form.formState.errors.confirm?.message}><Input type="password" autoComplete="new-password" {...form.register('confirm')} /></Field>
          <Button type="submit" loading={form.formState.isSubmitting}>Change password</Button>
        </form>
      )}
    </AuthLayout>
  );
}
