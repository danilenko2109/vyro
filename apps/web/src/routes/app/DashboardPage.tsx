import { useMemo } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button, EmptyState, ErrorState, Money, PageHeader, Panel, Skeleton, StatStrip, StatusBadge, rangeFromPreset } from '@/components/ui';
import { TrendChart } from '@/components/charts/TrendChart';
import { apiPage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useWallet } from '@/lib/hooks';
import { dailySeries, totals, useStats } from '@/lib/stats';
import { formatInt, formatMoney } from '@/lib/format';
import { minorUnits } from '@vyra/shared';
import type { Campaign } from '@/lib/types';

export default function DashboardPage() {
  const me = useAuth((s) => s.me)!;
  const base = me.memberships.find((m) => m.membershipId === me.activeMembershipId)?.organization.baseCurrency ?? 'USD';
  const wallet = useWallet();
  const range = useMemo(() => rangeFromPreset('30d'), []);
  const stats = useStats({ from: range.from, to: range.to, groupBy: 'date' });
  const campaigns = useQuery({ queryKey: ['campaigns', 'recent'], queryFn: () => apiPage<Campaign>('/campaigns', { query: { limit: 6 } }) });
  const bal = wallet.data?.balances.find((b) => b.currency === base);
  const zero = '0';
  const t = totals(stats.data, base);
  const series = dailySeries(stats.data, base, range.from, range.to);
  const money = (v: number) => formatMoney(BigInt(Math.round(v * 10 ** minorUnits(base))), base, { compact: true });

  return (
    <>
      <PageHeader title={`Welcome, ${me.displayName.split(' ')[0]}`} description="Your balances and the last 30 days at a glance."
        actions={<Button asChild icon={<Plus className="size-4" />}><Link to="/app/offers">New campaign</Link></Button>} />
      {wallet.error ? <ErrorState error={wallet.error} onRetry={() => wallet.refetch()} /> : (
        <StatStrip loading={wallet.isLoading} items={[
          { label: 'Available', value: <Money value={formatMoney(bal?.availableMinor ?? zero, base)} />, hint: 'Can be used for campaigns or withdrawn' },
          { label: 'Reserved', value: <Money value={formatMoney(bal?.reservedMinor ?? zero, base)} />, hint: 'Held for running campaigns' },
          { label: 'Pending earnings', value: <Money value={formatMoney(bal?.pendingEarningsMinor ?? zero, base)} />, hint: 'Conversions awaiting approval' },
          { label: 'Approved earnings', value: <Money value={formatMoney(bal?.approvedEarningsMinor ?? zero, base)} />, hint: 'Become available at settlement' },
        ]} />
      )}

      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <Panel title="Revenue and spend" description="Approved revenue vs. recorded spend, last 30 days" className="xl:col-span-2">
          {stats.error ? <ErrorState error={stats.error} onRetry={() => stats.refetch()} /> : (
            <>
              <div className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Kpi label="Clicks" value={formatInt(t.clicks)} loading={stats.isLoading} />
                <Kpi label="Conversions" value={formatInt(t.conversions)} loading={stats.isLoading} />
                <Kpi label="Approved revenue" value={formatMoney(t.approvedRevenueMinor, base)} loading={stats.isLoading} />
                <Kpi label="Profit" value={formatMoney(t.profitMinor, base, { sign: true })} loading={stats.isLoading} />
              </div>
              <TrendChart label="Approved revenue and spend per day" loading={stats.isLoading} data={series} format={money}
                series={[{ key: 'revenue', label: 'Approved revenue', color: 'series-1' }, { key: 'spend', label: 'Spend', color: 'series-2' }]} />
            </>
          )}
        </Panel>
        <Panel title="Clicks" description="Per day, last 30 days">
          <TrendChart label="Clicks per day" loading={stats.isLoading} data={series} format={(v) => formatInt(Math.round(v))} series={[{ key: 'clicks', label: 'Clicks', color: 'series-1' }]} />
        </Panel>
      </div>

      <Panel title="Recent campaigns" className="mt-5" actions={<Button asChild variant="ghost" size="sm"><Link to="/app/campaigns">View all</Link></Button>}>
        {campaigns.isLoading ? <Skeleton className="h-24" /> : campaigns.error ? <ErrorState error={campaigns.error} onRetry={() => campaigns.refetch()} /> : !campaigns.data?.data.length ? (
          <EmptyState title="No campaigns yet" description="Pick an offer from the catalog to create your first campaign." action={<Button asChild><Link to="/app/offers">Browse offers</Link></Button>} />
        ) : (
          <ul className="divide-y divide-border">
            {campaigns.data.data.map((c) => (
              <li key={c.id}>
                <Link to={`/app/campaigns/${c.id}`} className="flex items-center gap-3 py-2.5 hover:text-accent">
                  <span className="min-w-0 flex-1 truncate text-sm">{c.name}<span className="ml-2 text-xs text-fg-subtle">#{c.publicId} · {c.offer.name}</span></span>
                  {c.budget && <span className="tabular hidden text-xs text-fg-muted sm:inline">{formatMoney(c.budget.spentMinor, c.budget.currency)} / {formatMoney(c.budget.totalBudgetMinor, c.budget.currency)}</span>}
                  <StatusBadge status={c.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

function Kpi({ label, value, loading }: { label: string; value: string; loading?: boolean }) {
  return (
    <div>
      <p className="text-xs text-fg-muted">{label}</p>
      {loading ? <Skeleton className="mt-1 h-6 w-20" /> : <p className="tabular mt-0.5 text-lg font-semibold text-fg">{value}</p>}
    </div>
  );
}
