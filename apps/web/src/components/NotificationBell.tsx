import { Popover as P } from 'radix-ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { Bell } from 'lucide-react';
import { Button, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { appLink, useMarkRead, useUnreadCount, type AppNotification } from '@/lib/notifications';
import { cn } from '@/lib/cn';

export function NotificationBell() {
  const unread = useUnreadCount();
  const count = unread.data ?? 0;
  return (
    <P.Root>
      <P.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={count ? `Notifications, ${count} unread` : 'Notifications'} className="relative">
          <Bell className="size-4" />
          {count > 0 && <span aria-hidden className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-none text-accent-fg">{count > 99 ? '99+' : count}</span>}
        </Button>
      </P.Trigger>
      <P.Portal>
        <P.Content align="end" sideOffset={6} className="z-50 w-[min(360px,calc(100vw-24px))] rounded-md border border-border bg-elevated text-sm shadow-lg">
          <Recent />
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

function Recent() {
  const list = useQuery({ queryKey: ['notifications', 'recent'], queryFn: () => api<AppNotification[]>('/notifications', { query: { limit: 8 } }) });
  const mark = useMarkRead();
  const nav = useNavigate();
  const items = list.data ?? [];
  return (
    <>
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="font-medium">Notifications</span>
        {items.some((n) => !n.readAt) && <Button variant="link" size="sm" onClick={() => mark.mutate('all')}>Mark all read</Button>}
      </div>
      <div className="max-h-96 overflow-y-auto">
        {list.isLoading ? <div className="p-3"><Skeleton className="h-16" /></div>
          : list.error ? <p className="p-3 text-fg-muted">Couldn’t load notifications.</p>
          : !items.length ? <p className="px-3 py-8 text-center text-fg-muted">You’re all caught up.</p>
          : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <P.Close asChild>
                    <button type="button" onClick={() => { if (!n.readAt) mark.mutate(n.id); const to = appLink(n); if (to) nav(to); }}
                      className="flex w-full gap-2 border-b border-border/60 px-3 py-2.5 text-left last:border-0 hover:bg-hover focus-visible:bg-hover focus-visible:outline-none">
                      <span aria-hidden className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-accent')} />
                      <span className="min-w-0">
                        <span className={cn('block truncate', n.readAt ? 'text-fg-muted' : 'text-fg font-medium')}>{n.title}{!n.readAt && <span className="sr-only"> (unread)</span>}</span>
                        <span className="line-clamp-2 block text-xs text-fg-muted">{n.body}</span>
                        <span className="block text-2xs text-fg-subtle">{formatDateTime(n.createdAt)}</span>
                      </span>
                    </button>
                  </P.Close>
                </li>
              ))}
            </ul>
          )}
      </div>
      <div className="border-t border-border px-3 py-2 text-center">
        <P.Close asChild><Link to="/app/notifications" className="text-accent hover:underline">View all</Link></P.Close>
      </div>
    </>
  );
}
