import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Link2, Pencil } from 'lucide-react';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Field, InlineAlert, Input, KeyValue, PageHeader, Panel, Skeleton, StatStrip, StatusBadge, TabPanel, Tabs, Textarea, rangeFromPreset, toast, toastError } from '@/components/ui';
import { TrendChart } from '@/components/charts/TrendChart';
import { api } from '@/lib/api';
import { can, useAuth } from '@/lib/auth';
import { useTrafficSources } from '@/lib/hooks';
import { ACTION_LABEL, DANGER_ACTIONS, REVIEW_ACTIONS, reasonRequired } from '@/lib/campaigns';
import { dailySeries, ratioPercent, totals, useStats } from '@/lib/stats';
import { formatDateTime, formatInt, formatMoney } from '@/lib/format';
import { minorUnits } from '@vyra/shared';
import type { Campaign } from '@/lib/types';

interface TrackingLink { id: string; label: string | null; url: string; isActive: boolean; createdAt: string; revokedAt: string | null; defaultSubs: Record<string, string> }
interface History { status: Array<{ id: string; fromStatus: string | null; toStatus: string; actorChannel: string; actorId: string | null; reason: string | null; createdAt: string }> }
interface Comment { id: string; authorId: string; body: string; isInternal: boolean; createdAt: string }

export default function CampaignDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const me = useAuth((s) => s.me)!;
  const [tab, setTab] = useState('overview');
  const [pending, setPending] = useState<string | null>(null);
  const campaign = useQuery({ queryKey: ['campaign', id], queryFn: () => api<Campaign>(`/campaigns/${id}`) });
  const sources = useTrafficSources();
  const act = useMutation({
    mutationFn: ({ action, reason }: { action: string; reason?: string }) => api<Campaign>(`/campaigns/${id}/transitions`, { method: 'POST', idempotent: true, body: { action, ...(reason ? { reason } : {}) } }),
    onSuccess: (c, v) => { qc.setQueryData(['campaign', id], c); void qc.invalidateQueries({ queryKey: ['campaign', id, 'history'] }); void qc.invalidateQueries({ queryKey: ['wallet'] }); toast.success(`${ACTION_LABEL[v.action]}: done`); setPending(null); },
    onError: (e) => toastError(e),
  });

  if (campaign.isLoading) return <Skeleton className="h-96" />;
  if (campaign.error || !campaign.data) return <ErrorState error={campaign.error} onRetry={() => campaign.refetch()} />;
  const c = campaign.data;
  const own = c.ownerMembershipId === me.activeMembershipId;
  const actions = c.availableActions.filter((a) => !(own && REVIEW_ACTIONS.has(a)));
  const source = sources.data?.find((s) => s.id === c.trafficSourceId);
  const b = c.budget;

  return (
    <>
      <Link to="/app/campaigns" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" />Campaigns</Link>
      <PageHeader title={c.name} description={<span className="inline-flex flex-wrap items-center gap-2">#{c.publicId} · <Link className="hover:text-fg" to={`/app/offers/${c.offer.id}`}>{c.offer.name}</Link> <StatusBadge status={c.status} /></span>}
        actions={<>
          {c.status === 'DRAFT' && <Button variant="secondary" icon={<Pencil className="size-4" />} asChild><Link to={`/app/campaigns/${c.id}/setup`}>Edit setup</Link></Button>}
          {actions.map((a) => (
            <Button key={a} variant={DANGER_ACTIONS.has(a) ? 'danger' : a === 'submit' || a === 'activate' || a === 'resume' ? 'primary' : 'secondary'}
              loading={act.isPending && act.variables?.action === a}
              onClick={() => (a === 'submit' ? undefined : setPending(a))} asChild={a === 'submit'}>
              {a === 'submit' ? <Link to={`/app/campaigns/${c.id}/setup?step=review`}>{ACTION_LABEL[a]}</Link> : ACTION_LABEL[a] ?? a}
            </Button>
          ))}
        </>} />
      {c.status === 'REJECTED' && <div className="mb-4"><InlineAlert tone="danger" title="Rejected">See the reason in History. Use “Edit and resubmit” to make changes.</InlineAlert></div>}

      <StatStrip items={[
        { label: 'Total budget', value: b ? formatMoney(b.totalBudgetMinor, b.currency) : '—' },
        { label: 'Reserved', value: b ? formatMoney(b.reservedMinor, b.currency) : '—' },
        { label: 'Spent', value: b ? formatMoney(b.spentMinor, b.currency) : '—' },
        { label: 'Remaining', value: b ? formatMoney(b.remainingMinor, b.currency) : '—' },
      ]} />

      <div className="mt-5">
        <Tabs value={tab} onValueChange={setTab} tabs={[{ value: 'overview', label: 'Overview' }, { value: 'tracking', label: 'Tracking links' }, { value: 'performance', label: 'Performance' }, { value: 'history', label: 'History' }, { value: 'comments', label: 'Comments' }]}>
          <TabPanel value="overview">
            <div className="grid gap-5 lg:grid-cols-2">
              <Panel title="Setup">
                <KeyValue items={[
                  ['Traffic source', source?.name], ['Buying model', c.buyingModel], ['Bid', c.bidAmountMinor ? formatMoney(c.bidAmountMinor, c.currency) : null],
                  ['Countries', c.targeting?.countries.join(', ') || null], ['Devices', c.targeting?.devices.join(', ') || null],
                  ['Start', c.schedule.startAt ? formatDateTime(c.schedule.startAt) : null], ['End', c.schedule.endAt ? formatDateTime(c.schedule.endAt) : null], ['Time zone', c.schedule.timezone],
                  ['Creatives', c.creatives.length ? c.creatives.map((x) => x.name).join(', ') : null],
                ]} />
              </Panel>
              <Panel title="Timeline">
                <KeyValue items={[['Created', formatDateTime(c.createdAt)], ['Submitted', c.submittedAt && formatDateTime(c.submittedAt)], ['Approved', c.approvedAt && formatDateTime(c.approvedAt)], ['Launched', c.activatedAt && formatDateTime(c.activatedAt)], ['Completed', c.completedAt && formatDateTime(c.completedAt)]]} />
                {c.description && <p className="mt-4 text-sm whitespace-pre-line text-fg-muted">{c.description}</p>}
              </Panel>
            </div>
          </TabPanel>
          <TabPanel value="tracking"><TrackingLinks campaign={c} canManage={can(me, 'tracking.manage')} /></TabPanel>
          <TabPanel value="performance"><Performance campaign={c} /></TabPanel>
          <TabPanel value="history"><HistoryTab id={c.id} /></TabPanel>
          <TabPanel value="comments"><Comments id={c.id} canComment={can(me, 'campaigns.comment')} /></TabPanel>
        </Tabs>
      </div>

      {pending && (
        <ConfirmDialog open onOpenChange={(o) => !o && setPending(null)} title={`${ACTION_LABEL[pending]}?`} tone={DANGER_ACTIONS.has(pending) ? 'danger' : 'primary'} confirmLabel={ACTION_LABEL[pending]}
          description={pending === 'activate' || pending === 'schedule' ? `The total budget of ${b ? formatMoney(b.totalBudgetMinor, b.currency) : ''} will be reserved from your available balance.` : pending === 'cancel' ? 'Unspent reserved budget returns to your available balance.' : undefined}
          reasonRequired={reasonRequired(c.status, pending)} loading={act.isPending} onConfirm={(reason) => act.mutate({ action: pending, reason })} />
      )}
    </>
  );
}

function TrackingLinks({ campaign, canManage }: { campaign: Campaign; canManage: boolean }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState('');
  const links = useQuery({ queryKey: ['campaign', campaign.id, 'links'], queryFn: () => api<TrackingLink[]>(`/campaigns/${campaign.id}/tracking-links`) });
  const create = useMutation({
    mutationFn: () => api<TrackingLink>(`/campaigns/${campaign.id}/tracking-links`, { method: 'POST', body: label.trim() ? { label: label.trim() } : {} }),
    onSuccess: () => { setLabel(''); void qc.invalidateQueries({ queryKey: ['campaign', campaign.id, 'links'] }); toast.success('Tracking link created'); },
    onError: (e) => toastError(e),
  });
  const revoke = useMutation({
    mutationFn: (linkId: string) => api(`/tracking-links/${linkId}/revoke`, { method: 'POST' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['campaign', campaign.id, 'links'] }); toast.success('Link revoked'); },
    onError: (e) => toastError(e),
  });
  const closed = ['CANCELLED', 'COMPLETED', 'ARCHIVED', 'REJECTED'].includes(campaign.status);
  return (
    <Panel title="Tracking links" description="Send traffic to these links. Add sub1–sub5 as query parameters to pass your own identifiers.">
      {campaign.status !== 'ACTIVE' && <div className="mb-4"><InlineAlert tone="info">Links redirect only while the campaign is active.</InlineAlert></div>}
      {canManage && !closed && (
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mb-4 flex flex-wrap items-end gap-2">
          <Field label="Label (optional)" className="w-64"><Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} /></Field>
          <Button type="submit" icon={<Link2 className="size-4" />} loading={create.isPending}>Create link</Button>
        </form>
      )}
      {links.isLoading ? <Skeleton className="h-16" /> : links.error ? <ErrorState error={links.error} onRetry={() => links.refetch()} /> : !links.data?.length ? <EmptyState title="No tracking links yet" /> : (
        <ul className="divide-y divide-border">
          {links.data.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-fg">{l.label ?? 'Untitled link'} {!l.isActive && <Badge tone="danger">Revoked</Badge>}</p>
                <code className="block truncate text-xs text-fg-muted">{l.url}</code>
              </div>
              <Button variant="ghost" size="sm" icon={<Copy className="size-4" />} onClick={() => navigator.clipboard.writeText(l.url).then(() => toast.success('Copied'))}>Copy</Button>
              {canManage && l.isActive && <Button variant="ghost" size="sm" loading={revoke.isPending && revoke.variables === l.id} onClick={() => revoke.mutate(l.id)}>Revoke</Button>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Performance({ campaign }: { campaign: Campaign }) {
  const range = useMemo(() => rangeFromPreset('30d'), []);
  const stats = useStats({ from: range.from, to: range.to, groupBy: 'date', campaignId: campaign.id });
  const cur = campaign.currency;
  const t = totals(stats.data, cur);
  const series = dailySeries(stats.data, cur, range.from, range.to);
  // Ratios come from the API (computed over the whole period), not from the browser.
  const summary = useStats({ from: range.from, to: range.to, groupBy: 'campaign', campaignId: campaign.id });
  const cr = ratioPercent(summary.data?.find((r) => r.currency === cur)?.conversionRate);
  return (
    <Panel title="Last 30 days">
      {stats.error ? <ErrorState error={stats.error} onRetry={() => stats.refetch()} /> : (
        <>
          <StatStrip loading={stats.isLoading} items={[
            { label: 'Clicks', value: formatInt(t.clicks) }, { label: 'Unique clicks', value: formatInt(t.uniqueClicks) }, { label: 'Conversions', value: formatInt(t.conversions) },
            { label: 'CR', value: cr }, { label: 'Approved revenue', value: formatMoney(t.approvedRevenueMinor, cur) }, { label: 'Spend', value: formatMoney(t.spendMinor, cur) },
          ]} />
          <div className="mt-4">
            <TrendChart label="Approved revenue and spend per day" loading={stats.isLoading} data={series} format={(v) => formatMoney(BigInt(Math.round(v * 10 ** minorUnits(cur))), cur, { compact: true })}
              series={[{ key: 'revenue', label: 'Approved revenue', color: 'series-1' }, { key: 'spend', label: 'Spend', color: 'series-2' }]} />
          </div>
        </>
      )}
    </Panel>
  );
}

function HistoryTab({ id }: { id: string }) {
  const h = useQuery({ queryKey: ['campaign', id, 'history'], queryFn: () => api<History>(`/campaigns/${id}/history`) });
  if (h.isLoading) return <Skeleton className="h-24" />;
  if (h.error) return <ErrorState error={h.error} onRetry={() => h.refetch()} />;
  return (
    <Panel title="Status history">
      <ol className="flex flex-col gap-3">
        {[...(h.data?.status ?? [])].reverse().map((e) => (
          <li key={e.id} className="flex gap-3 text-sm">
            <span className="mt-1.5 size-2 shrink-0 rounded-full bg-border-strong" aria-hidden />
            <div>
              <p className="text-fg">{e.fromStatus ? <><StatusBadge status={e.fromStatus} /> → </> : null}<StatusBadge status={e.toStatus} /></p>
              <p className="text-xs text-fg-subtle">{formatDateTime(e.createdAt)} · {e.actorChannel === 'system' ? 'System' : e.actorChannel === 'telegram' ? 'via Telegram' : 'via web'}</p>
              {e.reason && <p className="mt-1 text-fg-muted">“{e.reason}”</p>}
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function Comments({ id, canComment }: { id: string; canComment: boolean }) {
  const qc = useQueryClient();
  const me = useAuth((s) => s.me)!;
  const [body, setBody] = useState('');
  const list = useQuery({ queryKey: ['campaign', id, 'comments'], queryFn: () => api<Comment[]>(`/campaigns/${id}/comments`) });
  const add = useMutation({
    mutationFn: () => api(`/campaigns/${id}/comments`, { method: 'POST', body: { body: body.trim(), isInternal: false } }),
    onSuccess: () => { setBody(''); void qc.invalidateQueries({ queryKey: ['campaign', id, 'comments'] }); },
    onError: (e) => toastError(e),
  });
  return (
    <Panel title="Comments" description="Conversation with your manager about this campaign.">
      {list.isLoading ? <Skeleton className="h-16" /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.length ? <p className="text-sm text-fg-muted">No comments yet.</p> : (
        <ul className="flex flex-col gap-3">
          {list.data.map((m) => (
            <li key={m.id} className="rounded-md border border-border p-3 text-sm">
              <p className="mb-1 text-xs text-fg-subtle">{m.authorId === me.activeMembershipId ? 'You' : 'VYRA team'} · {formatDateTime(m.createdAt)}{m.isInternal && ' · internal'}</p>
              <p className="whitespace-pre-line text-fg">{m.body}</p>
            </li>
          ))}
        </ul>
      )}
      {canComment && (
        <form onSubmit={(e) => { e.preventDefault(); if (body.trim()) add.mutate(); }} className="mt-4 flex flex-col gap-2">
          <Field label="Add a comment"><Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} /></Field>
          <div><Button type="submit" loading={add.isPending} disabled={!body.trim()}>Post comment</Button></div>
        </form>
      )}
    </Panel>
  );
}
