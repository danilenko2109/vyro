import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

export interface AppNotification { id: string; category: string; type: string; priority: number; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }

/** Unread badge count. Polls every 30 s while the tab is visible (TanStack pauses intervals in background tabs). */
export function useUnreadCount() {
  return useQuery({ queryKey: ['notifications', 'unread'], queryFn: () => api<{ count: number }>('/notifications/unread-count'), refetchInterval: 30_000, select: (d) => d.count });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') => api(id === 'all' ? '/notifications/read-all' : `/notifications/${id}/read`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

/** In-app links only: Work Panel links are followed only from the Work Panel's own routes. */
export const appLink = (n: Pick<AppNotification, 'link'>) => (n.link && n.link.startsWith('/') && !n.link.startsWith('//') ? n.link : null);
