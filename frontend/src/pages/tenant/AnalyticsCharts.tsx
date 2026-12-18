import { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { cn } from '../../lib/cn';

export type ChartPoint = { name: string; value: number };

export interface MultiSeriesConfig {
  key: string;
  label: string;
  color: string;
}

export type ChartKind = 'area' | 'line' | 'bar';

interface ChartPalette {
  grid: string;
  axis: string;
  tick: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  tooltipMuted: string;
}

function useChartPalette(): ChartPalette {
  return {
    grid: 'var(--chart-grid)',
    axis: 'var(--chart-axis)',
    tick: 'var(--chart-tick)',
    tooltipBg: 'var(--chart-tooltip-bg)',
    tooltipBorder: 'var(--chart-tooltip-border)',
    tooltipText: 'var(--color-ink)',
    tooltipMuted: 'var(--chart-tick)',
  };
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number | string;
    color?: string;
  }>;
  label?: string;
  palette: ChartPalette;
}

function CustomChartTooltip({ active, payload, label, palette }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div
      style={{
        backgroundColor: palette.tooltipBg,
        borderColor: palette.tooltipBorder,
        color: palette.tooltipText,
      }}
      className="rounded-[8px] border px-3 py-2 text-xs shadow-[var(--shadow-md)]"
    >
      {label !== undefined && label !== '' && (
        <p style={{ color: palette.tooltipMuted }} className="mb-1 text-[11px] font-medium">
          {label}
        </p>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={`${entry.name ?? 'item'}-${idx}`} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: entry.color || 'var(--chart-brand)' }}
              />
              <span style={{ color: palette.tooltipMuted }}>{entry.name}</span>
            </span>
            <span className="font-semibold tabular-nums">
              {typeof entry.value === 'number' ? entry.value.toLocaleString() : entry.value ?? '—'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ChartModeButtons({
  value,
  onChange,
  options = ['area', 'line', 'bar'],
}: {
  value: ChartKind;
  onChange: (next: ChartKind) => void;
  options?: ChartKind[];
}) {
  const labels: Record<ChartKind, string> = {
    area: 'Area',
    line: 'Line',
    bar: 'Bar',
  };
  return (
    <div
      role="group"
      aria-label="Chart visualization mode"
      className="inline-flex items-center rounded-[7px] border border-border bg-surface-subtle p-0.5"
    >
      {options.map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => onChange(mode)}
          aria-pressed={value === mode}
          className={cn(
            'rounded-[5px] px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
            value === mode
              ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
              : 'text-muted hover:text-ink',
          )}
        >
          {labels[mode]}
        </button>
      ))}
    </div>
  );
}

export function SingleSeriesChart({
  rows,
  kind = 'bar',
  allowTypeToggle = false,
  emptyLabel = 'No persisted records in this period.',
  height = 250,
  barColor = 'var(--chart-brand)',
  seriesLabel = 'Count',
}: {
  rows: ChartPoint[];
  kind?: ChartKind;
  allowTypeToggle?: boolean;
  emptyLabel?: string;
  height?: number;
  barColor?: string;
  seriesLabel?: string;
}) {
  const palette = useChartPalette();
  const [activeKind, setActiveKind] = useState<ChartKind>(kind);
  const [animatedOnce, setAnimatedOnce] = useState(false);

  const displayKind = allowTypeToggle ? activeKind : kind;

  if (!rows.length) {
    return (
      <div className="flex h-44 items-center justify-center rounded-[8px] border border-dashed border-border bg-surface-subtle px-4 text-center text-xs text-muted">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {allowTypeToggle && (
        <div className="flex justify-end">
          <ChartModeButtons value={activeKind} onChange={setActiveKind} />
        </div>
      )}
      <div style={{ height, width: '100%', minWidth: 0 }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180} debounce={50}>
          {displayKind === 'area' ? (
            <AreaChart data={rows} margin={{ top: 8, right: 14, left: -12, bottom: 0 }}>
              <defs>
                <linearGradient id={`area-fill-${seriesLabel.replace(/\W+/g, '')}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={barColor} stopOpacity={0.26} />
                  <stop offset="95%" stopColor={barColor} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={{ stroke: palette.axis }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomChartTooltip palette={palette} />} />
              <Area
                type="monotone"
                dataKey="value"
                name={seriesLabel}
                stroke={barColor}
                strokeWidth={2}
                fill={`url(#area-fill-${seriesLabel.replace(/\W+/g, '')})`}
                isAnimationActive={!animatedOnce}
                onAnimationEnd={() => setAnimatedOnce(true)}
              />
            </AreaChart>
          ) : displayKind === 'line' ? (
            <LineChart data={rows} margin={{ top: 8, right: 14, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={{ stroke: palette.axis }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomChartTooltip palette={palette} />} />
              <Line
                type="monotone"
                dataKey="value"
                name={seriesLabel}
                stroke={barColor}
                strokeWidth={2}
                dot={{ r: 3, strokeWidth: 0, fill: barColor }}
                activeDot={{ r: 5 }}
                isAnimationActive={!animatedOnce}
                onAnimationEnd={() => setAnimatedOnce(true)}
              />
            </LineChart>
          ) : (
            <BarChart data={rows} margin={{ top: 8, right: 14, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={{ stroke: palette.axis }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomChartTooltip palette={palette} />} />
              <Bar
                dataKey="value"
                name={seriesLabel}
                fill={barColor}
                radius={[4, 4, 0, 0]}
                isAnimationActive={!animatedOnce}
                onAnimationEnd={() => setAnimatedOnce(true)}
              />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function MultiSeriesLineChart({
  rows,
  xKey,
  series,
  kind = 'area',
  allowTypeToggle = true,
  allowSeriesToggle = true,
  emptyLabel = 'No persisted trend records in this period.',
  height = 270,
}: {
  rows: Array<Record<string, string | number | null | undefined>>;
  xKey: string;
  series: MultiSeriesConfig[];
  kind?: ChartKind;
  allowTypeToggle?: boolean;
  allowSeriesToggle?: boolean;
  emptyLabel?: string;
  height?: number;
}) {
  const palette = useChartPalette();
  const [chartKind, setChartKind] = useState<ChartKind>(kind);
  const [hiddenKeys, setHiddenKeys] = useState<Record<string, boolean>>({});
  const [animatedOnce, setAnimatedOnce] = useState(false);

  const visibleSeries = series.filter((s) => !hiddenKeys[s.key]);
  const effectiveSeries = visibleSeries.length > 0 ? visibleSeries : series.slice(0, 1);

  const toggleSeries = (key: string) => {
    setHiddenKeys((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      const remaining = series.filter((s) => !next[s.key]);
      if (remaining.length === 0) return prev;
      return next;
    });
  };

  if (!rows.length) {
    return (
      <div className="flex h-48 items-center justify-center rounded-[8px] border border-dashed border-border bg-surface-subtle px-4 text-center text-xs text-muted">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {(allowSeriesToggle || allowTypeToggle) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {allowSeriesToggle ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {series.map((s) => {
                const hidden = Boolean(hiddenKeys[s.key]);
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => toggleSeries(s.key)}
                    aria-pressed={!hidden}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-opacity cursor-pointer',
                      hidden
                        ? 'border-border bg-surface-subtle text-muted opacity-55'
                        : 'border-border bg-surface text-ink shadow-[var(--shadow-xs)]',
                    )}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    <span>{s.label}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div />
          )}
          {allowTypeToggle && (
            <ChartModeButtons value={chartKind} onChange={setChartKind} />
          )}
        </div>
      )}

      <div style={{ height, width: '100%', minWidth: 0 }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180} debounce={50}>
          {chartKind === 'area' ? (
            <AreaChart data={rows} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
              <defs>
                {effectiveSeries.map((s) => (
                  <linearGradient key={s.key} id={`multi-area-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={s.color} stopOpacity={0.22} />
                    <stop offset="95%" stopColor={s.color} stopOpacity={0.01} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis
                dataKey={xKey}
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={{ stroke: palette.axis }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomChartTooltip palette={palette} />} />
              {effectiveSeries.map((s) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={2}
                  fill={`url(#multi-area-${s.key})`}
                  connectNulls={false}
                  isAnimationActive={!animatedOnce}
                  onAnimationEnd={() => setAnimatedOnce(true)}
                />
              ))}
            </AreaChart>
          ) : chartKind === 'bar' ? (
            <BarChart data={rows} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis
                dataKey={xKey}
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={{ stroke: palette.axis }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomChartTooltip palette={palette} />} />
              {effectiveSeries.map((s) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={s.color}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={!animatedOnce}
                  onAnimationEnd={() => setAnimatedOnce(true)}
                />
              ))}
            </BarChart>
          ) : (
            <LineChart data={rows} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis
                dataKey={xKey}
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={{ stroke: palette.axis }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: palette.tick, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomChartTooltip palette={palette} />} />
              {effectiveSeries.map((s) => (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={rows.length <= 20 ? { r: 2.5 } : false}
                  connectNulls={false}
                  isAnimationActive={!animatedOnce}
                  onAnimationEnd={() => setAnimatedOnce(true)}
                />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function MultiSeriesBarChart({
  rows,
  xKey,
  series,
  emptyLabel = 'No comparison data in this period.',
  height = 260,
}: {
  rows: Array<Record<string, string | number | null | undefined>>;
  xKey: string;
  series: MultiSeriesConfig[];
  emptyLabel?: string;
  height?: number;
}) {
  const palette = useChartPalette();
  const [animatedOnce, setAnimatedOnce] = useState(false);

  if (!rows.length) {
    return (
      <div className="flex h-44 items-center justify-center rounded-[8px] border border-dashed border-border bg-surface-subtle px-4 text-center text-xs text-muted">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div style={{ height, width: '100%', minWidth: 0 }}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180} debounce={50}>
        <BarChart data={rows} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
          <XAxis
            dataKey={xKey}
            tick={{ fill: palette.tick, fontSize: 11 }}
            axisLine={{ stroke: palette.axis }}
            tickLine={false}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: palette.tick, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip content={<CustomChartTooltip palette={palette} />} />
          {series.map((s) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              fill={s.color}
              radius={[4, 4, 0, 0]}
              isAnimationActive={!animatedOnce}
              onAnimationEnd={() => setAnimatedOnce(true)}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DonutChart({
  rows,
  height = 280,
  emptyLabel = 'No records available in this period.',
}: {
  rows: ChartPoint[];
  height?: number;
  emptyLabel?: string;
}) {
  const palette = useChartPalette();
  const [animatedOnce, setAnimatedOnce] = useState(false);
  const colors = ['var(--chart-brand)', 'var(--chart-teal)', 'var(--chart-amber)', 'var(--chart-red)', 'var(--chart-tick)'];
  const valid = rows.filter((r) => Number.isFinite(r.value) && r.value > 0);
  const total = valid.reduce((sum, row) => sum + row.value, 0);

  if (!total) {
    return (
      <div className="flex h-44 items-center justify-center rounded-[8px] border border-dashed border-border bg-surface-subtle px-4 text-center text-xs text-muted">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="relative min-w-0" style={{ height: Math.max(200, height - 36) }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <PieChart>
            <Pie
              data={valid}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius="55%"
              outerRadius="82%"
              paddingAngle={3}
              stroke="none"
              isAnimationActive={!animatedOnce}
              onAnimationEnd={() => setAnimatedOnce(true)}
            >
              {valid.map((row, i) => (
                <Cell key={row.name} fill={colors[i % colors.length]} />
              ))}
            </Pie>
            <Tooltip content={<CustomChartTooltip palette={palette} />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[11px] font-medium text-muted">Total</span>
          <span className="text-lg font-semibold text-ink tabular-nums">
            {total.toLocaleString()}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 text-[11px]">
        {valid.map((row, i) => (
          <div key={row.name} className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: colors[i % colors.length] }}
            />
            <span className="text-muted">{row.name}</span>
            <span className="font-semibold text-ink tabular-nums">
              {row.value.toLocaleString()}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
