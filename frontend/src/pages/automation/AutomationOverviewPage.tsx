import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  replyPublishingApi,
  type PublishingControlFeature,
  type PublishingControlsState,
} from '../../api/reply-publishing.api';
import {
  automationOverviewApi,
  type AutomationDateRange,
  type AutomationOverviewResponse,
  type AutomationTimelineItem,
} from '../../api/automation-overview.api';
import {
  buildSwrKey,
  isSwrFresh,
  readSwrCache,
  writeSwrCache,
} from '../../lib/query-cache';
import { extractApiError } from '../../api/errors';
import { googleApi } from '../../api/google.api';
import { platformApiService } from '../../api/platform.api';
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
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
  hasTenantPermission,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';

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

  const [locations, setLocations] = useState<SimpleOption[]>([]);
  const [dateRange, setDateRange] = useState<AutomationDateRange>('30d');
  const [actorSearch, setActorSearch] = useState('');

  const [overview, setOverview] = useState<AutomationOverviewResponse | null>(
    null,
  );
  const [timeline, setTimeline] = useState<AutomationTimelineItem[]>([]);
  const [pubControls, setPubControls] = useState<PublishingControlsState | null>(null);
  const [togglingFeature, setTogglingFeature] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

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

  useEffect(() => {
    let cancelled = false;
    const targetOrg = selectedOrgId || (!isPlatformMode ? activeTenantOrgId : '');
    if (!targetOrg) {
      return () => {
        cancelled = true;
      };
    }
    const loader = isPlatformMode
      ? platformApiService.listBusinessLocations(targetOrg)
      : googleApi.listLocations(targetOrg);
    loader
      .then((res) => {
        if (!cancelled) {
          setLocations(res.map((l) => ({ id: l.id, name: l.name })));
        }
      })
      .catch(() => {
        if (!cancelled) setLocations([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isPlatformMode, selectedOrgId, activeTenantOrgId]);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const swrKey = buildSwrKey('automation-overview', [
      mode,
      selectedOrgId,
      effectiveLocationId,
      dateRange,
      canViewLogs,
      actorSearch.trim(),
    ]);
    const cached = readSwrCache<{
      overview: AutomationOverviewResponse;
      timeline: AutomationTimelineItem[];
    }>(swrKey);

    if (cached) {
      setOverview(cached.data.overview);
      setTimeline(cached.data.timeline);
      setLoading(false);
      setError(null);
    } else {
      setLoading(true);
      setError(null);
    }

    try {
      const params = {
        organizationId: selectedOrgId || undefined,
        locationId: effectiveLocationId || undefined,
        dateRange,
      };
      const ctrlReq = replyPublishingApi.getControls(mode).catch(() => null);
      const dataReq =
        cached && isSwrFresh(cached)
          ? Promise.resolve(null)
          : Promise.all([
              automationOverviewApi.getOverview(mode, params, controller.signal),
              canViewLogs
                ? automationOverviewApi
                    .getTimeline(
                      mode,
                      {
                        ...params,
                        actorSearch: actorSearch.trim() || undefined,
                        limit: 25,
                      },
                      controller.signal,
                    )
                    .catch(() => ({ items: [] as AutomationTimelineItem[] }))
                : Promise.resolve({ items: [] as AutomationTimelineItem[] }),
            ]);
      const [bundle, ctrlRes] = await Promise.all([dataReq, ctrlReq]);
      if (controller.signal.aborted) return;
      if (bundle) {
        const [ovRes, tlRes] = bundle;
        writeSwrCache(swrKey, { overview: ovRes, timeline: tlRes.items });
        setOverview(ovRes);
        setTimeline(tlRes.items);
      }
      if (ctrlRes) setPubControls(ctrlRes);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (!cached) setError(extractApiError(err).message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [
    mode,
    selectedOrgId,
    effectiveLocationId,
    dateRange,
    canViewLogs,
    actorSearch,
  ]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => {
      window.clearTimeout(t);
      abortRef.current?.abort();
    };
  }, [loadData]);

  const syncMeta = overview
    ? SYNC_STATE_LABELS[overview.systemHealth.gbpSync.state]
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            Automation Overview
          </h1>
          <p className="mt-1 text-xs text-[#6B7280]">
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
                if (!next) setLocations([]);
                platformAuth.selectBusiness(next, null);
              }}
              className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C]"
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
            className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C]"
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
            className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C]"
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
              className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C]"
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
        <LoadingState label="Loading automation overview..." />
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
                  <p className="text-[11px] font-medium text-[#6B7280]">
                    {m.label}
                  </p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-[#17181C]">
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
                <Activity className="h-4 w-4 text-[#5E6AD2]" />
                System Health &amp; Operational Readiness
              </CardTitle>
              <CardDescription>
                Live backend status separating Google OAuth authorization, GBP
                synchronization, queues, Gemini AI, and publishing gates.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border border-[#E5E7EB] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#374151]">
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
                <p className="mt-1.5 text-[11px] text-[#6B7280]">
                  {overview.systemHealth.googleOAuth.activeConnections} active /{' '}
                  {overview.systemHealth.googleOAuth.totalConnections} total
                  connections
                </p>
              </div>

              <div className="rounded-lg border border-[#E5E7EB] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#374151]">
                    GBP Synchronization
                  </span>
                  {syncMeta && (
                    <Badge tone={syncMeta.tone}>{syncMeta.label}</Badge>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] text-[#6B7280]">
                  Last sync:{' '}
                  {overview.systemHealth.gbpSync.lastSyncedAt
                    ? new Date(
                        overview.systemHealth.gbpSync.lastSyncedAt,
                      ).toLocaleString()
                    : 'Never synced'}
                </p>
              </div>

              <div className="rounded-lg border border-[#E5E7EB] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#374151]">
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
                <p className="mt-1.5 text-[11px] text-[#6B7280]">
                  Emergency Stop:{' '}
                  {overview.systemHealth.emergencyStop.active
                    ? 'ACTIVE (Halted)'
                    : 'Clear'}
                </p>
              </div>

              <div className="rounded-lg border border-[#E5E7EB] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#374151]">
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
                <p className="mt-1.5 text-[11px] text-[#6B7280]">
                  Environment-only API key readiness
                </p>
              </div>

              <div className="rounded-lg border border-[#E5E7EB] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#374151]">
                    Review Processing Queue
                  </span>
                  <Sparkles className="h-3.5 w-3.5 text-[#5E6AD2]" />
                </div>
                <p className="mt-1.5 text-[11px] text-[#6B7280]">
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

              <div className="rounded-lg border border-[#E5E7EB] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#374151]">
                    Reply Publishing Queue
                  </span>
                  <Send className="h-3.5 w-3.5 text-[#5E6AD2]" />
                </div>
                <p className="mt-1.5 text-[11px] text-[#6B7280]">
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
                  <ShieldCheck className="h-4 w-4 text-[#5E6AD2]" />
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
                    <div key={feature} className="rounded-lg border border-[#E5E7EB] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#374151]">{label}</span>
                        <Badge tone={gate?.effectiveEnabled ? 'success' : 'warning'}>
                          {gate?.effectiveEnabled ? 'ENABLED' : 'DISABLED'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[11px] text-[#6B7280]">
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
                                const next = await replyPublishingApi.setControl(
                                  feature,
                                  !gate?.configEnabled,
                                  `Updated by ${platformAuth.admin?.email || 'SUPER_ADMIN'}`,
                                );
                                setPubControls(next);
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
                        <span className="w-8 text-[#4B5563]">
                          {row.stars}★
                        </span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#F3F4F6]">
                          <div
                            className="h-full rounded-full bg-[#5E6AD2]"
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
                        <span className="w-8 text-right tabular-nums text-[#17181C]">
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
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.analytics.dailyTrends}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                        <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="reviews" name="Reviews" fill="#5E6AD2" />
                        <Bar
                          dataKey="published"
                          name="Published"
                          fill="#16A34A"
                        />
                        <Bar
                          dataKey="publishFailures"
                          name="Failures"
                          fill="#DC2626"
                        />
                      </BarChart>
                    </ResponsiveContainer>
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
                    <thead className="border-y border-[#E5E7EB] bg-[#FAFBFC] text-[#6B7280]">
                      <tr>
                        <th className="px-4 py-2.5">Business &amp; Location</th>
                        <th className="px-4 py-2.5">Effective Mode</th>
                        <th className="px-4 py-2.5">Policy Source</th>
                        <th className="px-4 py-2.5">Auto-Publish Consent</th>
                        <th className="px-4 py-2.5">Live Auto-Publish</th>
                        <th className="px-4 py-2.5">Version</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {overview.monitoring.map((loc) => (
                        <tr key={loc.locationId}>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-[#17181C]">
                              {loc.locationName}
                            </div>
                            <div className="text-[11px] text-[#6B7280]">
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
                          <td className="px-4 py-2.5 text-[#4B5563]">
                            {loc.useOrganizationDefaults
                              ? 'Org Default'
                              : 'Location Override'}
                          </td>
                          <td className="px-4 py-2.5">
                            {loc.autoPublishConsent ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Granted
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[#6B7280]">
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
                          <td className="px-4 py-2.5 text-[#6B7280]">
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
                  <div className="divide-y divide-[#E5E7EB]">
                    {timeline.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Badge tone="neutral">{ev.action}</Badge>
                            <span className="font-medium text-[#17181C]">
                              {ev.summary}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#6B7280]">
                            {ev.organizationName || 'Platform'}
                            {ev.locationName ? ` · ${ev.locationName}` : ''} ·
                            Actor: {ev.actorName}
                          </p>
                        </div>
                        <span className="text-[11px] text-[#6B7280]">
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
