import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleAlert } from 'lucide-react';
import { parseDecimal, toDecimalString } from '@vyra/shared';
import { Button, Checkbox, ErrorState, Field, InlineAlert, Input, NativeSelect, PageHeader, Panel, Skeleton, Textarea, toast, toastError } from '@/components/ui';
import { CreativeThumb } from '@/components/CreativeThumb';
import { api, ApiError, fieldErrors } from '@/lib/api';
import { useReference, useTrafficSources } from '@/lib/hooks';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { STEPS, type StepKey } from '@/lib/campaigns';
import type { Campaign, Creative, ValidationIssue } from '@/lib/types';

type Patch = Record<string, unknown>;

/** Multi-step campaign setup. Each step saves on its own with optimistic concurrency (If-Match). */
export default function CampaignSetupPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const step = (STEPS.find((s) => s.key === params.get('step'))?.key ?? 'basics') as StepKey;
  const campaign = useQuery({ queryKey: ['campaign', id], queryFn: () => api<Campaign>(`/campaigns/${id}`) });
  const validation = useQuery({ queryKey: ['campaign', id, 'validate'], queryFn: () => api<{ issues: ValidationIssue[]; availableBalance: string }>(`/campaigns/${id}/validate`, { method: 'POST' }), enabled: !!campaign.data });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const go = (k: StepKey) => { setErrors({}); setParams({ step: k }, { replace: true }); };

  const save = useMutation({
    mutationFn: (patch: Patch) => api<Campaign>(`/campaigns/${id}`, { method: 'PATCH', body: patch, ifMatch: campaign.data!.version }),
    onSuccess: (c) => { qc.setQueryData(['campaign', id], c); void qc.invalidateQueries({ queryKey: ['campaign', id, 'validate'] }); },
  });
  const submit = useMutation({
    mutationFn: () => api<Campaign>(`/campaigns/${id}/transitions`, { method: 'POST', idempotent: true, body: { action: 'submit' } }),
    onSuccess: (c) => { qc.setQueryData(['campaign', id], c); toast.success('Submitted for review'); nav(`/app/campaigns/${id}`); },
    onError: (e) => { toastError(e); void validation.refetch(); },
  });

  async function saveStep(patch: Patch, next?: StepKey) {
    setErrors({});
    try {
      await save.mutateAsync(patch);
      toast.success('Saved');
      if (next) go(next);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        toast.error('This campaign was changed elsewhere. The latest version is loaded; please review and save again.');
        await campaign.refetch();
        return;
      }
      const fe = fieldErrors(e);
      if (Object.keys(fe).length) setErrors(fe); else toastError(e);
    }
  }

  if (campaign.isLoading) return <Skeleton className="h-96" />;
  if (campaign.error || !campaign.data) return <ErrorState error={campaign.error} onRetry={() => campaign.refetch()} />;
  const c = campaign.data;
  const editable = c.status === 'DRAFT';
  // The API names the first step 'info'; the wizard calls it 'basics'.
  const issues = (validation.data?.issues ?? []).map((i) => (i.step === 'info' ? { ...i, step: 'basics' } : i));
  const stepIssues = (k: StepKey) => issues.filter((i) => i.step === k && i.blocking);
  const idx = STEPS.findIndex((s) => s.key === step);
  const next = STEPS[idx + 1]?.key;
  const props = { c, errors, saving: save.isPending, disabled: !editable, onSave: (p: Patch) => saveStep(p, next) };

  return (
    <>
      <Link to={`/app/campaigns/${id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" />Campaign</Link>
      <PageHeader title={`Set up: ${c.name}`} description={`#${c.publicId} · ${c.offer.name}`} />
      {!editable && <div className="mb-4"><InlineAlert tone="info">This campaign is {c.status.toLowerCase().replace('_', ' ')} and can no longer be edited here.</InlineAlert></div>}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[220px_1fr]">
        <nav aria-label="Setup steps" className="min-w-0">
          <ol className="flex gap-1 overflow-x-auto lg:flex-col">
            {STEPS.map((s, i) => {
              const bad = stepIssues(s.key).length > 0;
              return (
                <li key={s.key}>
                  <button onClick={() => go(s.key)} aria-current={s.key === step ? 'step' : undefined}
                    className={cn('flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm whitespace-nowrap', s.key === step ? 'bg-hover text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg')}>
                    <span className={cn('grid size-5 shrink-0 place-items-center rounded-full text-2xs', bad ? 'bg-warning/20 text-warning' : 'bg-elevated text-fg-subtle')}>
                      {bad ? <CircleAlert className="size-3.5" aria-label="Needs attention" /> : validation.data && s.key !== 'review' ? <Check className="size-3.5" aria-label="Complete" /> : i + 1}
                    </span>
                    {s.label}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="min-w-0">
          {step !== 'review' && stepIssues(step).length > 0 && (
            <div className="mb-4"><InlineAlert tone="warning" title="Needed before submitting"><ul className="list-disc pl-4">{stepIssues(step).map((i) => <li key={i.code + (i.field ?? '')}>{i.message}</li>)}</ul></InlineAlert></div>
          )}
          {step === 'basics' && <BasicsStep {...props} />}
          {step === 'targeting' && <TargetingStep {...props} />}
          {step === 'schedule' && <ScheduleStep {...props} />}
          {step === 'creatives' && <CreativesStep {...props} />}
          {step === 'tracking' && <TrackingStep {...props} />}
          {step === 'budget' && <BudgetStep {...props} available={validation.data?.availableBalance} />}
          {step === 'review' && (
            <Panel title="Review & submit">
              {validation.isLoading ? <Skeleton className="h-24" /> : (
                <div className="flex flex-col gap-4">
                  {issues.length === 0 ? <InlineAlert tone="success">Everything required is filled in.</InlineAlert> : (
                    <ul className="flex flex-col gap-2">
                      {issues.map((i) => (
                        <li key={i.step + i.code + (i.field ?? '')} className="flex items-start gap-2 text-sm">
                          <CircleAlert className={cn('mt-0.5 size-4 shrink-0', i.blocking ? 'text-warning' : 'text-fg-subtle')} />
                          <span className="flex-1">{i.message}{!i.blocking && <span className="text-fg-subtle"> (warning)</span>}</span>
                          <Button variant="link" size="sm" onClick={() => go(i.step as StepKey)}>Fix</Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-sm text-fg-muted">After submission your manager reviews the campaign. The budget is reserved from your balance only when the campaign launches.</p>
                  <div><Button disabled={!editable || issues.some((i) => i.blocking)} loading={submit.isPending} onClick={() => submit.mutate()}>Submit for review</Button></div>
                </div>
              )}
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

interface StepProps { c: Campaign; errors: Record<string, string>; saving: boolean; disabled: boolean; onSave: (p: Patch) => void }

function StepPanel({ title, description, children, onSave, saving, disabled }: { title: string; description?: string; children: ReactNode; onSave: () => void; saving: boolean; disabled: boolean }) {
  return (
    <Panel title={title} description={description}>
      <form onSubmit={(e) => { e.preventDefault(); onSave(); }} className="flex flex-col gap-4" noValidate>
        <fieldset disabled={disabled} className="flex flex-col gap-4">{children}</fieldset>
        <div><Button type="submit" loading={saving} disabled={disabled}>Save and continue</Button></div>
      </form>
    </Panel>
  );
}

function BasicsStep({ c, errors, saving, disabled, onSave }: StepProps) {
  const sources = useTrafficSources();
  const [name, setName] = useState(c.name);
  const [description, setDescription] = useState(c.description ?? '');
  const [notes, setNotes] = useState(c.internalNotes ?? '');
  const [source, setSource] = useState(c.trafficSourceId);
  return (
    <StepPanel title="Basics" saving={saving} disabled={disabled} onSave={() => onSave({ info: { name, description: description || null, internalNotes: notes || null }, trafficSourceId: source })}>
      <Field label="Campaign name" required error={errors['info.name']}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={140} /></Field>
      <Field label="Offer"><Input value={c.offer.name} readOnly /></Field>
      <Field label="Traffic source" error={errors.trafficSourceId}>
        <NativeSelect value={source} onChange={(e) => setSource(e.target.value)}>{sources.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</NativeSelect>
      </Field>
      <Field label="Description" hint="Visible to your manager" error={errors['info.description']}><Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={5000} /></Field>
      <Field label="Private notes" hint="Only you and staff see these"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} /></Field>
    </StepPanel>
  );
}

const DEVICES = ['desktop', 'mobile', 'tablet'] as const;
const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

function TargetingStep({ c, errors, saving, disabled, onSave }: StepProps) {
  const ref = useReference();
  const t = c.targeting;
  const [countries, setCountries] = useState<string[]>(t?.countries ?? []);
  const [devices, setDevices] = useState<string[]>(t?.devices ?? []);
  const [ageMin, setAgeMin] = useState(t?.ageMin?.toString() ?? '');
  const [ageMax, setAgeMax] = useState(t?.ageMax?.toString() ?? '');
  const [languages, setLanguages] = useState((t?.languages ?? []).join(', '));
  const [filter, setFilter] = useState('');
  const list = (ref.data?.countries ?? []).filter((x) => !filter || x.name.toLowerCase().includes(filter.toLowerCase()) || x.code === filter.toUpperCase());
  return (
    <StepPanel title="Targeting" description="Countries and devices must be allowed by the offer." saving={saving} disabled={disabled}
      onSave={() => onSave({ targeting: { countries, devices, ageMin: ageMin ? Number(ageMin) : null, ageMax: ageMax ? Number(ageMax) : null, languages: languages.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) } })}>
      <Field label={`Countries (${countries.length} selected)`} error={errors['targeting.countries']}>
        <Input placeholder="Filter countries" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </Field>
      <div className="-mt-2 max-h-56 overflow-y-auto rounded-md border border-border p-2 scrollbar-thin">
        <ul className="grid gap-1 sm:grid-cols-2">
          {list.map((x) => <li key={x.code}><Checkbox label={<span>{x.name} <span className="text-fg-subtle">{x.code}</span>{x.isRestricted && <span className="text-danger"> · restricted</span>}</span>} checked={countries.includes(x.code)} onChange={() => setCountries(toggle(countries, x.code))} disabled={x.isRestricted} /></li>)}
        </ul>
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-xs font-medium text-fg-muted">Devices</legend>
        <div className="flex gap-4">{DEVICES.map((d) => <Checkbox key={d} label={<span className="capitalize">{d}</span>} checked={devices.includes(d)} onChange={() => setDevices(toggle(devices, d))} />)}</div>
      </fieldset>
      <div className="grid grid-cols-2 gap-4 sm:max-w-sm">
        <Field label="Minimum age" error={errors['targeting.ageMin']}><Input inputMode="numeric" value={ageMin} onChange={(e) => setAgeMin(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="Maximum age" error={errors['targeting.ageMax']}><Input inputMode="numeric" value={ageMax} onChange={(e) => setAgeMax(e.target.value.replace(/\D/g, ''))} /></Field>
      </div>
      <Field label="Languages" hint="Two-letter codes, comma-separated (e.g. de, en)" error={errors['targeting.languages']}><Input value={languages} onChange={(e) => setLanguages(e.target.value)} /></Field>
    </StepPanel>
  );
}

const toLocalInput = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 16) : '');

function ScheduleStep({ c, errors, saving, disabled, onSave }: StepProps) {
  const zones = useMemo(() => ['UTC', ...Intl.supportedValuesOf('timeZone')], []);
  const [start, setStart] = useState(toLocalInput(c.schedule.startAt));
  const [end, setEnd] = useState(toLocalInput(c.schedule.endAt));
  const [tz, setTz] = useState(c.schedule.timezone);
  return (
    <StepPanel title="Schedule" description="Times are entered in UTC; delivery follows the campaign time zone." saving={saving} disabled={disabled}
      onSave={() => onSave({ schedule: { startAt: start ? new Date(`${start}:00Z`).toISOString() : null, endAt: end ? new Date(`${end}:00Z`).toISOString() : null, timezone: tz } })}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Start (UTC)" error={errors['schedule.startAt']}><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="End (UTC, optional)" error={errors['schedule.endAt']}><Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>
      <Field label="Campaign time zone"><NativeSelect value={tz} onChange={(e) => setTz(e.target.value)}>{zones.map((z) => <option key={z}>{z}</option>)}</NativeSelect></Field>
    </StepPanel>
  );
}

function CreativesStep({ c, saving, disabled, onSave }: StepProps) {
  const list = useQuery({ queryKey: ['creatives', 'mine'], queryFn: () => api<Creative[]>('/creatives', { query: { mine: true } }) });
  const [selected, setSelected] = useState<string[]>(c.creatives.map((x) => x.id));
  useEffect(() => setSelected(c.creatives.map((x) => x.id)), [c.creatives]);
  const usable = (list.data ?? []).filter((x) => x.status !== 'ARCHIVED');
  return (
    <StepPanel title="Creatives" description="Only approved creatives can run. Pending ones are reviewed by your manager." saving={saving} disabled={disabled} onSave={() => onSave({ creatives: selected.map((creativeId) => ({ creativeId })) })}>
      {list.isLoading ? <Skeleton className="h-24" /> : usable.length === 0 ? (
        <InlineAlert tone="info">You have no creatives yet. <Link className="text-accent underline" to="/app/creatives">Upload creatives</Link>, then come back to this step.</InlineAlert>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {usable.map((x) => (
            <li key={x.id}>
              <label className={cn('block cursor-pointer rounded-lg border p-2', selected.includes(x.id) ? 'border-accent' : 'border-border')}>
                <CreativeThumb id={x.id} mimeType={x.mimeType} name={x.name} className="aspect-video w-full" />
                <span className="mt-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={selected.includes(x.id)} onChange={() => setSelected(toggle(selected, x.id))} />
                  <span className="truncate">{x.name}</span>
                </span>
                <span className="mt-1 block text-xs text-fg-subtle">{x.status.replace('_', ' ').toLowerCase()}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </StepPanel>
  );
}

const UTM = ['source', 'medium', 'campaign', 'content', 'term'] as const;
const SUBS = ['sub1', 'sub2', 'sub3', 'sub4', 'sub5'] as const;

function TrackingStep({ c, errors, saving, disabled, onSave }: StepProps) {
  const [utm, setUtm] = useState<Record<string, string>>(c.tracking.utm ?? {});
  const [subs, setSubs] = useState<Record<string, string>>(c.tracking.subIds ?? {});
  const clean = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
  return (
    <StepPanel title="Tracking" description="Defaults added to your tracking links. Tracking links themselves are created on the campaign page." saving={saving} disabled={disabled}
      onSave={() => onSave({ tracking: { utm: clean(utm), subIds: clean(subs) } })}>
      <div className="grid gap-4 sm:grid-cols-2">{UTM.map((k) => <Field key={k} label={`utm_${k}`} error={errors[`tracking.utm.${k}`]}><Input value={utm[k] ?? ''} onChange={(e) => setUtm({ ...utm, [k]: e.target.value })} maxLength={100} /></Field>)}</div>
      <div className="grid gap-4 sm:grid-cols-2">{SUBS.map((k) => <Field key={k} label={k} error={errors[`tracking.subIds.${k}`]}><Input value={subs[k] ?? ''} onChange={(e) => setSubs({ ...subs, [k]: e.target.value })} maxLength={100} /></Field>)}</div>
    </StepPanel>
  );
}

const BUYING = ['CPC', 'CPM', 'CPA', 'CPV', 'FLAT', 'OTHER'];

function BudgetStep({ c, errors, saving, disabled, onSave, available }: StepProps & { available?: string }) {
  const currency = c.budget?.currency ?? c.offer.currency;
  const dec = (m: string | null | undefined) => (m ? toDecimalString(BigInt(m), currency) : '');
  const [model, setModel] = useState(c.buyingModel);
  const [bid, setBid] = useState(dec(c.bidAmountMinor));
  const [total, setTotal] = useState(dec(c.budget?.totalBudgetMinor));
  const [daily, setDaily] = useState(dec(c.budget?.dailyBudgetMinor));
  const [local, setLocal] = useState<Record<string, string>>({});
  const toMinor = (v: string, field: string, errs: Record<string, string>) => {
    if (!v.trim()) return null;
    try { return parseDecimal(v.trim(), currency).toString(); } catch { errs[field] = 'Enter an amount like 150 or 150.00'; return null; }
  };
  return (
    <StepPanel title="Pricing & budget" saving={saving} disabled={disabled} onSave={() => {
      const errs: Record<string, string> = {};
      const b = toMinor(bid, 'bid', errs); const t = toMinor(total, 'total', errs); const d = toMinor(daily, 'daily', errs);
      if (!t && !errs.total) errs.total = 'Enter the total budget';
      setLocal(errs);
      if (Object.keys(errs).length) return;
      onSave({ pricing: { buyingModel: model, bidAmountMinor: b }, budget: { currency, totalBudgetMinor: t, dailyBudgetMinor: d } });
    }}>
      {available != null && <InlineAlert tone="info">Available balance: <span className="tabular font-medium">{formatMoney(available, currency)}</span>. The total budget is reserved when the campaign launches.</InlineAlert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Buying model"><NativeSelect value={model} onChange={(e) => setModel(e.target.value)}>{BUYING.map((m) => <option key={m}>{m}</option>)}</NativeSelect></Field>
        <Field label={`Bid (${currency}, optional)`} error={local.bid ?? errors['pricing.bidAmountMinor']}><Input inputMode="decimal" value={bid} onChange={(e) => setBid(e.target.value)} /></Field>
        <Field label={`Total budget (${currency})`} required error={local.total ?? errors['budget.totalBudgetMinor']}><Input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
        <Field label={`Daily budget (${currency}, optional)`} error={local.daily ?? errors['budget.dailyBudgetMinor']}><Input inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} /></Field>
      </div>
    </StepPanel>
  );
}
