import { useNavigate, useSearchParams } from 'react-router';
import { Link } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Button, DataTable, FilterBar, NativeSelect, PageHeader, StatusBadge, type Column } from '@/components/ui';
import { apiPage } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import type { Campaign } from '@/lib/types';

const STATUS_GROUPS: Array<[string, string]> = [
  ['', 'All statuses'], ['DRAFT', 'Draft'], ['PENDING_REVIEW', 'In review'], ['APPROVED,SCHEDULED', 'Approved / scheduled'], ['ACTIVE', 'Active'], ['PAUSED', 'Paused'],
  ['REJECTED', 'Rejected'], ['COMPLETED,CANCELLED,ARCHIVED', 'Finished'],
];

export default function CampaignsPage() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const list = useInfiniteQuery({
    queryKey: ['campaigns', { status }],
    queryFn: ({ pageParam }) => apiPage<Campaign>('/campaigns', { query: { status, limit: 30, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.meta.nextCursor ?? undefined,
  });
  const columns: Column<Campaign>[] = [
    { id: 'name', header: 'Campaign', cell: (c) => <div className="min-w-0"><div className="truncate font-medium text-fg">{c.name}</div><div className="truncate text-xs text-fg-subtle">#{c.publicId} · {c.offer.name}</div></div> },
    { id: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
    { id: 'budget', header: 'Budget', numeric: true, align: 'right', cell: (c) => c.budget ? formatMoney(c.budget.totalBudgetMinor, c.budget.currency) : <span className="text-fg-subtle">—</span> },
    { id: 'spent', header: 'Spent', numeric: true, align: 'right', hideBelow: 'md', cell: (c) => c.budget ? formatMoney(c.budget.spentMinor, c.budget.currency) : <span className="text-fg-subtle">—</span> },
    { id: 'updated', header: 'Updated', hideBelow: 'lg', cell: (c) => <span className="text-fg-muted">{formatDate(c.updatedAt)}</span> },
  ];
  return (
    <>
      <PageHeader title="Campaigns" actions={<Button asChild><Link to="/app/offers">New campaign</Link></Button>} />
      <FilterBar active={!!status} onClear={() => setParams(new URLSearchParams(), { replace: true })}>
        <NativeSelect aria-label="Status" className="w-52" value={status} onChange={(e) => { const p = new URLSearchParams(params); if (e.target.value) p.set('status', e.target.value); else p.delete('status'); setParams(p, { replace: true }); }}>
          {STATUS_GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </NativeSelect>
      </FilterBar>
      <div className="mt-4">
        <DataTable columns={columns} rows={list.data?.pages.flatMap((p) => p.data)} rowKey={(c) => c.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()}
          onRowOpen={(c) => nav(`/app/campaigns/${c.id}`)} empty={<div className="py-10 text-center text-sm text-fg-muted">No campaigns here yet. Start from an offer in the catalog.</div>} />
        {list.hasNextPage && <div className="mt-3 flex justify-center"><Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button></div>}
      </div>
    </>
  );
}
