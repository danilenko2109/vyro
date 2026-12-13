import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';
import { EmptyState, ErrorState, Skeleton } from './Feedback';

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Server-side sort key; column is sortable when set. */
  sortKey?: string;
  align?: 'left' | 'right' | 'center';
  width?: string;
  /** Hide on narrow viewports to avoid horizontal overflow of the page. */
  hideBelow?: 'sm' | 'md' | 'lg';
  numeric?: boolean;
}

export interface SortState {
  key: string;
  dir: 'asc' | 'desc';
}

interface Props<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: ReactNode;
  sort?: SortState;
  onSortChange?: (s: SortState) => void;
  onRowOpen?: (row: T) => void;
  selectable?: boolean;
  selected?: Set<string>;
  onSelectedChange?: (s: Set<string>) => void;
  pagination?: { hasPrev: boolean; hasNext: boolean; onPrev: () => void; onNext: () => void; label?: string };
  dense?: boolean;
  caption?: string;
}

const hide = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' };

/**
 * Operational table: server-driven sorting and pagination, row keyboard navigation
 * (↑/↓ to move, Enter to open), optional selection, loading/empty/error states.
 */
export function DataTable<T>({
  columns, rows, rowKey, loading, error, onRetry, empty, sort, onSortChange, onRowOpen,
  selectable, selected, onSelectedChange, pagination, dense, caption,
}: Props<T>) {
  const bodyRef = useRef<HTMLTableSectionElement>(null);

  const toggleSort = (key: string) => {
    if (!onSortChange) return;
    onSortChange(sort?.key === key ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' });
  };

  const onRowKey = (e: KeyboardEvent<HTMLTableRowElement>, row: T) => {
    const tr = e.currentTarget;
    if (e.key === 'ArrowDown') { (tr.nextElementSibling as HTMLElement | null)?.focus(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { (tr.previousElementSibling as HTMLElement | null)?.focus(); e.preventDefault(); }
    if (e.key === 'Enter' && onRowOpen) onRowOpen(row);
  };

  const allKeys = rows?.map(rowKey) ?? [];
  const allSelected = !!selected && allKeys.length > 0 && allKeys.every((k) => selected.has(k));
  const toggleAll = () => onSelectedChange?.(allSelected ? new Set() : new Set(allKeys));
  const toggleOne = (k: string) => {
    if (!selected || !onSelectedChange) return;
    const next = new Set(selected);
    if (next.has(k)) next.delete(k); else next.add(k);
    onSelectedChange(next);
  };

  const cellPad = dense ? 'px-3 py-1.5' : 'px-3 py-2.5';

  return (
    <div className="flex flex-col">
      <div className="overflow-x-auto scrollbar-thin">
        <table className="w-full border-collapse text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr className="border-b border-border">
              {selectable && (
                <th scope="col" className="w-9 px-3">
                  <input type="checkbox" aria-label="Select all rows" checked={allSelected} onChange={toggleAll} className="size-4 accent-[var(--color-accent)]" />
                </th>
              )}
              {columns.map((c) => {
                const active = !!c.sortKey && sort?.key === c.sortKey;
                return (
                  <th
                    key={c.id}
                    scope="col"
                    style={{ width: c.width }}
                    aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    className={cn(
                      'h-9 px-3 text-left text-xs font-medium whitespace-nowrap text-fg-subtle',
                      (c.align === 'right' || c.numeric) && 'text-right',
                      c.align === 'center' && 'text-center',
                      c.hideBelow && hide[c.hideBelow],
                    )}
                  >
                    {c.sortKey && onSortChange ? (
                      <button type="button" onClick={() => toggleSort(c.sortKey!)} className={cn('inline-flex items-center gap-1 hover:text-fg', active && 'text-fg')}>
                        {c.header}
                        {active && (sort!.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                      </button>
                    ) : c.header}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {loading && !rows
              ? Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i} className="border-b border-border last:border-0">
                    {selectable && <td className={cellPad} />}
                    {columns.map((c) => (
                      <td key={c.id} className={cn(cellPad, c.hideBelow && hide[c.hideBelow])}><Skeleton className="h-4 w-full max-w-32" /></td>
                    ))}
                  </tr>
                ))
              : rows?.map((row) => {
                  const k = rowKey(row);
                  return (
                    <tr
                      key={k}
                      tabIndex={onRowOpen ? 0 : undefined}
                      onKeyDown={(e) => onRowKey(e, row)}
                      onClick={(e) => {
                        if (!onRowOpen) return;
                        if ((e.target as HTMLElement).closest('button,a,input,[role=menuitem]')) return;
                        onRowOpen(row);
                      }}
                      aria-selected={selected?.has(k) || undefined}
                      className={cn(
                        'border-b border-border transition-colors last:border-0 focus:bg-hover focus:outline-none',
                        onRowOpen && 'cursor-pointer hover:bg-hover',
                        selected?.has(k) && 'bg-accent/6',
                      )}
                    >
                      {selectable && (
                        <td className="w-9 px-3">
                          <input type="checkbox" aria-label="Select row" checked={selected?.has(k) ?? false} onChange={() => toggleOne(k)} className="size-4 accent-[var(--color-accent)]" />
                        </td>
                      )}
                      {columns.map((c) => (
                        <td
                          key={c.id}
                          className={cn(
                            cellPad, 'text-fg',
                            (c.align === 'right' || c.numeric) && 'text-right',
                            c.numeric && 'tabular',
                            c.align === 'center' && 'text-center',
                            c.hideBelow && hide[c.hideBelow],
                          )}
                        >
                          {c.cell(row)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
          </tbody>
        </table>
        {error ? <ErrorState error={error} onRetry={onRetry} /> : null}
        {!error && !loading && rows && rows.length === 0 && (empty ?? <EmptyState title="Nothing here yet" />)}
      </div>
      {pagination && (pagination.hasPrev || pagination.hasNext) && (
        <div className="flex items-center justify-between border-t border-border px-3 py-2 text-xs text-fg-muted">
          <span>{pagination.label}</span>
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" disabled={!pagination.hasPrev} onClick={pagination.onPrev} icon={<ChevronLeft className="size-3.5" />}>Previous</Button>
            <Button size="sm" variant="ghost" disabled={!pagination.hasNext} onClick={pagination.onNext}>Next<ChevronRight className="size-3.5" /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
