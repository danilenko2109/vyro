import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Button, DataTable, Dialog, FilterBar, KeyValue, NativeSelect, PageHeader, Skeleton, StatusBadge, type Column } from '@/components/ui';
import { api, apiPage } from '@/lib/api';
import { formatDateTime, formatMoney } from '@/lib/format';

interface Conversion { id: string; status: string; eventType: string; payoutMinor: string; currency: string; occurredAt: string; campaignId: string | null; clickId: string | null; statusReason: string | null; externalId: string | null }
interface ConversionDetail extends Conversion { attribution: { model: string; windowHours: number; clickAt: string | null; explanation: string } | null; events: Array<{ id: string; fromStatus: string | null; toStatus: string; source: string; reason: string | null; createdAt: string }> }

export default function ConversionsPage() {
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['conversions', { status }],
    queryFn: ({ pageParam }) => apiPage<Conversion>('/conversions', { query: { status, limit: 50, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.meta.nextCursor ?? undefined,
  });
  const columns: Column<Conversion>[] = [
    { id: 'date', header: 'Time', cell: (c) => <span className="text-fg-muted">{formatDateTime(c.occurredAt)}</span> },
    { id: 'event', header: 'Event', cell: (c) => c.eventType },
    { id: 'payout', header: 'Payout', numeric: true, align: 'right', cell: (c) => formatMoney(c.payoutMinor, c.currency) },
    { id: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
    { id: 'click', header: 'Click ID', hideBelow: 'lg', cell: (c) => <code className="text-xs text-fg-muted">{c.clickId ?? '—'}</code> },
  ];
  return (
    <>
      <PageHeader title="Conversions" description="Conversions reported by advertisers for your traffic. Pending ones become earnings once approved." />
      <FilterBar active={!!status} onClear={() => setStatus('')}>
        <NativeSelect aria-label="Status" className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="REVERSED">Reversed</option>
        </NativeSelect>
      </FilterBar>
      <div className="mt-4">
        <DataTable columns={columns} rows={list.data?.pages.flatMap((p) => p.data)} rowKey={(c) => c.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} onRowOpen={(c) => setOpen(c.id)}
          empty={<div className="py-10 text-center text-sm text-fg-muted">No conversions yet. They appear here when advertisers report them.</div>} />
        {list.hasNextPage && <div className="mt-3 flex justify-center"><Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button></div>}
      </div>
      {open && <ConversionDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ConversionDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['conversion', id], queryFn: () => api<ConversionDetail>(`/conversions/${id}`) });
  const c = q.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Conversion" size="lg">
      {!c ? <Skeleton className="h-32" /> : (
        <div className="flex flex-col gap-5">
          <KeyValue items={[['Status', <StatusBadge key="s" status={c.status} />], ['Event', c.eventType], ['Payout', formatMoney(c.payoutMinor, c.currency)], ['Occurred', formatDateTime(c.occurredAt)], ['Reason', c.statusReason], ['Network reference', c.externalId], ['Click ID', c.clickId], ['Attribution', c.attribution ? `${c.attribution.model.replace('_', ' ').toLowerCase()}: ${c.attribution.explanation}` : null]]} />
          <div>
            <h3 className="mb-2 text-sm font-medium">History</h3>
            <ol className="flex flex-col gap-2 text-sm">
              {c.events.map((e) => <li key={e.id} className="text-fg-muted"><span className="text-fg">{e.toStatus.toLowerCase()}</span> · {e.source} · {formatDateTime(e.createdAt)}{e.reason ? ` · ${e.reason}` : ''}</li>)}
            </ol>
          </div>
        </div>
      )}
    </Dialog>
  );
}
