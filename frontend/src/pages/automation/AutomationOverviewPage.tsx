import { useDebouncedSearch } from '../../hooks/useDebouncedSearch';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Clock,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  replyPublishingApi,
  type PublishingControlFeature,
} from '../../api/reply-publishing.api';
import {
  automationOverviewApi,
  type AutomationDateRange,
  type AutomationOverviewResponse,
} from '../../api/automation-overview.api';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useBusinessLocations } from '../../hooks/useBusinessLocations';
import { extractApiError } from '../../api/errors';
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
import { PageSkeleton, Skeleton } from '../../components/ui/LoadingState';
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
  hasTenantPermission,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';

const AutomationTrendChart = lazy(() => import('./AutomationTrendChart'));

interface SimpleOption {
  id: string;
  name: string;
}

const SYNC_STATE_LABELS: Record<
  AutomationOverviewResponse['systemHealth']['gbpSync']['state'],
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  SYNCED: { label: 'Synchronized', tone: 'success' },
  SYNC_PENDING: { label: 'Synchronization Pending', tone: 'warning' },
  SYNC_FAILED: { label: 'Synchronization Failed', tone: 'danger' },
  QUOTA_EXHAUSTED: { label: 'Google API Quota Exhausted', tone: 'warning' },
  REAUTH_REQUIRED: { label: 'Reauthorization Required', tone: 'danger' },
  NOT_CONNECTED: { label: 'Google Not Connected', tone: 'neutral' },
  NO_REVIEWS: { label: 'Connected · No Reviews Available', tone: 'neutral' },
};

export function AutomationOverviewPage() {
  const platformAuth = usePlatformAuth();
  const tenantAuth = useAuth();
  const isPlatformMode = Boolean(platformAuth.admin);
  const mode: 'platform' | 'tenant' = isPlatformMode ? 'platform' : 'tenant';

  const canViewLogs = isPlatformMode
    ? hasPlatformPermission(
        platformAuth.admin,
        PERMISSION_KEYS.AUTOMATION_VIEW_LOGS,
      )
    : hasTenantPermission(
        tenantAuth.activeOrg?.membership.effectivePermissions,
        PERMISSION_KEYS.AUTOMATION_VIEW_LOGS,
      );

  const businesses = useMemo<SimpleOption[]>(() => {
    if (isPlatformMode) {
      return platformAuth.businesses.map((b) => ({ id: b.id, name: b.name }));
    }
    return tenantAuth.organizations.map((o) => ({
      id: o.organization.id,
      name: o.organization.name,
    }));
  }, [isPlatformMode, platformAuth.businesses, tenantAuth.organizations]);

  const activeTenantOrgId = tenantAuth.activeOrg?.organization.id ?? '';
  const selectedOrgId = isPlatformMode
    ? platformAuth.activeBusinessId ?? ''
    : activeTenantOrgId;
  const selectedLocId = isPlatformMode
    ? platformAuth.activeLocationId ?? ''
    : '';

  const [tenantLocationId, setTenantLocationId] = useState('');
  const effectiveLocationId = isPlatformMode ? selectedLocId : tenantLocationId;

  const locations = useBusinessLocations(selectedOrgId, !isPlatformMode).data ?? [];
  const [dateRange, setDateRange] = useState<AutomationDateRange>('30d');
  const [actorSearch, setActorSearch] = useState('');
  const appliedActorSearch = useDebouncedSearch(actorSearch);

  const [togglingFeature, setTogglingFeature] = useState<string | null>(null);
  const [actionError, setError] = useState<string | null>(null);

  useEffect(() => {
    if (
      isPlatformMode &&
      selectedOrgId &&
      businesses.length > 0 &&
      !businesses.some((b) => b.id === selectedOrgId)
    ) {
      platformAuth.selectBusiness(null, null);
    }
  }, [isPlatformMode, selectedOrgId, businesses, platformAuth]);

  const params = {
    organizationId: selectedOrgId || undefined,
    locationId: effectiveLocationId || undefined,
    dateRange,
  };
  const metrics = useAsyncQuery(
    () => automationOverviewApi.getOverview(mode, params),
    [mode, params, canViewLogs],
    { cacheKey: 'automation-overview' },
  );
  const events = useAsyncQuery(
    () => automationOverviewApi.getTimeline(mode, {
      ...params,
      actorSearch: appliedActorSearch || undefined,
      limit: 25,
    }),
    [mode, params, appliedActorSearch],
    { enabled: canViewLogs, cacheKey: 'automation-timeline' },
  );
  const controls = useAsyncQuery(
    () => replyPublishingApi.getControls(mode),
    [mode, selectedOrgId],
    { live: true },
  );
  const overview = metrics.data;
  const timeline = events.data?.items ?? [];
  const pubControls = controls.data;
  const loading = metrics.loading || metrics.refreshing;
  const error = actionError ?? metrics.error ?? events.error ?? controls.error;
  const loadData = () => {
    setError(null);
    return Promise.all([metrics.reload(), events.reload(), controls.reload()]);
  };

  const syncMeta = overview
    ? SYNC_STATE_LABELS[overview.systemHealth.gbpSync.state]
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            Automation Overview
          </h1>
          <p className="mt-1 text-xs text-muted">
            Real-time review processing, approval pipeline, publishing health,
            and location policy monitoring.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/automation">
            <Button variant="secondary" size="sm">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Automation Settings
            </Button>
          </Link>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadData()}
            disabled={loading}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            Refresh
          </Button>
        </div>
      </div>

      {/* Scoped Filters */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-3 py-4 sm:grid-cols-2 lg:grid-cols-4">
          {isPlatformMode && (
            <select
              aria-label="Filter by business"
              value={selectedOrgId}
              onChange={(e) => {
                const next = e.target.value || null;
                platformAuth.selectBusiness(next, null);
              }}
              className="h-9 rounded-lg border border-border bg-surface px-3 text-xs text-ink"
            >
              <option value="">All Authorized Businesses</option>
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Filter by location"
            value={effectiveLocationId}
            onChange={(e) => {
              const nextLoc = e.target.value || null;
              if (isPlatformMode) {
                platformAuth.selectBusiness(selectedOrgId || null, nextLoc);
              } else {
                setTenantLocationId(nextLoc ?? '');
              }
            }}
            className="h-9 rounded-lg border border-border bg-surface px-3 text-xs text-ink"
          >
            <option value="">All Authorized Locations</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Date range"
            value={dateRange}
            onChange={(e) =>
              setDateRange(e.target.value as AutomationDateRange)
            }
            className="h-9 rounded-lg border border-border bg-surface px-3 text-xs text-ink"
          >
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
            <option value="all">All time</option>
          </select>

          {canViewLogs && (
            <input
              type="text"
              value={actorSearch}
              onChange={(e) => setActorSearch(e.target.value)}
              placeholder="Filter timeline by actor..."
              className="h-9 rounded-lg border border-border bg-surface px-3 text-xs text-ink"
            />
          )}
        </CardContent>
      </Card>

      {error && (
        <Alert tone="error" title="Overview Unavailable">
          {error}
        </Alert>
      )}

      {overview?.systemHealth.emergencyStop.active && (
        <Alert tone="error" title="Global Emergency Stop Active">
          All automated AI processing and Google reply publishing are paused:{' '}
          {overview.systemHealth.emergencyStop.reason ||
            'Emergency stop enabled by Super Admin.'}
        </Alert>
      )}

      {loading && !overview ? (
        <PageSkeleton label="Loading automation overview..." />
      ) : !overview ? null : (
        <>
          {/* 12 Core Metrics */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {[
              { label: 'Total Reviews', value: overview.metrics.totalReviews },
              { label: 'New Reviews', value: overview.metrics.newReviews },
              {
                label: 'AI Processing',
                value: overview.metrics.aiProcessingReviews,
              },
              {
                label: 'Pending Approvals',
                value: overview.metrics.pendingApprovals,
              },
              {
                label: 'Escalated',
                value: overview.metrics.escalatedReviews,
              },
              {
                label: 'Approved (Unpublished)',
                value: overview.metrics.approvedUnpublished,
              },
              {
                label: 'Auto-Pilot Eligible',
                value: overview.metrics.autoPilotEligible,
              },
              {
                label: 'Queued Publishes',
                value: overview.metrics.queuedPublishAttempts,
              },
              {
                label: 'Published Replies',
                value: overview.metrics.publishedReplies,
              },
              {
                label: 'Failed / Blocked',
                value: overview.metrics.failedAndBlockedAttempts,
              },
              {
                label: overview.metrics.aiUsageScope === 'UNAVAILABLE' ? 'AI Usage (unavailable for locations)' : 'AI Replies (organization usage)',
                value: overview.metrics.aiResponsesGenerated ?? 'N/A',
              },
              {
                label: 'Response Rate',
                value:
                  overview.metrics.responseRate !== null
                    ? `${overview.metrics.responseRate}%`
                    : 'N/A',
              },
            ].map((m) => (
              <Card key={m.label}>
                <CardContent className="p-3.5">
                  <p className="text-[11px] font-medium text-muted">
                    {m.label}
                  </p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                    {m.value}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* System Health & Connection Status */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Activity className="h-4 w-4 text-primary-ink" />
                System Health &amp; Operational Readiness
              </CardTitle>
              <CardDescription>
                Live backend status separating Google OAuth authorization, GBP
                synchronization, queues, Gemini AI, and publishing gates.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-secondary">
                    Google OAuth
                  </span>
                  <Badge
                    tone={
                      overview.systemHealth.googleOAuth.status === 'CONNECTED'
                        ? 'success'
                        : overview.systemHealth.googleOAuth.status ===
                            'REAUTH_REQUIRED'
                          ? 'danger'
                          : 'neutral'
                    }
                  >
                    {overview.systemHealth.googleOAuth.status}
                  </Badge>
                </div>
                <p className="mt-1.5 text-[11px] text-muted">
                  {overview.systemHealth.googleOAuth.activeConnections} active /{' '}
                  {overview.systemHealth.googleOAuth.totalConnections} total
                  connections
                </p>
              </div>

              <div className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-secondary">
                    GBP Synchronization
                  </span>
                  {syncMeta && (
                    <Badge tone={syncMeta.tone}>{syncMeta.label}</Badge>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] text-muted">
                  Last sync:{' '}
                  {overview.systemHealth.gbpSync.lastSyncedAt
                    ? new Date(
                        overview.systemHealth.gbpSync.lastSyncedAt,
                      ).toLocaleString()
                    : 'Never synced'}
                </p>
              </div>

              <div className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-secondary">
                    Live Publishing Gate
                  </span>
                  <Badge
                    tone={
                      overview.systemHealth.livePublishing.effectiveEnabled
                        ? 'success'
                        : 'warning'
                    }
                  >
                    {overview.systemHealth.livePublishing.effectiveEnabled
                      ? 'ENABLED'
                      : 'FAIL-CLOSED'}
                  </Badge>
                </div>
                <p className="mt-1.5 text-[11px] text-muted">
                  Emergency Stop:{' '}
                  {overview.systemHealth.emergencyStop.active
                    ? 'ACTIVE (Halted)'
                    : 'Clear'}
                </p>
              </div>

              <div className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-secondary">
                    Gemini AI Service
                  </span>
                  <Badge
                    tone={
                      overview.systemHealth.gemini.configured
                        ? 'success'
                        : 'warning'
                    }
                  >
                    {overview.systemHealth.gemini.configured
                      ? 'CONFIGURED'
                      : 'UNCONFIGURED'}
                  </Badge>
                </div>
                <p className="mt-1.5 text-[11px] text-muted">
                  Environment-only API key readiness
                </p>
              </div>

              <div className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-secondary">
                    Review Processing Queue
                  </span>
                  <Sparkles className="h-3.5 w-3.5 text-primary-ink" />
                </div>
                <p className="mt-1.5 text-[11px] text-muted">
                  Waiting:{' '}
                  {String(
                    overview.systemHealth.queues.reviewProcessing.waiting ?? 0,
                  )}{' '}
                  · Active:{' '}
                  {String(
                    overview.systemHealth.queues.reviewProcessing.active ?? 0,
                  )}{' '}
                  · Failed:{' '}
                  {String(
                    overview.systemHealth.queues.reviewProcessing.failed ?? 0,
                  )}
                </p>
              </div>

              <div className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-secondary">
                    Reply Publishing Queue
                  </span>
                  <Send className="h-3.5 w-3.5 text-primary-ink" />
                </div>
                <p className="mt-1.5 text-[11px] text-muted">
                  Waiting:{' '}
                  {String(
                    overview.systemHealth.queues.replyPublishing.waiting ?? 0,
                  )}{' '}
                  · Active:{' '}
                  {String(
                    overview.systemHealth.queues.replyPublishing.active ?? 0,
                  )}{' '}
                  · Failed:{' '}
                  {String(
                    overview.systemHealth.queues.replyPublishing.failed ?? 0,
                  )}
                </p>
              </div>
            </CardContent>
          </Card>

          {pubControls && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ShieldCheck className="h-4 w-4 text-primary-ink" />
                  Granular Live Google Publishing Gates
                </CardTitle>
                <CardDescription>
                  Fail-closed module controls (requires LIVE_GBP_PUBLISH_ENABLED=true and SUPER_ADMIN activation).
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {(
                  [
                    ['reviewReplies', 'Review Reply Publishing'],
                    ['posts', 'Google Posts Publishing'],
                    ['media', 'Google Media Upload'],
                    ['scheduledPosts', 'Scheduled Posts'],
                    ['postAutoPilot', 'Posts Auto-Pilot'],
                  ] as Array<[PublishingControlFeature, string]>
                ).map(([feature, label]) => {
                  const gate = pubControls.gates[feature];
                  const isSuperAdmin = isPlatformMode && platformAuth.admin?.role === 'SUPER_ADMIN';
                  return (
                    <div key={feature} className="rounded-lg border border-border p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-ink-secondary">{label}</span>
                        <Badge tone={gate?.effectiveEnabled ? 'success' : 'warning'}>
                          {gate?.effectiveEnabled ? 'ENABLED' : 'DISABLED'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[11px] text-muted">
                        Env: {gate?.envEnabled ? 'ON' : 'OFF'} · Config: {gate?.configEnabled ? 'ON' : 'OFF'}
                      </p>
                      {isSuperAdmin && (
                        <div className="mt-2">
                          <Button
                            size="sm"
                            variant={gate?.configEnabled ? 'secondary' : 'primary'}
                            disabled={togglingFeature === feature}
                            onClick={async () => {
                              try {
                                setTogglingFeature(feature);
                                await replyPublishingApi.setControl(
                                  feature,
                                  !gate?.configEnabled,
                                  `Updated by ${platformAuth.admin?.email || 'SUPER_ADMIN'}`,
                                );
                                await controls.reload();
                              } catch (err) {
                                setError(extractApiError(err).message);
                              } finally {
                                setTogglingFeature(null);
                              }
                            }}
                          >
                            {gate?.configEnabled ? 'Disable Gate' : 'Enable Gate'}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {/* Review Analytics & Trends */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  Rating &amp; Sentiment Breakdown
                </CardTitle>
                <CardDescription>
                  Average Rating:{' '}
                  {overview.analytics.averageRating !== null
                    ? `${overview.analytics.averageRating} ★`
                    : 'Insufficient data (0 reviews)'}{' '}
                  · Human Approved: {overview.analytics.humanApprovedCount} ·
                  Auto-Approved: {overview.analytics.autoApprovedCount}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Badge tone="success">
                    Positive: {overview.analytics.sentimentBreakdown.POSITIVE}
                  </Badge>
                  <Badge tone="warning">
                    Neutral: {overview.analytics.sentimentBreakdown.NEUTRAL}
                  </Badge>
                  <Badge tone="danger">
                    Negative: {overview.analytics.sentimentBreakdown.NEGATIVE}
                  </Badge>
                </div>
                {overview.metrics.totalReviews === 0 ? (
                  <EmptyState
                    icon={Bot}
                    title="No reviews in selected range"
                    description="Rating distribution and sentiment trends will populate after Google reviews are synchronized."
                  />
                ) : (
                  <div className="space-y-1.5">
                    {overview.analytics.ratingDistribution.map((row) => (
                      <div
                        key={row.stars}
                        className="flex items-center gap-2 text-xs"
                      >
                        <span className="w-8 text-ink-secondary">
                          {row.stars}★
                        </span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{
                              width: `${
                                overview.metrics.totalReviews > 0
                                  ? Math.round(
                                      (row.count /
                                        overview.metrics.totalReviews) *
                                        100,
                                    )
                                  : 0
                              }%`,
                            }}
                          />
                        </div>
                        <span className="w-8 text-right tabular-nums text-ink">
                          {row.count}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  Review &amp; Publishing Trends
                </CardTitle>
                <CardDescription>
                  Daily volume of synced reviews, pending approvals, published
                  replies, and publishing failures.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {overview.analytics.dailyTrends.length === 0 ? (
                  <EmptyState
                    icon={Clock}
                    title="No trend data yet"
                    description="Daily review and publishing activity will appear here once reviews are ingested."
                  />
                ) : (
                  <div className="h-56 w-full">
                    <Suspense fallback={<Skeleton className="h-full w-full" />}>
                      <AutomationTrendChart rows={overview.analytics.dailyTrends} />
                    </Suspense>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Location Automation Monitoring */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">
                Location Automation Monitoring ({overview.monitoring.length})
              </CardTitle>
              <CardDescription>
                Effective mode, inheritance, Auto-Pilot consent, and live
                publishing availability per location.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {overview.monitoring.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    icon={SlidersHorizontal}
                    title="No authorized locations"
                    description="Connect a Google Business Profile or request location access to monitor automation policies."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-y border-border bg-surface-subtle text-muted">
                      <tr>
                        <th className="px-4 py-2.5">Business &amp; Location</th>
                        <th className="px-4 py-2.5">Effective Mode</th>
                        <th className="px-4 py-2.5">Policy Source</th>
                        <th className="px-4 py-2.5">Auto-Publish Consent</th>
                        <th className="px-4 py-2.5">Live Auto-Publish</th>
                        <th className="px-4 py-2.5">Version</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {overview.monitoring.map((loc) => (
                        <tr key={loc.locationId}>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-ink">
                              {loc.locationName}
                            </div>
                            <div className="text-[11px] text-muted">
                              {loc.organizationName}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge
                              tone={
                                loc.effectiveMode === 'AUTO_PILOT'
                                  ? 'primary'
                                  : loc.effectiveMode === 'APPROVAL_QUEUE'
                                    ? 'info'
                                    : loc.effectiveMode === 'MANUAL'
                                      ? 'neutral'
                                      : 'warning'
                              }
                            >
                              {loc.effectiveMode}
                            </Badge>
                          </td>
                          <td className="px-4 py-2.5 text-ink-secondary">
                            {loc.useOrganizationDefaults
                              ? 'Org Default'
                              : 'Location Override'}
                          </td>
                          <td className="px-4 py-2.5">
                            {loc.autoPublishConsent ? (
                              <span className="inline-flex items-center gap-1 text-success-ink">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Granted
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-muted">
                                <ShieldAlert className="h-3.5 w-3.5" />
                                Not Granted
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            {loc.liveAutoPublishActive ? (
                              <Badge tone="success">Active</Badge>
                            ) : (
                              <Badge tone="warning">Gated / Inactive</Badge>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-muted">
                            v{loc.policyVersion}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Activity Timeline */}
          {canViewLogs && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">
                  Scoped Automation &amp; Review Activity Timeline
                </CardTitle>
                <CardDescription>
                  Audit trail of review sync, AI drafts, escalations, approvals,
                  publishing, policy updates, and consent changes.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {timeline.length === 0 ? (
                  <EmptyState
                    icon={AlertTriangle}
                    title="No activity recorded yet"
                    description="Review processing, approval, publishing, and policy events will appear here."
                  />
                ) : (
                  <div className="divide-y divide-border">
                    {timeline.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Badge tone="neutral">{ev.action}</Badge>
                            <span className="font-medium text-ink">
                              {ev.summary}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-muted">
                            {ev.organizationName || 'Platform'}
                            {ev.locationName ? ` · ${ev.locationName}` : ''} ·
                            Actor: {ev.actorName}
                          </p>
                        </div>
                        <span className="text-[11px] text-muted">
                          {new Date(ev.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
