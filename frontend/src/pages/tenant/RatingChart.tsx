import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const ratingBarColors: Record<number, string> = {
  5: 'var(--chart-brand)',
  4: 'var(--chart-indigo)',
  3: 'var(--chart-amber)',
  2: 'var(--chart-orange)',
  1: 'var(--chart-red)',
};

export default function RatingChart({
  ratingDistribution,
}: {
  ratingDistribution: Array<{ name: string; rating: number; reviews: number }>;
}) {
  const [animatedOnce, setAnimatedOnce] = useState(false);

  const gridColor = 'var(--chart-grid)';
  const axisColor = 'var(--chart-axis)';
  const tickColor = 'var(--chart-tick)';

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={ratingDistribution}
        margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
        <XAxis
          dataKey="name"
          tick={{ fill: tickColor, fontSize: 11 }}
          axisLine={{ stroke: axisColor }}
          tickLine={false}
        />
        <YAxis
          allowDecimals={false}
          tick={{ fill: tickColor, fontSize: 11 }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: 'var(--chart-tooltip-bg)',
            borderColor: 'var(--chart-tooltip-border)',
            color: 'var(--color-ink)',
            borderRadius: '8px',
            fontSize: '12px',
          }}
        />
        <Bar
          dataKey="reviews"
          name="Reviews"
          radius={[6, 6, 0, 0]}
          isAnimationActive={!animatedOnce}
          onAnimationEnd={() => setAnimatedOnce(true)}
        >
          {ratingDistribution.map((entry) => (
            <Cell
              key={entry.name}
              fill={ratingBarColors[entry.rating] ?? 'var(--chart-brand)'}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
