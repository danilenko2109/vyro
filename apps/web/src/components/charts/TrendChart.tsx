import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { EmptyState, Skeleton } from '@/components/ui';

export interface Series { key: string; label: string; color: 'series-1' | 'series-2' }

/** SVG presentation attributes do not resolve CSS variables, so marks use the token values directly (kept in sync with --color-series-*). */
const SERIES_HEX = { 'series-1': '#338ced', 'series-2': '#e76624' } as const;

/**
 * Time-series line chart: one y-axis, 2px lines, recessive grid, crosshair tooltip, a legend when
 * there are two series. Values are pre-computed by the API; `format` only renders them.
 */
export function TrendChart({ data, series, format, loading, height = 220, label }: {
  data: Array<Record<string, number | string>> | undefined; series: Series[]; format: (v: number) => string; loading?: boolean; height?: number; label: string;
}) {
  if (loading) return <div style={{ height }}><Skeleton className="h-full w-full" /></div>;
  if (!data?.length) return <div style={{ height }} className="grid place-items-center"><EmptyState title="No data for this period" /></div>;
  return (
    <figure aria-label={label} className="m-0">
      {series.length > 1 && (
        <figcaption className="mb-2 flex flex-wrap gap-4 text-xs text-fg-muted">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-[3px] w-3 rounded-full" style={{ background: SERIES_HEX[s.color] }} aria-hidden />
              {s.label}
            </span>
          ))}
        </figcaption>
      )}
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="#252a35" />
            <XAxis dataKey="date" tickLine={false} axisLine={{ stroke: '#252a35' }} tick={{ fill: '#6b7284', fontSize: 11 }} tickFormatter={(d: string) => d.slice(5)} minTickGap={24} />
            <YAxis tickLine={false} axisLine={false} tick={{ fill: '#6b7284', fontSize: 11 }} tickFormatter={(v: number) => format(v)} width={64} />
            <Tooltip cursor={{ stroke: '#323846', strokeWidth: 1 }} content={(p: TooltipContentProps<ValueType, NameType>) => <ChartTooltip {...p} series={series} format={format} />} />
            {series.map((s) => (
              <Line key={s.key} type="linear" dataKey={s.key} name={s.label} stroke={SERIES_HEX[s.color]} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#151922', fill: SERIES_HEX[s.color] }} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

function ChartTooltip({ active, payload, label, series, format }: TooltipContentProps<ValueType, NameType> & { series: Series[]; format: (v: number) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-elevated px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 text-fg-muted">{String(label)}</p>
      {series.map((s) => {
        const p = payload.find((x) => x.dataKey === s.key);
        return (
          <p key={s.key} className="flex items-center gap-2 text-fg">
            <span className="size-2 rounded-full" style={{ background: SERIES_HEX[s.color] }} aria-hidden />
            <span className="text-fg-muted">{s.label}</span>
            <span className="tabular ml-auto">{p ? format(Number(p.value)) : '—'}</span>
          </p>
        );
      })}
    </div>
  );
}
