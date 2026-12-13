import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { Badge, Button, DataTable, FilterBar, NativeSelect, PageHeader, SearchInput, type Column } from '@/components/ui';
import { apiPage } from '@/lib/api';
import { useReference } from '@/lib/hooks';
import { ACCESS_LABEL, payoutLabel } from '@/lib/offers';
import type { Offer } from '@/lib/types';

const PAYOUT_MODELS = ['CPA', 'CPL', 'CPS', 'CPI', 'REVSHARE', 'HYBRID'];
const SORTS = [['-createdAt', 'Newest'], ['-payout', 'Highest payout'], ['payout', 'Lowest payout'], ['name', 'Name']] as const;

export default function OffersPage() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const ref = useReference();
  const [q, setQ] = useState(params.get('q') ?? '');
  const filters = { q: params.get('q') ?? undefined, country: params.get('country') ?? undefined, payoutModel: params.get('payoutModel') ?? undefined, device: params.get('device') ?? undefined, favorite: params.get('favorite') ?? undefined, sort: params.get('sort') ?? '-createdAt' };
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const list = useInfiniteQuery({
    queryKey: ['offers', filters],
    queryFn: ({ pageParam }) => apiPage<Offer>('/offers', { query: { ...filters, limit: 30, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.data);
  const total = list.data?.pages[0]?.meta.total;

  const columns: Column<Offer>[] = [
    { id: 'name', header: 'Offer', cell: (o) => (
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 truncate font-medium text-fg">{o.favorite && <Star className="size-3.5 fill-current text-warning" aria-label="Favorite" />}{o.name}</div>
        <div className="truncate text-xs text-fg-subtle">#{o.publicId}{o.category ? ` · ${o.category.name}` : ''}</div>
      </div>
    ) },
    { id: 'payout', header: 'Payout', cell: (o) => <span className="tabular">{payoutLabel(o)}</span> },
    { id: 'geos', header: 'GEO', hideBelow: 'md', cell: (o) => <span className="text-fg-muted">{o.geos.slice(0, 4).map((g) => g.countryCode).join(', ')}{o.geos.length > 4 ? ` +${o.geos.length - 4}` : ''}</span> },
    { id: 'devices', header: 'Devices', hideBelow: 'lg', cell: (o) => <span className="text-fg-muted capitalize">{o.devices.join(', ')}</span> },
    { id: 'access', header: 'Access', cell: (o) => <Badge tone={o.access === 'GRANTED' ? 'success' : o.access === 'PENDING' ? 'info' : o.access === 'REQUIRED' ? 'neutral' : 'danger'}>{ACCESS_LABEL[o.access]}</Badge> },
  ];

  return (
    <>
      <PageHeader title="Offers" description={total != null ? `${total} offers available to you` : 'Find an offer and create a campaign for it.'} />
      <FilterBar active={Object.entries(filters).some(([k, v]) => k !== 'sort' && v)} onClear={() => { setQ(''); setParams(new URLSearchParams(), { replace: true }); }}>
        <form onSubmit={(e) => { e.preventDefault(); set('q', q.trim()); }} className="w-full sm:w-64"><SearchInput value={q} onChange={setQ} placeholder="Search offers" /></form>
        <NativeSelect aria-label="Country" value={filters.country ?? ''} onChange={(e) => set('country', e.target.value)} className="w-40">
          <option value="">All countries</option>
          {ref.data?.countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Payout model" value={filters.payoutModel ?? ''} onChange={(e) => set('payoutModel', e.target.value)} className="w-36">
          <option value="">All models</option>{PAYOUT_MODELS.map((m) => <option key={m}>{m}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Device" value={filters.device ?? ''} onChange={(e) => set('device', e.target.value)} className="w-32">
          <option value="">All devices</option><option value="desktop">Desktop</option><option value="mobile">Mobile</option><option value="tablet">Tablet</option>
        </NativeSelect>
        <NativeSelect aria-label="Sort" value={filters.sort} onChange={(e) => set('sort', e.target.value)} className="w-40">
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </NativeSelect>
        <Button variant={filters.favorite ? 'secondary' : 'ghost'} size="sm" icon={<Star className="size-4" />} onClick={() => set('favorite', filters.favorite ? '' : 'true')} aria-pressed={!!filters.favorite}>Favorites</Button>
      </FilterBar>
      <div className="mt-4">
        <DataTable columns={columns} rows={rows} rowKey={(o) => o.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} onRowOpen={(o) => nav(`/app/offers/${o.id}`)}
          empty={<div className="py-10 text-center text-sm text-fg-muted">No offers match these filters.</div>} />
        {list.hasNextPage && <div className="mt-3 flex justify-center"><Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button></div>}
      </div>
    </>
  );
}
