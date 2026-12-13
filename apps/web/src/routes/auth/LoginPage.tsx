import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { Button, Field, Input, InlineAlert } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AuthLayout } from './AuthLayout';

const schema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Enter your password') });
const codeSchema = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') });

export default function LoginPage() {
  const { status, signedIn } = useAuth();
  const nav = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/app';
  const [challenge, setChallenge] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });
  const mfa = useForm({ resolver: zodResolver(codeSchema), defaultValues: { code: '' } });

  if (status === 'authenticated') return <Navigate to={from} replace />;

  const onLogin = form.handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api<{ mfaRequired: boolean; challengeToken?: string; accessToken?: string }>('/auth/login', { method: 'POST', body: v });
      if (r.mfaRequired) setChallenge(r.challengeToken!);
      else { await signedIn(r.accessToken!); nav(from, { replace: true }); }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Sign-in failed. Try again.');
    }
  });

  const onCode = mfa.handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api<{ accessToken: string }>('/auth/mfa/verify', { method: 'POST', body: { challengeToken: challenge, code: v.code } });
      await signedIn(r.accessToken);
      nav(from, { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Verification failed');
    }
  });

  if (challenge) {
    return (
      <AuthLayout title="Two-factor authentication" description="Enter the 6-digit code from your authenticator app.">
        <form onSubmit={onCode} className="flex flex-col gap-4" noValidate>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Field label="Authentication code" error={mfa.formState.errors.code?.message}>
            <Input inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} {...mfa.register('code')} />
          </Field>
          <Button type="submit" loading={mfa.formState.isSubmitting}>Verify</Button>
          <Button type="button" variant="ghost" onClick={() => { setChallenge(null); mfa.reset(); }}>Back</Button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Sign in" footer={<>New to VYRA? <Link className="text-accent hover:underline" to="/register">Create an account</Link></>}>
      <form onSubmit={onLogin} className="flex flex-col gap-4" noValidate>
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <Field label="Email" error={form.formState.errors.email?.message}>
          <Input type="email" autoComplete="email" autoFocus {...form.register('email')} />
        </Field>
        <Field label="Password" error={form.formState.errors.password?.message}>
          <Input type="password" autoComplete="current-password" {...form.register('password')} />
        </Field>
        <div className="-mt-2 text-right text-xs"><Link to="/forgot-password" className="text-fg-muted hover:text-fg">Forgot password?</Link></div>
        <Button type="submit" loading={form.formState.isSubmitting}>Sign in</Button>
      </form>
    </AuthLayout>
  );
}
