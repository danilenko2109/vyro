import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link } from 'react-router';
import { Button, Checkbox, Field, Input, InlineAlert } from '@/components/ui';
import { api, ApiError, fieldErrors } from '@/lib/api';
import { AuthLayout } from './AuthLayout';

const schema = z.object({
  displayName: z.string().trim().min(2, 'At least 2 characters').max(80),
  email: z.string().trim().email('Enter a valid email'),
  password: z.string().min(12, 'Use at least 12 characters').max(128),
  terms: z.literal(true, { error: 'You must accept the terms' }),
});

export default function RegisterPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { displayName: '', email: '', password: '', terms: false as unknown as true } });
  const errs = form.formState.errors;

  const onSubmit = form.handleSubmit(async ({ terms: _t, ...v }) => {
    setError(null);
    try {
      await api('/auth/register', { method: 'POST', body: v });
      setSentTo(v.email);
    } catch (e) {
      const fe = fieldErrors(e);
      for (const [k, m] of Object.entries(fe)) form.setError(k as 'email', { message: m });
      if (!Object.keys(fe).length) setError(e instanceof ApiError ? e.message : 'Registration failed');
    }
  });

  if (sentTo) {
    return (
      <AuthLayout title="Check your email" description={<>We sent a confirmation link to <span className="text-fg">{sentTo}</span>. Open it to activate your account.</>}
        footer={<Link className="text-accent hover:underline" to="/login">Back to sign in</Link>}>
        <p className="text-sm text-fg-muted">The link expires in 48 hours. If nothing arrives, check spam or sign in and request a new link.</p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Create your account" footer={<>Already have an account? <Link className="text-accent hover:underline" to="/login">Sign in</Link></>}>
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <Field label="Name" error={errs.displayName?.message}><Input autoComplete="name" autoFocus {...form.register('displayName')} /></Field>
        <Field label="Email" error={errs.email?.message}><Input type="email" autoComplete="email" {...form.register('email')} /></Field>
        <Field label="Password" hint="At least 12 characters" error={errs.password?.message}><Input type="password" autoComplete="new-password" {...form.register('password')} /></Field>
        <div>
          <Checkbox label={<span>I accept the <Link to="/legal/terms" target="_blank" className="text-accent hover:underline">terms of service</Link> and <Link to="/legal/privacy" target="_blank" className="text-accent hover:underline">privacy policy</Link></span>} {...form.register('terms')} />
          {errs.terms && <p className="mt-1 text-xs text-danger" role="alert">{errs.terms.message}</p>}
        </div>
        <Button type="submit" loading={form.formState.isSubmitting}>Create account</Button>
      </form>
    </AuthLayout>
  );
}
