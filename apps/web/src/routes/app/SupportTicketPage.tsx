import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { Badge, Button, ErrorState, Field, InlineAlert, KeyValue, PageHeader, Panel, Skeleton, StatusBadge, Textarea, toast, toastError } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { PRIORITY_LABEL, TICKET_CATEGORIES, type TicketDetail } from '@/lib/support';
import { cn } from '@/lib/cn';

const RELATED_PATH: Record<string, (id: string) => string> = { campaign: (id) => `/app/campaigns/${id}`, offer: (id) => `/app/offers/${id}`, withdrawal: () => '/app/finance', deposit: () => '/app/finance', conversion: () => '/app/conversions' };

export default function SupportTicketPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['tickets', id], queryFn: () => api<TicketDetail>(`/support/tickets/${id}`) });
  const [body, setBody] = useState('');
  const set = (t: TicketDetail) => { qc.setQueryData(['tickets', id], t); qc.invalidateQueries({ queryKey: ['tickets', 'mine'] }); };
  const reply = useMutation({ mutationFn: () => api<TicketDetail>(`/support/tickets/${id}/messages`, { method: 'POST', idempotent: true, body: { body: body.trim() } }), onSuccess: (t) => { set(t); setBody(''); }, onError: (e) => toastError(e) });
  const resolve = useMutation({ mutationFn: () => api<TicketDetail>(`/support/tickets/${id}/resolve`, { method: 'POST' }), onSuccess: (t) => { set(t); toast.success('Marked as solved'); }, onError: (e) => toastError(e) });

  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const t = q.data;
  const closed = t.status === 'CLOSED';
  const done = closed || t.status === 'RESOLVED';
  return (
    <>
      <PageHeader title={t.subject} breadcrumbs={<Link to="/app/support" className="inline-flex items-center gap-1 text-fg-muted hover:text-fg"><ArrowLeft className="size-3.5" />Support</Link>}
        description={<span className="inline-flex flex-wrap items-center gap-2">Ticket #{t.number} <StatusBadge status={t.status} /></span>}
        actions={!done ? <Button variant="secondary" loading={resolve.isPending} onClick={() => resolve.mutate()}>Mark as solved</Button> : undefined} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="flex min-w-0 flex-col gap-4">
          <ol className="flex flex-col gap-3" aria-label="Conversation">
            {t.messages.map((m) => (
              <li key={m.id} className={cn('rounded-md border p-3', m.fromSupport ? 'border-accent/30 bg-accent/5' : 'border-border bg-surface')}>
                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                  <span className="font-medium text-fg">{m.fromSupport ? `${m.author?.displayName ?? 'Support'} · VYRA support` : 'You'}</span>
                  <span>{formatDateTime(m.createdAt)}</span>
                  {m.channel === 'telegram' && <Badge>via Telegram</Badge>}
                </div>
                <p className="whitespace-pre-wrap break-words text-sm">{m.body}</p>
              </li>
            ))}
          </ol>
          {closed ? <InlineAlert tone="info">This ticket is closed. <Link to="/app/support?new=1" className="text-accent underline">Open a new ticket</Link> if you need more help.</InlineAlert> : (
            <Panel>
              <form onSubmit={(e) => { e.preventDefault(); if (body.trim()) reply.mutate(); }} className="flex flex-col gap-3">
                <Field label={t.status === 'RESOLVED' ? 'Reply to reopen this ticket' : 'Reply'}><Textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={10000} /></Field>
                <div className="flex justify-end"><Button type="submit" variant="primary" disabled={!body.trim()} loading={reply.isPending}>Send reply</Button></div>
              </form>
            </Panel>
          )}
        </div>
        <Panel title="Details" className="h-fit">
          <KeyValue items={[
            ['Topic', TICKET_CATEGORIES[t.category] ?? t.category],
            ['Priority', PRIORITY_LABEL[t.priority]],
            ['Handled by', t.assignee?.displayName ?? 'Not assigned yet'],
            ['Opened', formatDateTime(t.createdAt)],
            ['First reply', t.firstResponseAt ? formatDateTime(t.firstResponseAt) : 'Waiting'],
            ...(t.related ? [['Related', RELATED_PATH[t.related.type] ? <Link key="r" className="text-accent hover:underline" to={RELATED_PATH[t.related.type]!(t.related.id)}>{t.related.type}</Link> : t.related.type] as [string, React.ReactNode]] : []),
          ]} />
        </Panel>
      </div>
    </>
  );
}
