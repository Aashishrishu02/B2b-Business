import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AutomationOverviewResponse } from '../../api/automation-overview.api';

export default function AutomationTrendChart({
  rows,
}: {
  rows: AutomationOverviewResponse['analytics']['dailyTrends'];
}) {
  const [animatedOnce, setAnimatedOnce] = useState(false);

  const gridColor = 'var(--chart-grid)';
  const axisColor = 'var(--chart-axis)';
  const tickColor = 'var(--chart-tick)';

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
        <XAxis
          dataKey="date"
          tick={{ fill: tickColor, fontSize: 10 }}
          axisLine={{ stroke: axisColor }}
          tickLine={false}
        />
        <YAxis
          allowDecimals={false}
          tick={{ fill: tickColor, fontSize: 10 }}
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
          fill="var(--chart-brand)"
          radius={[4, 4, 0, 0]}
          isAnimationActive={!animatedOnce}
          onAnimationEnd={() => setAnimatedOnce(true)}
        />
        <Bar
          dataKey="published"
          name="Published"
          fill="var(--chart-green)"
          radius={[4, 4, 0, 0]}
          isAnimationActive={!animatedOnce}
          onAnimationEnd={() => setAnimatedOnce(true)}
        />
        <Bar
          dataKey="publishFailures"
          name="Failures"
          fill="var(--chart-red)"
          radius={[4, 4, 0, 0]}
          isAnimationActive={!animatedOnce}
          onAnimationEnd={() => setAnimatedOnce(true)}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
