import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Bordered surface for grouping related content. Flat by design: no shadow, small radius. */
export function Panel({ title, actions, children, className, bodyClassName, description }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string;
}) {
  return (
    <section className={cn('rounded-lg border border-border bg-surface', className)}>
      {(title || actions) && (
        <header className="flex min-h-11 items-center justify-between gap-3 border-b border-border px-4 py-2">
          <div className="min-w-0">
            {title && <h2 className="truncate text-sm font-medium text-fg">{title}</h2>}
            {description && <p className="truncate text-xs text-fg-subtle">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn(bodyClassName ?? 'p-4')}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions, breadcrumbs }: { title: string; description?: ReactNode; actions?: ReactNode; breadcrumbs?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {breadcrumbs && <div className="mb-1 text-xs text-fg-subtle">{breadcrumbs}</div>}
        <h1 className="text-lg font-semibold tracking-tight text-fg">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/**
 * A row of key figures in one strip (not one card per metric).
 * Values are pre-formatted strings so money never passes through floats here.
 */
export function StatStrip({ items, loading }: { items: Array<{ label: string; value: ReactNode; delta?: { value: string; positive: boolean } | null; hint?: string }>; loading?: boolean }) {
  return (
    <dl className="grid grid-cols-2 divide-border overflow-hidden rounded-lg border border-border bg-surface sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none lg:divide-x">
      {items.map((it) => (
        <div key={it.label} className="border-b border-border px-4 py-3 lg:border-b-0" title={it.hint}>
          <dt className="truncate text-xs text-fg-muted">{it.label}</dt>
          <dd className="mt-1 flex items-baseline gap-2">
            {loading ? (
              <span className="h-6 w-20 animate-pulse rounded-sm bg-elevated" aria-hidden />
            ) : (
              <span className="tabular text-lg font-semibold tracking-tight text-fg">{it.value}</span>
            )}
            {!loading && it.delta && (
              <span className={cn('tabular text-xs', it.delta.positive ? 'text-success' : 'text-danger')}>{it.delta.value}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Money({ value, className }: { value: string; className?: string }) {
  const negative = value.startsWith('−') || value.startsWith('-');
  return <span className={cn('tabular', negative && 'text-danger', className)}>{value}</span>;
}

export function KeyValue({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-[minmax(120px,max-content)_1fr] gap-x-6 gap-y-2 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-fg-muted">{k}</dt>
          <dd className="min-w-0 break-words text-fg">{v ?? <span className="text-fg-subtle">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}
