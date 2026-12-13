import { useState } from 'react';
import { minorUnits } from '@vyra/shared';
import { DataTable, DateRangeFilter, ErrorState, FilterBar, NativeSelect, PageHeader, Panel, rangeFromPreset, type Column, type DateRange } from '@/components/ui';
import { TrendChart } from '@/components/charts/TrendChart';
import { useAuth } from '@/lib/auth';
import { useReference, useTrafficSources } from '@/lib/hooks';
import { dailySeries, ratioPercent, useStats, type GroupBy } from '@/lib/stats';
import { formatInt, formatMoney } from '@/lib/format';
import type { StatsRow } from '@/lib/types';

const GROUPS: Array<[GroupBy, string]> = [['date', 'Day'], ['campaign', 'Campaign'], ['offer', 'Offer'], ['country', 'Country'], ['device', 'Device'], ['trafficSource', 'Traffic source']];

export default function ReportsPage() {
  const me = useAuth((s) => s.me)!;
  const base = me.memberships.find((m) => m.membershipId === me.activeMembershipId)?.organization.baseCurrency ?? 'USD';
  const [range, setRange] = useState<DateRange>(() => rangeFromPreset('30d'));
  const [groupBy, setGroupBy] = useState<GroupBy>('date');
  const stats = useStats({ from: range.from, to: range.to, groupBy });
  const daily = useStats({ from: range.from, to: range.to, groupBy: 'date' });
  const ref = useReference();
  const sources = useTrafficSources();
  const label = (r: StatsRow) => {
    if (groupBy === 'country') return r.key ? (ref.data?.countries.find((c) => c.code === r.key)?.name ?? r.key) : 'Unknown';
    if (groupBy === 'trafficSource') return sources.data?.find((s) => s.id === r.key)?.name ?? r.key;
    if (groupBy === 'device') return r.key ? r.key[0]!.toUpperCase() + r.key.slice(1) : 'Unknown';
    return r.key;
  };
  const money = (k: keyof StatsRow) => (r: StatsRow) => formatMoney(r[k] as string, r.currency);
  const columns: Column<StatsRow>[] = [
    { id: 'key', header: GROUPS.find(([g]) => g === groupBy)![1], cell: (r) => <span className="font-medium text-fg">{label(r)}{r.currency !== base && <span className="ml-1 text-xs text-fg-subtle">{r.currency}</span>}</span> },
    { id: 'clicks', header: 'Clicks', numeric: true, align: 'right', cell: (r) => formatInt(r.clicks) },
    { id: 'unique', header: 'Unique', numeric: true, align: 'right', hideBelow: 'lg', cell: (r) => formatInt(r.uniqueClicks) },
    { id: 'conv', header: 'Conversions', numeric: true, align: 'right', cell: (r) => formatInt(r.conversions) },
    { id: 'cr', header: 'CR', numeric: true, align: 'right', cell: (r) => ratioPercent(r.conversionRate) },
    { id: 'approved', header: 'Approved', numeric: true, align: 'right', hideBelow: 'md', cell: (r) => formatInt(r.approvedConversions) },
    { id: 'revenue', header: 'Approved revenue', numeric: true, align: 'right', cell: money('approvedRevenueMinor') },
    { id: 'spend', header: 'Spend', numeric: true, align: 'right', hideBelow: 'md', cell: money('spendMinor') },
    { id: 'profit', header: 'Profit', numeric: true, align: 'right', cell: (r) => <span className={r.profitMinor.startsWith('-') ? 'text-danger' : ''}>{formatMoney(r.profitMinor, r.currency, { sign: true })}</span> },
    { id: 'epc', header: 'EPC', numeric: true, align: 'right', hideBelow: 'lg', cell: (r) => (r.epcMinor == null ? '—' : formatMoney(BigInt(Math.round(Number(r.epcMinor))), r.currency)) },
    { id: 'roi', header: 'ROI', numeric: true, align: 'right', hideBelow: 'lg', cell: (r) => ratioPercent(r.roi) },
  ];
  const rows = groupBy === 'date' ? [...(stats.data ?? [])].reverse() : stats.data;
  return (
    <>
      <PageHeader title="Reports" description="Clicks, conversions, revenue and spend. Revenue counts approved conversions." />
      <FilterBar>
        <DateRangeFilter value={range} onChange={setRange} />
        <NativeSelect aria-label="Group by" className="w-44" value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>{GROUPS.map(([g, l]) => <option key={g} value={g}>By {l.toLowerCase()}</option>)}</NativeSelect>
      </FilterBar>
      <Panel title="Daily revenue and spend" className="mt-4">
        {daily.error ? <ErrorState error={daily.error} onRetry={() => daily.refetch()} /> : (
          <TrendChart label="Approved revenue and spend per day" loading={daily.isLoading} data={dailySeries(daily.data, base, range.from, range.to)}
            format={(v) => formatMoney(BigInt(Math.round(v * 10 ** minorUnits(base))), base, { compact: true })}
            series={[{ key: 'revenue', label: 'Approved revenue', color: 'series-1' }, { key: 'spend', label: 'Spend', color: 'series-2' }]} />
        )}
      </Panel>
      <div className="mt-4">
        <DataTable columns={columns} rows={rows} rowKey={(r) => `${r.key}:${r.currency}`} loading={stats.isLoading} error={stats.error} onRetry={() => stats.refetch()} dense
          empty={<div className="py-10 text-center text-sm text-fg-muted">No traffic in this period.</div>} />
      </div>
    </>
  );
}
