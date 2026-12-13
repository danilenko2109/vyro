import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Bell, BarChart3, Briefcase, LayoutDashboard, LifeBuoy, Megaphone, Settings, Target, Users, Wallet, Pause, Play, XCircle, Plus,
} from 'lucide-react';
import { parseDecimal } from '@vyra/shared';
import { AppShell, type NavSection } from '@/components/layout/AppShell';
import {
  ActionMenu, Badge, Button, Checkbox, ConfirmDialog, DataTable, DateRangeFilter, Dialog, EmptyState, ErrorState, Field, FilterBar,
  InlineAlert, Input, KeyValue, Money, NativeSelect, PageHeader, Panel, SearchInput, Skeleton, StatStrip, StatusBadge, TabPanel, Tabs,
  Textarea, Tooltip, rangeFromPreset, toast, type Column, type DateRange, type SortState,
} from '@/components/ui';
import { formatMoney } from '@/lib/format';

/*
 * Design-system reference (development builds only).
 * Every value on this page is a hard-coded specimen to show component states; nothing here is
 * connected to business data, and this route is excluded from production bundles.
 */

const nav: NavSection[] = [
  { items: [
    { to: '/design', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/design#offers', label: 'Offers', icon: Briefcase },
    { to: '/design#campaigns', label: 'My Campaigns', icon: Megaphone, badge: 3 },
    { to: '/design#tracking', label: 'Tracking', icon: Target },
    { to: '/design#analytics', label: 'Analytics', icon: BarChart3 },
    { to: '/design#finance', label: 'Finance', icon: Wallet },
  ] },
  { title: 'Account', items: [
    { to: '/design#notifications', label: 'Notifications', icon: Bell },
    { to: '/design#support', label: 'Support', icon: LifeBuoy },
    { to: '/design#team', label: 'Team', icon: Users },
    { to: '/design#settings', label: 'Settings', icon: Settings },
  ] },
];

interface SpecimenRow { id: string; name: string; offer: string; status: string; clicks: number; spend: string; revenue: string }
const specimenRows: SpecimenRow[] = [
  { id: 'c1', name: 'DE · Native · Finance lead', offer: 'Offer #1042', status: 'ACTIVE', clicks: 18234, spend: '412050', revenue: '598000' },
  { id: 'c2', name: 'PL · Push · Sweepstakes', offer: 'Offer #1188', status: 'PENDING_REVIEW', clicks: 0, spend: '0', revenue: '0' },
  { id: 'c3', name: 'BR · Meta · Nutra trial', offer: 'Offer #0977', status: 'PAUSED', clicks: 6120, spend: '180000', revenue: '96000' },
  { id: 'c4', name: 'US · Search · Insurance', offer: 'Offer #1201', status: 'REJECTED', clicks: 0, spend: '0', revenue: '0' },
];

const formSchema = z.object({
  name: z.string().min(3, 'At least 3 characters'),
  budget: z.string().refine((v) => { try { return parseDecimal(v, 'USD') > 0n; } catch { return false; } }, 'Enter an amount like 250.00'),
  source: z.string().min(1, 'Choose a traffic source'),
  notes: z.string().max(500).optional(),
});

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-16">
      <h2 className="mb-3 text-xs font-medium tracking-wider text-fg-subtle uppercase">{title}</h2>
      {children}
    </section>
  );
}

export default function DesignSystemPage() {
  const [range, setRange] = useState<DateRange>(rangeFromPreset('30d'));
  const [sort, setSort] = useState<SortState>({ key: 'spend', dir: 'desc' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState('overview');
  const [confirm, setConfirm] = useState(false);
  const [q, setQ] = useState('');
  const form = useForm<z.infer<typeof formSchema>>({ resolver: zodResolver(formSchema), defaultValues: { name: '', budget: '', source: '', notes: '' } });

  const columns: Column<SpecimenRow>[] = [
    { id: 'name', header: 'Campaign', cell: (r) => <span className="font-medium">{r.name}</span> },
    { id: 'offer', header: 'Offer', cell: (r) => <span className="text-fg-muted">{r.offer}</span>, hideBelow: 'md' },
    { id: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
    { id: 'clicks', header: 'Clicks', numeric: true, sortKey: 'clicks', cell: (r) => r.clicks.toLocaleString('en-US'), hideBelow: 'sm' },
    { id: 'spend', header: 'Spend', numeric: true, sortKey: 'spend', cell: (r) => <Money value={formatMoney(r.spend, 'USD')} /> },
    { id: 'profit', header: 'Profit', numeric: true, hideBelow: 'lg', cell: (r) => {
      const p = BigInt(r.revenue) - BigInt(r.spend);
      return <span className={p > 0n ? 'text-success' : p < 0n ? 'text-danger' : 'text-fg-muted'}>{formatMoney(p, 'USD', { sign: true })}</span>;
    } },
    { id: 'actions', header: <span className="sr-only">Actions</span>, width: '44px', cell: (r) => (
      <ActionMenu actions={[
        { label: 'Pause', icon: <Pause className="size-3.5" />, onSelect: () => toast(`Specimen: pause ${r.name}`), disabled: r.status !== 'ACTIVE' },
        { label: 'Resume', icon: <Play className="size-3.5" />, onSelect: () => toast('Specimen: resume'), disabled: r.status !== 'PAUSED' },
        { label: 'Cancel campaign', icon: <XCircle className="size-3.5" />, danger: true, separatorBefore: true, onSelect: () => setConfirm(true) },
      ]} />
    ) },
  ];

  return (
    <AppShell
      sections={nav}
      areaLabel="Design system"
      topbar={
        <>
          <Tooltip content="Notifications"><Button variant="ghost" size="icon" aria-label="Notifications"><Bell className="size-4" /></Button></Tooltip>
          <div className="flex size-7 items-center justify-center rounded-full bg-elevated text-xs font-medium">AK</div>
        </>
      }
    >
      <PageHeader
        title="Design system"
        description="Reference specimens for VYRA components. Development builds only; values are illustrative."
        actions={<><Button>Export</Button><Button variant="primary" icon={<Plus className="size-3.5" />}>New campaign</Button></>}
      />

      <div className="flex flex-col gap-10">
        <Section id="tokens" title="Color tokens">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              ['bg', '#0B0D12'], ['surface', '#151922'], ['elevated', '#1D2330'], ['border', '#252A35'], ['accent', '#8B7CFF'],
              ['success', '#35D6B0'], ['danger', '#F16D75'], ['warning', '#E9B768'], ['fg', '#E7EAF0'], ['fg-muted', '#A1A7B5'],
            ].map(([n, hex]) => (
              <div key={n} className="overflow-hidden rounded-md border border-border">
                <div className="h-10" style={{ background: hex }} />
                <div className="bg-surface px-2 py-1.5"><p className="text-xs text-fg">{n}</p><p className="font-mono text-2xs text-fg-subtle">{hex}</p></div>
              </div>
            ))}
          </div>
        </Section>

        <Section id="type" title="Typography">
          <Panel bodyClassName="flex flex-col gap-3 p-4">
            <p className="text-4xl font-semibold tracking-tight sm:text-display">Take Control of Your Traffic.</p>
            <p className="text-lg font-semibold tracking-tight">Section heading (app)</p>
            <p className="text-sm text-fg">Body text for operational screens, 14/20.</p>
            <p className="text-xs text-fg-muted">Secondary label text, 12/16.</p>
            <p className="tabular text-lg font-semibold">$1,204,330.50 · 18,234 · 3.27%</p>
          </Panel>
        </Section>

        <Section id="dashboard" title="KPI strip and filters">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <DateRangeFilter value={range} onChange={setRange} />
            <span className="text-xs text-fg-subtle tabular">{range.from} → {range.to}</span>
          </div>
          <StatStrip items={[
            { label: 'Available balance', value: formatMoney('1250000', 'USD') },
            { label: 'Reserved', value: formatMoney('412050', 'USD') },
            { label: 'Spend', value: formatMoney('592050', 'USD') },
            { label: 'Revenue', value: formatMoney('694000', 'USD') },
            { label: 'Net profit', value: <span className="text-success">{formatMoney('101950', 'USD', { sign: true })}</span>, delta: { value: '+4.1 pp', positive: true } },
            { label: 'ROI', value: '17.2%' },
          ]} />
          <div className="mt-3"><StatStrip loading items={[{ label: 'Loading state', value: '' }, { label: 'Conversions', value: '' }, { label: 'Approved', value: '' }]} /></div>
        </Section>

        <Section id="campaigns" title="Data table">
          <Panel title="Campaigns" description="Server-side sort and pagination; ↑/↓ and Enter on rows" actions={<Badge tone="accent">{selected.size} selected</Badge>}>
            <FilterBar active={!!q} onClear={() => setQ('')}>
              <SearchInput value={q} onChange={setQ} placeholder="Search campaigns" />
              <div className="w-40"><NativeSelect aria-label="Status" defaultValue=""><option value="">All statuses</option><option>Active</option><option>Paused</option></NativeSelect></div>
            </FilterBar>
            <DataTable
              caption="Campaign specimens"
              columns={columns}
              rows={specimenRows.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()))}
              rowKey={(r) => r.id}
              sort={sort}
              onSortChange={setSort}
              selectable
              selected={selected}
              onSelectedChange={setSelected}
              onRowOpen={(r) => toast(`Specimen: open ${r.name}`)}
              pagination={{ hasPrev: false, hasNext: true, onPrev: () => {}, onNext: () => toast('Specimen: next page'), label: '1–4' }}
              empty={<EmptyState title="No campaigns match" description="Try a different search." />}
            />
          </Panel>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <Panel title="Loading"><DataTable columns={columns.slice(0, 4)} rows={undefined} loading rowKey={(r) => r.id} /></Panel>
            <Panel title="Error"><DataTable columns={columns.slice(0, 4)} rows={undefined} rowKey={(r) => r.id} error={Object.assign(new Error('Could not load campaigns.'), { requestId: 'req_01J…' })} onRetry={() => toast('Specimen: retry')} /></Panel>
          </div>
        </Section>

        <Section id="forms" title="Forms (React Hook Form + Zod)">
          <Panel bodyClassName="p-4">
            <form
              noValidate
              className="grid max-w-2xl gap-4 sm:grid-cols-2"
              onSubmit={form.handleSubmit((v) => toast.success('Specimen form is valid', { description: `Budget ${formatMoney(parseDecimal(v.budget, 'USD'), 'USD')}` }))}
            >
              <Field label="Campaign name" required error={form.formState.errors.name?.message}><Input {...form.register('name')} /></Field>
              <Field label="Total budget" required error={form.formState.errors.budget?.message} hint="USD, two decimals"><Input inputMode="decimal" trailing="USD" {...form.register('budget')} /></Field>
              <Field label="Traffic source" required error={form.formState.errors.source?.message}>
                <NativeSelect {...form.register('source')}><option value="">Select…</option><option value="native">Native Advertising</option><option value="push">Push Notifications</option></NativeSelect>
              </Field>
              <Field label="Disabled field" hint="Read-only after approval"><Input disabled value="Offer #1042" readOnly /></Field>
              <Field label="Internal notes" className="sm:col-span-2" error={form.formState.errors.notes?.message}><Textarea {...form.register('notes')} /></Field>
              <div className="flex items-center gap-4 sm:col-span-2">
                <Checkbox label="Save as draft" defaultChecked />
              </div>
              <div className="flex gap-2 sm:col-span-2"><Button type="submit" variant="primary">Validate</Button><Button onClick={() => form.reset()}>Reset</Button></div>
            </form>
          </Panel>
        </Section>

        <Section id="buttons" title="Buttons, badges, alerts">
          <Panel bodyClassName="flex flex-col gap-4 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary">Primary</Button><Button>Secondary</Button><Button variant="ghost">Ghost</Button>
              <Button variant="danger">Danger</Button><Button variant="link">Link</Button><Button loading>Saving</Button>
              <Button size="sm">Small</Button><Button size="lg" variant="primary">Large</Button><Button disabled>Disabled</Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'REJECTED', 'SUSPENDED', 'COMPLETED', 'AWAITING_PAYMENT', 'PAID', 'REVERSED', 'NOT_CONFIGURED', 'CONNECTED', 'DEGRADED'].map((s) => <StatusBadge key={s} status={s} />)}
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              <InlineAlert tone="warning" title="Insufficient available balance">Required budget exceeds available funds by $120.00. Deposit funds or reduce the budget.</InlineAlert>
              <InlineAlert tone="info" title="Integration not configured">Payments via this provider are unavailable until credentials are added by an administrator.</InlineAlert>
            </div>
          </Panel>
        </Section>

        <Section id="overlays" title="Tabs, dialogs, toasts">
          <Panel bodyClassName="p-4">
            <Tabs value={tab} onValueChange={setTab} tabs={[
              { value: 'overview', label: 'Overview' }, { value: 'performance', label: 'Performance' }, { value: 'conversions', label: 'Conversions', count: 128 },
              { value: 'finance', label: 'Finance' }, { value: 'activity', label: 'Activity log' },
            ]}>
              <TabPanel value="overview">
                <KeyValue items={[['Offer', 'Offer #1042 · Finance lead'], ['Buying model', 'CPC'], ['Payout model', 'CPL · $14.00'], ['Schedule', '1 Dec 2026 – 31 Dec 2026, Europe/Berlin'], ['Internal notes', null]]} />
              </TabPanel>
              <TabPanel value="performance"><div className="flex flex-col gap-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-40 w-full" /></div></TabPanel>
              <TabPanel value="conversions"><EmptyState title="No conversions in this period" description="Conversions appear after the network sends a postback." /></TabPanel>
              <TabPanel value="finance"><ErrorState title="Ledger unavailable" error="The finance service did not respond." /></TabPanel>
              <TabPanel value="activity"><p className="text-sm text-fg-muted">Activity specimen.</p></TabPanel>
            </Tabs>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
              <Dialog title="Request changes" description="The buyer will see this message." trigger={<Button>Open dialog</Button>}
                footer={<><Button>Cancel</Button><Button variant="primary">Send</Button></>}>
                <Field label="Message"><Textarea /></Field>
              </Dialog>
              <Button variant="danger" onClick={() => setConfirm(true)}>Confirm with reason</Button>
              <Button onClick={() => toast.success('Campaign approved', { description: 'Budget of $4,120.50 reserved.' })}>Success toast</Button>
              <Button onClick={() => toast.error('Withdrawal rejected', { description: 'Request ID req_01J…' })}>Error toast</Button>
            </div>
          </Panel>
        </Section>
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Cancel campaign?"
        description="Traffic stops immediately and the unused reserved budget is released to the available balance."
        confirmLabel="Cancel campaign"
        tone="danger"
        reasonRequired
        onConfirm={(reason) => { setConfirm(false); toast(`Specimen: cancelled (${reason})`); }}
      />
    </AppShell>
  );
}
