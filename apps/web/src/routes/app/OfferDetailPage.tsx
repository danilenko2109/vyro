import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Star } from 'lucide-react';
import { Badge, Button, Dialog, ErrorState, Field, InlineAlert, Input, KeyValue, NativeSelect, PageHeader, Panel, Skeleton, Textarea, toast, toastError } from '@/components/ui';
import { api, fieldErrors } from '@/lib/api';
import { can, useAuth } from '@/lib/auth';
import { useReference, useTrafficSources } from '@/lib/hooks';
import { ACCESS_LABEL, payoutLabel } from '@/lib/offers';
import { formatMoney } from '@/lib/format';
import type { Campaign, Offer } from '@/lib/types';

const RESTRICTION_LABEL: Record<string, string> = {
  TRAFFIC_SOURCE_FORBIDDEN: 'Forbidden traffic source', TRAFFIC_SOURCE_ALLOWED: 'Allowed traffic source', MIN_AGE: 'Minimum age', BRAND_BIDDING_FORBIDDEN: 'No brand bidding', COUNTRY_FORBIDDEN: 'Forbidden country', OTHER: 'Other',
};

export default function OfferDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const me = useAuth((s) => s.me);
  const ref = useReference();
  const offer = useQuery({ queryKey: ['offer', id], queryFn: () => api<Offer>(`/offers/${id}`) });
  const [createOpen, setCreateOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [message, setMessage] = useState('');
  const favorite = useMutation({
    mutationFn: (on: boolean) => api(`/offers/${id}/favorite`, { method: on ? 'PUT' : 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['offer', id] }); void qc.invalidateQueries({ queryKey: ['offers'] }); },
    onError: (e) => toastError(e),
  });
  const access = useMutation({
    mutationFn: () => api(`/offers/${id}/access-requests`, { method: 'POST', body: message.trim() ? { message: message.trim() } : {} }),
    onSuccess: () => { toast.success('Access requested. Your manager will review it.'); setAccessOpen(false); void qc.invalidateQueries({ queryKey: ['offer', id] }); },
    onError: (e) => toastError(e),
  });

  if (offer.isLoading) return <Skeleton className="h-64" />;
  if (offer.error || !offer.data) return <ErrorState error={offer.error} onRetry={() => offer.refetch()} />;
  const o = offer.data;
  const countryName = (c: string) => ref.data?.countries.find((x) => x.code === c)?.name ?? c;
  const canCreate = o.access === 'GRANTED' && o.status === 'ACTIVE' && can(me, 'campaigns.create');

  return (
    <>
      <Link to="/app/offers" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" />Offers</Link>
      <PageHeader title={o.name} description={<span>#{o.publicId}{o.category ? ` · ${o.category.name}` : ''} · <Badge tone={o.access === 'GRANTED' ? 'success' : 'neutral'}>{ACCESS_LABEL[o.access]}</Badge></span>}
        actions={<>
          <Button variant="ghost" icon={<Star className={o.favorite ? 'size-4 fill-current text-warning' : 'size-4'} />} onClick={() => favorite.mutate(!o.favorite)} aria-pressed={o.favorite}>{o.favorite ? 'Saved' : 'Save'}</Button>
          {canCreate && <Button onClick={() => setCreateOpen(true)}>Create campaign</Button>}
          {(o.access === 'REQUIRED' || o.access === 'REJECTED' || o.access === 'REVOKED') && <Button onClick={() => setAccessOpen(true)}>Request access</Button>}
        </>} />
      {o.access === 'PENDING' && <div className="mb-4"><InlineAlert tone="info">Your access request is being reviewed.</InlineAlert></div>}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="flex flex-col gap-5 lg:col-span-2">
          <Panel title="About this offer"><p className="text-sm whitespace-pre-line text-fg-muted">{o.description}</p></Panel>
          <Panel title="Conversion requirements"><p className="text-sm whitespace-pre-line text-fg-muted">{o.conversionRequirements}</p></Panel>
          <Panel title="Terms"><p className="text-sm whitespace-pre-line text-fg-muted">{o.termsAndConditions}</p></Panel>
        </div>
        <div className="flex flex-col gap-5">
          <Panel title="Payout">
            <KeyValue items={[
              ['Model', o.payoutModel], ['Base payout', payoutLabel(o)], ['Currency', o.currency],
              ['Attribution window', o.attributionWindowHours ? `${o.attributionWindowHours / 24} days` : null], ['Hold period', o.holdPeriodDays != null ? `${o.holdPeriodDays} days` : null],
              ['Devices', <span key="d" className="capitalize">{o.devices.join(', ')}</span>],
            ]} />
          </Panel>
          <Panel title={`Countries (${o.geos.length})`}>
            <ul className="flex flex-col gap-1 text-sm">
              {o.geos.map((g) => (
                <li key={g.countryCode} className="flex justify-between"><span>{countryName(g.countryCode)}</span>{g.payoutOverrideMinor && <span className="tabular text-fg-muted">{formatMoney(g.payoutOverrideMinor, o.currency)}</span>}</li>
              ))}
            </ul>
          </Panel>
          {o.restrictions.length > 0 && (
            <Panel title="Restrictions">
              <ul className="flex flex-col gap-1 text-sm">{o.restrictions.map((r, i) => <li key={i}><span className="text-fg-muted">{RESTRICTION_LABEL[r.kind] ?? r.kind}:</span> {r.value}</li>)}</ul>
            </Panel>
          )}
        </div>
      </div>
      <CreateCampaignDialog offer={o} open={createOpen} onOpenChange={setCreateOpen} />
      <Dialog open={accessOpen} onOpenChange={setAccessOpen} title="Request access" description="Tell your manager how you plan to promote this offer."
        footer={<><Button variant="ghost" onClick={() => setAccessOpen(false)}>Cancel</Button><Button loading={access.isPending} onClick={() => access.mutate()}>Send request</Button></>}>
        <Field label="Message (optional)"><Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} /></Field>
      </Dialog>
    </>
  );
}

const createSchema = z.object({ name: z.string().trim().min(3, 'At least 3 characters').max(140), trafficSourceId: z.string().min(1, 'Choose a traffic source') });

function CreateCampaignDialog({ offer, open, onOpenChange }: { offer: Offer; open: boolean; onOpenChange: (v: boolean) => void }) {
  const nav = useNavigate();
  const sources = useTrafficSources();
  const forbidden = new Set(offer.restrictions.filter((r) => r.kind === 'TRAFFIC_SOURCE_FORBIDDEN').map((r) => r.value));
  const form = useForm({ resolver: zodResolver(createSchema), defaultValues: { name: `${offer.name} – `, trafficSourceId: '' } });
  const onSubmit = form.handleSubmit(async (v) => {
    try {
      const c = await api<Campaign>('/campaigns', { method: 'POST', idempotent: true, body: { ...v, offerId: offer.id } });
      onOpenChange(false);
      nav(`/app/campaigns/${c.id}/setup`);
    } catch (e) {
      const fe = fieldErrors(e);
      if (Object.keys(fe).length) for (const [k, m] of Object.entries(fe)) form.setError(k as 'name', { message: m });
      else toastError(e);
    }
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Create campaign" description="Start a draft. You can fill in the remaining steps before submitting it for review."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button loading={form.formState.isSubmitting} onClick={onSubmit}>Create draft</Button></>}>
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <Field label="Campaign name" error={form.formState.errors.name?.message}><Input autoFocus {...form.register('name')} /></Field>
        <Field label="Traffic source" error={form.formState.errors.trafficSourceId?.message}>
          <NativeSelect {...form.register('trafficSourceId')}>
            <option value="">Choose…</option>
            {sources.data?.filter((s) => s.isActive !== false).map((s) => <option key={s.id} value={s.id} disabled={forbidden.has(s.key)}>{s.name}{forbidden.has(s.key) ? ' (not allowed for this offer)' : ''}</option>)}
          </NativeSelect>
        </Field>
      </form>
    </Dialog>
  );
}
