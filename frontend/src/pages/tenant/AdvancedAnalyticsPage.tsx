import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { platformApi, tenantApi } from '../../api/client';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import {
  buildSwrKey,
  isSwrFresh,
  readSwrCache,
  writeSwrCache,
} from '../../lib/query-cache';
import '../platform/posts-studio.css';
import type { ChartPoint } from './AnalyticsCharts';

const SingleSeriesChart = lazy(() =>
  import('./AnalyticsCharts').then((m) => ({ default: m.SingleSeriesChart })),
);
const MultiSeriesLineChart = lazy(() =>
  import('./AnalyticsCharts').then((m) => ({ default: m.MultiSeriesLineChart })),
);
const MultiSeriesBarChart = lazy(() =>
  import('./AnalyticsCharts').then((m) => ({ default: m.MultiSeriesBarChart })),
);

type TableRow = Record<string, unknown>;
type KpiItem = { value?: number | null; change?: number | null; previous?: number | null };

interface PerformanceTrendRow {
  date: string;
  month?: string;
  totalImpressions: number;
  searchImpressions: number;
  mapsImpressions: number;
  desktopSearch: number;
  mobileSearch: number;
  desktopMaps: number;
  mobileMaps: number;
  websiteClicks: number;
  callClicks: number;
  directionRequests: number;
  bookings: number | null;
}

interface AnalyticsData {
  period?: {
    from: string;
    to: string;
    isAllTime?: boolean;
    generatedAt: string;
  };
  permissions?: string[];
  locations?: Array<{
    id: string;
    name: string;
    organizationId?: string;
    organization?: { name: string; status?: string };
  }>;
  deduplicationInfo?: {
    rawLocationsCount: number;
    uniqueLocationsCount: number;
    deduplicatedSharedResources: boolean;
  };
  kpis: Record<string, KpiItem>;
  reviews: {
    totalStored?: number;
    newReviews?: number;
    positiveCount?: number;
    neutralCount?: number;
    negativeCount?: number;
    trends: ChartPoint[];
    monthlyTrends?: ChartPoint[];
    ratingDistribution: ChartPoint[];
    unanalyzed: number;
    sentiment: ChartPoint[];
    topics: ChartPoint[];
    escalated: number;
    complaints: TableRow[];
    storedSummary?: {
      totalStored: number;
      rawTotalStored?: number;
      averageRating: number | null;
      responseRate: number | null;
      publishedReplies: number;
      unanswered: number;
      pendingApprovals: number;
      positiveCount: number;
      neutralCount: number;
      negativeCount: number;
      ratingDistribution: ChartPoint[];
      sentiment: ChartPoint[];
      oldestReviewAt: string | null;
      newestReviewAt: string | null;
    };
  };
  responses: Record<string, unknown>;
  performance?: {
    lastCachedAt?: string | null;
    lastSyncedAt?: string | null;
    available?: boolean;
    hasAnyStored?: boolean;
    summary?: Record<string, KpiItem>;
    metrics?: TableRow[];
    dailyTrends?: PerformanceTrendRow[];
    monthlyTrends?: PerformanceTrendRow[];
    trends?: Array<{ date: string; metric: string; value: number }>;
    unsupportedMetrics?: string[];
  } | null;
  comparison?: Array<Record<string, unknown> & { business?: string; location?: string }> | null;
  posts: {
    total?: number;
    allTimeTotal?: number;
    status: ChartPoint[];
    demoPublished: number;
    live?: number;
    published: number;
    draft?: number;
    scheduled?: number;
    pendingApproval?: number;
    ai: number;
    manual: number;
    types: ChartPoint[];
    trends: ChartPoint[];
    monthlyTrends?: ChartPoint[];
    autoHistory: TableRow[];
  };
  media: {
    total: number;
    allTimeTotal?: number;
    uploaded?: number;
    googleImported?: number;
    images?: number;
    videos?: number;
    published?: number;
    unpublished?: number;
    sources: ChartPoint[];
    storageBytes: number;
    reused: number;
    categories: ChartPoint[];
    trends: ChartPoint[];
    monthlyTrends?: ChartPoint[];
  };
  ai?: {
    limits?: string;
    postGenerations?: number;
    imageGenerations?: number;
    replyGenerations?: number;
    autoPilotReplies?: number;
    failedPublishAttempts?: number;
    usage?: TableRow[];
    history?: TableRow[];
  } | null;
  team?: {
    byActor?: ChartPoint[];
    activity?: TableRow[];
  } | null;
  notes: string[];
}

function getApiErrMsg(err: unknown): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string } | null;
  return e?.response?.data?.message || e?.message || 'Request failed';
}

const formatLabel = (k: string) =>
  k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

const sections = [
  'Overview',
  'Reviews',
  'Google Performance',
  'Business Comparison',
  'Posts',
  'Media',
  'AI Usage',
  'Team Activity',
  'Reports',
] as const;

type SectionTab = (typeof sections)[number];

const SECTION_PERMISSIONS: Partial<Record<SectionTab, string>> = {
  'Google Performance': 'analytics.google',
  'Business Comparison': 'analytics.compare',
  'AI Usage': 'analytics.ai_usage',
  'Team Activity': 'analytics.team',
  Reports: 'analytics.export',
};

function readUrlFilters() {
  if (typeof window === 'undefined') {
    return { org: null, loc: null, days: null, from: null, to: null, tab: null };
  }
  const sp = new URLSearchParams(window.location.search);
  return {
    org: sp.get('organizationId'),
    loc: sp.get('locationId'),
    days: sp.get('days'),
    from: sp.get('from'),
    to: sp.get('to'),
    tab: sp.get('tab'),
  };
}

function ChartFallback() {
  return (
    <div className="flex h-48 items-center justify-center rounded-lg border border-[#ECEEF1] bg-[#FAFBFC] text-xs text-[#6B7280]">
      Loading chart…
    </div>
  );
}

export function AdvancedAnalyticsPage() {
  const platformAuth = usePlatformAuth();
  const { admin, businesses } = platformAuth;
  const activeBusinessId = platformAuth.activeBusinessId ?? null;
  const activeLocationId = platformAuth.activeLocationId ?? null;
  const { activeOrg } = useAuth();
  const isPlatform = Boolean(admin);
  const api = isPlatform ? platformApi : tenantApi;
  const base = isPlatform ? '/platform/advanced-analytics' : '/advanced-analytics';

  const initialUrl = useMemo(() => readUrlFilters(), []);
  const defaultOrg = isPlatform
    ? (initialUrl.org ?? activeBusinessId ?? '')
    : activeOrg?.organization.id || '';
  const [selectedOrg, setSelectedOrg] = useState<string>(defaultOrg);
  const org = isPlatform ? selectedOrg : activeOrg?.organization.id || '';
  const [loc, setLoc] = useState<string>(initialUrl.loc ?? (isPlatform ? (activeLocationId ?? '') : ''));
  const [days, setDays] = useState<string>(
    initialUrl.days && ['7', '30', '90', '365', 'all', 'custom'].includes(initialUrl.days)
      ? initialUrl.days
      : '30',
  );
  const [from, setFrom] = useState<string>(initialUrl.from ?? '');
  const [to, setTo] = useState<string>(initialUrl.to ?? '');
  const [tab, setTab] = useState<SectionTab>(
    initialUrl.tab && (sections as readonly string[]).includes(initialUrl.tab)
      ? (initialUrl.tab as SectionTab)
      : 'Overview',
  );
  const [perfGranularity, setPerfGranularity] = useState<'daily' | 'monthly'>('daily');

  const initialCachedAnalytics = readSwrCache<AnalyticsData>(
    buildSwrKey('adv-analytics', [isPlatform, org, loc, days, from, to]),
  );
  const [data, setData] = useState<AnalyticsData | null>(initialCachedAnalytics?.data ?? null);
  const [loading, setLoading] = useState(!initialCachedAnalytics);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [refreshWarning, setRefreshWarning] = useState('');
  const [insights, setInsights] = useState('');
  const [report, setReport] = useState('Combined business');
  const [comparisonSearch, setComparisonSearch] = useState('');
  const [comparisonSort, setComparisonSort] = useState('reviews');
  const [refreshTick, setRefreshTick] = useState(0);

  const prevScopeRef = useRef<string>(`${isPlatform ? 'p' : 't'}:${org}`);
  const prevHeaderLocRef = useRef<string | null>(activeLocationId);
  const requestSeqRef = useRef(0);
  const hasDataRef = useRef<boolean>(Boolean(initialCachedAnalytics?.data));

  useEffect(() => {
    hasDataRef.current = Boolean(data);
  }, [data]);

  useEffect(() => {
    if (!isPlatform) return;
    if (prevHeaderLocRef.current !== activeLocationId) {
      prevHeaderLocRef.current = activeLocationId;
      setLoc(activeLocationId ?? '');
    }
  }, [isPlatform, activeLocationId]);

  // Sync URL query string without requiring Router context (supports standalone component tests too).
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.pathname.includes('analytics')) {
      return;
    }
    const sp = new URLSearchParams();
    if (org) sp.set('organizationId', org);
    if (loc) sp.set('locationId', loc);
    if (days && days !== '30') sp.set('days', days);
    if (days === 'custom') {
      if (from) sp.set('from', from);
      if (to) sp.set('to', to);
    }
    if (tab !== 'Overview') sp.set('tab', tab);
    const nextSearch = sp.toString();
    const target = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (target !== current) {
      window.history.replaceState(null, '', target);
    }
  }, [org, loc, days, from, to, tab]);

  // Restore filters on browser back/forward navigation.
  useEffect(() => {
    const onPopState = () => {
      const f = readUrlFilters();
      if (isPlatform && f.org !== null) setSelectedOrg(f.org);
      setLoc(f.loc ?? '');
      setDays(
        f.days && ['7', '30', '90', '365', 'all', 'custom'].includes(f.days)
          ? f.days
          : '30',
      );
      setFrom(f.from ?? '');
      setTo(f.to ?? '');
      setTab(
        f.tab && (sections as readonly string[]).includes(f.tab)
          ? (f.tab as SectionTab)
          : 'Overview',
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isPlatform]);

  const customRangeIncomplete = days === 'custom' && (!from || !to || from > to);

  const params = useMemo(
    () => ({
      organizationId: org || undefined,
      locationId: loc || undefined,
      days,
      ...(days === 'custom' ? { from, to } : {}),
      ...(refreshTick > 0 ? { refresh: 'true' } : {}),
    }),
    [org, loc, days, from, to, refreshTick],
  );

  const fetchAnalytics = useCallback(
    async (signal: AbortSignal, seq: number) => {
      if (!isPlatform && !activeOrg) return;
      if (customRangeIncomplete) return;

      const scopeKey = `${isPlatform ? 'p' : 't'}:${org}`;
      const swrKey = buildSwrKey('adv-analytics', [isPlatform, org, loc, days, from, to]);
      const cached = refreshTick === 0 ? readSwrCache<AnalyticsData>(swrKey) : null;
      if (prevScopeRef.current !== scopeKey) {
        // Clear cross-business state immediately unless exact scope cache matches.
        prevScopeRef.current = scopeKey;
        setData(cached ? cached.data : null);
      } else if (cached) {
        setData(cached.data);
      }

      if (cached) {
        setLoading(false);
        setError('');
        setRefreshWarning('');
        if (isSwrFresh(cached)) return;
      } else {
        setLoading(true);
        setError('');
        setRefreshWarning('');
      }
      try {
        const r = await api.get(base, { params, signal });
        if (!signal.aborted && seq === requestSeqRef.current) {
          const next = r.data.data as AnalyticsData;
          writeSwrCache(swrKey, next);
          setData(next);
          setRefreshWarning('');
        }
      } catch (e: unknown) {
        if (!signal.aborted && seq === requestSeqRef.current) {
          if (cached || hasDataRef.current) {
            setRefreshWarning(
              `Showing last successfully synchronized data (refresh issue: ${getApiErrMsg(e)}).`,
            );
          } else {
            setError(getApiErrMsg(e));
          }
        }
      } finally {
        if (!signal.aborted && seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [isPlatform, activeOrg, customRangeIncomplete, org, loc, days, from, to, refreshTick, api, base, params],
  );

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    void fetchAnalytics(controller.signal, seq);
    return () => {
      controller.abort();
    };
  }, [fetchAnalytics]);

  const can = (k: string) => Boolean(data?.permissions?.includes(k));

  const renderChart = (
    rows: ChartPoint[],
    kind: 'bar' | 'line' = 'bar',
    emptyLabel = 'No persisted data in this period.',
  ) => (
    <Suspense fallback={<ChartFallback />}>
      <SingleSeriesChart rows={rows} kind={kind} emptyLabel={emptyLabel} />
    </Suspense>
  );

  const renderTable = (rows: TableRow[]) =>
    rows.length ? (
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {Object.keys(rows[0]).map((k) => (
                <th key={k} style={{ padding: 10, textAlign: 'left', borderBottom: '1px solid #e5e7eb' }}>
                  {formatLabel(k)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {Object.values(r).map((v, j) => (
                  <td key={j} style={{ padding: 10, borderTop: '1px solid #eee' }}>
                    {v == null
                      ? 'Unavailable'
                      : typeof v === 'object'
                        ? JSON.stringify(v)
                        : typeof v === 'string' && /^[A-Z0-9_]+$/.test(v)
                          ? formatLabel(v.toLowerCase())
                          : String(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <p>No records available in this period.</p>
    );

  async function exportReport(format: 'pdf' | 'csv') {
    try {
      setExporting(true);
      setError('');
      const r = await api.get(base + '/export', {
        params: { ...params, format, report },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${report.toLowerCase().replace(/\s+/g, '-')}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      setError(getApiErrMsg(e) || 'Report export failed');
    } finally {
      setExporting(false);
    }
  }

  const perfSummary = data?.performance?.summary;
  const perfTrendRows =
    perfGranularity === 'monthly'
      ? (data?.performance?.monthlyTrends ?? [])
      : (data?.performance?.dailyTrends ?? []);
  const perfXKey = perfGranularity === 'monthly' ? 'month' : 'date';

  const formatPerfValue = (item?: KpiItem) => {
    if (!item || item.value === null || item.value === undefined) return 'Unavailable';
    return Number(item.value).toLocaleString();
  };

  const formatChangeText = (item?: KpiItem) => {
    if (!item) return 'Comparison unavailable';
    if (item.change !== null && item.change !== undefined) {
      return `${item.change > 0 ? '+' : ''}${item.change}% vs previous period`;
    }
    if (item.previous !== null && item.previous !== undefined) {
      return `Previous: ${item.previous}`;
    }
    return 'Comparison unavailable';
  };

  const tabDisabled = (s: SectionTab) => {
    const perm = SECTION_PERMISSIONS[s];
    if (!perm || !data?.permissions) return false;
    return !can(perm);
  };

  const storedReviews = data?.reviews.storedSummary;
  const periodHasNoReviewsButStoredExists =
    (data?.reviews.newReviews ?? 0) === 0 && (storedReviews?.totalStored ?? 0) > 0;

  return (
    <section className="studio">
      <header>
        <div>
          <small>BUSINESS INTELLIGENCE</small>
          <h2>Analytics &amp; Reports</h2>
          <p>Understand reputation, Google performance, content, and automation activity from stored records.</p>
        </div>
        <div className="studio-actions">
          <button
            type="button"
            disabled={loading}
            onClick={() => setRefreshTick((t) => t + 1)}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      <div className="studio-toolbar">
        <select
          aria-label="Business"
          value={org}
          onChange={(e) => {
            setSelectedOrg(e.target.value);
            setLoc('');
          }}
        >
          {isPlatform && <option value="">All authorized businesses</option>}
          {(isPlatform
            ? businesses
            : activeOrg
              ? [{ id: activeOrg.organization.id, name: activeOrg.organization.name }]
              : []
          ).map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>

        <select aria-label="Location" value={loc} onChange={(e) => setLoc(e.target.value)}>
          <option value="">All authorized locations</option>
          {data?.locations?.map((l) => (
            <option key={l.id} value={l.id}>
              {l.organization?.name ? `${l.organization.name} · ` : ''}
              {l.name}
            </option>
          ))}
        </select>

        <select aria-label="Date range" value={days} onChange={(e) => setDays(e.target.value)}>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
          <option value="365">Last 12 months</option>
          <option value="all">All time</option>
          <option value="custom">Custom date range</option>
        </select>

        {days === 'custom' && (
          <>
            <input aria-label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input aria-label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </>
        )}
      </div>

      {customRangeIncomplete && (
        <div role="status" className="studio-banner">
          Select both start and end dates (with start date on or before end date) to load custom-range analytics.
        </div>
      )}

      <div className="studio-toolbar">
        {sections.map((s) => (
          <button
            key={s}
            type="button"
            disabled={tabDisabled(s)}
            title={
              tabDisabled(s)
                ? `Requires ${SECTION_PERMISSIONS[s]} permission`
                : undefined
            }
            className={tab === s ? 'selected' : ''}
            onClick={() => setTab(s)}
          >
            {s}
          </button>
        ))}
      </div>

      {loading && (
        <p role="status" className="text-xs text-[#6B7280]">
          {data ? 'Updating analytics for selected scope…' : 'Loading analytics…'}
        </p>
      )}
      {error && (
        <div role="alert" className="studio-error">
          {error}
        </div>
      )}
      {refreshWarning && (
        <div role="status" className="studio-banner is-warn">
          {refreshWarning}
        </div>
      )}

      {data && (
        <>
          <div className="studio-banner">
            Stored records only ·{' '}
            {data.performance?.lastSyncedAt
              ? `Latest performance sync: ${new Date(data.performance.lastSyncedAt).toLocaleString()}. `
              : 'No performance sync timestamp recorded yet. '}
            {data.deduplicationInfo?.deduplicatedSharedResources
              ? `Deduplicated ${data.deduplicationInfo.rawLocationsCount} workspace locations to ${data.deduplicationInfo.uniqueLocationsCount} unique Google location(s). `
              : ''}
            Missing external metrics are shown as Unavailable, never zero.
          </div>

          {periodHasNoReviewsButStoredExists && (
            <div className="studio-banner" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span>
                No new reviews in this date window, but{' '}
                <strong>{storedReviews?.totalStored} stored review(s)</strong> exist overall
                {storedReviews?.averageRating != null ? ` (${storedReviews.averageRating.toFixed(1)}★ avg` : ''}
                {storedReviews?.responseRate != null ? `, ${storedReviews.responseRate}% replied)` : ')'}.
              </span>
              <button type="button" onClick={() => setDays('all')}>
                View all-time stored data
              </button>
            </div>
          )}

          {/* Primary KPI Strip */}
          <div className="studio-stats">
            {Object.entries(data.kpis)
              .slice(0, 8)
              .map(([k, v]) => (
                <div key={k}>
                  <span>{formatLabel(k)}</span>
                  <strong>
                    {v.value == null
                      ? 'Unavailable'
                      : k === 'averageRating'
                        ? Number(v.value).toFixed(1)
                        : k === 'responseRate'
                          ? `${Number(v.value).toFixed(1)}%`
                          : k === 'averageResponseHours'
                            ? `${Number(v.value).toFixed(1)}h`
                            : Number(v.value).toLocaleString()}
                  </strong>
                  <small>{formatChangeText(v)}</small>
                </div>
              ))}
          </div>

          {tab === 'Overview' && (
            <div className="space-y-5">
              {can('analytics.google') && (
                <div className="studio-panel">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3>Google Performance Trend</h3>
                      <p>
                        {data.performance?.available
                          ? 'Total, Search, and Maps impressions across authorized locations.'
                          : data.performance?.hasAnyStored
                            ? 'No Google performance metrics recorded inside this date range.'
                            : 'No Google performance data synchronized yet.'}
                      </p>
                    </div>
                    <div className="studio-actions">
                      <button
                        type="button"
                        className={perfGranularity === 'daily' ? 'selected' : ''}
                        onClick={() => setPerfGranularity('daily')}
                      >
                        Daily
                      </button>
                      <button
                        type="button"
                        className={perfGranularity === 'monthly' ? 'selected' : ''}
                        onClick={() => setPerfGranularity('monthly')}
                      >
                        Monthly
                      </button>
                    </div>
                  </div>
                  <Suspense fallback={<ChartFallback />}>
                    <MultiSeriesLineChart
                      rows={perfTrendRows as unknown as Array<Record<string, string | number>>}
                      xKey={perfXKey}
                      emptyLabel={
                        data.performance?.hasAnyStored
                          ? 'No performance metrics inside this date window. Try a wider range.'
                          : 'No persisted Google performance metrics yet. Run a location sync to populate impressions and actions.'
                      }
                      series={[
                        { key: 'totalImpressions', label: 'Total Impressions', color: '#5E6AD2' },
                        { key: 'searchImpressions', label: 'Search Impressions', color: '#2563EB' },
                        { key: 'mapsImpressions', label: 'Maps Impressions', color: '#16A34A' },
                      ]}
                    />
                  </Suspense>
                </div>
              )}

              <div className="studio-grid">
                <div className="studio-panel">
                  <h3>Review growth</h3>
                  {renderChart(
                    data.reviews.trends,
                    'line',
                    periodHasNoReviewsButStoredExists
                      ? `0 reviews in selected period (${storedReviews?.totalStored} stored all-time).`
                      : 'No persisted review trends in this period.',
                  )}
                </div>
                <div className="studio-panel">
                  <h3>Response &amp; automation</h3>
                  {renderChart(
                    Object.entries(data.responses)
                      .filter(([, v]) => typeof v === 'number')
                      .map(([name, value]) => ({ name: formatLabel(name), value: Number(value) })),
                  )}
                </div>
                <div className="studio-panel">
                  <h3>AI Business Insights</h3>
                  <p>Recommendations are AI suggestions, not verified metrics.</p>
                  <button
                    type="button"
                    disabled={!can('analytics.insights') || !org || loading}
                    onClick={async () => {
                      try {
                        setLoading(true);
                        const r = await api.post(base + '/insights', params);
                        setInsights(String(r.data.data.result.caption || ''));
                      } catch (e: unknown) {
                        setError(getApiErrMsg(e));
                      } finally {
                        setLoading(false);
                      }
                    }}
                  >
                    Generate insights for selected business
                  </button>
                  <p style={{ whiteSpace: 'pre-wrap' }}>
                    {insights || 'Select a business and generate an actionable summary.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {tab === 'Reviews' && (
            <div className="space-y-5">
              <div className="studio-stats">
                <div>
                  <span>Total Stored Reviews</span>
                  <strong>{data.reviews.totalStored ?? 0}</strong>
                  <small>{data.reviews.newReviews ?? 0} in selected period</small>
                </div>
                <div>
                  <span>Positive / Neutral / Negative</span>
                  <strong>
                    {data.reviews.positiveCount ?? 0} / {data.reviews.neutralCount ?? 0} / {data.reviews.negativeCount ?? 0}
                  </strong>
                  <small>In selected period</small>
                </div>
                <div>
                  <span>Replied / Unreplied</span>
                  <strong>
                    {Number(data.responses.published ?? 0)} / {Number(data.kpis.unanswered?.value ?? 0)}
                  </strong>
                  <small>{Number(data.kpis.pendingApprovals?.value ?? 0)} pending approval</small>
                </div>
                <div>
                  <span>Stored All-Time Average</span>
                  <strong>
                    {storedReviews?.averageRating != null ? `${storedReviews.averageRating.toFixed(1)}★` : 'Unavailable'}
                  </strong>
                  <small>
                    {storedReviews?.responseRate != null ? `${storedReviews.responseRate}% replied overall` : 'No stored reviews'}
                  </small>
                </div>
              </div>

              <div className="studio-grid">
                <div className="studio-panel">
                  <h3>Rating distribution</h3>
                  {renderChart(
                    data.reviews.ratingDistribution,
                    'bar',
                    periodHasNoReviewsButStoredExists
                      ? `No reviews in this date range. Switch to All time to inspect ${storedReviews?.totalStored} stored review(s).`
                      : 'No rating data in this period.',
                  )}
                </div>
                <div className="studio-panel">
                  <h3>Sentiment · {data.reviews.unanalyzed} unanalyzed</h3>
                  {renderChart(
                    data.reviews.sentiment,
                    'bar',
                    periodHasNoReviewsButStoredExists
                      ? 'No reviews in this date range.'
                      : 'No sentiment records in this period.',
                  )}
                </div>
                <div className="studio-panel">
                  <h3>Common topics</h3>
                  {renderChart(
                    data.reviews.topics,
                    'bar',
                    'No AI topic extractions recorded for reviews in this period.',
                  )}
                </div>
                <div className="studio-panel">
                  <h3>Customer complaints · {data.reviews.escalated} escalated</h3>
                  {renderTable(data.reviews.complaints)}
                </div>
              </div>
            </div>
          )}

          {tab === 'Google Performance' && (
            <div className="space-y-5">
              <div className="studio-panel">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3>Google Business Profile performance</h3>
                    <p>
                      Latest sync:{' '}
                      {data.performance?.lastSyncedAt
                        ? new Date(data.performance.lastSyncedAt).toLocaleString()
                        : 'Unavailable'}
                      {data.performance?.lastCachedAt
                        ? ` · Cache updated ${new Date(data.performance.lastCachedAt).toLocaleString()}`
                        : ''}
                    </p>
                  </div>
                  <div className="studio-actions">
                    <button
                      type="button"
                      className={perfGranularity === 'daily' ? 'selected' : ''}
                      onClick={() => setPerfGranularity('daily')}
                    >
                      Daily
                    </button>
                    <button
                      type="button"
                      className={perfGranularity === 'monthly' ? 'selected' : ''}
                      onClick={() => setPerfGranularity('monthly')}
                    >
                      Monthly
                    </button>
                  </div>
                </div>

                {!data.performance?.available ? (
                  <p>
                    {data.performance?.hasAnyStored
                      ? 'No Google performance records exist within the selected date range.'
                      : 'No persisted performance records. Google metrics unavailable until synchronized.'}
                  </p>
                ) : (
                  <>
                    <div className="studio-stats">
                      <div>
                        <span>Total Impressions</span>
                        <strong>{formatPerfValue(perfSummary?.totalImpressions)}</strong>
                        <small>{formatChangeText(perfSummary?.totalImpressions)}</small>
                      </div>
                      <div>
                        <span>Google Search Impressions</span>
                        <strong>{formatPerfValue(perfSummary?.searchImpressions)}</strong>
                        <small>{formatChangeText(perfSummary?.searchImpressions)}</small>
                      </div>
                      <div>
                        <span>Google Maps Impressions</span>
                        <strong>{formatPerfValue(perfSummary?.mapsImpressions)}</strong>
                        <small>{formatChangeText(perfSummary?.mapsImpressions)}</small>
                      </div>
                      <div>
                        <span>Website Clicks</span>
                        <strong>{formatPerfValue(perfSummary?.websiteClicks)}</strong>
                        <small>{formatChangeText(perfSummary?.websiteClicks)}</small>
                      </div>
                      <div>
                        <span>Call Clicks</span>
                        <strong>{formatPerfValue(perfSummary?.callClicks)}</strong>
                        <small>{formatChangeText(perfSummary?.callClicks)}</small>
                      </div>
                      <div>
                        <span>Direction Requests</span>
                        <strong>{formatPerfValue(perfSummary?.directionRequests)}</strong>
                        <small>{formatChangeText(perfSummary?.directionRequests)}</small>
                      </div>
                      <div>
                        <span>Bookings</span>
                        <strong>{formatPerfValue(perfSummary?.bookings)}</strong>
                        <small>
                          {perfSummary?.bookings?.value == null
                            ? 'Not reported / unsupported by location'
                            : formatChangeText(perfSummary?.bookings)}
                        </small>
                      </div>
                    </div>

                    <div className="studio-grid">
                      <div className="studio-panel">
                        <h3>Google Search vs Maps Impressions</h3>
                        <Suspense fallback={<ChartFallback />}>
                          <MultiSeriesLineChart
                            rows={perfTrendRows as unknown as Array<Record<string, string | number>>}
                            xKey={perfXKey}
                            series={[
                              { key: 'searchImpressions', label: 'Google Search', color: '#2563EB' },
                              { key: 'mapsImpressions', label: 'Google Maps', color: '#16A34A' },
                              { key: 'totalImpressions', label: 'Total Impressions', color: '#5E6AD2' },
                            ]}
                          />
                        </Suspense>
                      </div>
                      <div className="studio-panel">
                        <h3>Business Interaction Trends</h3>
                        <Suspense fallback={<ChartFallback />}>
                          <MultiSeriesLineChart
                            rows={perfTrendRows as unknown as Array<Record<string, string | number>>}
                            xKey={perfXKey}
                            series={[
                              { key: 'websiteClicks', label: 'Website Clicks', color: '#5E6AD2' },
                              { key: 'callClicks', label: 'Call Clicks', color: '#D97706' },
                              { key: 'directionRequests', label: 'Direction Requests', color: '#059669' },
                            ]}
                          />
                        </Suspense>
                      </div>
                    </div>

                    <div style={{ marginTop: 16 }}>
                      {renderTable(data.performance.metrics || [])}
                    </div>
                  </>
                )}

                {data.performance?.unsupportedMetrics && data.performance.unsupportedMetrics.length > 0 && (
                  <p style={{ marginTop: 12 }}>
                    Metrics without stored data in this scope (shown as Unavailable, not 0):{' '}
                    {data.performance.unsupportedMetrics.map((m) => formatLabel(m.toLowerCase())).join(', ')}.
                  </p>
                )}
              </div>
            </div>
          )}

          {tab === 'Business Comparison' && (
            <div className="space-y-5">
              <div className="studio-panel">
                <h3>Location Performance Comparison</h3>
                <Suspense fallback={<ChartFallback />}>
                  <MultiSeriesBarChart
                    rows={(data.comparison || []).map((c) => ({
                      location: `${c.location ?? 'Location'} (${String(c.business ?? '').slice(0, 14)})`,
                      impressions: Number(c.impressions ?? 0),
                      posts: Number(c.posts ?? 0),
                      reviews: Number(c.reviews ?? 0),
                    }))}
                    xKey="location"
                    series={[
                      { key: 'impressions', label: 'Impressions', color: '#5E6AD2' },
                      { key: 'posts', label: 'Posts', color: '#16A34A' },
                      { key: 'reviews', label: 'Reviews', color: '#D97706' },
                    ]}
                  />
                </Suspense>
              </div>
              <div className="studio-panel">
                <h3>Business &amp; location comparison</h3>
                <div className="studio-toolbar">
                  <input
                    placeholder="Filter business or location"
                    value={comparisonSearch}
                    onChange={(e) => setComparisonSearch(e.target.value)}
                  />
                  <select value={comparisonSort} onChange={(e) => setComparisonSort(e.target.value)}>
                    {['reviews', 'averageRating', 'responseRate', 'posts', 'impressions', 'clicks', 'directionRequests'].map((k) => (
                      <option key={k} value={k}>
                        Sort by {formatLabel(k)}
                      </option>
                    ))}
                  </select>
                </div>
                {renderTable(
                  [...(data.comparison || [])]
                    .filter((v) =>
                      `${v.business ?? ''} ${v.location ?? ''}`
                        .toLowerCase()
                        .includes(comparisonSearch.toLowerCase()),
                    )
                    .sort((a, b) => Number(b[comparisonSort] || 0) - Number(a[comparisonSort] || 0)),
                )}
              </div>
            </div>
          )}

          {tab === 'Posts' && (
            <div className="space-y-5">
              <div className="studio-stats">
                <div>
                  <span>Total Posts (Period)</span>
                  <strong>{data.posts.total ?? 0}</strong>
                  <small>{data.posts.allTimeTotal ?? 0} stored all-time</small>
                </div>
                <div>
                  <span>Imported Google LIVE</span>
                  <strong>{data.posts.live ?? 0}</strong>
                  <small>Verified Google posts</small>
                </div>
                <div>
                  <span>Workspace PUBLISHED</span>
                  <strong>{data.posts.published ?? 0}</strong>
                  <small>{data.posts.demoPublished ?? 0} demo excluded</small>
                </div>
                <div>
                  <span>Draft / Scheduled / Pending</span>
                  <strong>
                    {data.posts.draft ?? 0} / {data.posts.scheduled ?? 0} / {data.posts.pendingApproval ?? 0}
                  </strong>
                  <small>{data.posts.ai} AI · {data.posts.manual} manual</small>
                </div>
              </div>

              <div className="studio-grid">
                <div className="studio-panel">
                  <h3>Post status</h3>
                  {renderChart(data.posts.status)}
                  <p>
                    {data.posts.live ?? 0} Google LIVE · {data.posts.published} workspace PUBLISHED · {data.posts.demoPublished} simulated demo
                  </p>
                </div>
                <div className="studio-panel">
                  <h3>Post types</h3>
                  {renderChart(data.posts.types)}
                </div>
                <div className="studio-panel">
                  <h3>Posting frequency</h3>
                  {renderChart(data.posts.trends, 'line')}
                </div>
                <div className="studio-panel">
                  <h3>Auto-Post history</h3>
                  {renderTable(data.posts.autoHistory)}
                  <p>Google post impressions and clicks are not provided by the Google Business Profile API.</p>
                </div>
              </div>
            </div>
          )}

          {tab === 'Media' && (
            <div className="space-y-5">
              <div className="studio-stats">
                <div>
                  <span>Total Media (Period)</span>
                  <strong>{data.media.total}</strong>
                  <small>{data.media.allTimeTotal ?? data.media.total} stored all-time</small>
                </div>
                <div>
                  <span>Images / Videos</span>
                  <strong>
                    {data.media.images ?? 0} / {data.media.videos ?? 0}
                  </strong>
                  <small>{(data.media.storageBytes / 1048576).toFixed(2)} MB local storage</small>
                </div>
                <div>
                  <span>Uploaded / Google-Imported</span>
                  <strong>
                    {data.media.uploaded ?? 0} / {data.media.googleImported ?? 0}
                  </strong>
                  <small>{data.media.reused} reused in posts</small>
                </div>
                <div>
                  <span>Published / Unpublished</span>
                  <strong>
                    {data.media.published ?? 0} / {data.media.unpublished ?? 0}
                  </strong>
                  <small>Google-imported assets are live</small>
                </div>
              </div>

              <div className="studio-grid">
                <div className="studio-panel">
                  <h3>Media sources</h3>
                  {renderChart(data.media.sources)}
                </div>
                <div className="studio-panel">
                  <h3>Category distribution</h3>
                  {renderChart(data.media.categories)}
                </div>
                <div className="studio-panel">
                  <h3>Upload &amp; import trend</h3>
                  {renderChart(data.media.trends, 'line')}
                </div>
              </div>
            </div>
          )}

          {tab === 'AI Usage' && (
            <div className="space-y-5">
              <div className="studio-stats">
                <div>
                  <span>AI-Generated Replies</span>
                  <strong>{data.ai?.replyGenerations ?? 0}</strong>
                  <small>In selected period</small>
                </div>
                <div>
                  <span>Approved / Published Replies</span>
                  <strong>
                    {Number(data.responses.approved ?? 0)} / {Number(data.responses.published ?? 0)}
                  </strong>
                  <small>{data.ai?.autoPilotReplies ?? 0} auto-pilot</small>
                </div>
                <div>
                  <span>Pending / Failed</span>
                  <strong>
                    {Number(data.responses.pendingApprovals ?? 0)} / {data.ai?.failedPublishAttempts ?? 0}
                  </strong>
                  <small>Review approval &amp; publish failures</small>
                </div>
                <div>
                  <span>AI Posts / AI Images</span>
                  <strong>
                    {data.ai?.postGenerations ?? 0} / {data.ai?.imageGenerations ?? 0}
                  </strong>
                  <small>Studio content generations</small>
                </div>
              </div>
              <div className="studio-panel">
                <h3>AI usage</h3>
                <p>{data.ai?.limits}</p>
                {renderTable(data.ai?.usage || [])}
                <h3>Generation history</h3>
                {renderTable(data.ai?.history || [])}
              </div>
            </div>
          )}

          {tab === 'Team Activity' && (
            <div className="studio-panel">
              <h3>Review activity by actor</h3>
              {renderChart(data.team?.byActor || [])}
              {renderTable(data.team?.activity || [])}
              <p>Posts/media without recorded actor identity cannot be attributed to a team member.</p>
            </div>
          )}

          {tab === 'Reports' && (
            <div className="studio-panel">
              <h3>Download report</h3>
              <select aria-label="Report type" value={report} onChange={(e) => setReport(e.target.value)}>
                {[
                  'Business performance',
                  'Review and reputation',
                  'Google profile performance',
                  'Posts activity',
                  'Media activity',
                  'AI usage',
                  'Combined business',
                ].map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              <div className="studio-actions">
                <button
                  type="button"
                  disabled={!can('analytics.export') || exporting}
                  onClick={() => void exportReport('pdf')}
                >
                  {exporting ? 'Preparing…' : 'Download PDF'}
                </button>
                <button
                  type="button"
                  disabled={!can('analytics.export') || exporting}
                  onClick={() => void exportReport('csv')}
                >
                  {exporting ? 'Preparing…' : 'Download CSV'}
                </button>
              </div>
              <p>Reports use the exact authorized business, location, and date range selected above.</p>
            </div>
          )}

          <div className="studio-panel" style={{ marginTop: 20 }}>
            <h3>Data availability</h3>
            {data.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
