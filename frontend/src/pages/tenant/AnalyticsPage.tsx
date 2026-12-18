import { BarChart3, MapPin, RefreshCw, Star, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { googleApi } from '../../api/google.api';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { LoadingState } from '../../components/ui/LoadingState';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useOrganizationOverview } from '../../hooks/useOrganizationOverview';
import { UsageMetricType } from '../../types/api';

const metricNames: Record<UsageMetricType, string> = {
  CONNECTED_GOOGLE_ACCOUNTS: 'Google Accounts',
  MANAGED_LOCATIONS: 'Locations',
  LOCATIONS_PER_CLIENT: 'Locs / Client',
  AGENCY_CLIENTS: 'Clients',
  REVIEWS_PROCESSED: 'Reviews',
  AI_RESPONSES_GENERATED: 'AI Replies',
  API_OPERATIONS: 'API Ops',
};

export function AnalyticsPage() {
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const { usage, loading, error, reload } = useOrganizationOverview(orgId);

  const {
    data: gbpDashboard,
    loading: gbpLoading,
    reload: reloadGbp,
  } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      return googleApi.getDashboard(orgId);
    },
    [orgId],
    { enabled: Boolean(orgId), cacheKey: 'tenant-analytics-gbp' },
  );

  if ((loading || gbpLoading) && !usage && !gbpDashboard) {
    return <LoadingState label="Loading analytics..." />;
  }

  const refreshAll = async () => {
    await Promise.all([reload(), reloadGbp()]);
  };

  const quotaChartData = (usage?.metrics ?? []).map((m) => ({
    metric: metricNames[m.metricType] ?? m.metricType,
    used: m.quantity,
    limit: m.isUnlimited ? 0 : (m.limitValue ?? 0),
  }));

  const ratingChartData = (gbpDashboard?.ratingDistribution ?? []).map((r) => ({
    rating: `${r.rating}★`,
    count: r.count,
  }));

  const performanceTotals = gbpDashboard?.performanceTotals ?? [];
  const locations = gbpDashboard?.locations ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            Performance Analytics
          </h1>
          <p className="mt-0.5 text-xs text-muted">
            Rating distribution, Google Business Profile performance metrics,
            and workspace quota consumption.
          </p>
        </div>

        <Button variant="secondary" size="sm" onClick={() => void refreshAll()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      {/* Rating Distribution & Performance Totals */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Rating Distribution (1★ – 5★)</CardTitle>
            <CardDescription>
              Breakdown of star ratings across all synced customer reviews.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {(gbpDashboard?.totalReviews ?? 0) > 0 ? (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={ratingChartData}
                    margin={{ top: 8, right: 16, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                    <XAxis
                      dataKey="rating"
                      tick={{ fill: 'var(--chart-tick)', fontSize: 11 }}
                      axisLine={{ stroke: 'var(--chart-axis)' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: 'var(--chart-tick)', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--chart-tooltip-bg)',
                        borderColor: 'var(--chart-axis)',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar
                      dataKey="count"
                      name="Reviews"
                      fill="var(--chart-brand)"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                icon={Star}
                title="No rating distribution data yet"
                description="Sync reviews from a connected Google Business Profile location to view rating distribution."
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>GBP Search, Maps &amp; Action Metrics</CardTitle>
            <CardDescription>
              Aggregated impressions, website clicks, calls, and direction
              requests from Business Profile Performance API.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {performanceTotals.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {performanceTotals.map((item) => (
                  <div
                    key={item.metricType}
                    className="rounded-lg border border-border bg-surface-subtle p-3"
                  >
                    <p className="text-[11px] font-medium text-muted">
                      {item.metricType.replaceAll('_', ' ')}
                    </p>
                    <p className="mt-1 text-lg font-semibold text-ink">
                      {item.total.toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={TrendingUp}
                title="No performance metrics synced yet"
                description="Trigger Sync All on a connected location to fetch daily metrics from the Google Business Profile Performance API."
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Live Usage & Quota Chart */}
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Workspace Quota &amp; Consumption</CardTitle>
            <CardDescription>
              Live metered consumption vs configured plan limits for the current
              billing window.
            </CardDescription>
          </div>
          <Badge tone="info">Live Usage API</Badge>
        </CardHeader>
        <CardContent>
          {quotaChartData.length > 0 ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={quotaChartData}
                  margin={{ top: 8, right: 16, left: -12, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                  <XAxis
                    dataKey="metric"
                    tick={{ fill: 'var(--chart-tick)', fontSize: 11 }}
                    axisLine={{ stroke: 'var(--chart-axis)' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: 'var(--chart-tick)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--chart-tooltip-bg)',
                      borderColor: 'var(--chart-axis)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="used"
                    name="Used"
                    fill="var(--chart-brand)"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="limit"
                    name="Plan Limit"
                    fill="var(--chart-tick)"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              icon={BarChart3}
              title="No usage records found"
              description="Current period usage counters will populate here."
            />
          )}
        </CardContent>
      </Card>

      {/* Location-Level Breakdown */}
      <Card>
        <CardHeader>
          <CardTitle>Location-Level Summary</CardTitle>
          <CardDescription>
            Review volume and rating summary per synced location.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {locations.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title="No locations synced"
              description="Location performance summaries appear once GBP locations are imported."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                    <th className="py-2 pr-4 font-semibold">Location</th>
                    <th className="py-2 pr-4 font-semibold">Category</th>
                    <th className="py-2 pr-4 font-semibold">Avg Rating</th>
                    <th className="py-2 font-semibold">Reviews Synced</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {locations.map((loc) => (
                    <tr key={loc.id}>
                      <td className="py-2.5 pr-4 font-medium text-ink">
                        {loc.name}
                      </td>
                      <td className="py-2.5 pr-4 text-ink-secondary">
                        {loc.primaryCategory ?? '—'}
                      </td>
                      <td className="py-2.5 pr-4 text-ink-secondary">
                        {loc.averageRating !== null
                          ? `${loc.averageRating.toFixed(1)}★`
                          : '—'}
                      </td>
                      <td className="py-2.5 text-ink-secondary">
                        {loc._count.reviews}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
