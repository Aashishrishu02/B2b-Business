import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  BotMessageSquare,
  Briefcase,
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
import { Link, useSearchParams } from 'react-router-dom';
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
import { agencyApi } from '../../api/agency.api';
import { extractApiError } from '../../api/errors';
import { googleApi } from '../../api/google.api';
import { ContinueWithGoogleButton } from '../../components/google/ContinueWithGoogleButton';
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
import { hasTenantPermission, PERMISSION_KEYS } from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useOrganizationOverview } from '../../hooks/useOrganizationOverview';
import { evaluatePostConnectStatus } from '../../lib/google-connection-status';
import {
  AgencyClientStatus,
  GoogleConnectionStatus,
  OrganizationType,
  UsageMetricType,
  type SyncJobItem,
} from '../../types/api';

const usageMetricLabels: Record<UsageMetricType, string> = {
  CONNECTED_GOOGLE_ACCOUNTS: 'Google Accounts',
  MANAGED_LOCATIONS: 'Managed Locations',
  LOCATIONS_PER_CLIENT: 'Locations / Client',
  AGENCY_CLIENTS: 'Agency Clients',
  REVIEWS_PROCESSED: 'Reviews Processed',
  AI_RESPONSES_GENERATED: 'AI Replies',
  API_OPERATIONS: 'API Operations',
};

const ratingBarColors: Record<number, string> = {
  5: '#5E6AD2',
  4: '#818CF8',
  3: '#D97706',
  2: '#EA580C',
  1: '#DC2626',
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

export function DashboardPage() {
  const { user, activeOrg, canManageOrg } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const permissions = activeOrg?.membership.effectivePermissions;
  const canViewLocations = hasTenantPermission(permissions, PERMISSION_KEYS.LOCATIONS_VIEW);
  const canViewBusinesses = hasTenantPermission(permissions, PERMISSION_KEYS.BUSINESSES_VIEW);
  const isAgency = activeOrg?.organization.type === OrganizationType.AGENCY;
  const [searchParams] = useSearchParams();
  const googleConnectedFlag = searchParams.get('google_connected');
  const googleConnectionIdParam = searchParams.get('connectionId');
  const googleErrorParam = searchParams.get('google_error');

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

  const {
    data: googleWorkspaceData,
    reload: reloadGoogleWorkspace,
  } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [status, connections, clients] = await Promise.all([
        googleApi.getStatus(orgId),
        canViewLocations ? googleApi.listConnections(orgId) : Promise.resolve([]),
        isAgency && canViewBusinesses ? agencyApi.listClients(orgId) : Promise.resolve([]),
      ]);
      return { status, connections, clients };
    },
    [orgId, isAgency, canViewLocations, canViewBusinesses],
    { enabled: Boolean(orgId), cacheKey: 'tenant-dashboard-workspace' },
  );

  const {
    data: syncJobs,
    loading: syncJobsLoading,
    reload: reloadSyncJobs,
  } = useAsyncQuery(
    async () => {
      if (!orgId) return [];
      return canViewLocations ? googleApi.listSyncJobs(orgId) : [];
    },
    [orgId, canViewLocations],
    { enabled: Boolean(orgId), cacheKey: 'tenant-dashboard-sync-jobs' },
  );

  const effectiveSyncJobs =
    orgId && polledJobsState?.orgId === orgId
      ? polledJobsState.jobs
      : (syncJobs ?? []);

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
            reloadSyncJobs(),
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
    reloadSyncJobs,
  ]);

  if ((overviewLoading || gbpLoading) && !gbpDashboard && !details) {
    return <LoadingState label="Loading workspace overview..." />;
  }

  const refreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        reloadOverview(),
        reloadGbp(),
        reloadGoogleWorkspace(),
        reloadSyncJobs(),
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
  const recentReviews = gbpDashboard?.recentReviews ?? [];
  const locations = gbpDashboard?.locations ?? [];
  const performanceTotals = (gbpDashboard?.performanceTotals ?? []).filter(
    (item) => item.total > 0,
  );
  const recentJobs = effectiveSyncJobs.slice(0, 5);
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

  return (
    <div className="space-y-6">
      {/* Command Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-[#E5E7EB] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:px-6">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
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
          <p className="text-xs text-[#6B7280]">
            Welcome back, <span className="font-medium text-[#17181C]">{firstName}</span>.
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
          <Link to="/locations">
            <Button size="sm" variant="secondary">
              <Link2 className="h-3.5 w-3.5" />
              Locations &amp; Sync
            </Button>
          </Link>
        </div>
      </div>

      {(overviewError || gbpError || connectError) && (
        <Alert tone="error">{connectError ?? gbpError ?? overviewError}</Alert>
      )}

      {postConnectBanner && (
        <Alert tone={postConnectBanner.tone} title={postConnectBanner.title}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{postConnectBanner.message}</span>
            <Link
              to="/locations"
              className="font-semibold underline underline-offset-2"
            >
              Manage connections
            </Link>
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
              <Link
                to="/locations"
                className="font-semibold underline underline-offset-2"
              >
                Review connection &amp; sync status
              </Link>
            </div>
          </Alert>
        )}

      {/* Prominent Google Business Profile OAuth CTA when no Google account is linked */}
      {connectedConnections === 0 && (
        <Card className="border-[#D4D8FA] bg-[#EEF0FF]">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 py-5">
            <div className="max-w-xl space-y-1">
              <div className="flex items-center gap-2">
                <Badge tone="success">Official Google OAuth 2.0</Badge>
                {isAgency && (
                  <Badge tone="info">Multi-Client Supported</Badge>
                )}
              </div>
              <h2 className="text-base font-semibold text-[#17181C]">
                Connect your Google Business Profile account
              </h2>
              <p className="text-xs text-[#6B7280]">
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
                  className="rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-2 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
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
        <Card className="overflow-hidden border-[#D4D8FA]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6F4F1] bg-[#EEF0FF] px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#3E48A8]">
                Workspace Launch Checklist
              </h2>
              <p className="text-xs text-[#5E6AD2]">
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
              <Link
                key={step.label}
                to={step.to}
                className="group flex items-start justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-3 transition-colors hover:border-[#5E6AD2]/40 hover:bg-white"
              >
                <div className="flex items-start gap-2.5">
                  {step.done ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#5E6AD2]" />
                  ) : (
                    <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[#9CA3AF]" />
                  )}
                  <div>
                    <p className="text-[11px] font-medium text-[#6B7280]">
                      Step {index + 1}
                    </p>
                    <p
                      className={`text-xs font-semibold ${
                        step.done ? 'text-[#17181C]' : 'text-[#374151]'
                      }`}
                    >
                      {step.label}
                    </p>
                  </div>
                </div>
                {!step.done && (
                  <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-[#5E6AD2] transition-transform group-hover:translate-x-0.5" />
                )}
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      {/* KPI Overview Strip */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#6B7280]">
                Google Accounts
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF0FF] text-[#5E6AD2]">
                <Link2 className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#17181C]">
              {connectedAccounts}
            </p>
            <p className="mt-1 text-[11px] text-[#6B7280]">
              {connectedConnections} active OAuth link(s)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#6B7280]">
                Managed Locations
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF0FF] text-[#5E6AD2]">
                <MapPin className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#17181C]">
              {totalLocations}
            </p>
            <p className="mt-1 text-[11px] text-[#6B7280]">
              Synced GBP storefronts
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#6B7280]">
                Total Reviews
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#047857]">
                <MessageSquareText className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#17181C]">
              {totalReviews}
            </p>
            <p className="mt-1 text-[11px] text-[#6B7280]">
              {totalReviews > 0
                ? `${repliedReviews} replied (${responseRate}%)`
                : 'Stored in PostgreSQL'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#6B7280]">
                Average Rating
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFFBEB] text-[#D97706]">
                <Star className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#17181C]">
              {averageRating !== null ? `${averageRating.toFixed(1)}★` : '—'}
            </p>
            <p className="mt-1 text-[11px] text-[#6B7280]">
              {averageRating !== null
                ? 'Across synced reviews'
                : 'Awaiting synced reviews'}
            </p>
          </CardContent>
        </Card>

        <Card className={unansweredReviews > 0 ? 'border-[#FDE68A]' : undefined}>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#6B7280]">
                Needs Reply
              </span>
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                  unansweredReviews > 0
                    ? 'bg-[#FFFBEB] text-[#B45309]'
                    : 'bg-[#F0F1F4] text-[#4B5563]'
                }`}
              >
                <Clock className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#17181C]">
              {unansweredReviews}
            </p>
            <Link
              to="/reviews"
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#5E6AD2] hover:underline"
            >
              <span>Review queue</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </CardContent>
        </Card>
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
              <Link
                to="/analytics"
                className="text-xs font-medium text-[#5E6AD2] hover:underline"
              >
                Full analytics
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {totalReviews > 0 ? (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={ratingDistribution}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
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
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderColor: '#E5E7EB',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="reviews" name="Reviews" radius={[6, 6, 0, 0]}>
                      {ratingDistribution.map((entry) => (
                        <Cell
                          key={entry.name}
                          fill={ratingBarColors[entry.rating] ?? '#5E6AD2'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                icon={BarChart3}
                title="No review ratings synced yet"
                description="Connect a Google Business Profile account and sync your locations and reviews to view real rating analytics."
                action={
                  <Link to="/locations">
                    <Button size="sm" variant="secondary">
                      Go to Locations
                    </Button>
                  </Link>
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
            <Link
              to="/subscription"
              className="text-xs font-medium text-[#5E6AD2] hover:underline"
            >
              Manage
            </Link>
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
                        <span className="font-medium text-[#17181C]">
                          {usageMetricLabels[metric.metricType] ??
                            metric.metricType}
                        </span>
                        <span className="tabular-nums text-[#6B7280]">
                          {metric.quantity} /{' '}
                          {metric.isUnlimited ? 'Unlimited' : limit}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#ECEEF1]">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isNearLimit ? 'bg-[#D97706]' : 'bg-[#5E6AD2]'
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
              <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFBFC] p-4 text-center">
                <CreditCard className="mx-auto h-5 w-5 text-[#6B7280]" />
                <p className="mt-2 text-xs font-medium text-[#17181C]">
                  No usage metrics recorded yet
                </p>
                <p className="mt-0.5 text-[11px] text-[#6B7280]">
                  Quota counters update automatically as accounts, locations,
                  and reviews are synced.
                </p>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-[#ECEEF1] pt-3 text-xs">
              <span className="text-[#6B7280]">Team members</span>
              <Link
                to="/settings/team"
                className="font-semibold text-[#17181C] hover:text-[#5E6AD2]"
              >
                {details?._count.memberships ?? 1} active
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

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
            <Link
              to="/analytics"
              className="text-xs font-medium text-[#5E6AD2] hover:underline"
            >
              View breakdown
            </Link>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {performanceTotals.slice(0, 4).map((metric) => {
              const meta = performanceLabels[metric.metricType];
              const Icon = meta?.icon ?? TrendingUp;
              return (
                <div
                  key={metric.metricType}
                  className="flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] px-4 py-3"
                >
                  <div>
                    <p className="text-[11px] font-medium text-[#6B7280]">
                      {meta?.label ?? metric.metricType}
                    </p>
                    <p className="mt-0.5 text-lg font-semibold tabular-nums text-[#17181C]">
                      {metric.total.toLocaleString()}
                    </p>
                  </div>
                  <Icon className="h-4 w-4 text-[#5E6AD2]" />
                </div>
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
                  className="rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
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
              <Link
                to="/locations"
                className="text-xs font-medium text-[#5E6AD2] hover:underline"
              >
                Manage accounts
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-[#ECEEF1]">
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
                          <span className="truncate text-xs font-semibold text-[#17181C]">
                            {conn.googleEmail ?? conn.googleSubjectId}
                          </span>
                          <Badge tone={connTone}>{conn.status}</Badge>
                          {conn.agencyClient && (
                            <Badge tone="info">
                              Client: {conn.agencyClient.name}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#6B7280]">
                          {accountsCount} GBP account(s) · {locationsCount}{' '}
                          location(s) · Last sync:{' '}
                          {conn.lastSyncedAt
                            ? new Date(conn.lastSyncedAt).toLocaleString()
                            : 'Never'}
                        </p>
                        {conn.lastError && (
                          <p className="mt-1 text-[11px] text-[#B45309]">
                            {conn.lastError}
                          </p>
                        )}
                      </div>
                      <Link to="/locations">
                        <Button size="sm" variant="secondary">
                          {conn.status === GoogleConnectionStatus.ACTIVE
                            ? 'Inspect / Sync'
                            : 'Reconnect'}
                        </Button>
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Operational Grid: Reviews, Locations, Sync Jobs */}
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
            <Link
              to="/reviews"
              className="text-xs font-medium text-[#5E6AD2] hover:underline"
            >
              View all
            </Link>
          </CardHeader>
          <CardContent>
            {recentReviews.length === 0 ? (
              <EmptyState
                icon={MessageSquareText}
                title="No synced reviews"
                description="Connect a Google account and sync reviews to manage replies from your workspace."
                action={
                  <Link to="/locations">
                    <Button variant="secondary" size="sm">
                      Go to Locations
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="divide-y divide-[#ECEEF1]">
                {recentReviews.map((rev) => (
                  <div key={rev.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F0F1F4] text-[11px] font-semibold text-[#17181C]">
                          {(rev.reviewerName ?? 'G').slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#17181C]">
                            {rev.reviewerName ?? 'Google User'}
                          </p>
                          <p className="truncate text-[11px] text-[#6B7280]">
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
                      <p className="mt-1.5 line-clamp-2 text-xs text-[#4B5563]">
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
            <Link
              to="/locations"
              className="text-xs font-medium text-[#5E6AD2] hover:underline"
            >
              Manage
            </Link>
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
                    <Link to="/locations">
                      <Button variant="secondary" size="sm">
                        View Locations &amp; Sync
                      </Button>
                    </Link>
                  )
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#ECEEF1] text-[11px] uppercase tracking-wider text-[#6B7280]">
                      <th className="py-2 pr-3 font-semibold">Location</th>
                      <th className="py-2 pr-3 font-semibold">Rating</th>
                      <th className="py-2 text-right font-semibold">Reviews</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEEF1]">
                    {locations.slice(0, 6).map((loc) => (
                      <tr key={loc.id}>
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-[#17181C]">
                            {loc.name}
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            {loc.primaryCategory ?? 'Uncategorized'}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-[#374151]">
                          {loc.averageRating !== null
                            ? `${loc.averageRating.toFixed(1)}★`
                            : '—'}
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-[#374151]">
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

        {/* Background Sync Jobs */}
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Background Sync Activity</CardTitle>
              <CardDescription>
                Recent BullMQ sync jobs for this workspace.
              </CardDescription>
            </div>
            <Activity className="h-4 w-4 text-[#6B7280]" />
          </CardHeader>
          <CardContent>
            {syncJobsLoading && !syncJobs ? (
              <p className="py-6 text-center text-xs text-[#6B7280]">
                Checking sync activity...
              </p>
            ) : recentJobs.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No sync runs yet"
                description="Background sync jobs will appear here once you trigger an account, location, or review sync."
              />
            ) : (
              <div className="divide-y divide-[#ECEEF1]">
                {recentJobs.map((job) => (
                  <div
                    key={job.id}
                    className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#17181C]">
                        {formatSyncJobType(job.jobType)}
                      </p>
                      <p className="text-[11px] text-[#6B7280]">
                        {job.itemsProcessed} item(s) ·{' '}
                        {formatShortDate(job.completedAt ?? job.createdAt)}
                      </p>
                      {job.status === 'FAILED' && job.errorMessage && (
                        <p className="mt-1 line-clamp-2 text-[11px] text-[#991B1B]">
                          {job.errorMessage}
                        </p>
                      )}
                    </div>
                    <Badge tone={getSyncStatusTone(job.status)}>
                      {job.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Quick Operations Bar */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          to="/locations"
          className="group flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:border-[#5E6AD2]/40"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EEF0FF] text-[#5E6AD2]">
              <MapPin className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-semibold text-[#17181C]">
                Accounts &amp; Locations
              </p>
              <p className="text-[11px] text-[#6B7280]">
                OAuth &amp; GBP sync
              </p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-[#9CA3AF] transition-transform group-hover:translate-x-0.5 group-hover:text-[#5E6AD2]" />
        </Link>

        <Link
          to="/reviews"
          className="group flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:border-[#5E6AD2]/40"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#047857]">
              <MessageSquareText className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-semibold text-[#17181C]">
                Customer Reviews
              </p>
              <p className="text-[11px] text-[#6B7280]">
                Filter &amp; publish replies
              </p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-[#9CA3AF] transition-transform group-hover:translate-x-0.5 group-hover:text-[#5E6AD2]" />
        </Link>

        <Link
          to="/settings/team"
          className="group flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:border-[#5E6AD2]/40"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#F3F4F6] text-[#374151]">
              <Users className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-semibold text-[#17181C]">
                Team &amp; Roles
              </p>
              <p className="text-[11px] text-[#6B7280]">
                {details?._count.memberships ?? 1} member(s)
              </p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-[#9CA3AF] transition-transform group-hover:translate-x-0.5 group-hover:text-[#5E6AD2]" />
        </Link>

        <Link
          to={isAgency ? '/clients' : '/ai-assistant'}
          className="group flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:border-[#5E6AD2]/40"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EEF0FF] text-[#5E6AD2]">
              {isAgency ? (
                <Briefcase className="h-4 w-4" />
              ) : (
                <BotMessageSquare className="h-4 w-4" />
              )}
            </span>
            <div>
              <p className="text-xs font-semibold text-[#17181C]">
                {isAgency ? 'Clients & Access' : 'AI Assistant'}
              </p>
              <p className="text-[11px] text-[#6B7280]">
                {isAgency
                  ? 'Client portals & scoping'
                  : 'Reply workflow status'}
              </p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-[#9CA3AF] transition-transform group-hover:translate-x-0.5 group-hover:text-[#5E6AD2]" />
        </Link>
      </div>
    </div>
  );
}
