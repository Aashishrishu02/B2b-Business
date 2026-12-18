import { Suspense, lazy, useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Building2,
  CreditCard,
  FileText,
  Globe,
  Image,
  Link2,
  Mail,
  MapPin,
  MessageSquareText,
  Pencil,
  Phone,
  Power,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Star,
  Users,
} from 'lucide-react';
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { platformApi } from '../../api/client';
import { extractApiError } from '../../api/errors';

import { MediaStudio, PostsStudio, prefetchRoute } from '../../workspace-routes';
const SingleSeriesChart = lazy(() =>
  import('../tenant/AnalyticsCharts').then((m) => ({
    default: m.SingleSeriesChart,
  })),
);
import { platformApiService } from '../../api/platform.api';
import { replyPublishingApi } from '../../api/reply-publishing.api';
import { BusinessFormModal } from '../../components/platform/BusinessFormModal';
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
import { Input, Select } from '../../components/ui/Input';
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
} from '../../constants/permissions';
import { LoadingState } from '../../components/ui/LoadingState';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../components/ui/toast-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useDebouncedSearch } from '../../hooks/useDebouncedSearch';
import { cn } from '../../lib/cn';
import { invalidateSwrPrefix } from '../../lib/query-cache';
import {
  type BrandTone,
  GoogleConnectionStatus,
  OrganizationStatus,
  SubscriptionStatus,
  UsageMetricType,
  type PlatformDatePreset,
} from '../../types/api';

type BusinessTabId =
  | 'overview'
  | 'locations'
  | 'reviews'
  | 'posts'
  | 'media'
  | 'analytics'
  | 'team'
  | 'subscription'
  | 'activity'
  | 'settings';

const TABS: Array<{ id: BusinessTabId; label: string; icon: typeof Building2 }> =
  [
    { id: 'overview', label: 'Overview', icon: Building2 },
    { id: 'locations', label: 'Locations', icon: MapPin },
    { id: 'reviews', label: 'Reviews', icon: MessageSquareText },
    { id: 'posts', label: 'Posts', icon: FileText },
    { id: 'media', label: 'Media', icon: Image },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'team', label: 'Team Access', icon: Users },
    { id: 'subscription', label: 'Subscription', icon: CreditCard },
    { id: 'activity', label: 'Activity', icon: Activity },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

const orgStatusTone: Record<
  OrganizationStatus,
  'success' | 'warning' | 'neutral'
> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  ARCHIVED: 'neutral',
};

const connTone: Record<
  GoogleConnectionStatus,
  'success' | 'warning' | 'neutral'
> = {
  ACTIVE: 'success',
  REAUTH_REQUIRED: 'warning',
  DISCONNECTED: 'neutral',
};

const metricNames: Record<UsageMetricType, string> = {
  CONNECTED_GOOGLE_ACCOUNTS: 'Google Accounts',
  MANAGED_LOCATIONS: 'GBP Locations',
  LOCATIONS_PER_CLIENT: 'Locs / Client',
  AGENCY_CLIENTS: 'Clients',
  REVIEWS_PROCESSED: 'Reviews Processed',
  AI_RESPONSES_GENERATED: 'AI Replies',
  API_OPERATIONS: 'API Operations',
};

export function PlatformBusinessDetailPage({
  forcedBusinessId,
  forcedTab,
}: {
  forcedBusinessId?: string;
  forcedTab?: BusinessTabId;
} = {}) {
  const { businessId: paramBusinessId } = useParams<{ businessId: string }>();
  const businessId = forcedBusinessId ?? paramBusinessId;
  return <BusinessWorkspace key={businessId} businessId={businessId} forcedTab={forcedTab} />;
}

function BusinessWorkspace({
  businessId,
  forcedTab,
}: {
  businessId?: string;
  forcedTab?: BusinessTabId;
}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    admin,
    businesses,
    activeBusinessId,
    activeBusinessLocations: workspaceLocations,
    activeLocationId: workspaceLocationId,
    activeLocation: workspaceLocation,
    selectBusiness,
    selectLocation,
    refreshBusinesses,
  } = usePlatformAuth();
  // A deep link can render before the switcher catches up with the route.
  const sameBusiness = businessId === activeBusinessId;
  const activeBusinessLocations = sameBusiness ? workspaceLocations : [];
  const activeLocationId = sameBusiness ? workspaceLocationId : null;
  const activeLocation = sameBusiness ? workspaceLocation : null;

  const canEdit = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.BUSINESSES_EDIT,
  );
  const canDeactivate = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.BUSINESSES_DEACTIVATE,
  );
  const canManageSubscription = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION,
  );
  const toast = useToast();
  const isSuperAdmin = admin?.role === 'SUPER_ADMIN';
  const canAiGenerate = hasPlatformPermission(admin, PERMISSION_KEYS.AI_GENERATE);
  const canReplyReview = hasPlatformPermission(admin, PERMISSION_KEYS.REVIEWS_REPLY);
  const canPublishReply = hasPlatformPermission(admin, PERMISSION_KEYS.REVIEWS_PUBLISH);

  const rawTab = forcedTab ?? searchParams.get('tab') as BusinessTabId | null;
  const activeTab: BusinessTabId = TABS.some((t) => t.id === rawTab)
    ? (rawTab as BusinessTabId)
    : 'overview';

  useEffect(() => {
    if (
      businessId &&
      businessId !== activeBusinessId &&
      businesses.some((b) => b.id === businessId)
    ) {
      selectBusiness(businessId);
    }
  }, [businessId, activeBusinessId, businesses, selectBusiness]);

  const warmTab = (tab: BusinessTabId) => {
    if (tab === 'posts' || tab === 'media') prefetchRoute('/' + tab, true);
    else if (forcedTab) prefetchRoute('/businesses/' + businessId, true);
  };

  const setTab = (tab: BusinessTabId) => {
    if (activeTab === tab) return;
    if (forcedTab) {
      if (tab === 'locations') navigate('/locations');
      else if (tab === 'reviews') navigate('/reviews');
      else if (tab === 'posts') navigate('/posts');
      else if (tab === 'media') navigate('/media');
      else if (tab === 'analytics') {
        if (businessId) navigate(`/businesses/${businessId}?tab=analytics`);
      }
      else if (tab === 'settings') navigate('/settings');
      else if (businessId) navigate(`/businesses/${businessId}?tab=${tab}`);
      return;
    }
    setSearchParams({ tab });
  };

  const [editOpen, setEditOpen] = useState(false);
  const [confirmSuspendOpen, setConfirmSuspendOpen] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Reviews inline reply studio states
  const [openReplyReviewId, setOpenReplyReviewId] = useState<string | null>(null);
  const [reviewDrafts, setReviewDrafts] = useState<Record<string, string>>({});
  const [reviewPrevDrafts, setReviewPrevDrafts] = useState<Record<string, string>>({});
  const [reviewTones, setReviewTones] = useState<Record<string, BrandTone>>({});
  const [busyReviewId, setBusyReviewId] = useState<string | null>(null);
  const [confirmPublishReviewId, setConfirmPublishReviewId] = useState<string | null>(null);
  const [gateEnabling, setGateEnabling] = useState(false);

  // Filter states for child tabs
  const [locSearch, setLocSearch] = useState('');
  const appliedLocSearch = useDebouncedSearch(locSearch);
  const [revPage, setRevPage] = useState(1);
  const [revSearch, setRevSearch] = useState('');
  const appliedRevSearch = useDebouncedSearch(revSearch);
  const [revRating, setRevRating] = useState('');
  const [revUnanswered, setRevUnanswered] = useState(false);
  const [activityPage, setActivityPage] = useState(1);
  const [analyticsDatePreset, setAnalyticsDatePreset] =
    useState<PlatformDatePreset>('30d');

  // Subscription assign controls
  const [assignPlanId, setAssignPlanId] = useState('');
  const [assignStatus, setAssignStatus] = useState<string>('');
  const [assignPeriodDays, setAssignPeriodDays] = useState('30');
  const [assigningPlan, setAssigningPlan] = useState(false);

  const overviewQuery = useAsyncQuery(
    async () => {
      if (!businessId) return null;
      return platformApiService.getBusinessOverview(
        businessId,
        activeLocationId ? { locationId: activeLocationId } : undefined,
      );
    },
    [businessId, activeLocationId],
    {
      enabled:
        Boolean(businessId) &&
        (activeTab === 'overview' || activeTab === 'settings'),
      cacheKey: 'biz-overview',
    },
  );

  const locationsQuery = useAsyncQuery(
    async () => {
      if (!businessId) return [];
      return platformApiService.listBusinessLocations(businessId, {
        ...(appliedLocSearch ? { search: appliedLocSearch } : {}),
      });
    },
    [businessId, appliedLocSearch],
    {
      enabled:
        Boolean(businessId) &&
        (activeTab === 'locations' || activeTab === 'settings'),
      cacheKey: 'biz-locations',
    },
  );

  const reviewsQuery = useAsyncQuery(
    async () => {
      if (!businessId) return { items: [] };
      return platformApiService.listBusinessReviews(businessId, {
        page: revPage,
        limit: 15,
        ...(activeLocationId ? { locationId: activeLocationId } : {}),
        ...(appliedRevSearch ? { search: appliedRevSearch } : {}),
        ...(revRating ? { rating: Number(revRating) } : {}),
        ...(revUnanswered ? { unansweredOnly: true } : {}),
      });
    },
    [
      businessId,
      revPage,
      appliedRevSearch,
      revRating,
      revUnanswered,
      activeLocationId,
    ],
    { enabled: Boolean(businessId) && activeTab === 'reviews', cacheKey: 'biz-reviews' },
  );

  const replyControlsQuery = useAsyncQuery(
    () => replyPublishingApi.getControls('platform'),
    [businessId],
    { enabled: Boolean(businessId) && activeTab === 'reviews', live: true },
  );

  const handleEnableReviewPublishing = async () => {
    if (!isSuperAdmin) return;
    setGateEnabling(true);
    try {
      await replyPublishingApi.setControl(
        'reviewReplies',
        true,
        'Enabled manually from Business Reviews',
      );
      await replyControlsQuery.reload();
      toast.success('Live Google review reply publishing enabled');
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      setGateEnabling(false);
    }
  };

  const getReviewDraftValue = (rev: { id: string; finalReply?: string | null; aiDraft?: string | null }) =>
    reviewDrafts[rev.id] ?? rev.finalReply ?? rev.aiDraft ?? '';

  const handleReviewGenerateAi = async (
    rev: {
      id: string;
      finalReply?: string | null;
      aiDraft?: string | null;
      draftVersion?: number | null;
    },
    regenerate: boolean,
  ) => {
    if (!businessId) return;
    const prevDraft = getReviewDraftValue(rev);
    setBusyReviewId(rev.id);
    setOpenReplyReviewId(rev.id);
    try {
      const res = await platformApi.post<{
        data: { aiDraft: string; aiDraftModel?: string; draftVersion?: number };
      }>(`/platform/google/${businessId}/reviews/${rev.id}/generate-draft`, {
        tone: reviewTones[rev.id] ?? 'PROFESSIONAL',
        ...(regenerate ? { regenerateReason: 'User requested regeneration' } : {}),
        ...(typeof rev.draftVersion === 'number'
          ? { expectedDraftVersion: rev.draftVersion }
          : {}),
      });
      if (prevDraft.trim()) {
        setReviewPrevDrafts((prev) => ({ ...prev, [rev.id]: prevDraft }));
      }
      setReviewDrafts((prev) => ({ ...prev, [rev.id]: res.data.data.aiDraft }));
      toast.success(
        `AI reply generated${res.data.data.aiDraftModel ? ` (${res.data.data.aiDraftModel})` : ''}`,
      );
      await reviewsQuery.reload();
    } catch (err) {
      const parsed = extractApiError(err);
      if (parsed.statusCode === 409) {
        void reviewsQuery.reload();
      }
      toast.error(parsed.message);
    } finally {
      setBusyReviewId((cur) => (cur === rev.id ? null : cur));
    }
  };

  const handleReviewSaveDraft = async (
    rev: {
      id: string;
      finalReply?: string | null;
      aiDraft?: string | null;
      draftVersion?: number | null;
    },
    submitForApproval: boolean,
  ) => {
    if (!businessId) return;
    const text = getReviewDraftValue(rev).trim();
    if (!text) return;
    setBusyReviewId(rev.id);
    try {
      await platformApi.post(`/platform/google/${businessId}/reviews/${rev.id}/save-draft`, {
        draft: text,
        submitForApproval,
        ...(typeof rev.draftVersion === 'number'
          ? { expectedDraftVersion: rev.draftVersion }
          : {}),
      });
      toast.success(submitForApproval ? 'Submitted for approval' : 'Reply draft saved');
      await reviewsQuery.reload();
      invalidateSwrPrefix('analytics');
    } catch (err) {
      const parsed = extractApiError(err);
      if (parsed.statusCode === 409) {
        void reviewsQuery.reload();
      }
      toast.error(parsed.message);
    } finally {
      setBusyReviewId((cur) => (cur === rev.id ? null : cur));
    }
  };

  const handleReviewDirectPublish = async (rev: {
    id: string;
    finalReply?: string | null;
    aiDraft?: string | null;
    reviewRevision?: number;
  }) => {
    const text = getReviewDraftValue(rev).trim();
    if (!text) {
      toast.error('Write or generate a reply before publishing.');
      return;
    }
    setBusyReviewId(rev.id);
    setConfirmPublishReviewId(null);
    try {
      await replyPublishingApi.directPublish(rev.id, {
        confirmed: true,
        replyText: text,
        ...(typeof rev.reviewRevision === 'number'
          ? { expectedReviewRevision: rev.reviewRevision }
          : {}),
      });
      let finalStatus: string | null = null;
      let finalError: string | null = null;
      for (let i = 0; i < 8; i += 1) {
        const statusRes = await replyPublishingApi.getReviewPublishingStatus('platform', rev.id);
        finalStatus = statusRes.review.status;
        finalError = statusRes.review.lastPublishError ?? statusRes.attempts[0]?.lastErrorMessage ?? null;
        if (
          finalStatus === 'PUBLISHED' ||
          finalStatus === 'FAILED' ||
          finalStatus === 'RECONCILIATION_REQUIRED' ||
          statusRes.review.publishedReply
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 1200));
      }
      await reviewsQuery.reload();
      invalidateSwrPrefix('analytics');
      if (finalStatus === 'PUBLISHED') {
        toast.success('Reply published to Google Business Profile & verified');
      } else if (finalStatus === 'FAILED' || finalStatus === 'RECONCILIATION_REQUIRED') {
        toast.error(finalError || 'Publishing failed — check review status or reconcile');
      } else {
        toast.info('Reply queued for Google publishing; refresh shortly for final verification.');
      }
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      setBusyReviewId((cur) => (cur === rev.id ? null : cur));
    }
  };

  const handleReviewEmployeePublish = async (rev: {
    id: string;
    reviewRevision?: number;
    draftVersion?: number;
    automationVersion?: number;
  }) => {
    setBusyReviewId(rev.id);
    try {
      await replyPublishingApi.requestPublish('platform', rev.id, {
        confirmed: true,
        expectedReviewRevision: rev.reviewRevision ?? 1,
        expectedDraftVersion: rev.draftVersion ?? 1,
        expectedAutomationVersion: rev.automationVersion ?? 1,
      });
      toast.success('Approved reply queued for Google publishing');
      await reviewsQuery.reload();
      invalidateSwrPrefix('analytics');
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      setBusyReviewId((cur) => (cur === rev.id ? null : cur));
    }
  };

  const analyticsQuery = useAsyncQuery(
    async () => {
      if (!businessId) return null;
      return platformApiService.getBusinessAnalytics(businessId, {
        ...(activeLocationId ? { locationId: activeLocationId } : {}),
        datePreset: analyticsDatePreset,
      });
    },
    [businessId, activeLocationId, analyticsDatePreset],
    { enabled: Boolean(businessId) && activeTab === 'analytics', cacheKey: 'biz-analytics' },
  );

  const teamQuery = useAsyncQuery(
    async () => {
      if (!businessId) return null;
      return platformApiService.listBusinessMembers(businessId);
    },
    [businessId],
    { enabled: Boolean(businessId) && activeTab === 'team', cacheKey: 'biz-team' },
  );

  const subscriptionQuery = useAsyncQuery(
    async () => {
      if (!businessId) return null;
      const [subDetails, plans] = await Promise.all([
        platformApiService.getBusinessSubscription(businessId),
        platformApiService.listPlans(),
      ]);
      return { subDetails, plans };
    },
    [businessId],
    { enabled: Boolean(businessId) && activeTab === 'subscription', cacheKey: 'biz-subscription' },
  );

  const activityQuery = useAsyncQuery(
    async () => {
      if (!businessId) return { items: [] };
      return platformApiService.listBusinessAuditLogs(businessId, {
        page: activityPage,
        limit: 20,
      });
    },
    [businessId, activityPage],
    { enabled: Boolean(businessId) && activeTab === 'activity', cacheKey: 'biz-activity' },
  );

  const tabQueries = {
    overview: [overviewQuery],
    locations: [locationsQuery],
    reviews: [reviewsQuery, replyControlsQuery],
    analytics: [analyticsQuery],
    team: [teamQuery],
    subscription: [subscriptionQuery],
    activity: [activityQuery],
    settings: [overviewQuery, locationsQuery],
    posts: [],
    media: [],
  }[activeTab];
  const refreshing = tabQueries.some((query) => query.refreshing || query.loading);
  const refreshTab = () => {
    if (activeTab === 'posts' || activeTab === 'media') {
      invalidateSwrPrefix(activeTab === 'posts' ? 'studio-data' : 'media-library');
    } else {
      void Promise.all(tabQueries.map((query) => query.reload()));
    }
  };

  const overview = overviewQuery.data;
  const fallbackOrg = businesses.find((b) => b.id === businessId) ?? null;
  const org = overview?.organization ?? fallbackOrg;

  const handleToggleStatus = async () => {
    if (!org) return;
    const nextStatus =
      org.status === OrganizationStatus.ACTIVE
        ? OrganizationStatus.SUSPENDED
        : OrganizationStatus.ACTIVE;

    setStatusBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await platformApiService.updateOrganizationStatus(org.id, nextStatus);
      setActionSuccess(`Business status updated to ${nextStatus}.`);
      setConfirmSuspendOpen(false);
      await Promise.all([overviewQuery.reload(), refreshBusinesses()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setStatusBusy(false);
    }
  };

  const handleAssignPlan = async (e: FormEvent) => {
    e.preventDefault();
    if (!businessId) return;
    const activePlans = (subscriptionQuery.data?.plans ?? []).filter(
      (p) => p.isActive,
    );
    const chosenPlanId = assignPlanId || activePlans[0]?.id;
    if (!chosenPlanId) return;

    setAssigningPlan(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const assigned = await platformApiService.assignSubscription(businessId, {
        planId: chosenPlanId,
        ...(assignStatus ? { status: assignStatus as SubscriptionStatus } : {}),
        periodDays: Number(assignPeriodDays) || 30,
      });
      setActionSuccess(
        `Assigned plan "${assigned.plan.name}" (${assigned.status}).`,
      );
      await Promise.all([
        subscriptionQuery.reload(),
        overviewQuery.reload(),
        refreshBusinesses(),
      ]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setAssigningPlan(false);
    }
  };

  if (overviewQuery.loading && !org) {
    return <LoadingState label="Loading business workspace..." />;
  }

  if (overviewQuery.error && !org) {
    return (
      <div className="space-y-4">
        <Link
          to="/businesses"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-ink hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Businesses
        </Link>
        <Alert tone="error">{overviewQuery.error}</Alert>
      </div>
    );
  }

  if (!org) {
    return null;
  }

  const activePlans = (subscriptionQuery.data?.plans ?? []).filter(
    (p) => p.isActive,
  );
  const effectivePlanId = assignPlanId || activePlans[0]?.id || '';

  return (
    <div
      className="space-y-5"
      style={{ '--workspace-sticky-top': '56px' } as CSSProperties}
    >
      {/* Top Breadcrumb & Action Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/businesses"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Businesses
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-ink">
              {org.name}
            </h1>
            <Badge tone={orgStatusTone[org.status]}>{org.status}</Badge>
            <Badge tone="neutral">{org.type}</Badge>
            {org.category && <Badge tone="info">{org.category}</Badge>}
          </div>
          <p className="text-xs text-muted">
            /{org.slug}
            {org.city || org.country
              ? ` · ${[org.city, org.country].filter(Boolean).join(', ')}`
              : ''}
            {org.contactEmail ? ` · ${org.contactEmail}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeBusinessLocations.length > 0 && (
            <select
              value={activeLocationId ?? ''}
              onChange={(e) => selectLocation(e.target.value || null)}
              aria-label="Scope business workspace by location"
              className="h-8 max-w-[220px] rounded-md border border-border-input bg-surface px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
            >
              <option value="">All Locations ({activeBusinessLocations.length})</option>
              {activeBusinessLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={refreshing}
            aria-busy={refreshing}
            onClick={refreshTab}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            Refresh
          </Button>
          {canEdit && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit Details
            </Button>
          )}
          {canDeactivate && (
            <Button
              variant={
                org.status === OrganizationStatus.ACTIVE
                  ? 'secondary'
                  : 'primary'
              }
              size="sm"
              onClick={() => setConfirmSuspendOpen(true)}
            >
              <Power className="h-3.5 w-3.5" />
              {org.status === OrganizationStatus.ACTIVE
                ? 'Suspend'
                : 'Activate'}
            </Button>
          )}
        </div>
      </div>

      {actionError && <Alert tone="error">{actionError}</Alert>}
      {actionSuccess && <Alert tone="success">{actionSuccess}</Alert>}

      {/* 10-Tab Horizontal Scrollable Bar */}
      <div className="sticky top-0 z-20 -mx-4 border-b border-border bg-canvas/95 px-4 backdrop-blur-xs sm:-mx-6 sm:px-6">
        <div className="overflow-x-auto">
          <nav className="flex min-w-max gap-1" aria-label="Business sections">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onMouseEnter={() => warmTab(tab.id)}
                  onFocus={() => warmTab(tab.id)}
                  onTouchStart={() => warmTab(tab.id)}
                  onClick={() => setTab(tab.id)}
                  className={cn(
                    'ui-press inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer',
                    active
                      ? 'border-primary text-primary-ink'
                      : 'border-transparent text-muted hover:border-border-input hover:text-ink',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && !overview && (
        overviewQuery.error ? (
          <Alert tone="error">{overviewQuery.error}</Alert>
        ) : (
          <LoadingState label="Loading business overview..." />
        )
      )}
      {activeTab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => setTab('locations')}
              className="text-left transition-transform hover:-translate-y-0.5 cursor-pointer"
            >
              <Card className="h-full hover:border-primary/50">
                <CardContent className="pt-5">
                  <span className="text-xs text-muted">GBP Locations</span>
                  <p className="mt-1.5 text-2xl font-semibold text-ink">
                    {overview.kpis.totalLocations}
                  </p>
                  <p className="mt-1 text-[11px] text-muted">
                    {overview.kpis.connectedGoogleAccounts} GBP account(s)
                  </p>
                </CardContent>
              </Card>
            </button>
            <button
              type="button"
              onClick={() => setTab('reviews')}
              className="text-left transition-transform hover:-translate-y-0.5 cursor-pointer"
            >
              <Card className="h-full hover:border-primary/50">
                <CardContent className="pt-5">
                  <span className="text-xs text-muted">Reviews</span>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <p className="text-2xl font-semibold text-ink">
                      {overview.kpis.totalReviews}
                    </p>
                    <span className="text-xs text-muted">
                      {overview.kpis.averageRating !== null
                        ? `${overview.kpis.averageRating.toFixed(1)}★`
                        : 'No ratings'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    {overview.kpis.pendingReplies} pending reply
                  </p>
                </CardContent>
              </Card>
            </button>
            <Card>
              <CardContent className="pt-5">
                <span className="text-xs text-muted">Content & Team</span>
                <p className="mt-1.5 text-2xl font-semibold text-ink">
                  {overview.kpis.postsCount + overview.kpis.mediaCount}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setTab('posts')}
                    className="font-medium text-primary-ink hover:underline cursor-pointer"
                  >
                    {overview.kpis.postsCount} posts
                  </button>
                  <span className="text-muted-light">·</span>
                  <button
                    type="button"
                    onClick={() => setTab('media')}
                    className="font-medium text-primary-ink hover:underline cursor-pointer"
                  >
                    {overview.kpis.mediaCount} media
                  </button>
                  <span className="text-muted-light">·</span>
                  <button
                    type="button"
                    onClick={() => setTab('team')}
                    className="font-medium text-primary-ink hover:underline cursor-pointer"
                  >
                    {overview.kpis.membersCount} users
                  </button>
                </div>
              </CardContent>
            </Card>
            <button
              type="button"
              onClick={() => setTab('subscription')}
              className="text-left transition-transform hover:-translate-y-0.5 cursor-pointer"
            >
              <Card className="h-full hover:border-primary/50">
                <CardContent className="pt-5">
                  <span className="text-xs text-muted">Subscription</span>
                  <p className="mt-1.5 truncate text-lg font-semibold text-ink">
                    {overview.subscription?.plan.name ?? 'Unassigned'}
                  </p>
                  <p className="mt-1 text-[11px] text-muted">
                    {overview.subscription?.status ?? 'No active subscription'}
                  </p>
                </CardContent>
              </Card>
            </button>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Metadata Card */}
            <Card>
              <CardHeader>
                <CardTitle>Business Profile</CardTitle>
                <CardDescription>
                  Contact and onboarding details stored in PostgreSQL
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-muted">Contact Name</p>
                    <p className="mt-0.5 font-medium text-ink">
                      {org.contactName ?? '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted">Category</p>
                    <p className="mt-0.5 font-medium text-ink">
                      {org.category ?? '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted">Contact Email</p>
                    <p className="mt-0.5 inline-flex items-center gap-1 font-medium text-ink">
                      <Mail className="h-3 w-3 text-muted" />
                      {org.contactEmail ?? '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted">Contact Phone</p>
                    <p className="mt-0.5 inline-flex items-center gap-1 font-medium text-ink">
                      <Phone className="h-3 w-3 text-muted" />
                      {org.contactPhone ?? '—'}
                    </p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-muted">Website</p>
                    {org.websiteUrl ? (
                      <a
                        href={org.websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 font-medium text-primary-ink hover:underline"
                      >
                        <Globe className="h-3 w-3" />
                        {org.websiteUrl}
                      </a>
                    ) : (
                      <p className="mt-0.5 text-ink">—</p>
                    )}
                  </div>
                </div>
                {org.notes && (
                  <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                    <p className="text-[11px] font-medium text-muted">
                      Operator Notes
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-ink">
                      {org.notes}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Google Connections & Accounts Card */}
            <Card>
              <CardHeader>
                <CardTitle>Connected Google Accounts</CardTitle>
                <CardDescription>
                  OAuth connections and linked GBP accounts (tokens never
                  exposed)
                </CardDescription>
              </CardHeader>
              <CardContent>
                {overview.googleConnections.length === 0 ? (
                  <EmptyState
                    icon={Link2}
                    title="No Google accounts connected"
                    description="Authorized business members can connect Google accounts from the tenant portal."
                  />
                ) : (
                  <div className="space-y-2.5">
                    {overview.googleConnections.map((conn) => (
                      <div
                        key={conn.id}
                        className="rounded-lg border border-border-subtle p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-ink">
                            {conn.googleEmail ?? conn.googleSubjectId}
                          </span>
                          <Badge tone={connTone[conn.status]}>
                            {conn.status}
                          </Badge>
                        </div>
                        <p className="mt-1 text-[11px] text-muted">
                          {conn._count.googleAccounts} GBP account(s) ·{' '}
                          {conn.lastSyncedAt
                            ? `Last synced ${new Date(conn.lastSyncedAt).toLocaleString()}`
                            : 'Not synced yet'}
                        </p>
                        {conn.lastError && (
                          <p className="mt-1 text-[11px] text-danger-ink">
                            Last error: {conn.lastError}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: LOCATIONS */}
      {activeTab === 'locations' && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Business Locations</CardTitle>
              <CardDescription>
                GBP locations isolated strictly to {org.name}.
              </CardDescription>
            </div>
            <input
              type="text"
              value={locSearch}
              onChange={(e) => setLocSearch(e.target.value)}
              placeholder="Filter locations..."
              aria-label="Filter business locations"
              className="h-8 rounded-lg border border-border-input bg-surface px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
            />
          </CardHeader>
          <CardContent>
            {locationsQuery.error && (
              <Alert tone="error">{locationsQuery.error}</Alert>
            )}
            {locationsQuery.loading && !locationsQuery.data ? (
              <LoadingState label="Loading locations..." />
            ) : (locationsQuery.data ?? []).length === 0 ? (
              <EmptyState
                icon={MapPin}
                title="No GBP locations stored yet"
                description="Locations appear here once Google Business Profile API quota permits account & location sync."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                      <th className="py-2 pr-4 font-semibold">Location</th>
                      <th className="py-2 pr-4 font-semibold">Category</th>
                      <th className="py-2 pr-4 font-semibold">Google Account</th>
                      <th className="py-2 pr-4 font-semibold">Reviews</th>
                      <th className="py-2 pr-4 font-semibold">Status</th>
                      <th className="py-2 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {(locationsQuery.data ?? []).map((loc) => (
                      <tr key={loc.id}>
                        <td className="py-2.5 pr-4">
                          <p className="font-medium text-ink">
                            {loc.name}
                          </p>
                          <p className="text-[11px] text-muted">
                            {loc.address ?? loc.googleLocationId}
                          </p>
                        </td>
                        <td className="py-2.5 pr-4 text-ink-secondary">
                          {loc.primaryCategory ?? '—'}
                        </td>
                        <td className="py-2.5 pr-4 text-muted">
                          {loc.googleAccount?.accountName ??
                            loc.googleAccount?.googleEmail ??
                            '—'}
                        </td>
                        <td className="py-2.5 pr-4 text-ink-secondary">
                          {loc._count.reviews} reviews{' '}
                          {loc.averageRating !== null
                            ? `(${loc.averageRating.toFixed(1)}★)`
                            : ''}
                        </td>
                        <td className="py-2.5 pr-4">
                          <Badge tone={loc.isActive ? 'success' : 'neutral'}>
                            {loc.isActive ? 'ACTIVE' : 'INACTIVE'}
                          </Badge>
                        </td>
                        <td className="py-2.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                selectLocation(loc.id);
                                setTab('reviews');
                              }}
                              className="rounded border border-border bg-surface px-2 py-1 text-[11px] font-medium text-ink-secondary hover:border-primary hover:text-primary-ink cursor-pointer"
                            >
                              Reviews
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                selectLocation(loc.id);
                                setTab('posts');
                              }}
                              className="rounded border border-border bg-surface px-2 py-1 text-[11px] font-medium text-ink-secondary hover:border-primary hover:text-primary-ink cursor-pointer"
                            >
                              Posts
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                selectLocation(loc.id);
                                setTab('media');
                              }}
                              className="rounded border border-border bg-surface px-2 py-1 text-[11px] font-medium text-ink-secondary hover:border-primary hover:text-primary-ink cursor-pointer"
                            >
                              Media
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                selectLocation(loc.id);
                                setTab('analytics');
                              }}
                              className="rounded border border-border bg-surface px-2 py-1 text-[11px] font-medium text-ink-secondary hover:border-primary hover:text-primary-ink cursor-pointer"
                            >
                              Analytics
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 3: REVIEWS */}
      {activeTab === 'reviews' && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Synced Reviews</CardTitle>
              <CardDescription>
                Reviews stored strictly for {org.name}.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    {
                      label: 'All',
                      active: !revUnanswered && !revRating,
                      onClick: () => {
                        setRevUnanswered(false);
                        setRevRating('');
                        setRevPage(1);
                      },
                    },
                    {
                      label: 'Unreplied',
                      active: revUnanswered && !revRating,
                      onClick: () => {
                        setRevUnanswered((v) => !v);
                        setRevPage(1);
                      },
                    },
                    {
                      label: '5★',
                      active: revRating === '5',
                      onClick: () => {
                        setRevRating((r) => (r === '5' ? '' : '5'));
                        setRevPage(1);
                      },
                    },
                    {
                      label: '1★',
                      active: revRating === '1',
                      onClick: () => {
                        setRevRating((r) => (r === '1' ? '' : '1'));
                        setRevPage(1);
                      },
                    },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={chip.onClick}
                    className={cn(
                      'ui-press rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                      chip.active
                        ? 'border-primary-tint-border bg-primary-tint text-primary-ink'
                        : 'border-border bg-surface-subtle text-ink-secondary hover:text-ink',
                    )}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={revSearch}
                onChange={(e) => {
                  setRevSearch(e.target.value);
                  setRevPage(1);
                }}
                placeholder="Search reviewer or text..."
                className="h-8 rounded-lg border border-border-input bg-surface px-2.5 text-xs text-ink placeholder:text-muted-light"
              />
              <select
                value={revRating}
                onChange={(e) => {
                  setRevRating(e.target.value);
                  setRevPage(1);
                }}
                aria-label="Filter by star rating"
                className="h-8 rounded-lg border border-border-input bg-surface px-2 text-xs text-ink"
              >
                <option value="">All ratings</option>
                <option value="5">5★</option>
                <option value="4">4★</option>
                <option value="3">3★</option>
                <option value="2">2★</option>
                <option value="1">1★</option>
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-ink-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={revUnanswered}
                  onChange={(e) => {
                    setRevUnanswered(e.target.checked);
                    setRevPage(1);
                  }}
                />
                Unreplied only
              </label>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {replyControlsQuery.error && <Alert tone="error">{replyControlsQuery.error}</Alert>}
            {replyControlsQuery.data?.emergencyStop?.active && (
              <Alert tone="error">
                Global Emergency Stop is active:{' '}
                {replyControlsQuery.data.emergencyStop.reason || 'Review reply publishing is paused.'}
              </Alert>
            )}
            {!replyControlsQuery.data?.emergencyStop?.active &&
              replyControlsQuery.data &&
              !replyControlsQuery.data.gates.reviewReplies.effectiveEnabled && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning-ink">
                  <span>
                    <strong>Live Google review replies are paused</strong>
                    {replyControlsQuery.data.gates.reviewReplies.envEnabled === false
                      ? ' — set LIVE_GBP_PUBLISH_ENABLED=true on the backend server and restart.'
                      : ' — enable review reply publishing to publish directly to Google.'}
                  </span>
                  {isSuperAdmin &&
                    replyControlsQuery.data.gates.reviewReplies.envEnabled !== false && (
                      <Button
                        size="sm"
                        isLoading={gateEnabling}
                        onClick={() => void handleEnableReviewPublishing()}
                      >
                        Enable Live Review Replies
                      </Button>
                    )}
                </div>
              )}
            {reviewsQuery.error && (
              <Alert tone="error">{reviewsQuery.error}</Alert>
            )}
            {reviewsQuery.loading && !reviewsQuery.data ? (
              <LoadingState label="Loading reviews..." />
            ) : reviewsQuery.error && !reviewsQuery.data ? null : (reviewsQuery.data?.items ?? []).length === 0 ? (
              <EmptyState
                icon={MessageSquareText}
                title={activeLocationId ? "No stored reviews for this location" : "No stored reviews for this business"}
                description="Check the selected business and location. Sync Now fetches reviews in the background; synchronization failures are shown in sync status."
              />
            ) : (
              <div className="space-y-3">
                {(reviewsQuery.data?.items ?? []).map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded-lg border border-border-subtle p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-ink">
                          {rev.reviewerName ?? 'Anonymous Reviewer'}
                        </span>
                        <Badge tone="neutral">{rev.starRating}★</Badge>
                        <Badge tone="info">{rev.sentiment}</Badge>
                        {rev.location && (
                          <span className="text-[11px] text-muted">
                            · {rev.location.name}
                          </span>
                        )}
                      </div>
                      <Badge tone={rev.publishedReply ? 'success' : 'warning'}>
                        {rev.publishedReply ? 'REPLIED' : rev.status}
                      </Badge>
                    </div>
                    {rev.googleCreatedAt && (
                      <time dateTime={rev.googleCreatedAt} className="mt-1 block text-[11px] text-muted">
                        {new Date(rev.googleCreatedAt).toLocaleDateString()}
                      </time>
                    )}
                    {rev.comment && (
                      <p className="mt-2 text-ink-secondary">{rev.comment}</p>
                    )}
                    {rev.publishedReply && (
                      <div className="mt-2 rounded border border-success-border bg-success-bg p-2 text-[11px] text-success-ink">
                        Published reply: {rev.publishedReply}
                      </div>
                    )}
                    {!rev.publishedReply && rev.aiDraft && (
                      <div className="mt-2 rounded border border-primary-tint-border bg-primary-tint p-2 text-[11px] text-primary-ink">
                        AI Draft: {rev.aiDraft}
                      </div>
                    )}
                    {!rev.publishedReply && rev.lastPublishError && (
                      <div className="mt-2 rounded border border-danger-border bg-danger-bg p-2 text-[11px] text-danger-ink">
                        Last publish error: {rev.lastPublishError}
                      </div>
                    )}
                    {!rev.publishedReply && (() => {
                      const isExpanded =
                        openReplyReviewId === rev.id ||
                        reviewDrafts[rev.id] !== undefined;
                      const draftValue = getReviewDraftValue(rev);
                      const revBusy = busyReviewId === rev.id;
                      const gateEnabled = Boolean(
                        replyControlsQuery.data?.gates.reviewReplies.effectiveEnabled &&
                          !replyControlsQuery.data?.emergencyStop?.active,
                      );
                      const gateTitle = replyControlsQuery.data?.emergencyStop?.active
                        ? 'Emergency Stop active'
                        : !replyControlsQuery.data?.gates.reviewReplies.effectiveEnabled
                          ? replyControlsQuery.data?.gates.reviewReplies.envEnabled === false
                            ? 'LIVE_GBP_PUBLISH_ENABLED is false on backend'
                            : 'Enable Live Review Replies above to publish'
                          : 'Publish reply directly to Google Business Profile';

                      return (
                        <div className="mt-2.5 space-y-2 border-t border-border-subtle pt-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              variant={isExpanded ? 'secondary' : 'primary'}
                              disabled={revBusy}
                              onClick={() =>
                                setOpenReplyReviewId((cur) => (cur === rev.id ? null : rev.id))
                              }
                            >
                              <Pencil className="h-3 w-3" />
                              {isExpanded
                                ? 'Hide Reply Editor'
                                : draftValue.trim()
                                  ? 'Edit & Publish Reply'
                                  : 'Write Reply'}
                            </Button>
                            {canAiGenerate && (
                              <Button
                                size="sm"
                                variant="secondary"
                                isLoading={revBusy}
                                disabled={revBusy}
                                onClick={() =>
                                  void handleReviewGenerateAi(rev, Boolean(rev.aiDraft))
                                }
                              >
                                <Sparkles className="h-3 w-3" />
                                {rev.aiDraft ? 'Regenerate AI Reply' : 'Generate AI Reply'}
                              </Button>
                            )}
                            {isSuperAdmin && draftValue.trim() && (
                              confirmPublishReviewId === rev.id ? (
                                <>
                                  <Button
                                    size="sm"
                                    disabled={!canPublishReply || !gateEnabled || revBusy}
                                    isLoading={revBusy}
                                    onClick={() => void handleReviewDirectPublish(rev)}
                                  >
                                    <Send className="h-3 w-3" />
                                    Confirm Live Publish
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={revBusy}
                                    onClick={() => setConfirmPublishReviewId(null)}
                                  >
                                    Cancel
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  size="sm"
                                  disabled={!canPublishReply || !gateEnabled || revBusy}
                                  title={gateTitle}
                                  onClick={() => setConfirmPublishReviewId(rev.id)}
                                >
                                  <Send className="h-3 w-3" />
                                  Publish Reply
                                </Button>
                              )
                            )}
                            {!isSuperAdmin && rev.status === 'APPROVED' && canPublishReply && (
                              <Button
                                size="sm"
                                disabled={!gateEnabled || revBusy}
                                isLoading={revBusy}
                                onClick={() => void handleReviewEmployeePublish(rev)}
                              >
                                <Send className="h-3 w-3" />
                                Publish Approved Reply
                              </Button>
                            )}
                          </div>

                          {isExpanded && (
                            <div className="space-y-2 rounded-lg border border-border bg-surface-subtle p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="flex items-center gap-2 text-[11px] font-medium text-ink-secondary">
                                  Tone
                                  <select
                                    value={reviewTones[rev.id] ?? 'PROFESSIONAL'}
                                    onChange={(e) =>
                                      setReviewTones((prev) => ({
                                        ...prev,
                                        [rev.id]: e.target.value as BrandTone,
                                      }))
                                    }
                                    className="h-7 rounded border border-border-input bg-surface px-2 text-[11px]"
                                  >
                                    <option value="PROFESSIONAL">Professional</option>
                                    <option value="WARM">Warm &amp; Friendly</option>
                                    <option value="CONCISE">Concise</option>
                                    <option value="EMPATHETIC">Empathetic</option>
                                    <option value="APOLOGETIC">Apologetic</option>
                                  </select>
                                </label>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {reviewPrevDrafts[rev.id] && (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      disabled={revBusy}
                                      onClick={() => {
                                        const restore = reviewPrevDrafts[rev.id];
                                        setReviewDrafts((prev) => ({ ...prev, [rev.id]: restore }));
                                        setReviewPrevDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[rev.id];
                                          return next;
                                        });
                                      }}
                                    >
                                      Undo
                                    </Button>
                                  )}
                                  {canAiGenerate && (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      disabled={revBusy}
                                      onClick={() =>
                                        void handleReviewGenerateAi(
                                          rev,
                                          Boolean(rev.aiDraft || draftValue.trim()),
                                        )
                                      }
                                    >
                                      <Sparkles className="h-3 w-3" />
                                      {draftValue.trim() ? 'Regenerate' : 'Generate AI Reply'}
                                    </Button>
                                  )}
                                </div>
                              </div>
                              <textarea
                                rows={3}
                                value={draftValue}
                                onChange={(e) =>
                                  setReviewDrafts((prev) => ({
                                    ...prev,
                                    [rev.id]: e.target.value,
                                  }))
                                }
                                placeholder="Write a response or generate one with AI..."
                                className="w-full rounded-md border border-border-input bg-surface p-2 text-xs text-ink"
                              />
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={!canReplyReview || !draftValue.trim() || revBusy}
                                    onClick={() => void handleReviewSaveDraft(rev, false)}
                                  >
                                    Save Draft
                                  </Button>
                                  {isSuperAdmin ? (
                                    confirmPublishReviewId === rev.id ? (
                                      <>
                                        <Button
                                          size="sm"
                                          disabled={!canPublishReply || !gateEnabled || revBusy}
                                          isLoading={revBusy}
                                          onClick={() => void handleReviewDirectPublish(rev)}
                                        >
                                          <Send className="h-3 w-3" />
                                          Confirm Live Publish
                                        </Button>
                                        <Button
                                          size="sm"
                                          variant="secondary"
                                          disabled={revBusy}
                                          onClick={() => setConfirmPublishReviewId(null)}
                                        >
                                          Cancel
                                        </Button>
                                      </>
                                    ) : (
                                      <Button
                                        size="sm"
                                        disabled={
                                          !canPublishReply ||
                                          !gateEnabled ||
                                          !draftValue.trim() ||
                                          revBusy
                                        }
                                        title={gateTitle}
                                        onClick={() => setConfirmPublishReviewId(rev.id)}
                                      >
                                        <Send className="h-3 w-3" />
                                        Publish Reply
                                      </Button>
                                    )
                                  ) : (
                                    <Button
                                      size="sm"
                                      disabled={!canReplyReview || !draftValue.trim() || revBusy}
                                      onClick={() => void handleReviewSaveDraft(rev, true)}
                                    >
                                      <Send className="h-3 w-3" />
                                      Submit for Approval
                                    </Button>
                                  )}
                                </div>
                                {!isSuperAdmin && (
                                  <Link
                                    to="/approval-queue"
                                    className="text-[11px] font-medium text-primary-ink hover:underline"
                                  >
                                    Approval Queue →
                                  </Link>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                ))}
                {(reviewsQuery.data?.meta?.totalPages ?? 1) > 1 && (
                  <div className="flex items-center justify-between pt-2 text-xs text-muted">
                    <span>
                      Page {reviewsQuery.data?.meta?.page ?? revPage} of{' '}
                      {reviewsQuery.data?.meta?.totalPages ?? 1} (
                      {reviewsQuery.data?.meta?.total ?? 0} total)
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={revPage <= 1}
                        onClick={() => setRevPage((p) => Math.max(1, p - 1))}
                      >
                        Prev
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={revPage >= (reviewsQuery.data?.meta?.totalPages ?? 1)}
                        onClick={() => setRevPage((p) => p + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 4: POSTS */}
      {activeTab === 'posts' && (
        <Suspense fallback={<LoadingState label="Loading Posts Studio..." />}>
          <PostsStudio key={activeLocationId ?? 'all'} businessId={businessId!} locationId={activeLocationId} />
        </Suspense>
      )}

      {activeTab === 'media' && (
        <Suspense fallback={<LoadingState label="Loading Media Studio..." />}>
          <MediaStudio key={activeLocationId ?? 'all'} businessId={businessId!} locationId={activeLocationId} />
        </Suspense>
      )}

      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs">
            <span className="font-medium text-ink-secondary">
              Scope:{' '}
              <strong>
                {activeLocation ? activeLocation.name : 'All Business Locations'}
              </strong>
              {analyticsQuery.data?.dateRange
                ? ` · ${analyticsQuery.data.dateRange.startDate} → ${analyticsQuery.data.dateRange.endDate}`
                : ''}
            </span>
            <div className="flex items-center gap-1.5">
              {(['7d', '30d', '90d'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAnalyticsDatePreset(preset)}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    analyticsDatePreset === preset
                      ? 'bg-primary text-white'
                      : 'border border-border-input text-ink-secondary hover:bg-canvas'
                  }`}
                >
                  {preset}
                </button>
              ))}
              <Link
                to={`/analytics?organizationId=${encodeURIComponent(businessId ?? '')}${activeLocationId ? `&locationId=${encodeURIComponent(activeLocationId)}` : ''}&days=${analyticsDatePreset.replace('d', '')}`}
                className="ml-1 rounded border border-primary-tint-border bg-primary-tint px-2.5 py-1 text-xs font-medium text-primary-ink hover:bg-primary-tint"
              >
                Open Full Analytics →
              </Link>
            </div>
          </div>
          {analyticsQuery.error && (
            <Alert tone={analyticsQuery.data ? 'warning' : 'error'}>
              {analyticsQuery.data
                ? `Showing last loaded analytics (refresh issue: ${analyticsQuery.error})`
                : analyticsQuery.error}
            </Alert>
          )}
          {analyticsQuery.loading && !analyticsQuery.data ? (
            <LoadingState label="Loading analytics..." />
          ) : analyticsQuery.data ? (
            <>
              <div className="grid gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>Rating Distribution (1★ – 5★)</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {analyticsQuery.data.dashboard.totalReviews > 0 ? (
                      <Suspense fallback={<LoadingState label="Loading chart..." />}>
                        <SingleSeriesChart
                          kind="bar"
                          height={240}
                          rows={analyticsQuery.data.dashboard.ratingDistribution.map(
                            (r) => ({
                              name: `${r.rating}★`,
                              value: r.count,
                            }),
                          )}
                        />
                      </Suspense>
                    ) : (
                      <EmptyState
                        icon={Star}
                        title="No rating telemetry yet"
                        description="Star distribution populates once GBP reviews are synced."
                      />
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Current Billing Period Usage</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2.5 text-xs">
                    {analyticsQuery.data.usageSummary.metrics.map((m) => (
                      <div
                        key={m.metricType}
                        className="flex items-center justify-between rounded-lg border border-border-subtle px-3 py-2"
                      >
                        <span className="font-medium text-ink">
                          {metricNames[m.metricType] ?? m.metricType}
                        </span>
                        <span className="text-ink-secondary">
                          {m.quantity} /{' '}
                          {m.isUnlimited
                            ? 'Unlimited'
                            : (m.limitValue ?? 0)}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>GBP Performance Totals ({analyticsDatePreset})</CardTitle>
                </CardHeader>
                <CardContent>
                  {(() => {
                    const recent = analyticsQuery.data.recentMetrics ?? [];
                    const grouped = new Map<string, number>();
                    for (const row of recent) {
                      grouped.set(
                        row.metricType,
                        (grouped.get(row.metricType) ?? 0) + Number(row.value ?? 0),
                      );
                    }
                    const items =
                      grouped.size > 0
                        ? Array.from(grouped.entries()).map(([metricType, total]) => ({
                            metricType,
                            total,
                          }))
                        : activeLocationId
                          ? []
                          : analyticsQuery.data.dashboard.performanceTotals;

                    return items.length === 0 ? (
                      <EmptyState
                        icon={BarChart3}
                        title="No GBP performance metrics in this scope"
                        description="Impressions, clicks, and direction request metrics appear after GBP Performance API sync for this date range."
                      />
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        {items.map((metric) => (
                          <div
                            key={metric.metricType}
                            className="rounded-lg border border-border-subtle bg-canvas p-3 text-xs"
                          >
                            <p className="truncate text-[11px] text-muted">
                              {metric.metricType}
                            </p>
                            <p className="mt-1 text-lg font-semibold text-ink">
                              {metric.total.toLocaleString()}
                            </p>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </CardContent>
              </Card>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 7: TEAM ACCESS */}
      {activeTab === 'team' && (
        <Card>
          <CardHeader>
            <CardTitle>Team Members & Workspace Access</CardTitle>
            <CardDescription>
              Users assigned to {org.name}. Manage business assignments and
              custom permissions in User Management.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {teamQuery.error && <Alert tone="error">{teamQuery.error}</Alert>}
            {teamQuery.loading && !teamQuery.data ? (
              <LoadingState label="Loading team members..." />
            ) : teamQuery.data ? (
              <>
                {teamQuery.data.memberships.length === 0 ? (
                  <EmptyState
                    icon={Users}
                    title="No team members assigned yet"
                    description="Create team accounts and assign businesses in User Management."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                          <th className="py-2 pr-4 font-semibold">User</th>
                          <th className="py-2 pr-4 font-semibold">Role</th>
                          <th className="py-2 pr-4 font-semibold">Membership</th>
                          <th className="py-2 font-semibold">Last Login</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {teamQuery.data.memberships.map((m) => (
                          <tr key={m.id}>
                            <td className="py-2.5 pr-4">
                              <p className="font-medium text-ink">
                                {m.user.name}
                              </p>
                              <p className="text-[11px] text-muted">
                                {m.user.email}
                              </p>
                            </td>
                            <td className="py-2.5 pr-4">
                              <Badge tone="neutral">{m.role}</Badge>
                            </td>
                            <td className="py-2.5 pr-4">
                              <Badge
                                tone={
                                  m.status === 'ACTIVE' ? 'success' : 'warning'
                                }
                              >
                                {m.status}
                              </Badge>
                            </td>
                            <td className="py-2.5 text-muted">
                              {m.user.lastLoginAt
                                ? new Date(m.user.lastLoginAt).toLocaleString()
                                : 'Never'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {teamQuery.data.agencyClients.length > 0 && (
                  <div className="border-t border-border-subtle pt-4">
                    <p className="mb-2 text-xs font-semibold text-ink">
                      Agency Sub-Clients ({teamQuery.data.agencyClients.length})
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {teamQuery.data.agencyClients.map((client) => (
                        <div
                          key={client.id}
                          className="rounded-lg border border-border-subtle p-3 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-ink">
                              {client.name}
                            </span>
                            <Badge tone="neutral">{client.status}</Badge>
                          </div>
                          <p className="mt-1 text-[11px] text-muted">
                            {client._count.locations} locs ·{' '}
                            {client._count.googleConnections} connections ·{' '}
                            {client._count.memberships} users
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </CardContent>
        </Card>
      )}

      {/* TAB 8: SUBSCRIPTION */}
      {activeTab === 'subscription' && (
        <div className="space-y-6">
          {subscriptionQuery.error && (
            <Alert tone="error">{subscriptionQuery.error}</Alert>
          )}
          {subscriptionQuery.loading && !subscriptionQuery.data ? (
            <LoadingState label="Loading subscription & billing details..." />
          ) : subscriptionQuery.data ? (
            <>
              <div className="grid gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>Active Subscription</CardTitle>
                    <CardDescription>
                      Plan and billing period for {org.name}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    {subscriptionQuery.data.subDetails.currentSubscription ? (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-ink">
                            {
                              subscriptionQuery.data.subDetails
                                .currentSubscription.plan.name
                            }
                          </span>
                          <Badge tone="success">
                            {
                              subscriptionQuery.data.subDetails
                                .currentSubscription.status
                            }
                          </Badge>
                        </div>
                        <p className="text-muted">
                          Period:{' '}
                          {new Date(
                            subscriptionQuery.data.subDetails
                              .currentSubscription.currentPeriodStart,
                          ).toLocaleDateString()}{' '}
                          –{' '}
                          {new Date(
                            subscriptionQuery.data.subDetails
                              .currentSubscription.currentPeriodEnd,
                          ).toLocaleDateString()}
                        </p>
                      </div>
                    ) : (
                      <EmptyState
                        icon={CreditCard}
                        title="No active subscription"
                        description="Assign a subscription plan using the form alongside."
                      />
                    )}
                  </CardContent>
                </Card>

                {canManageSubscription && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Assign Plan</CardTitle>
                      <CardDescription>
                        Assign an active SaaS plan directly to {org.name}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <form onSubmit={handleAssignPlan} className="space-y-3">
                        <Select
                          id="biz-assign-plan"
                          label="Plan"
                          value={effectivePlanId}
                          onChange={(e) => setAssignPlanId(e.target.value)}
                          disabled={activePlans.length === 0}
                        >
                          {activePlans.length === 0 ? (
                            <option value="">No active plans</option>
                          ) : (
                            activePlans.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.code})
                              </option>
                            ))
                          )}
                        </Select>

                        <div className="grid grid-cols-2 gap-3">
                          <Select
                            id="biz-assign-status"
                            label="Status Override"
                            value={assignStatus}
                            onChange={(e) => setAssignStatus(e.target.value)}
                          >
                            <option value="">Auto (Trial / Active)</option>
                            <option value={SubscriptionStatus.ACTIVE}>
                              ACTIVE
                            </option>
                            <option value={SubscriptionStatus.TRIALING}>
                              TRIALING
                            </option>
                            <option value={SubscriptionStatus.PAST_DUE}>
                              PAST_DUE
                            </option>
                          </Select>

                          <Input
                            id="biz-assign-days"
                            type="number"
                            min={1}
                            max={365}
                            label="Period (Days)"
                            value={assignPeriodDays}
                            onChange={(e) =>
                              setAssignPeriodDays(e.target.value)
                            }
                          />
                        </div>

                        <Button
                          type="submit"
                          size="sm"
                          disabled={activePlans.length === 0}
                          isLoading={assigningPlan}
                        >
                          Assign Plan
                        </Button>
                      </form>
                    </CardContent>
                  </Card>
                )}
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Payment Transactions (Razorpay Test Mode)</CardTitle>
                </CardHeader>
                <CardContent>
                  {subscriptionQuery.data.subDetails.paymentTransactions
                    .length === 0 ? (
                    <EmptyState
                      icon={CreditCard}
                      title="No payment transactions yet"
                      description="Razorpay Checkout transactions for this business will appear here."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                            <th className="py-2 pr-4 font-semibold">Receipt</th>
                            <th className="py-2 pr-4 font-semibold">Order ID</th>
                            <th className="py-2 pr-4 font-semibold">Plan</th>
                            <th className="py-2 pr-4 font-semibold">Amount</th>
                            <th className="py-2 pr-4 font-semibold">Status</th>
                            <th className="py-2 font-semibold">Created</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {subscriptionQuery.data.subDetails.paymentTransactions.map(
                            (tx) => (
                              <tr key={tx.id}>
                                <td className="py-2.5 pr-4 font-medium text-ink">
                                  {tx.receipt}
                                </td>
                                <td className="py-2.5 pr-4 text-ink-secondary">
                                  {tx.razorpayOrderId}
                                </td>
                                <td className="py-2.5 pr-4 text-ink-secondary">
                                  {tx.plan?.name ?? tx.planId}
                                </td>
                                <td className="py-2.5 pr-4 text-ink">
                                  {(tx.amountPaise / 100).toFixed(2)}{' '}
                                  {tx.currency}
                                </td>
                                <td className="py-2.5 pr-4">
                                  <Badge
                                    tone={
                                      tx.status === 'CAPTURED'
                                        ? 'success'
                                        : tx.status === 'FAILED'
                                          ? 'danger'
                                          : 'info'
                                    }
                                  >
                                    {tx.status}
                                  </Badge>
                                </td>
                                <td className="py-2.5 text-muted">
                                  {new Date(tx.createdAt).toLocaleString()}
                                </td>
                              </tr>
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 9: ACTIVITY */}
      {activeTab === 'activity' && (
        <Card>
          <CardHeader>
            <CardTitle>Business Activity Logs</CardTitle>
            <CardDescription>
              Audit trail strictly isolated to {org.name}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {activityQuery.error && (
              <Alert tone="error">{activityQuery.error}</Alert>
            )}
            {activityQuery.loading && !activityQuery.data ? (
              <LoadingState label="Loading business activity..." />
            ) : (activityQuery.data?.items ?? []).length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No activity recorded for this business yet"
                description="Business lifecycle, GBP, team, and subscription actions appear here."
              />
            ) : (
              <div className="space-y-3">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                        <th className="py-2 pr-4 font-semibold">Action</th>
                        <th className="py-2 pr-4 font-semibold">Actor</th>
                        <th className="py-2 pr-4 font-semibold">Resource</th>
                        <th className="py-2 font-semibold">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle">
                      {(activityQuery.data?.items ?? []).map((log) => (
                        <tr key={log.id}>
                          <td className="py-2.5 pr-4 font-medium text-ink">
                            {log.action}
                          </td>
                          <td className="py-2.5 pr-4 text-ink-secondary">
                            {log.actorType}
                          </td>
                          <td className="py-2.5 pr-4 text-muted">
                            {log.resourceType}
                          </td>
                          <td className="py-2.5 text-muted">
                            {new Date(log.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {(activityQuery.data?.meta?.totalPages ?? 1) > 1 && (
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={activityPage <= 1}
                      onClick={() =>
                        setActivityPage((p) => Math.max(1, p - 1))
                      }
                    >
                      Prev
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={
                        activityPage >=
                        (activityQuery.data?.meta?.totalPages ?? 1)
                      }
                      onClick={() => setActivityPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 10: SETTINGS */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Business Workspace Configuration</CardTitle>
                <CardDescription>
                  Organization profile, status controls, and isolated metadata
                  for {org.name}.
                </CardDescription>
              </div>
              {canEdit && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setEditOpen(true)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Business Profile
                </Button>
              )}
            </CardHeader>
            <CardContent className="grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
                <p className="text-muted">Business Name & Slug</p>
                <p className="mt-1 font-semibold text-ink">
                  {org.name} (/{org.slug})
                </p>
              </div>
              <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
                <p className="text-muted">Lifecycle Status</p>
                <div className="mt-1">
                  <Badge tone={orgStatusTone[org.status]}>{org.status}</Badge>
                </div>
              </div>
              <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
                <p className="text-muted">Business Type & Category</p>
                <p className="mt-1 font-semibold text-ink">
                  {org.type}
                  {org.category ? ` · ${org.category}` : ''}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Location Reply & Sync Posture</CardTitle>
              <CardDescription>
                Current database configuration for connected GBP locations.
                Manage automation policies in Automation Settings. Live publishing
                remains disabled until explicitly authorized.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {locationsQuery.loading && !locationsQuery.data ? (
                <LoadingState label="Loading location settings..." />
              ) : (locationsQuery.data ?? []).length === 0 ? (
                <EmptyState
                  icon={Settings}
                  title="No synced locations configured"
                  description="Location-level reply modes and sync timestamps will appear once GBP locations are connected."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                        <th className="py-2 pr-4 font-semibold">Location</th>
                        <th className="py-2 pr-4 font-semibold">Reply Mode</th>
                        <th className="py-2 pr-4 font-semibold">Auto-Pilot</th>
                        <th className="py-2 font-semibold">Last Sync</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle">
                      {(locationsQuery.data ?? []).map((loc) => (
                        <tr key={loc.id}>
                          <td className="py-2.5 pr-4 font-medium text-ink">
                            {loc.name}
                          </td>
                          <td className="py-2.5 pr-4">
                            <Badge tone="neutral">{loc.replyMode}</Badge>
                          </td>
                          <td className="py-2.5 pr-4">
                            <Badge
                              tone={
                                loc.autoPilotEnabled ? 'success' : 'neutral'
                              }
                            >
                              {loc.autoPilotEnabled ? 'ENABLED' : 'DISABLED'}
                            </Badge>
                          </td>
                          <td className="py-2.5 text-muted">
                            {loc.lastProfileSyncAt
                              ? new Date(loc.lastProfileSyncAt).toLocaleString()
                              : 'Never synced'}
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
      )}

      <BusinessFormModal
        open={editOpen}
        mode="edit"
        initialBusiness={org}
        onClose={() => setEditOpen(false)}
        onSaved={async () => {
          setActionSuccess('Business profile updated.');
          await Promise.all([overviewQuery.reload(), refreshBusinesses()]);
        }}
      />

      <Modal
        open={confirmSuspendOpen}
        onClose={() => setConfirmSuspendOpen(false)}
        title={
          org.status === OrganizationStatus.ACTIVE
            ? 'Suspend Business Workspace?'
            : 'Activate Business Workspace?'
        }
        description={
          org.status === OrganizationStatus.ACTIVE
            ? `Suspending "${org.name}" blocks tenant member API access until reactivated.`
            : `Activating "${org.name}" restores normal access for assigned users.`
        }
      >
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => setConfirmSuspendOpen(false)}
          >
            Cancel
          </Button>
          <Button
            variant={
              org.status === OrganizationStatus.ACTIVE ? 'danger' : 'primary'
            }
            isLoading={statusBusy}
            onClick={() => void handleToggleStatus()}
          >
            {org.status === OrganizationStatus.ACTIVE
              ? 'Confirm Suspend'
              : 'Confirm Activate'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
