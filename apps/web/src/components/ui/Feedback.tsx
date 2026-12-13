import type { ReactNode } from 'react';
import { AlertTriangle, Inbox } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn('rounded-sm bg-[linear-gradient(90deg,var(--color-surface)_0%,var(--color-elevated)_50%,var(--color-surface)_100%)] bg-[length:200%_100%] animate-[shimmer_1.4s_ease-in-out_infinite]', className)}
    />
  );
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="mb-1 text-fg-subtle">{icon ?? <Inbox className="size-5" aria-hidden />}</div>
      <p className="text-sm font-medium text-fg">{title}</p>
      {description && <p className="max-w-sm text-sm text-fg-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', error, onRetry }: { title?: string; error?: unknown; onRetry?: () => void }) {
  const msg = error instanceof Error ? error.message : typeof error === 'string' ? error : undefined;
  const requestId = (error as { requestId?: string } | undefined)?.requestId;
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <AlertTriangle className="mb-1 size-5 text-danger" aria-hidden />
      <p className="text-sm font-medium text-fg">{title}</p>
      {msg && <p className="max-w-md text-sm text-fg-muted">{msg}</p>}
      {requestId && <p className="font-mono text-2xs text-fg-subtle">Request ID {requestId}</p>}
      {onRetry && <Button size="sm" className="mt-2" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function InlineAlert({ tone = 'warning', title, children }: { tone?: 'warning' | 'danger' | 'info' | 'success'; title?: string; children: ReactNode }) {
  const colors = { warning: 'border-warning/30 bg-warning/8 text-warning', danger: 'border-danger/30 bg-danger/8 text-danger', info: 'border-info/30 bg-info/8 text-info', success: 'border-success/30 bg-success/8 text-success' }[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('rounded-md border px-3 py-2.5 text-sm', colors)}>
      {title && <p className="font-medium">{title}</p>}
      <div className="text-fg-muted">{children}</div>
    </div>
  );
}
