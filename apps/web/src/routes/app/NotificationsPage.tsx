import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Bell } from 'lucide-react';
import { Button, EmptyState, ErrorState, FilterBar, NativeSelect, PageHeader, Panel, Skeleton } from '@/components/ui';
import { apiPage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { appLink, useMarkRead, type AppNotification } from '@/lib/notifications';
import { cn } from '@/lib/cn';

const CATEGORIES: Record<string, string> = { CAMPAIGN: 'Campaigns', FINANCE: 'Finance', CONVERSION: 'Conversions', SUPPORT: 'Support', ACCOUNT: 'Account', TEAM: 'Team', SYSTEM: 'System' };

export default function NotificationsPage() {
  const [unread, setUnread] = useState(false);
  const [category, setCategory] = useState('');
  const mark = useMarkRead();
  const nav = useNavigate();
  const list = useInfiniteQuery({
    queryKey: ['notifications', 'list', { unread, category }],
    queryFn: ({ pageParam }) => apiPage<AppNotification>('/notifications', { query: { unread: unread ? 'true' : undefined, category: category || undefined, limit: 30, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.meta.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <>
      <PageHeader title="Notifications" description="Everything VYRA told you about, newest first. Choose what you receive in Settings."
        actions={<Button variant="secondary" loading={mark.isPending && mark.variables === 'all'} onClick={() => mark.mutate('all')}>Mark all read</Button>} />
      <FilterBar active={unread || !!category} onClear={() => { setUnread(false); setCategory(''); }}>
        <NativeSelect aria-label="Show" className="w-36" value={unread ? 'unread' : 'all'} onChange={(e) => setUnread(e.target.value === 'unread')}>
          <option value="all">All</option><option value="unread">Unread only</option>
        </NativeSelect>
        <NativeSelect aria-label="Category" className="w-44" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </NativeSelect>
      </FilterBar>
      <div className="mt-4">
        {list.isLoading ? <Skeleton className="h-48" /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} />
          : !items.length ? <EmptyState icon={<Bell className="size-5" />} title={unread ? 'No unread notifications' : 'No notifications yet'} description="Campaign reviews, payments and support replies show up here." />
          : (
            <Panel bodyClassName="p-0">
              <ul>
                {items.map((n) => {
                  const to = appLink(n);
                  return (
                    <li key={n.id} className="flex items-start gap-3 border-b border-border/60 px-4 py-3 last:border-0">
                      <span aria-hidden className={cn('mt-2 size-1.5 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-accent')} />
                      <div className="min-w-0 flex-1">
                        <p className={cn('text-sm', n.readAt ? 'text-fg-muted' : 'font-medium text-fg')}>{n.title}{!n.readAt && <span className="sr-only"> (unread)</span>}</p>
                        <p className="text-sm text-fg-muted">{n.body}</p>
                        <p className="mt-0.5 text-xs text-fg-subtle">{CATEGORIES[n.category] ?? n.category} · {formatDateTime(n.createdAt)}</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        {to && <Button size="sm" variant="secondary" onClick={() => { if (!n.readAt) mark.mutate(n.id); nav(to); }}>Open</Button>}
                        {!n.readAt && <Button size="sm" variant="ghost" onClick={() => mark.mutate(n.id)}>Mark read</Button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}
        {list.hasNextPage && <div className="mt-3 flex justify-center"><Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button></div>}
      </div>
    </>
  );
}
