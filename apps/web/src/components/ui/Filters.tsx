import { useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Input } from './Field';
import { Button } from './Button';

export type RangePreset = 'today' | 'yesterday' | '7d' | '30d' | '90d' | 'custom';
export interface DateRange { preset: RangePreset; from: string; to: string } // ISO dates (YYYY-MM-DD), inclusive

const PRESETS: Array<[RangePreset, string]> = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7D'], ['30d', '30D'], ['90d', '90D'], ['custom', 'Custom'],
];

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function rangeFromPreset(preset: Exclude<RangePreset, 'custom'>, now = new Date()): DateRange {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const minus = (n: number) => new Date(day.getTime() - n * 86_400_000);
  switch (preset) {
    case 'today': return { preset, from: iso(day), to: iso(day) };
    case 'yesterday': return { preset, from: iso(minus(1)), to: iso(minus(1)) };
    case '7d': return { preset, from: iso(minus(6)), to: iso(day) };
    case '30d': return { preset, from: iso(minus(29)), to: iso(day) };
    case '90d': return { preset, from: iso(minus(89)), to: iso(day) };
  }
}

/** Segmented date-range control used by dashboards and reports. */
export function DateRangeFilter({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }) {
  const [custom, setCustom] = useState({ from: value.from, to: value.to });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="radiogroup" aria-label="Date range" className="inline-flex h-8 rounded-md border border-border bg-surface p-0.5">
        {PRESETS.map(([p, label]) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={value.preset === p}
            onClick={() => (p === 'custom' ? onChange({ preset: 'custom', ...custom }) : onChange(rangeFromPreset(p)))}
            className={cn('rounded-sm px-2.5 text-xs text-fg-muted transition-colors hover:text-fg', value.preset === p && 'bg-elevated text-fg')}
          >
            {label}
          </button>
        ))}
      </div>
      {value.preset === 'custom' && (
        <div className="flex items-center gap-1.5">
          <Input type="date" aria-label="From" className="w-36" value={custom.from} max={custom.to}
            onChange={(e) => { const n = { ...custom, from: e.target.value }; setCustom(n); if (n.from && n.to) onChange({ preset: 'custom', ...n }); }} />
          <span className="text-fg-subtle">–</span>
          <Input type="date" aria-label="To" className="w-36" value={custom.to} min={custom.from}
            onChange={(e) => { const n = { ...custom, to: e.target.value }; setCustom(n); if (n.from && n.to) onChange({ preset: 'custom', ...n }); }} />
        </div>
      )}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search', className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cn('w-full sm:w-64', className)}>
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        leading={<Search className="size-3.5" />}
      />
    </div>
  );
}

/** Horizontal filter bar with an optional "clear" when any filter is active. */
export function FilterBar({ children, active, onClear }: { children: ReactNode; active?: boolean; onClear?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
      {children}
      {active && onClear && <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={onClear}>Clear</Button>}
    </div>
  );
}
