import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export type ChartPoint = { name: string; value: number };

export interface MultiSeriesConfig {
  key: string;
  label: string;
  color: string;
}

const tooltipStyle = {
  backgroundColor: '#FFFFFF',
  borderColor: '#E5E7EB',
  borderRadius: '8px',
  fontSize: '12px',
};

export function SingleSeriesChart({
  rows,
  kind = 'bar',
  emptyLabel = 'No persisted records in this period.',
  height = 250,
  barColor = '#5E6AD2',
}: {
  rows: ChartPoint[];
  kind?: 'bar' | 'line';
  emptyLabel?: string;
  height?: number;
  barColor?: string;
}) {
  if (!rows.length) {
    return (
      <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-[#E5E7EB] bg-[#FAFBFC] px-4 text-center text-xs text-[#6B7280]">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div style={{ height, width: '100%', minWidth: 0 }}>
      <ResponsiveContainer width="100%" height="100%">
        {kind === 'line' ? (
          <LineChart data={rows} margin={{ top: 8, right: 14, left: -12, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#ECEEF1" />
            <XAxis
              dataKey="name"
              tick={{ fill: '#6B7280', fontSize: 11 }}
              axisLine={{ stroke: '#E5E7EB' }}
              tickLine={false}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fill: '#6B7280', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip contentStyle={tooltipStyle} />
            <Line
              type="monotone"
              dataKey="value"
              name="Count"
              stroke={barColor}
              strokeWidth={2}
              dot={{ r: 3 }}
            />
          </LineChart>
        ) : (
          <BarChart data={rows} margin={{ top: 8, right: 14, left: -12, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#ECEEF1" />
            <XAxis
              dataKey="name"
              tick={{ fill: '#6B7280', fontSize: 11 }}
              axisLine={{ stroke: '#E5E7EB' }}
              tickLine={false}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fill: '#6B7280', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip contentStyle={tooltipStyle} />
            <Bar dataKey="value" name="Count" fill={barColor} radius={[4, 4, 0, 0]} />
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

export function MultiSeriesLineChart({
  rows,
  xKey,
  series,
  emptyLabel = 'No persisted trend records in this period.',
  height = 270,
}: {
  rows: Array<Record<string, string | number | null | undefined>>;
  xKey: string;
  series: MultiSeriesConfig[];
  emptyLabel?: string;
  height?: number;
}) {
  if (!rows.length) {
    return (
      <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-[#E5E7EB] bg-[#FAFBFC] px-4 text-center text-xs text-[#6B7280]">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div style={{ height, width: '100%', minWidth: 0 }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#ECEEF1" />
          <XAxis
            dataKey={xKey}
            tick={{ fill: '#6B7280', fontSize: 11 }}
            axisLine={{ stroke: '#E5E7EB' }}
            tickLine={false}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: '#6B7280', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: '12px' }} />
          {series.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={s.color}
              strokeWidth={2}
              dot={rows.length <= 20 ? { r: 2.5 } : false}
              connectNulls={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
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
  if (!rows.length) {
    return (
      <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-[#E5E7EB] bg-[#FAFBFC] px-4 text-center text-xs text-[#6B7280]">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div style={{ height, width: '100%', minWidth: 0 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#ECEEF1" />
          <XAxis
            dataKey={xKey}
            tick={{ fill: '#6B7280', fontSize: 11 }}
            axisLine={{ stroke: '#E5E7EB' }}
            tickLine={false}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: '#6B7280', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: '12px' }} />
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
