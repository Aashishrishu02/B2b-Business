import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BotMessageSquare,
  Briefcase,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  CreditCard,
  Link2,
  MapPin,
  MessageSquareText,
  MousePointerClick,
  PhoneCall,
  RefreshCw,
  Star,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { GuardedLink } from '../../components/ui/GuardedLink';
import { useGoogleWorkspace } from '../../hooks/useGoogleWorkspace';
import { tenantApi } from '../../api/client';
import { extractApiError } from '../../api/errors';
import { googleApi } from '../../api/google.api';
import { ContinueWithGoogleButton } from '../../components/google/ContinueWithGoogleButton';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button, ButtonLink } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageSkeleton, Skeleton } from '../../components/ui/LoadingState';
import { hasTenantPermission, PERMISSION_KEYS } from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useOrganizationOverview } from '../../hooks/useOrganizationOverview';
import { evaluatePostConnectStatus } from '../../lib/google-connection-status';
import type { ChartPoint } from './AnalyticsCharts';
import {
  AgencyClientStatus,
  GoogleConnectionStatus,
  OrganizationType,
  UsageMetricType,
  type SyncJobItem,
} from '../../types/api';

const RatingChart = lazy(() => import('./RatingChart'));
const MultiSeriesLineChart = lazy(() =>
  import('./AnalyticsCharts').then((m) => ({ default: m.MultiSeriesLineChart })),
);
const SingleSeriesChart = lazy(() =>
  import('./AnalyticsCharts').then((m) => ({ default: m.SingleSeriesChart })),
);

type TenantDatePreset = '7d' | '30d' | '90d' | 'custom';

interface KpiDelta {
  value?: number | null;
  change?: number | null;
  previous?: number | null;
}

interface TenantAnalyticsSummary {
  permissions?: string[];
  kpis?: Record<string, KpiDelta>;
  reviews?: {
    trends?: ChartPoint[];
  };
  performance?: {
    available?: boolean;
    dailyTrends?: Array<{
      date: string;
      totalImpressions: number;
      searchImpressions: number;
      mapsImpressions: number;
      websiteClicks?: number;
      callClicks?: number;
      directionRequests?: number;
    }>;
  } | null;
}

function DeltaPill({ delta }: { delta?: KpiDelta | null }) {
  if (!delta || typeof delta.change !== 'number' || !Number.isFinite(delta.change)) {
    return null;
  }
  const rounded = Math.round(delta.change * 10) / 10;
  const positive = rounded > 0;
  const negative = rounded < 0;
  return (
    <span
      title={
        typeof delta.previous === 'number'
          ? `Previous period: ${delta.previous.toLocaleString()}`
          : undefined
      }
      className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
        positive
          ? 'bg-success-bg text-success-ink'
          : negative
            ? 'bg-danger-bg text-danger-ink'
            : 'bg-surface-muted text-muted'
      }`}
    >
      {positive ? (
        <ArrowUpRight className="h-3 w-3" />
      ) : negative ? (
        <ArrowDownRight className="h-3 w-3" />
      ) : null}
      {positive ? `+${rounded}%` : `${rounded}%`}
    </span>
  );
}

const usageMetricLabels: Record<UsageMetricType, string> = {
  CONNECTED_GOOGLE_ACCOUNTS: 'Google Accounts',
  MANAGED_LOCATIONS: 'Managed Locations',
  LOCATIONS_PER_CLIENT: 'Locations / Client',
  AGENCY_CLIENTS: 'Agency Clients',
  REVIEWS_PROCESSED: 'Reviews Processed',
  AI_RESPONSES_GENERATED: 'AI Replies',
  API_OPERATIONS: 'API Operations',
};

const performanceLabels: Record<
  string,
  { label: string; icon: typeof TrendingUp }
> = {
  BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: {
    label: 'Desktop Search Views',
    icon: TrendingUp,
  },
  BUSINESS_IMPRESSIONS_MOBILE_SEARCH: {
    label: 'Mobile Search Views',
    icon: TrendingUp,
  },
  BUSINESS_IMPRESSIONS_DESKTOP_MAPS: {
    label: 'Desktop Maps Views',
    icon: MapPin,
  },
  BUSINESS_IMPRESSIONS_MOBILE_MAPS: {
    label: 'Mobile Maps Views',
    icon: MapPin,
  },
  WEBSITE_CLICKS: { label: 'Website Clicks', icon: MousePointerClick },
  CALL_CLICKS: { label: 'Call Clicks', icon: PhoneCall },
  BUSINESS_DIRECTION_REQUESTS: { label: 'Direction Requests', icon: MapPin },
};

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function formatSyncJobType(jobType: string): string {
  return jobType
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function getSyncStatusTone(
  status: SyncJobItem['status'],
): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'COMPLETED':
      return 'success';
    case 'RUNNING':
      return 'info';
    case 'QUEUED':
    case 'PARTIAL':
      return 'warning';
    case 'FAILED':
      return 'danger';
    default:
      return 'neutral';
  }
}

const DASHBOARD_ROUTE_PERMISSIONS: Record<string, string> = {
  '/locations': PERMISSION_KEYS.LOCATIONS_VIEW,
  '/reviews': PERMISSION_KEYS.REVIEWS_VIEW,
  '/analytics': PERMISSION_KEYS.ANALYTICS_VIEW,
  '/settings': PERMISSION_KEYS.SETTINGS_VIEW,
  '/ai-assistant': PERMISSION_KEYS.AI_VIEW,
};

export function DashboardPage() {
  const { user, activeOrg, canManageOrg } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const permissions = activeOrg?.membership.effectivePermissions;
  const canViewLocations = hasTenantPermission(permissions, PERMISSION_KEYS.LOCATIONS_VIEW);
  const canViewBusinesses = hasTenantPermission(permissions, PERMISSION_KEYS.BUSINESSES_VIEW);
  const canViewAnalytics = hasTenantPermission(permissions, PERMISSION_KEYS.ANALYTICS_VIEW);
  // Mirrors RequireUnifiedPermission: drill-down links render only when the
  // destination route would admit this member, never into an access-denied page.
  const canVisit = (to: string) => {
    const required = DASHBOARD_ROUTE_PERMISSIONS[to.split('?')[0]];
    return !required || !permissions || hasTenantPermission(permissions, required);
  };
  const isAgency = activeOrg?.organization.type === OrganizationType.AGENCY;
  const [searchParams] = useSearchParams();
  const googleConnectedFlag = searchParams.get('google_connected');
  const googleConnectionIdParam = searchParams.get('connectionId');
  const googleErrorParam = searchParams.get('google_error');

  const [datePreset, setDatePreset] = useState<TenantDatePreset>('30d');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [trendMetric, setTrendMetric] = useState<'impressions' | 'actions'>('impressions');
  const [refreshing, setRefreshing] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [connectError, setConnectError] = useState<string | null>(null);
  const [polledJobsState, setPolledJobsState] = useState<{
    orgId: string;
    jobs: SyncJobItem[];
  } | null>(null);

  const {
    details,
    subscription,
    usage,
    loading: overviewLoading,
    error: overviewError,
    reload: reloadOverview,
  } = useOrganizationOverview(orgId);

  const {
    data: gbpDashboard,
    loading: gbpLoading,
    error: gbpError,
    reload: reloadGbp,
  } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      return googleApi.getDashboard(orgId);
    },
    [orgId],
    { enabled: Boolean(orgId), cacheKey: 'tenant-dashboard-gbp' },
  );

  const googleWorkspaceData = useGoogleWorkspace(orgId, canViewLocations, isAgency && canViewBusinesses);
  const { syncJobs, syncJobsLoading, reload: reloadGoogleWorkspace } = googleWorkspaceData;

  const customRangeReady =
    datePreset !== 'custom' ||
    Boolean(customStartDate && customEndDate && customStartDate <= customEndDate);
  const customRangeInvalid =
    datePreset === 'custom' &&
    Boolean(customStartDate && customEndDate && customStartDate > customEndDate);

  const analyticsQuery = useAsyncQuery(
    async () => {
      if (!orgId || !canViewAnalytics || !customRangeReady) return null;
      const res = await tenantApi.get<{ data: TenantAnalyticsSummary }>('/advanced-analytics', {
        params: {
          days: datePreset === 'custom' ? 'custom' : datePreset.replace('d', ''),
          ...(datePreset === 'custom' ? { from: customStartDate, to: customEndDate } : {}),
        },
      });
      return res.data.data;
    },
    [orgId, canViewAnalytics, datePreset, customStartDate, customEndDate, customRangeReady],
    { enabled: Boolean(orgId && canViewAnalytics && customRangeReady), cacheKey: 'tenant-dashboard-analytics' },
  );
  const reloadAnalytics = analyticsQuery.reload;

  const effectiveSyncJobs = useMemo(
    () =>
      orgId && polledJobsState?.orgId === orgId
        ? polledJobsState.jobs
        : (syncJobs ?? []),
    [orgId, polledJobsState, syncJobs],
  );

  const hasActiveSyncJobs = effectiveSyncJobs.some(
    (job) => job.status === 'QUEUED' || job.status === 'RUNNING',
  );

  useEffect(() => {
    if (!orgId || !hasActiveSyncJobs) {
      return;
    }

    let cancelled = false;
    let ticks = 0;
    const MAX_TICKS = 120;

    const pollOnce = async () => {
      if (cancelled || ticks >= MAX_TICKS) return;
      ticks++;
      try {
        const jobs = await googleApi.listSyncJobs(orgId);
        if (cancelled) return;
        setPolledJobsState({ orgId, jobs });
        const stillRunning = jobs.some(
          (j) => j.status === 'QUEUED' || j.status === 'RUNNING',
        );
        if (!stillRunning) {
          setPolledJobsState(null);
          await Promise.all([
            reloadOverview(),
            reloadGbp(),
            reloadGoogleWorkspace(),
          ]);
        }
      } catch {
        // Ignore transient polling failures; user can manually Refresh
      }
    };

    const interval = window.setInterval(() => {
      void pollOnce();
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [
    orgId,
    hasActiveSyncJobs,
    reloadOverview,
    reloadGbp,
    reloadGoogleWorkspace,
  ]);

  const recentReviews = useMemo(
    () => gbpDashboard?.recentReviews ?? [],
    [gbpDashboard?.recentReviews],
  );
  const recentJobs = useMemo(
    () => effectiveSyncJobs.slice(0, 5),
    [effectiveSyncJobs],
  );

  const activityEvents = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      subtitle: string;
      at: string;
      tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
      badge: string;
    }> = [];
    for (const job of recentJobs) {
      items.push({
        id: `job-${job.id}`,
        title: formatSyncJobType(job.jobType),
        subtitle: `${job.itemsProcessed} item(s)`,
        at: job.completedAt ?? job.createdAt,
        tone: getSyncStatusTone(job.status),
        badge: job.status,
      });
    }
    for (const rev of recentReviews.slice(0, 4)) {
      items.push({
        id: `rev-${rev.id}`,
        title: `${rev.starRating}★ review from ${rev.reviewerName ?? 'Google User'}`,
        subtitle: rev.location?.name ?? 'Location',
        at: rev.googleCreatedAt ?? '',
        tone: rev.publishedReply ? 'success' : 'warning',
        badge: rev.publishedReply ? 'Replied' : 'Open',
      });
    }
    return items
      .sort((a, b) => {
        const ta = a.at ? new Date(a.at).getTime() : 0;
        const tb = b.at ? new Date(b.at).getTime() : 0;
        return tb - ta;
      })
      .slice(0, 6);
  }, [recentJobs, recentReviews]);

  if ((overviewLoading || gbpLoading) && !gbpDashboard && !details) {
    return <PageSkeleton label="Loading workspace overview..." />;
  }

  const refreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        reloadOverview(),
        reloadGbp(),
        reloadGoogleWorkspace(),
        ...(canViewAnalytics ? [reloadAnalytics()] : []),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleContinueWithGoogle = async () => {
    if (!orgId) return;
    setConnectingGoogle(true);
    setConnectError(null);
    try {
      const { authorizationUrl } = await googleApi.getConnectUrl(
        orgId,
        '/dashboard',
        isAgency && selectedClientId
          ? { agencyClientId: selectedClientId }
          : undefined,
      );
      window.location.href = authorizationUrl;
    } catch (err) {
      setConnectError(extractApiError(err).message);
      setConnectingGoogle(false);
    }
  };

  const googleStatus = googleWorkspaceData?.status ?? null;
  const googleConnections = googleWorkspaceData?.connections ?? [];
  const agencyClients = (googleWorkspaceData?.clients ?? []).filter(
    (client) => client.status !== AgencyClientStatus.DISCONNECTED,
  );
  const connectedConnections = Math.max(
    gbpDashboard?.connectedGoogleConnections ?? 0,
    googleConnections.filter(
      (c) => c.status === GoogleConnectionStatus.ACTIVE,
    ).length,
  );
  const connectedAccounts = gbpDashboard?.connectedGoogleAccounts ?? 0;
  const totalLocations = gbpDashboard?.totalLocations ?? 0;
  const totalReviews = gbpDashboard?.totalReviews ?? 0;
  const unansweredReviews = gbpDashboard?.unansweredReviews ?? 0;
  const repliedReviews = Math.max(0, totalReviews - unansweredReviews);
  const responseRate =
    totalReviews > 0 ? Math.round((repliedReviews / totalReviews) * 100) : null;
  const averageRating = gbpDashboard?.averageRating ?? null;
  const locations = gbpDashboard?.locations ?? [];
  const performanceTotals = (gbpDashboard?.performanceTotals ?? []).filter(
    (item) => item.total > 0,
  );
  const postConnectBanner = evaluatePostConnectStatus({
    googleConnectedFlag,
    connectionId: googleConnectionIdParam,
    googleErrorParam,
    connections: googleConnections,
    syncJobs: effectiveSyncJobs,
  });

  const ratingDistribution = (gbpDashboard?.ratingDistribution ?? []).map(
    (item) => ({
      name: `${item.rating}★`,
      rating: item.rating,
      reviews: item.count,
    }),
  );

  const setupSteps = [
    {
      label: 'Workspace created',
      done: Boolean(activeOrg),
      to: '/settings',
      cta: 'Settings',
    },
    {
      label: 'Google Business Profile linked',
      done: connectedConnections > 0,
      to: '/locations',
      cta: 'Connect Google',
    },
    {
      label: 'Locations imported',
      done: totalLocations > 0,
      to: '/locations',
      cta: 'Sync locations',
    },
    {
      label: 'Customer reviews synced',
      done: totalReviews > 0,
      to: '/reviews',
      cta: 'Open reviews',
    },
  ];
  const completedSteps = setupSteps.filter((step) => step.done).length;
  const showReadinessCard = completedSteps < setupSteps.length;

  const firstName = user?.name?.trim().split(/\s+/)[0] ?? 'there';
  const analytics = analyticsQuery.data;
  const perfDailyTrends = analytics?.performance?.available
    ? (analytics.performance.dailyTrends ?? [])
    : [];
  const reviewTrends = analytics?.reviews?.trends ?? [];
  const analyticsDaysParam =
    datePreset === 'custom' && customStartDate && customEndDate
      ? `days=custom&from=${encodeURIComponent(customStartDate)}&to=${encodeURIComponent(customEndDate)}`
      : `days=${datePreset.replace('d', '')}`;

  return (
    <div className="space-y-6">
      {/* Command Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-border bg-surface px-5 py-4 shadow-[var(--shadow-xs)] sm:px-6">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-ink">
              {activeOrg?.organization.name ?? 'Workspace Overview'}
            </h1>
            {activeOrg && (
              <Badge tone="charcoal">{activeOrg.organization.type}</Badge>
            )}
            {subscription ? (
              <Badge tone="success">
                {subscription.plan.name} · {subscription.status}
              </Badge>
            ) : (
              <Badge tone="neutral">No active plan</Badge>
            )}
          </div>
          <p className="text-xs text-muted">
            Welcome back, <span className="font-medium text-ink">{firstName}</span>.
            Monitor connected Google Business Profiles, customer reviews, and
            workspace quotas in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void refreshAll()}
            disabled={refreshing}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
            />
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </Button>
          {canManageOrg && (
            <ContinueWithGoogleButton
              size="sm"
              label={
                connectedConnections === 0
                  ? 'Continue with Google'
                  : 'Add Google Account'
              }
              isLoading={connectingGoogle}
              disabled={googleStatus ? !googleStatus.configured : false}
              onClick={() => void handleContinueWithGoogle()}
            />
          )}
          {canVisit('/locations') && (
            <ButtonLink to="/locations" size="sm" variant="secondary">
              <Link2 className="h-3.5 w-3.5" />
              Locations &amp; Sync
            </ButtonLink>
          )}
        </div>
      </div>

      {/* Date Range Filter Bar (only when analytics is permitted) */}
      {canViewAnalytics && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-2.5 shadow-[var(--shadow-xs)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-medium text-muted">
              <Calendar className="h-3.5 w-3.5 text-primary-ink" />
              Insights window:
            </span>
            {(
              [
                { id: '7d', label: '7D' },
                { id: '30d', label: '30D' },
                { id: '90d', label: '90D' },
                { id: 'custom', label: 'Custom' },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setDatePreset(preset.id)}
                className={`ui-press rounded-[7px] px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  datePreset === preset.id
                    ? 'bg-primary text-white shadow-[var(--shadow-xs)]'
                    : 'border border-border bg-surface-subtle text-ink-secondary hover:bg-surface-muted hover:text-ink'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {datePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                aria-label="Custom start date"
                className="h-8 rounded-[7px] border border-border-input bg-surface px-2 text-xs text-ink"
              />
              <span className="text-xs text-muted">to</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                aria-label="Custom end date"
                className="h-8 rounded-[7px] border border-border-input bg-surface px-2 text-xs text-ink"
              />
            </div>
          )}
        </div>
      )}

      {customRangeInvalid && (
        <Alert tone="warning">
          Start date must be earlier than or equal to end date.
        </Alert>
      )}

      {(overviewError || gbpError || connectError) && (
        <Alert tone="error">{connectError ?? gbpError ?? overviewError}</Alert>
      )}

      {postConnectBanner && (
        <Alert tone={postConnectBanner.tone} title={postConnectBanner.title}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{postConnectBanner.message}</span>
            <GuardedLink
              to="/locations"
              allowed={canVisit("/locations")}
              className="font-semibold underline underline-offset-2"
            >
              Manage connections
            </GuardedLink>
          </div>
        </Alert>
      )}

      {!postConnectBanner &&
        connectedConnections > 0 &&
        totalLocations === 0 &&
        recentJobs[0]?.status === 'FAILED' &&
        recentJobs[0]?.errorMessage && (
          <Alert tone="warning" title="Google Business Profile sync blocked">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{recentJobs[0].errorMessage}</span>
              <GuardedLink
              to="/locations"
              allowed={canVisit("/locations")}
              className="font-semibold underline underline-offset-2"
            >
                Review connection &amp; sync status
              </GuardedLink>
            </div>
          </Alert>
        )}

      {/* Prominent Google Business Profile OAuth CTA when no Google account is linked */}
      {connectedConnections === 0 && (
        <Card className="border-primary-tint-border bg-primary-tint">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 py-5">
            <div className="max-w-xl space-y-1">
              <div className="flex items-center gap-2">
                <Badge tone="success">Official Google OAuth 2.0</Badge>
                {isAgency && (
                  <Badge tone="info">Multi-Client Supported</Badge>
                )}
              </div>
              <h2 className="text-base font-semibold text-ink">
                Connect your Google Business Profile account
              </h2>
              <p className="text-xs text-muted">
                Authorize access using Google&apos;s official consent screen.
                You can select any Google account (including client accounts),
                connect multiple Google logins, and automatically import
                accessible GBP accounts and business locations.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isAgency && agencyClients.length > 0 && (
                <select
                  aria-label="Target workspace or agency client"
                  value={selectedClientId}
                  onChange={(e) => setSelectedClientId(e.target.value)}
                  className="rounded-lg border border-border-input bg-surface px-2.5 py-2 text-xs text-ink transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                >
                  <option value="">Workspace-wide connection</option>
                  {agencyClients.map((client) => (
                    <option key={client.id} value={client.id}>
                      Client: {client.name}
                    </option>
                  ))}
                </select>
              )}
              {canManageOrg ? (
                <ContinueWithGoogleButton
                  size="md"
                  label="Continue with Google"
                  isLoading={connectingGoogle}
                  disabled={googleStatus ? !googleStatus.configured : false}
                  onClick={() => void handleContinueWithGoogle()}
                />
              ) : (
                <Badge tone="neutral">
                  OWNER or ADMIN role required to connect Google
                </Badge>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Workspace Setup Checklist (auto-collapses once fully synced) */}
      {showReadinessCard && (
        <Card className="overflow-hidden border-primary-tint-border">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-primary-tint-border bg-primary-tint px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-primary-ink">
                Workspace Launch Checklist
              </h2>
              <p className="text-xs text-primary-ink">
                Complete these steps to populate live locations, ratings, and
                review workflows.
              </p>
            </div>
            <Badge tone="success">
              {completedSteps} of {setupSteps.length} ready
            </Badge>
          </div>
          <CardContent className="grid gap-3 pt-4 sm:grid-cols-2 lg:grid-cols-4">
            {setupSteps.map((step, index) => (
              <GuardedLink
                key={step.label}
                to={step.to}
                allowed={canVisit(step.to)}
                className="group flex items-start justify-between gap-2 rounded-xl border border-border bg-surface-subtle p-3 transition-colors hover:border-primary/40 hover:bg-surface"
                staticClassName="flex items-start justify-between gap-2 rounded-xl border border-border bg-surface-subtle p-3"
              >
                <div className="flex items-start gap-2.5">
                  {step.done ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary-ink" />
                  ) : (
                    <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-light" />
                  )}
                  <div>
                    <p className="text-[11px] font-medium text-muted">
                      Step {index + 1}
                    </p>
                    <p
                      className={`text-xs font-semibold ${
                        step.done ? 'text-ink' : 'text-ink-secondary'
                      }`}
                    >
                      {step.label}
                    </p>
                  </div>
                </div>
                {!step.done && (
                  <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-primary-ink transition-transform group-hover:translate-x-0.5" />
                )}
              </GuardedLink>
            ))}
          </CardContent>
        </Card>
      )}

      {/* KPI Overview Strip (Interactive drill-downs + real previous-period deltas) */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <GuardedLink to="/locations" allowed={canVisit("/locations")} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
          <Card className="h-full hover:border-primary/50">
            <CardContent className="pt-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">
                  Google Accounts
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-tint text-primary-ink">
                  <Link2 className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2.5 text-2xl font-semibold tabular-nums text-ink">
                {connectedAccounts}
              </p>
              <p className="mt-1 text-[11px] text-muted">
                {connectedConnections} active OAuth link(s)
              </p>
            </CardContent>
          </Card>
        </GuardedLink>

        <GuardedLink to="/locations" allowed={canVisit("/locations")} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
          <Card className="h-full hover:border-primary/50">
            <CardContent className="pt-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">
                  Managed Locations
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-tint text-primary-ink">
                  <MapPin className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2.5 text-2xl font-semibold tabular-nums text-ink">
                {totalLocations}
              </p>
              <p className="mt-1 text-[11px] text-muted">
                Synced GBP storefronts
              </p>
            </CardContent>
          </Card>
        </GuardedLink>

        <GuardedLink to="/reviews" allowed={canVisit("/reviews")} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
          <Card className="h-full hover:border-primary/50">
            <CardContent className="pt-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">
                  Total Reviews
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-success-bg text-success-ink">
                  <MessageSquareText className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline justify-between gap-2">
                <p className="text-2xl font-semibold tabular-nums text-ink">
                  {totalReviews}
                </p>
                <DeltaPill delta={analytics?.kpis?.newReviews ?? analytics?.kpis?.totalReviews} />
              </div>
              <p className="mt-1 text-[11px] text-muted">
                {totalReviews > 0
                  ? `${repliedReviews} replied (${responseRate}%)`
                  : 'Stored in PostgreSQL'}
              </p>
            </CardContent>
          </Card>
        </GuardedLink>

        <GuardedLink to={`/analytics?${analyticsDaysParam}&tab=Reviews`} allowed={canVisit(`/analytics?${analyticsDaysParam}&tab=Reviews`)} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
          <Card className="h-full hover:border-primary/50">
            <CardContent className="pt-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">
                  Average Rating
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-warning-bg text-warning-ink">
                  <Star className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline justify-between gap-2">
                <p className="text-2xl font-semibold tabular-nums text-ink">
                  {averageRating !== null ? `${averageRating.toFixed(1)}★` : '—'}
                </p>
                <DeltaPill delta={analytics?.kpis?.averageRating} />
              </div>
              <p className="mt-1 text-[11px] text-muted">
                {averageRating !== null
                  ? 'Across synced reviews'
                  : 'Awaiting synced reviews'}
              </p>
            </CardContent>
          </Card>
        </GuardedLink>

        <GuardedLink to="/reviews?unansweredOnly=true" allowed={canVisit("/reviews?unansweredOnly=true")} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
          <Card className={`h-full hover:border-primary/50 ${unansweredReviews > 0 ? 'border-warning-border' : ''}`}>
            <CardContent className="pt-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">
                  Needs Reply
                </span>
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                    unansweredReviews > 0
                      ? 'bg-warning-bg text-warning-ink'
                      : 'bg-surface-muted text-ink-secondary'
                  }`}
                >
                  <Clock className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2.5 text-2xl font-semibold tabular-nums text-ink">
                {unansweredReviews}
              </p>
              <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-primary-ink">
                <span>Open filtered queue</span>
                <ArrowRight className="h-3 w-3" />
              </span>
            </CardContent>
          </Card>
        </GuardedLink>
      </div>

      {/* Primary Row: Rating Distribution & Plan Quotas */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Review Rating Distribution</CardTitle>
              <CardDescription>
                Star-rating breakdown across synced Google Business Profile
                reviews.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {responseRate !== null && (
                <Badge tone="success">{responseRate}% Response Rate</Badge>
              )}
              <GuardedLink
              to={`/analytics?${analyticsDaysParam}`}
              allowed={canVisit(`/analytics?${analyticsDaysParam}`)}
              className="text-xs font-medium text-primary-ink hover:underline"
            >
                Full analytics
              </GuardedLink>
            </div>
          </CardHeader>
          <CardContent>
            {totalReviews > 0 ? (
              <div className="h-64 w-full">
                <Suspense fallback={<Skeleton className="h-full w-full" />}>
                  <RatingChart ratingDistribution={ratingDistribution} />
                </Suspense>
              </div>
            ) : (
              <EmptyState
                icon={BarChart3}
                title="No review ratings synced yet"
                description="Connect a Google Business Profile account and sync your locations and reviews to view real rating analytics."
                action={
                  canVisit('/locations') && (
                    <ButtonLink to="/locations" size="sm" variant="secondary">
                      Go to Locations
                    </ButtonLink>
                  )
                }
              />
            )}
          </CardContent>
        </Card>

        {/* Plan & Quota Consumption */}
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Plan &amp; Quota Usage</CardTitle>
              <CardDescription>
                {subscription
                  ? `${subscription.plan.name} · Renews ${formatShortDate(subscription.currentPeriodEnd)}`
                  : 'Current billing period usage'}
              </CardDescription>
            </div>
            <GuardedLink
              to="/settings"
              allowed={canVisit("/settings")}
              className="text-xs font-medium text-primary-ink hover:underline"
            >
              Manage
            </GuardedLink>
          </CardHeader>
          <CardContent className="space-y-4">
            {usage && usage.metrics.length > 0 ? (
              <div className="space-y-3.5">
                {usage.metrics.map((metric) => {
                  const limit = metric.limitValue ?? 0;
                  const pct =
                    !metric.isUnlimited && limit > 0
                      ? Math.min(100, Math.round((metric.quantity / limit) * 100))
                      : 0;
                  const isNearLimit = !metric.isUnlimited && limit > 0 && pct >= 85;

                  return (
                    <div key={metric.metricType} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-ink">
                          {usageMetricLabels[metric.metricType] ??
                            metric.metricType}
                        </span>
                        <span className="tabular-nums text-muted">
                          {metric.quantity} /{' '}
                          {metric.isUnlimited ? 'Unlimited' : limit}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-border-subtle">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isNearLimit ? 'bg-warning' : 'bg-primary'
                          }`}
                          style={{
                            width: metric.isUnlimited
                              ? metric.quantity > 0
                                ? '24%'
                                : '0%'
                              : `${pct}%`,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border bg-surface-subtle p-4 text-center">
                <CreditCard className="mx-auto h-5 w-5 text-muted" />
                <p className="mt-2 text-xs font-medium text-ink">
                  No usage metrics recorded yet
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Quota counters update automatically as accounts, locations,
                  and reviews are synced.
                </p>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-border-subtle pt-3 text-xs">
              <span className="text-muted">Team members</span>
              <GuardedLink
                to="/settings"
                allowed={canVisit('/settings')}
                className="font-semibold text-ink hover:text-primary-ink"
                staticClassName="font-semibold text-ink"
              >
                {details?._count.memberships ?? 1} active
              </GuardedLink>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Historical Visibility & Review Activity (only rendered when data is returned from backend) */}
      {canViewAnalytics && (perfDailyTrends.length > 0 || reviewTrends.length > 0) && (
        <div className="grid gap-6 xl:grid-cols-2">
          {perfDailyTrends.length > 0 && (
            <Card className="min-w-0 overflow-hidden">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Google Visibility &amp; Actions</CardTitle>
                  <CardDescription>
                    Historical profile telemetry for the selected window
                  </CardDescription>
                </div>
                <div
                  role="group"
                  aria-label="Visibility metric set"
                  className="inline-flex items-center rounded-[7px] border border-border bg-surface-subtle p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setTrendMetric('impressions')}
                    className={`rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                      trendMetric === 'impressions'
                        ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    Impressions
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrendMetric('actions')}
                    className={`rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                      trendMetric === 'actions'
                        ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    Actions
                  </button>
                </div>
              </CardHeader>
              <CardContent className="min-w-0">
                <Suspense fallback={<Skeleton className="h-[270px] w-full" />}>
                  <MultiSeriesLineChart
                    rows={perfDailyTrends}
                    xKey="date"
                    height={270}
                    kind="area"
                    series={
                      trendMetric === 'actions'
                        ? [
                            { key: 'websiteClicks', label: 'Website', color: 'var(--chart-brand)' },
                            { key: 'callClicks', label: 'Calls', color: 'var(--chart-blue)' },
                            { key: 'directionRequests', label: 'Directions', color: 'var(--chart-teal)' },
                          ]
                        : [
                            { key: 'totalImpressions', label: 'Total', color: 'var(--chart-brand)' },
                            { key: 'searchImpressions', label: 'Search', color: 'var(--chart-blue)' },
                            { key: 'mapsImpressions', label: 'Maps', color: 'var(--chart-teal)' },
                          ]
                    }
                  />
                </Suspense>
              </CardContent>
            </Card>
          )}

          {reviewTrends.length > 0 && (
            <Card className="min-w-0 overflow-hidden">
              <CardHeader>
                <CardTitle>Review Volume Trend</CardTitle>
                <CardDescription>
                  Synced customer reviews over the selected period
                </CardDescription>
              </CardHeader>
              <CardContent className="min-w-0">
                <Suspense fallback={<Skeleton className="h-[270px] w-full" />}>
                  <SingleSeriesChart
                    rows={reviewTrends}
                    kind="area"
                    allowTypeToggle
                    height={270}
                    barColor="var(--chart-teal)"
                    seriesLabel="Reviews"
                  />
                </Suspense>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Synced GBP Performance Totals (shown when available) */}
      {performanceTotals.length > 0 && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Synced Profile Performance</CardTitle>
              <CardDescription>
                Aggregated customer interactions stored in PostgreSQL.
              </CardDescription>
            </div>
            <GuardedLink
              to={`/analytics?${analyticsDaysParam}`}
              allowed={canVisit(`/analytics?${analyticsDaysParam}`)}
              className="text-xs font-medium text-primary-ink hover:underline"
            >
              View breakdown
            </GuardedLink>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {performanceTotals.slice(0, 4).map((metric) => {
              const meta = performanceLabels[metric.metricType];
              const Icon = meta?.icon ?? TrendingUp;
              return (
                <GuardedLink
                  key={metric.metricType}
                  to={`/analytics?${analyticsDaysParam}&tab=Google%20Performance`}
                  allowed={canViewAnalytics}
                  className="ui-press flex items-center justify-between rounded-xl border border-border bg-surface-subtle px-4 py-3 transition-colors hover:border-primary/40 hover:bg-surface"
                  staticClassName="flex items-center justify-between rounded-xl border border-border bg-surface-subtle px-4 py-3"
                >
                  <div>
                    <p className="text-[11px] font-medium text-muted">
                      {meta?.label ?? metric.metricType}
                    </p>
                    <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink">
                      {metric.total.toLocaleString()}
                    </p>
                  </div>
                  <Icon className="h-4 w-4 text-primary-ink" />
                </GuardedLink>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Connected Google Accounts Overview */}
      {googleConnections.length > 0 && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Connected Google Accounts</CardTitle>
              <CardDescription>
                Active Google OAuth authorizations, GBP sync health, and
                account counts for {activeOrg?.organization.name}.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isAgency && agencyClients.length > 0 && canManageOrg && (
                <select
                  aria-label="Target workspace or agency client"
                  value={selectedClientId}
                  onChange={(e) => setSelectedClientId(e.target.value)}
                  className="rounded-lg border border-border-input bg-surface px-2.5 py-1.5 text-xs text-ink transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                >
                  <option value="">Workspace-wide connection</option>
                  {agencyClients.map((client) => (
                    <option key={client.id} value={client.id}>
                      Client: {client.name}
                    </option>
                  ))}
                </select>
              )}
              {canManageOrg && (
                <ContinueWithGoogleButton
                  size="sm"
                  label="Add Google Account"
                  isLoading={connectingGoogle}
                  disabled={googleStatus ? !googleStatus.configured : false}
                  onClick={() => void handleContinueWithGoogle()}
                />
              )}
              <GuardedLink
              to="/locations"
              allowed={canVisit("/locations")}
              className="text-xs font-medium text-primary-ink hover:underline"
            >
                Manage accounts
              </GuardedLink>
            </div>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-border-subtle">
              {googleConnections.map((conn) => {
                const accountsCount =
                  conn._count?.googleAccounts ??
                  conn.googleAccounts?.length ??
                  0;
                const locationsCount = conn.locationsCount ?? 0;
                const connTone =
                  conn.status === GoogleConnectionStatus.ACTIVE
                    ? 'success'
                    : conn.status === GoogleConnectionStatus.REAUTH_REQUIRED
                      ? 'warning'
                      : 'neutral';

                return (
                  <div key={conn.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-xs font-semibold text-ink">
                            {conn.googleEmail ?? conn.googleSubjectId}
                          </span>
                          <Badge tone={connTone}>{conn.status}</Badge>
                          {conn.agencyClient && (
                            <Badge tone="info">
                              Client: {conn.agencyClient.name}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {accountsCount} GBP account(s) · {locationsCount}{' '}
                          location(s) · Last sync:{' '}
                          {conn.lastSyncedAt
                            ? new Date(conn.lastSyncedAt).toLocaleString()
                            : 'Never'}
                        </p>
                        {conn.lastError && (
                          <p className="mt-1 text-[11px] text-warning-ink">
                            {conn.lastError}
                          </p>
                        )}
                      </div>
                      {canVisit('/locations') && (
                        <ButtonLink to="/locations" size="sm" variant="secondary">
                          {conn.status === GoogleConnectionStatus.ACTIVE
                            ? 'Inspect / Sync'
                            : 'Reconnect'}
                        </ButtonLink>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Operational Grid: Reviews, Locations, Recent Activity Timeline */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Recent Reviews */}
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Recent Reviews</CardTitle>
              <CardDescription>
                Latest synced customer feedback.
              </CardDescription>
            </div>
            <GuardedLink
              to="/reviews"
              allowed={canVisit("/reviews")}
              className="text-xs font-medium text-primary-ink hover:underline"
            >
              View all
            </GuardedLink>
          </CardHeader>
          <CardContent>
            {recentReviews.length === 0 ? (
              <EmptyState
                icon={MessageSquareText}
                title="No synced reviews"
                description="Connect a Google account and sync reviews to manage replies from your workspace."
                action={
                  canVisit('/locations') && (
                    <ButtonLink to="/locations" variant="secondary" size="sm">
                      Go to Locations
                    </ButtonLink>
                  )
                }
              />
            ) : (
              <div className="divide-y divide-border-subtle">
                {recentReviews.map((rev) => (
                  <div key={rev.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[11px] font-semibold text-ink">
                          {(rev.reviewerName ?? 'G').slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-ink">
                            {rev.reviewerName ?? 'Google User'}
                          </p>
                          <p className="truncate text-[11px] text-muted">
                            {rev.location?.name ?? 'Location'}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge tone="warning">{rev.starRating}★</Badge>
                        <Badge tone={rev.publishedReply ? 'success' : 'neutral'}>
                          {rev.publishedReply ? 'Replied' : 'Open'}
                        </Badge>
                      </div>
                    </div>
                    {rev.comment && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-ink-secondary">
                        {rev.comment}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Location Statistics */}
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Location Statistics</CardTitle>
              <CardDescription>
                Ratings and review counts per storefront.
              </CardDescription>
            </div>
            <GuardedLink
              to="/locations"
              allowed={canVisit("/locations")}
              className="text-xs font-medium text-primary-ink hover:underline"
            >
              Manage
            </GuardedLink>
          </CardHeader>
          <CardContent>
            {locations.length === 0 ? (
              <EmptyState
                icon={MapPin}
                title="No locations synced"
                description="Connect Google Business Profile to import your business locations."
                action={
                  connectedConnections === 0 && canManageOrg ? (
                    <ContinueWithGoogleButton
                      size="sm"
                      label="Continue with Google"
                      isLoading={connectingGoogle}
                      disabled={googleStatus ? !googleStatus.configured : false}
                      onClick={() => void handleContinueWithGoogle()}
                    />
                  ) : (
                    canVisit('/locations') && (
                      <ButtonLink to="/locations" variant="secondary" size="sm">
                        View Locations &amp; Sync
                      </ButtonLink>
                    )
                  )
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                      <th className="py-2 pr-3 font-semibold">Location</th>
                      <th className="py-2 pr-3 font-semibold">Rating</th>
                      <th className="py-2 text-right font-semibold">Reviews</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {locations.slice(0, 6).map((loc) => (
                      <tr key={loc.id} className="hover:bg-surface-subtle/60">
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-ink">
                            {loc.name}
                          </p>
                          <p className="text-[11px] text-muted">
                            {loc.primaryCategory ?? 'Uncategorized'}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-ink-secondary">
                          {loc.averageRating !== null
                            ? `${loc.averageRating.toFixed(1)}★`
                            : '—'}
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-ink-secondary">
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

        {/* Recent Activity Timeline */}
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Recent Activity Timeline</CardTitle>
              <CardDescription>
                Sync runs and review events in this workspace.
              </CardDescription>
            </div>
            <Activity className="h-4 w-4 text-muted" />
          </CardHeader>
          <CardContent>
            {syncJobsLoading && !syncJobs && activityEvents.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted">
                Checking workspace activity...
              </p>
            ) : activityEvents.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No activity recorded yet"
                description="Sync runs and review events will appear here once you connect and synchronize."
              />
            ) : (
              <ol className="relative ml-2 space-y-2.5 border-l border-border pl-4">
                {activityEvents.map((ev) => (
                  <li key={ev.id} className="relative text-xs">
                    <span
                      aria-hidden="true"
                      className="absolute -left-[21px] top-1.5 flex h-2.5 w-2.5 items-center justify-center rounded-full border border-primary bg-surface"
                    >
                      <span className="h-1 w-1 rounded-full bg-primary" />
                    </span>
                    <div className="flex items-start justify-between gap-2 rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-2">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">
                          {ev.title}
                        </p>
                        <p className="truncate text-[11px] text-muted">
                          {ev.subtitle} · {formatShortDate(ev.at)}
                        </p>
                      </div>
                      <Badge tone={ev.tone}>{ev.badge}</Badge>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Quick Operations Bar */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <GuardedLink
          to="/locations"
          allowed={canVisit("/locations")}
          className="ui-press group flex items-center justify-between rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-xs)] transition-colors hover:border-primary/40"
          staticClassName="flex items-center justify-between rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-xs)]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-tint text-primary-ink">
              <MapPin className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-semibold text-ink">
                Accounts &amp; Locations
              </p>
              <p className="text-[11px] text-muted">
                OAuth &amp; GBP sync
              </p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-muted-light transition-transform group-hover:translate-x-0.5 group-hover:text-primary-ink" />
        </GuardedLink>

        <GuardedLink
          to="/reviews"
          allowed={canVisit("/reviews")}
          className="ui-press group flex items-center justify-between rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-xs)] transition-colors hover:border-primary/40"
          staticClassName="flex items-center justify-between rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-xs)]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-success-bg text-success-ink">
              <MessageSquareText className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-semibold text-ink">
                Customer Reviews
              </p>
              <p className="text-[11px] text-muted">
                Filter &amp; publish replies
              </p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-muted-light transition-transform group-hover:translate-x-0.5 group-hover:text-primary-ink" />
        </GuardedLink>

        <GuardedLink
          to="/settings"
          allowed={canVisit("/settings")}
          className="ui-press group flex items-center justify-between rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-xs)] transition-colors hover:border-primary/40"
          staticClassName="flex items-center justify-between rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-xs)]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-muted text-ink-secondary">
              <Users className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-semibold text-ink">
                Team &amp; Settings
              </p>
              <p className="text-[11px] text-muted">
                {details?._count.memberships ?? 1} member(s)
              </p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-muted-light transition-transform group-hover:translate-x-0.5 group-hover:text-primary-ink" />
        </GuardedLink>

        <GuardedLink
          to={isAgency ? '/locations' : '/ai-assistant'}
          allowed={canVisit(isAgency ? '/locations' : '/ai-assistant')}
          className="ui-press group flex items-center justify-between rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-xs)] transition-colors hover:border-primary/40"
          staticClassName="flex items-center justify-between rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-xs)]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-tint text-primary-ink">
              {isAgency ? (
                <Briefcase className="h-4 w-4" />
              ) : (
                <BotMessageSquare className="h-4 w-4" />
              )}
            </span>
            <div>
              <p className="text-xs font-semibold text-ink">
                {isAgency ? 'Client Locations' : 'AI Assistant'}
              </p>
              <p className="text-[11px] text-muted">
                {isAgency
                  ? 'Client mapping & GBP sync'
                  : 'Reply workflow status'}
              </p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-muted-light transition-transform group-hover:translate-x-0.5 group-hover:text-primary-ink" />
        </GuardedLink>
      </div>
    </div>
  );
}
