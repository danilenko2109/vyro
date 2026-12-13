import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import { LifeBuoy, Plus } from 'lucide-react';
import { Button, DataTable, Dialog, EmptyState, Field, FilterBar, Input, NativeSelect, PageHeader, StatusBadge, Textarea, toastError, type Column } from '@/components/ui';
import { api, apiPage, fieldErrors } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { PRIORITY_LABEL, TICKET_CATEGORIES, type Ticket, type TicketDetail } from '@/lib/support';

export default function SupportPage() {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const nav = useNavigate();
  const creating = params.get('new') === '1';
  const list = useInfiniteQuery({
    queryKey: ['tickets', 'mine', { status }],
    queryFn: ({ pageParam }) => apiPage<Ticket>('/support/tickets', { query: { mine: 'true', status: status || undefined, limit: 30, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.meta.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.data);
  const columns: Column<Ticket>[] = [
    { id: 'n', header: '#', cell: (t) => <span className="text-fg-muted">{t.number}</span> },
    { id: 'subject', header: 'Subject', cell: (t) => <span className="font-medium">{t.subject}</span> },
    { id: 'category', header: 'Topic', hideBelow: 'md', cell: (t) => <span className="text-fg-muted">{TICKET_CATEGORIES[t.category] ?? t.category}</span> },
    { id: 'status', header: 'Status', cell: (t) => <StatusBadge status={t.status} /> },
    { id: 'updated', header: 'Last activity', hideBelow: 'sm', cell: (t) => <span className="text-fg-muted">{formatDateTime(t.lastMessageAt ?? t.updatedAt)}</span> },
  ];
  const openNew = (v: boolean) => { const p = new URLSearchParams(params); if (v) p.set('new', '1'); else { p.delete('new'); p.delete('relatedType'); p.delete('relatedId'); } setParams(p, { replace: true }); };
  return (
    <>
      <PageHeader title="Support" description="Questions about your account, campaigns or payments. Our team usually answers within one business day."
        actions={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openNew(true)}>New ticket</Button>} />
      <FilterBar active={!!status} onClear={() => setStatus('')}>
        <NativeSelect aria-label="Status" className="w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option><option value="OPEN">Open</option><option value="WAITING_FOR_USER">Waiting for me</option><option value="IN_PROGRESS">In progress</option><option value="RESOLVED">Resolved</option><option value="CLOSED">Closed</option>
        </NativeSelect>
      </FilterBar>
      <div className="mt-4">
        <DataTable columns={columns} rows={rows} rowKey={(t) => t.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} onRowOpen={(t) => nav(`/app/support/${t.id}`)}
          empty={<EmptyState icon={<LifeBuoy className="size-5" />} title={status ? 'No tickets with this status' : 'No tickets yet'} description="Open a ticket and we will reply here and in your notifications." />} />
        {list.hasNextPage && <div className="mt-3 flex justify-center"><Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button></div>}
      </div>
      {creating && <NewTicketDialog relatedType={params.get('relatedType')} relatedId={params.get('relatedId')} onClose={() => openNew(false)} onCreated={(id) => nav(`/app/support/${id}`)} />}
    </>
  );
}

const RELATED_LABEL: Record<string, string> = { campaign: 'Campaign', withdrawal: 'Withdrawal', deposit: 'Deposit', conversion: 'Conversion', offer: 'Offer' };

function NewTicketDialog({ relatedType, relatedId, onClose, onCreated }: { relatedType: string | null; relatedId: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const related = relatedType && relatedId && RELATED_LABEL[relatedType] ? { relatedType, relatedId } : null;
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState(related?.relatedType === 'withdrawal' || related?.relatedType === 'deposit' ? 'finance' : related?.relatedType === 'campaign' ? 'campaign' : '');
  const [priority, setPriority] = useState<Ticket['priority']>('NORMAL');
  const [body, setBody] = useState('');
  const create = useMutation({
    mutationFn: () => api<TicketDetail>('/support/tickets', { method: 'POST', idempotent: true, body: { subject: subject.trim(), category, priority, body: body.trim(), ...(related ?? {}) } }),
    onSuccess: (t) => { qc.invalidateQueries({ queryKey: ['tickets'] }); onCreated(t.id); },
    onError: (e) => { if (!Object.keys(fieldErrors(e)).length) toastError(e); },
  });
  const errs = fieldErrors(create.error);
  const valid = subject.trim().length >= 4 && !!category && body.trim().length > 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="New support ticket" size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} loading={create.isPending} onClick={() => create.mutate()}>Send</Button></>}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate(); }}>
        {related && <p className="text-sm text-fg-muted">About {RELATED_LABEL[related.relatedType]!.toLowerCase()} <code className="text-xs">{related.relatedId}</code></p>}
        <Field label="Subject" required error={errs.subject}><Input autoFocus value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} placeholder="Short summary of the problem" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Topic" required error={errs.category}>
            <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)}><option value="" disabled>Choose a topic</option>{Object.entries(TICKET_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</NativeSelect>
          </Field>
          <Field label="Priority" hint="Urgent is for money or live campaigns at risk">
            <NativeSelect value={priority} onChange={(e) => setPriority(e.target.value as Ticket['priority'])}>{Object.entries(PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</NativeSelect>
          </Field>
        </div>
        <Field label="Message" required error={errs.body ?? errs.relatedId}><Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} maxLength={10000} placeholder="What happened, what you expected, and any ids or amounts involved." /></Field>
      </form>
    </Dialog>
  );
}
