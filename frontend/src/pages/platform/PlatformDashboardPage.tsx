import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Globe,
  LayoutGrid,
  Link2,
  List,
  MapPin,
  MessageSquareText,
  Navigation,
  PhoneCall,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { GuardedLink } from '../../components/ui/GuardedLink';
import { platformApiService } from '../../api/platform.api';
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
import { LoadingState, Skeleton } from '../../components/ui/LoadingState';
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
} from '../../constants/permissions';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import type { ChartPoint } from '../tenant/AnalyticsCharts';
import { platformApi } from '../../api/client';

const SingleSeriesChart = lazy(() =>
  import('../tenant/AnalyticsCharts').then((m) => ({ default: m.SingleSeriesChart })),
);
const MultiSeriesLineChart = lazy(() =>
  import('../tenant/AnalyticsCharts').then((m) => ({ default: m.MultiSeriesLineChart })),
);
const DonutChart = lazy(() =>
  import('../tenant/AnalyticsCharts').then((m) => ({ default: m.DonutChart })),
);

interface KpiDelta {
  value?: number | null;
  change?: number | null;
  previous?: number | null;
}

interface DashboardHistoricalAnalytics {
  permissions?: string[];
  kpis?: Record<string, KpiDelta>;
  reviews?: {
    trends: ChartPoint[];
    ratingDistribution: ChartPoint[];
    sentiment: ChartPoint[];
  };
  performance?: {
    available?: boolean;
    summary?: Record<string, KpiDelta>;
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


import {
  GoogleConnectionStatus,
  OrganizationStatus,
  type PlatformDatePreset,
  type PlatformLocationPortfolioItem,
  type PlatformOrganizationItem,
} from '../../types/api';

function formatMetricNumber(
  available: boolean,
  value: number | null,
): string {
  if (!available || value === null) {
    return 'Unavailable';
  }
  return value.toLocaleString();
}

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Never synced';
  return new Date(iso).toLocaleString();
}

function connectionStatusTone(
  status: GoogleConnectionStatus | null | undefined,
): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === GoogleConnectionStatus.ACTIVE) return 'success';
  if (status === GoogleConnectionStatus.REAUTH_REQUIRED) return 'warning';
  if (status === GoogleConnectionStatus.DISCONNECTED) return 'danger';
  return 'neutral';
}

function verificationTone(
  state: PlatformLocationPortfolioItem['verificationStatus'],
): 'success' | 'warning' | 'neutral' {
  if (state === 'VERIFIED') return 'success';
  if (state === 'UNVERIFIED') return 'warning';
  return 'neutral';
}

function businessStatusTone(
  status: OrganizationStatus,
): 'success' | 'warning' | 'neutral' {
  if (status === OrganizationStatus.ACTIVE) return 'success';
  if (status === OrganizationStatus.SUSPENDED) return 'warning';
  return 'neutral';
}

export function PlatformDashboardPage() {
  const {
    admin,
    businesses,
    selectBusiness,
    gbpAuthNotice,
    clearGbpAuthNotice,
  } = usePlatformAuth();
  const navigate = useNavigate();

  const canViewBusinesses = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.BUSINESSES_VIEW,
  );
  const canViewLocations = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.LOCATIONS_VIEW,
  );
  const canSyncGoogle = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.LOCATIONS_ADD,
  );
  const canManageGoogle = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
  );
  const canViewReviews = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.REVIEWS_VIEW,
  );
  const canManageUsers = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.TEAM_VIEW,
  );

  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [hasActiveSync, setHasActiveSync] = useState(false);
  const reloadAllRef = useRef<() => void>(() => {});
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [quickActionBanner, setQuickActionBanner] = useState<{
    tone: 'info' | 'error';
    message: string;
  } | null>(null);

  // Global Dashboard Filters
  const [filterBusinessId, setFilterBusinessId] = useState<string>('');
  const [filterLocationId, setFilterLocationId] = useState<string>('');
  const [filterBusinessStatus, setFilterBusinessStatus] = useState<
    OrganizationStatus | ''
  >('');
  const [filterGoogleStatus, setFilterGoogleStatus] = useState<
    GoogleConnectionStatus | ''
  >('');
  const [filterLocationSearch, setFilterLocationSearch] = useState<string>('');
  const [debouncedLocationSearch, setDebouncedLocationSearch] =
    useState<string>('');
  const [datePreset, setDatePreset] = useState<PlatformDatePreset>('30d');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');

  // Portfolio view modes & server-side pagination
  const [bizViewMode, setBizViewMode] = useState<'grid' | 'list'>('grid');
  const [locViewMode, setLocViewMode] = useState<'grid' | 'list'>('grid');
  const [visibilityMetric, setVisibilityMetric] = useState<'impressions' | 'actions'>('impressions');
  const [bizPage, setBizPage] = useState(1);
  const [locPage, setLocPage] = useState(1);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedLocationSearch(filterLocationSearch.trim());
      setBizPage(1);
      setLocPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [filterLocationSearch]);

  // Dependent location dropdown options updated by selected business
  const locationOptionsQuery = useAsyncQuery(
    async () => {
      if (!canViewLocations) return [];
      const res = await platformApiService.listLocations({
        page: 1,
        limit: 100,
        ...(filterBusinessId ? { organizationId: filterBusinessId } : {}),
      });
      return res.items;
    },
    [canViewLocations, filterBusinessId],
    { enabled: canViewLocations, cacheKey: 'platform-dashboard-loc-options' },
  );

  const locationOptions = useMemo(
    () => locationOptionsQuery.data ?? [],
    [locationOptionsQuery.data],
  );

  // Reset selected location when changing business if it no longer belongs to that business
  const handleFilterBusinessChange = (nextOrgId: string) => {
    setFilterBusinessId(nextOrgId);
    setFilterLocationId('');
    setBizPage(1);
    setLocPage(1);
  };

  const handleResetFilters = () => {
    setFilterBusinessId('');
    setFilterLocationId('');
    setFilterBusinessStatus('');
    setFilterGoogleStatus('');
    setFilterLocationSearch('');
    setDebouncedLocationSearch('');
    setDatePreset('30d');
    setCustomStartDate('');
    setCustomEndDate('');
    setBizPage(1);
    setLocPage(1);
  };

  const customRangeReady =
    datePreset !== 'custom' ||
    Boolean(customStartDate && customEndDate && customStartDate <= customEndDate);

  const customDateRangeInvalid =
    datePreset === 'custom' &&
    Boolean(customStartDate && customEndDate && customStartDate > customEndDate);

  // 1. Overview KPI Query
  const overviewQuery = useAsyncQuery(
    async () => {
      if (!customRangeReady) return null;
      return platformApiService.getOverview({
        ...(filterBusinessId ? { organizationId: filterBusinessId } : {}),
        ...(filterLocationId ? { locationId: filterLocationId } : {}),
        ...(filterBusinessStatus
          ? { businessStatus: filterBusinessStatus }
          : {}),
        ...(filterGoogleStatus
          ? { googleConnectionStatus: filterGoogleStatus }
          : {}),
        ...(debouncedLocationSearch
          ? { locationSearch: debouncedLocationSearch }
          : {}),
        datePreset,
        ...(datePreset === 'custom'
          ? { startDate: customStartDate, endDate: customEndDate }
          : {}),
      });
    },
    [
      filterBusinessId,
      filterLocationId,
      filterBusinessStatus,
      filterGoogleStatus,
      debouncedLocationSearch,
      datePreset,
      customStartDate,
      customEndDate,
      customRangeReady,
    ],
    { enabled: customRangeReady, cacheKey: 'platform-dashboard-overview' },
  );

  // 2. Business Portfolio Query (server-paginated when browsing all businesses)
  const businessPortfolioQuery = useAsyncQuery(
    async () => {
      if (!canViewBusinesses) return { items: [], meta: undefined };
      const res = await platformApiService.listOrganizations({
        page: bizPage,
        limit: filterBusinessId ? 100 : 6,
        ...(filterBusinessStatus ? { status: filterBusinessStatus } : {}),
        ...(filterGoogleStatus
          ? { googleConnectionStatus: filterGoogleStatus }
          : {}),
        ...(debouncedLocationSearch
          ? { locationSearch: debouncedLocationSearch }
          : {}),
      });
      if (filterBusinessId) {
        const filtered = res.items.filter((b) => b.id === filterBusinessId);
        return {
          items: filtered,
          meta: {
            page: 1,
            limit: filtered.length || 1,
            total: filtered.length,
            totalPages: 1,
          },
        };
      }
      return res;
    },
    [
      canViewBusinesses,
      bizPage,
      filterBusinessId,
      filterBusinessStatus,
      filterGoogleStatus,
      debouncedLocationSearch,
    ],
    { enabled: canViewBusinesses, cacheKey: 'platform-dashboard-biz-portfolio' },
  );

  // 3. Location Portfolio Query (server-paginated & filtered)
  const locationPortfolioQuery = useAsyncQuery(
    async () => {
      if (!canViewLocations) return { items: [], meta: undefined };
      return platformApiService.listLocations({
        page: locPage,
        limit: 6,
        ...(filterBusinessId ? { organizationId: filterBusinessId } : {}),
        ...(filterBusinessStatus
          ? { businessStatus: filterBusinessStatus }
          : {}),
        ...(filterGoogleStatus
          ? { googleConnectionStatus: filterGoogleStatus }
          : {}),
        ...(debouncedLocationSearch
          ? { search: debouncedLocationSearch }
          : {}),
      });
    },
    [
      canViewLocations,
      locPage,
      filterBusinessId,
      filterBusinessStatus,
      filterGoogleStatus,
      debouncedLocationSearch,
    ],
    { enabled: canViewLocations, cacheKey: 'platform-dashboard-loc-portfolio' },
  );


  const historicalFiltersSupported = !filterBusinessStatus
    && !filterGoogleStatus
    && !debouncedLocationSearch;

  const historicalAnalyticsQuery = useAsyncQuery(
    async () => {
      if (!customRangeReady || !historicalFiltersSupported || !admin) {
        return null;
      }

      const response = await platformApi.get('/platform/advanced-analytics', {
        params: {
          organizationId: filterBusinessId || undefined,
          locationId: filterLocationId || undefined,
          days: datePreset === 'custom'
            ? 'custom'
            : String(datePreset).replace(/d$/, ''),
          ...(datePreset === 'custom'
            ? { from: customStartDate, to: customEndDate }
            : {}),
        },
      });

      return {
        scope: JSON.stringify([
          admin.id, filterBusinessId, filterLocationId,
          datePreset, customStartDate, customEndDate,
        ]),
        analytics: response.data.data as DashboardHistoricalAnalytics,
      };
    },
    [
      admin?.id,
      filterBusinessId,
      filterLocationId,
      datePreset,
      customStartDate,
      customEndDate,
      customRangeReady,
      historicalFiltersSupported,
    ],
    {
      enabled: Boolean(admin && customRangeReady && historicalFiltersSupported),
      cacheKey: 'dashboard-historical-analytics',
    },
  );

  const historicalScope = JSON.stringify([
    admin?.id, filterBusinessId, filterLocationId,
    datePreset, customStartDate, customEndDate,
  ]);

  const historical =
    historicalFiltersSupported &&
    customRangeReady &&
    historicalAnalyticsQuery.data?.scope === historicalScope
      ? historicalAnalyticsQuery.data.analytics
      : null;

  const historicalPerformance =
    historical?.permissions?.includes('analytics.google')
      ? historical.performance
      : null;

  const historicalRows = historicalPerformance?.available
    ? historicalPerformance.dailyTrends ?? []
    : [];

  const trafficSources = [
    {
      name: 'Google Search',
      value: historicalRows.reduce(
        (sum, row) => sum + row.searchImpressions, 0
      ),
    },
    {
      name: 'Google Maps',
      value: historicalRows.reduce(
        (sum, row) => sum + row.mapsImpressions, 0
      ),
    },
  ];

  const overview = overviewQuery.data;
  const bizItems = businessPortfolioQuery.data?.items ?? [];
  const bizMeta = businessPortfolioQuery.data?.meta;
  const locItems = locationPortfolioQuery.data?.items ?? [];
  const locMeta = locationPortfolioQuery.data?.meta;

  const hasActiveFilters = Boolean(
    filterBusinessId ||
      filterLocationId ||
      filterBusinessStatus ||
      filterGoogleStatus ||
      filterLocationSearch.trim() ||
      datePreset !== '30d',
  );

  const handleOpenBusinessDashboard = (biz: PlatformOrganizationItem) => {
    selectBusiness(biz.id, null);
    navigate(`/businesses/${biz.id}?tab=overview`);
  };

  const handleOpenLocationDashboard = (loc: PlatformLocationPortfolioItem) => {
    selectBusiness(loc.organizationId, loc.id);
    navigate(`/businesses/${loc.organizationId}?tab=overview`);
  };

  const reloadAll = () => {
    void overviewQuery.reload();
    if (canViewBusinesses) void businessPortfolioQuery.reload();
    if (canViewLocations) void locationPortfolioQuery.reload();
    void historicalAnalyticsQuery.reload();
  };

  useEffect(() => {
    reloadAllRef.current = reloadAll;
  });

  // Refresh persisted dashboard data without reloading the page.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      reloadAllRef.current();
    };

    const timer = window.setInterval(refresh, 30_000);


    return () => {
      window.clearInterval(timer);
    };
  }, []);


  useEffect(() => {
    if (!hasActiveSync) return;
    let active = true;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const res = await platformApiService.listGoogleConnections();
        if (!active) return;
        const stillSyncing =
          res.connections.some((c) => c.syncHealth === 'SYNCING') ||
          res.recentJobs.some(
            (j) => j.status === 'QUEUED' || j.status === 'RUNNING',
          );
        if (!stillSyncing) {
          setHasActiveSync(false);
          reloadAllRef.current();
        }
      } catch {
        // Keep last state visible if transient check fails
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [hasActiveSync]);

  const handleSyncNow = async () => {
    if (syncingGoogle || hasActiveSync) return;
    setSyncingGoogle(true);
    setQuickActionBanner(null);
    try {
      const res = await platformApiService.syncAllGoogleConnections();
      const allDeduped =
        res.queuedCount > 0 && res.jobs.every((j) => Boolean(j.deduplicated));
      if (res.queuedCount > 0) {
        setHasActiveSync(true);
      }
      setQuickActionBanner({
        tone: 'info',
        message:
          res.queuedCount > 0
            ? allDeduped
              ? 'GBP synchronization is already running in the background. Cached dashboard analytics remain visible.'
              : `Queued GBP synchronization for ${res.queuedCount} active Google connection(s). Dashboard data updates once complete.`
            : 'No active Google connections found. Connect a Google account to start syncing.',
      });
      reloadAll();
    } catch (err) {
      setQuickActionBanner({
        tone: 'error',
        message:
          err instanceof Error ? err.message : 'Failed to trigger GBP sync.',
      });
    } finally {
      setSyncingGoogle(false);
    }
  };

  const handleConnectAnotherGoogle = async () => {
    setConnectingGoogle(true);
    setQuickActionBanner(null);
    try {
      const res = await platformApiService.connectGoogleAccount({
        returnPath: '/google-accounts',
      });
      window.location.assign(res.authorizationUrl);
    } catch (err) {
      setQuickActionBanner({
        tone: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Failed to initiate Google OAuth connection.',
      });
      setConnectingGoogle(false);
    }
  };

  const analyticsLinkTo = (() => {
    const sp = new URLSearchParams();
    if (filterBusinessId) sp.set('organizationId', filterBusinessId);
    if (filterLocationId) sp.set('locationId', filterLocationId);
    if (datePreset === 'custom' && customStartDate && customEndDate) {
      sp.set('days', 'custom');
      sp.set('from', customStartDate);
      sp.set('to', customEndDate);
    } else if (datePreset !== '30d') {
      sp.set('days', datePreset.replace('d', ''));
    }
    const qs = sp.toString();
    return `/analytics${qs ? `?${qs}` : ''}`;
  })();

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
            Multi-Business Command Center
          </h1>
          <p className="mt-0.5 text-xs text-muted">
            Centralized visibility across managed businesses, Google accounts,
            GBP locations, review activity, and team access.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={reloadAll}
            isLoading={
              overviewQuery.loading ||
              businessPortfolioQuery.loading ||
              locationPortfolioQuery.loading
            }
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          {canSyncGoogle && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleSyncNow()}
              isLoading={syncingGoogle || hasActiveSync}
              disabled={syncingGoogle || hasActiveSync}
              title={hasActiveSync ? 'GBP synchronization is already running in the background' : undefined}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {hasActiveSync ? 'Syncing…' : 'Sync Now'}
            </Button>
          )}
          {canManageGoogle && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleConnectAnotherGoogle()}
              isLoading={connectingGoogle}
            >
              <Link2 className="h-3.5 w-3.5" />
              Connect Google Account
            </Button>
          )}
          {canManageUsers && (
            <ButtonLink to="/users" variant="secondary" size="sm">
                Create User
              </ButtonLink>
          )}
          {canViewBusinesses && (
            <ButtonLink to="/businesses" variant="primary" size="sm">
                <Building2 className="h-3.5 w-3.5" />
                Manage Businesses
              </ButtonLink>
          )}
        </div>
      </div>

      {gbpAuthNotice && (
        <Alert
          tone={gbpAuthNotice.granted ? 'info' : 'warning'}
          title={
            gbpAuthNotice.granted
              ? 'Google authentication & GBP authorization succeeded'
              : 'Google Business Profile permissions declined'
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{gbpAuthNotice.message}</span>
            <div className="flex items-center gap-3">
              {canManageGoogle && (
                <Link
                  to="/google-accounts"
                  className="font-semibold underline underline-offset-2"
                >
                  View Google Accounts
                </Link>
              )}
              <button
                type="button"
                onClick={clearGbpAuthNotice}
                className="text-xs font-medium underline underline-offset-2"
              >
                Dismiss
              </button>
            </div>
          </div>
        </Alert>
      )}

      {quickActionBanner && (
        <Alert tone={quickActionBanner.tone}>{quickActionBanner.message}</Alert>
      )}

      {/* Global Filters Card */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm">Global Filters</CardTitle>
              <CardDescription className="text-xs">
                Filter portfolio telemetry by business, dependent location,
                connection health, and date window.
              </CardDescription>
            </div>
            {hasActiveFilters && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleResetFilters}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Filters
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Business
              </label>
              <select
                value={filterBusinessId}
                onChange={(e) => handleFilterBusinessChange(e.target.value)}
                aria-label="Filter by business"
                className="h-9 w-full rounded-lg border border-border-input bg-surface px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
              >
                <option value="">All Authorized Businesses</option>
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Location
              </label>
              <select
                value={filterLocationId}
                onChange={(e) => setFilterLocationId(e.target.value)}
                aria-label="Filter by location"
                disabled={!canViewLocations}
                className="h-9 w-full rounded-lg border border-border-input bg-surface px-2.5 text-xs text-ink focus:border-primary focus:outline-none disabled:bg-surface-subtle"
              >
                <option value="">
                  {filterBusinessId
                    ? 'All Locations in Selected Business'
                    : 'All Authorized Locations'}
                </option>
                {locationOptions.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                    {!filterBusinessId && loc.organization
                      ? ` (${loc.organization.name})`
                      : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Business Status
              </label>
              <select
                value={filterBusinessStatus}
                onChange={(e) => {
                  setFilterBusinessStatus(
                    e.target.value as OrganizationStatus | '',
                  );
                  setBizPage(1);
                  setLocPage(1);
                }}
                aria-label="Filter by business status"
                className="h-9 w-full rounded-lg border border-border-input bg-surface px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
              >
                <option value="">All Statuses</option>
                <option value={OrganizationStatus.ACTIVE}>Active</option>
                <option value={OrganizationStatus.SUSPENDED}>Suspended</option>
                <option value={OrganizationStatus.ARCHIVED}>Archived</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Google Connection
              </label>
              <select
                value={filterGoogleStatus}
                onChange={(e) => {
                  setFilterGoogleStatus(
                    e.target.value as GoogleConnectionStatus | '',
                  );
                  setBizPage(1);
                  setLocPage(1);
                }}
                aria-label="Filter by Google connection status"
                className="h-9 w-full rounded-lg border border-border-input bg-surface px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
              >
                <option value="">All Connection States</option>
                <option value={GoogleConnectionStatus.ACTIVE}>Active</option>
                <option value={GoogleConnectionStatus.REAUTH_REQUIRED}>
                  Reauth Required
                </option>
                <option value={GoogleConnectionStatus.DISCONNECTED}>
                  Disconnected
                </option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Location Search
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-light" />
                <input
                  type="text"
                  value={filterLocationSearch}
                  onChange={(e) => setFilterLocationSearch(e.target.value)}
                  placeholder="Name, address, category..."
                  aria-label="Search locations"
                  className="h-9 w-full rounded-lg border border-border-input bg-surface pl-8 pr-2.5 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Date Range Filter Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted">
                <Calendar className="h-3.5 w-3.5" />
                Activity Range:
              </span>
              {(
                [
                  { id: '7d', label: 'Last 7 days' },
                  { id: '30d', label: 'Last 30 days' },
                  { id: '90d', label: 'Last 90 days' },
                  { id: 'custom', label: 'Custom' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setDatePreset(preset.id)}
                  className={`ui-press rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    datePreset === preset.id
                      ? 'bg-primary text-white shadow-[var(--shadow-xs)]'
                      : 'border border-border bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink'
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
                  className="h-8 rounded-lg border border-border-input bg-surface px-2 text-xs text-ink"
                />
                <span className="text-xs text-muted">to</span>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  aria-label="Custom end date"
                  className="h-8 rounded-lg border border-border-input bg-surface px-2 text-xs text-ink"
                />
              </div>
            )}
          </div>

          {customDateRangeInvalid && (
            <Alert tone="warning">
              Start date must be earlier than or equal to end date.
            </Alert>
          )}
        </CardContent>
      </Card>

      {overviewQuery.error && (
        <Alert tone="error">{overviewQuery.error}</Alert>
      )}

      {overviewQuery.loading && !overview ? (
        <LoadingState label="Loading central command metrics..." />
      ) : overview ? (
        <>
          {/* Section A: Current State Counts */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-ink">
                  Current Portfolio State
                </h2>
                <Badge tone="neutral">Live Snapshots</Badge>
              </div>
              <span className="text-[11px] text-muted">
                Reflects current database state across authorized businesses
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <GuardedLink to="/businesses" allowed={canViewBusinesses} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
                <Card className="h-full hover:border-primary/50">
                  <CardContent className="pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">
                        Authorized Businesses
                      </span>
                      <Building2 className="h-4 w-4 text-primary-ink" />
                    </div>
                    <p className="mt-2 text-2xl font-semibold tabular-nums text-ink">
                      {overview.businesses.total}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">
                      {overview.businesses.active} active ·{' '}
                      {overview.businesses.inactive} inactive
                    </p>
                  </CardContent>
                </Card>
              </GuardedLink>

              <GuardedLink to="/locations" allowed={canViewLocations} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
                <Card className="h-full hover:border-primary/50">
                  <CardContent className="pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">
                        Connected Locations
                      </span>
                      <MapPin className="h-4 w-4 text-primary-ink" />
                    </div>
                    <p className="mt-2 text-2xl font-semibold tabular-nums text-ink">
                      {overview.locations.total}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">
                      {overview.locations.verified} verified ·{' '}
                      {overview.locations.unverified} unverified
                      {overview.locations.verificationUnknown > 0
                        ? ` · ${overview.locations.verificationUnknown} unknown`
                        : ''}
                    </p>
                  </CardContent>
                </Card>
              </GuardedLink>

              <GuardedLink to="/google-accounts" allowed={canManageGoogle} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
                <Card className="h-full hover:border-primary/50">
                  <CardContent className="pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">
                        Google OAuth &amp; Sync
                      </span>
                      <Link2 className="h-4 w-4 text-primary-ink" />
                    </div>
                    <p className="mt-2 text-2xl font-semibold tabular-nums text-ink">
                      {overview.googleAccounts.connectionsActive}
                      <span className="text-sm font-normal text-muted">
                        {' '}
                        / {overview.googleAccounts.connectionsTotal} active
                      </span>
                    </p>
                    <p className="mt-1 text-[11px] text-muted">
                      {overview.googleAccounts.total} GBP accounts ·{' '}
                      {overview.googleAccounts.connectionsReauthRequired > 0 ? (
                        <span className="font-medium text-warning-ink">
                          {overview.googleAccounts.connectionsReauthRequired}{' '}
                          reauth required
                        </span>
                      ) : (
                        'No reauth alerts'
                      )}
                    </p>
                  </CardContent>
                </Card>
              </GuardedLink>

              <GuardedLink to="/reviews" allowed={canViewReviews} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
                <Card className="h-full hover:border-primary/50">
                  <CardContent className="pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">
                        All-Time Reviews &amp; Rating
                      </span>
                      <Star className="h-4 w-4 text-warning-ink" />
                    </div>
                    <div className="mt-2 flex items-baseline gap-2">
                      <p className="text-2xl font-semibold tabular-nums text-ink">
                        {overview.reviews.averageRating !== null
                          ? overview.reviews.averageRating.toFixed(1)
                          : '—'}
                      </p>
                      <span className="text-xs text-muted tabular-nums">
                        ({overview.reviews.total.toLocaleString()} total)
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      {overview.reviews.pendingReplies} pending replies ·{' '}
                      {overview.reviews.repliedCount} replied
                    </p>
                  </CardContent>
                </Card>
              </GuardedLink>
            </div>
          </div>

          {/* Section B: Date-Filtered Activity & GBP Performance */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-ink">
                  Date-Filtered Activity &amp; GBP Performance
                </h2>
                <Badge tone="info">
                  {overview.performance.dateRange.startDate} →{' '}
                  {overview.performance.dateRange.endDate}
                </Badge>
              </div>
              {!overview.performance.metricsAvailable && (
                <span className="text-[11px] text-warning-ink">
                  No synced GBP Performance rows in this range (shown honestly
                  as Unavailable)
                </span>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <GuardedLink to="/reviews" allowed={canViewReviews} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5" staticClassName="block">
                <Card className="h-full hover:border-primary/50">
                  <CardContent className="pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">
                        Reviews in Range
                      </span>
                      <MessageSquareText className="h-4 w-4 text-primary-ink" />
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <p className="text-2xl font-semibold tabular-nums text-ink">
                        {overview.dateFilteredReviews.total.toLocaleString()}
                      </p>
                      <DeltaPill delta={historical?.kpis?.totalReviews ?? historical?.kpis?.newReviews} />
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      {overview.dateFilteredReviews.pendingReplies} pending · avg{' '}
                      {overview.dateFilteredReviews.averageRating !== null
                        ? overview.dateFilteredReviews.averageRating.toFixed(1)
                        : '—'}
                    </p>
                  </CardContent>
                </Card>
              </GuardedLink>

              <Link to={analyticsLinkTo} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5">
                <Card className="h-full hover:border-primary/50">
                  <CardContent className="pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">
                        Website Clicks
                      </span>
                      <Globe className="h-4 w-4 text-primary-ink" />
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <p
                        className={`font-semibold tabular-nums ${
                          overview.performance.metricsAvailable &&
                          overview.performance.websiteClicks !== null
                            ? 'text-2xl text-ink'
                            : 'text-base text-muted'
                        }`}
                      >
                        {formatMetricNumber(
                          overview.performance.metricsAvailable,
                          overview.performance.websiteClicks,
                        )}
                      </p>
                      <DeltaPill delta={historicalPerformance?.summary?.websiteClicks} />
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      GBP website click actions
                    </p>
                  </CardContent>
                </Card>
              </Link>

              <Link to={analyticsLinkTo} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5">
                <Card className="h-full hover:border-primary/50">
                  <CardContent className="pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">
                        Phone Calls
                      </span>
                      <PhoneCall className="h-4 w-4 text-primary-ink" />
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <p
                        className={`font-semibold tabular-nums ${
                          overview.performance.metricsAvailable &&
                          overview.performance.phoneCalls !== null
                            ? 'text-2xl text-ink'
                            : 'text-base text-muted'
                        }`}
                      >
                        {formatMetricNumber(
                          overview.performance.metricsAvailable,
                          overview.performance.phoneCalls,
                        )}
                      </p>
                      <DeltaPill delta={historicalPerformance?.summary?.callClicks} />
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      GBP click-to-call actions
                    </p>
                  </CardContent>
                </Card>
              </Link>

              <Link to={analyticsLinkTo} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5">
                <Card className="h-full hover:border-primary/50">
                  <CardContent className="pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">
                        Direction Requests
                      </span>
                      <Navigation className="h-4 w-4 text-primary-ink" />
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <p
                        className={`font-semibold tabular-nums ${
                          overview.performance.metricsAvailable &&
                          overview.performance.directionRequests !== null
                            ? 'text-2xl text-ink'
                            : 'text-base text-muted'
                        }`}
                      >
                        {formatMetricNumber(
                          overview.performance.metricsAvailable,
                          overview.performance.directionRequests,
                        )}
                      </p>
                      <DeltaPill delta={historicalPerformance?.summary?.directionRequests} />
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      Maps directions requested
                    </p>
                  </CardContent>
                </Card>
              </Link>

              <Link to={analyticsLinkTo} className="ui-press block transition-transform duration-150 hover:-translate-y-0.5">
                <Card className="h-full hover:border-primary/50">
                  <CardContent className="pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">
                        Bookings
                      </span>
                      <CalendarCheck className="h-4 w-4 text-primary-ink" />
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <p
                        className={`font-semibold tabular-nums ${
                          overview.performance.bookingsAvailable &&
                          overview.performance.bookings !== null
                            ? 'text-2xl text-ink'
                            : 'text-base text-muted'
                        }`}
                      >
                        {formatMetricNumber(
                          overview.performance.bookingsAvailable,
                          overview.performance.bookings,
                        )}
                      </p>
                      <DeltaPill delta={historicalPerformance?.summary?.bookings} />
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      {overview.performance.bookingsAvailable
                        ? 'Synced GBP booking actions'
                        : 'No booking telemetry synced'}
                    </p>
                  </CardContent>
                </Card>
              </Link>
            </div>
          </div>


          {/* Interactive dashboard charts */}
          <section className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Dashboard Performance Insights
                </h2>
                <p className="mt-1 text-xs text-muted">
                  Interactive insights from your connected businesses.
                </p>
              </div>
              <Link
                to={analyticsLinkTo}
                className="text-xs font-medium text-primary-ink hover:underline"
              >
                View detailed analytics →
              </Link>
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
              <Card className="min-w-0 overflow-hidden">
                <CardHeader>
                  <CardTitle>Customer Interactions</CardTitle>
                  <CardDescription>
                    Google Business Profile actions in the selected period
                  </CardDescription>
                </CardHeader>
                <CardContent className="min-w-0">
                  <Suspense fallback={<Skeleton className="h-[280px] w-full" />}>
                    <SingleSeriesChart
                      height={280}
                      barColor="var(--chart-brand)"
                      allowTypeToggle
                      seriesLabel="Actions"
                      rows={[
                        {
                          name: 'Website',
                          value: overview.performance.metricsAvailable
                            ? overview.performance.websiteClicks : null,
                        },
                        {
                          name: 'Calls',
                          value: overview.performance.metricsAvailable
                            ? overview.performance.phoneCalls : null,
                        },
                        {
                          name: 'Directions',
                          value: overview.performance.metricsAvailable
                            ? overview.performance.directionRequests : null,
                        },
                        {
                          name: 'Bookings',
                          value: overview.performance.bookingsAvailable
                            ? overview.performance.bookings : null,
                        },
                      ].filter(
                        (row): row is { name: string; value: number } =>
                          typeof row.value === 'number' &&
                          Number.isFinite(row.value)
                      )}
                      emptyLabel="No synced performance data for this period."
                    />
                  </Suspense>
                </CardContent>
              </Card>

              <Card className="min-w-0 overflow-hidden">
                <CardHeader>
                  <CardTitle>Review Response Overview</CardTitle>
                  <CardDescription>
                    All-time review engagement for the selected businesses
                  </CardDescription>
                </CardHeader>
                <CardContent className="min-w-0">
                  <Suspense fallback={<Skeleton className="h-[280px] w-full" />}>
                    <SingleSeriesChart
                      height={280}
                      barColor="var(--chart-teal)"
                      seriesLabel="Reviews"
                      rows={[
                        { name: 'Replied', value: overview.reviews.repliedCount },
                        { name: 'Pending', value: overview.reviews.pendingReplies },
                      ]}
                    />
                  </Suspense>
                </CardContent>
              </Card>

              {canViewBusinesses && (
                <Card className="min-w-0 overflow-hidden xl:col-span-2">
                  <CardHeader>
                    <CardTitle>Business Portfolio Overview</CardTitle>
                    <CardDescription>
                      Business status across your authorized portfolio
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="min-w-0">
                    <Suspense fallback={<Skeleton className="h-[250px] w-full" />}>
                      <SingleSeriesChart
                        height={250}
                        barColor="var(--chart-indigo)"
                        seriesLabel="Businesses"
                        rows={[
                          { name: 'Active', value: overview.businesses.active },
                          { name: 'Inactive', value: overview.businesses.inactive },
                        ]}
                      />
                    </Suspense>
                  </CardContent>
                </Card>
              )}
            </div>
          </section>


          {historicalFiltersSupported && (
            <section className="min-w-0 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Growth &amp; Reputation Analytics
                </h2>
                <p className="mt-1 text-xs text-muted">
                  Historical insights from synchronized Google data.
                </p>
              </div>

              {historicalAnalyticsQuery.error && (
                <Alert tone="error">
                  {historicalAnalyticsQuery.error}
                </Alert>
              )}

              {historicalAnalyticsQuery.loading && !historical && (
                <LoadingState label="Loading historical analytics..." />
              )}

              {historical && (
                <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">

                  {historicalPerformance && (
                    <>
                      <Card className="min-w-0 overflow-hidden xl:col-span-2">
                        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <CardTitle>Google Visibility &amp; Actions Trend</CardTitle>
                            <CardDescription>
                              Daily synchronized Google Business Profile performance
                            </CardDescription>
                          </div>
                          <div
                            role="group"
                            aria-label="Visibility metric set"
                            className="inline-flex items-center rounded-[7px] border border-border bg-surface-subtle p-0.5"
                          >
                            <button
                              type="button"
                              onClick={() => setVisibilityMetric('impressions')}
                              className={`rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                                visibilityMetric === 'impressions'
                                  ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                                  : 'text-muted hover:text-ink'
                              }`}
                            >
                              Impressions
                            </button>
                            <button
                              type="button"
                              onClick={() => setVisibilityMetric('actions')}
                              className={`rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                                visibilityMetric === 'actions'
                                  ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                                  : 'text-muted hover:text-ink'
                              }`}
                            >
                              Customer Actions
                            </button>
                          </div>
                        </CardHeader>
                        <CardContent className="min-w-0">
                          <Suspense fallback={<Skeleton className="h-[310px] w-full" />}>
                            <MultiSeriesLineChart
                              rows={historicalRows}
                              xKey="date"
                              height={310}
                              kind="area"
                              series={
                                visibilityMetric === 'actions'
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

                      <Card className="min-w-0 overflow-hidden">
                        <CardHeader>
                          <CardTitle>Traffic Sources</CardTitle>
                          <CardDescription>Google Search vs Google Maps</CardDescription>
                        </CardHeader>
                        <CardContent className="min-w-0">
                          <Suspense fallback={<Skeleton className="h-[280px] w-full" />}>
                            <DonutChart rows={trafficSources} />
                          </Suspense>
                        </CardContent>
                      </Card>
                    </>
                  )}

                  {historical.reviews && (
                    <>
                      <Card className="min-w-0 overflow-hidden">
                        <CardHeader>
                          <CardTitle>Rating Distribution</CardTitle>
                          <CardDescription>Customer ratings in selected period</CardDescription>
                        </CardHeader>
                        <CardContent className="min-w-0">
                          <Suspense fallback={<Skeleton className="h-[280px] w-full" />}>
                            <SingleSeriesChart
                              rows={historical.reviews.ratingDistribution ?? []}
                              height={280}
                              barColor="var(--chart-amber)"
                              seriesLabel="Reviews"
                            />
                          </Suspense>
                        </CardContent>
                      </Card>

                      <Card className="min-w-0 overflow-hidden">
                        <CardHeader>
                          <CardTitle>Review Sentiment</CardTitle>
                          <CardDescription>Analyzed customer feedback</CardDescription>
                        </CardHeader>
                        <CardContent className="min-w-0">
                          <Suspense fallback={<Skeleton className="h-[280px] w-full" />}>
                            <DonutChart rows={historical.reviews.sentiment ?? []} />
                          </Suspense>
                        </CardContent>
                      </Card>

                      <Card className="min-w-0 overflow-hidden">
                        <CardHeader>
                          <CardTitle>Review Growth</CardTitle>
                          <CardDescription>Review activity over time</CardDescription>
                        </CardHeader>
                        <CardContent className="min-w-0">
                          <Suspense fallback={<Skeleton className="h-[280px] w-full" />}>
                            <SingleSeriesChart
                              rows={historical.reviews.trends ?? []}
                              kind="area"
                              allowTypeToggle
                              height={280}
                              barColor="var(--chart-teal)"
                              seriesLabel="Reviews"
                            />
                          </Suspense>
                        </CardContent>
                      </Card>
                    </>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Section C: Business Portfolio */}
          {canViewBusinesses && (
            <Card>
              <CardHeader className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Business Portfolio</CardTitle>
                  <CardDescription>
                    Authorized client businesses with location, sync, and review
                    rollups ({bizMeta?.total ?? bizItems.length} total).
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-border bg-surface-subtle p-0.5">
                    <button
                      type="button"
                      onClick={() => setBizViewMode('grid')}
                      aria-label="Business portfolio grid view"
                      className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                        bizViewMode === 'grid'
                          ? 'bg-primary text-white shadow-[var(--shadow-xs)]'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      <LayoutGrid className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setBizViewMode('list')}
                      aria-label="Business portfolio list view"
                      className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                        bizViewMode === 'list'
                          ? 'bg-primary text-white shadow-[var(--shadow-xs)]'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      <List className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {businessPortfolioQuery.error && (
                  <Alert tone="error">{businessPortfolioQuery.error}</Alert>
                )}
                {businessPortfolioQuery.loading && bizItems.length === 0 ? (
                  <LoadingState label="Loading authorized businesses..." />
                ) : bizItems.length === 0 ? (
                  <EmptyState
                    icon={Building2}
                    title="No authorized businesses match these filters"
                    description="Adjust the global filters above or check business assignments."
                  />
                ) : bizViewMode === 'grid' ? (
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {bizItems.map((biz) => {
                      const summary = biz.portfolioSummary;
                      const connStatus =
                        summary?.googleConnectionSummary.latestStatus ?? null;
                      return (
                        <div
                          key={biz.id}
                          className="flex flex-col justify-between rounded-xl border border-border bg-surface-subtle p-4"
                        >
                          <div className="space-y-3">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h3 className="truncate text-sm font-semibold text-ink">
                                  {biz.name}
                                </h3>
                                <p className="truncate text-[11px] text-muted">
                                  {biz.category ?? biz.type}
                                  {biz.city ? ` · ${biz.city}` : ''}
                                </p>
                              </div>
                              <Badge tone={businessStatusTone(biz.status)}>
                                {biz.status}
                              </Badge>
                            </div>

                            <div className="grid grid-cols-2 gap-2 text-xs">
                              <div className="rounded-lg border border-border-subtle bg-surface p-2">
                                <p className="text-[10px] text-muted">
                                  Locations
                                </p>
                                <p className="mt-0.5 font-semibold tabular-nums text-ink">
                                  {summary?.locationsCount ??
                                    biz._count.locations}{' '}
                                  <span className="text-[10px] font-normal text-muted">
                                    ({summary?.verifiedLocationsCount ?? 0}{' '}
                                    verified)
                                  </span>
                                </p>
                              </div>
                              <div className="rounded-lg border border-border-subtle bg-surface p-2">
                                <p className="text-[10px] text-muted">
                                  Reviews &amp; Avg
                                </p>
                                <p className="mt-0.5 font-semibold tabular-nums text-ink">
                                  {summary?.totalReviews ??
                                    biz._count.reviews ??
                                    0}{' '}
                                  ·{' '}
                                  {summary?.averageRating !== null &&
                                  summary?.averageRating !== undefined
                                    ? `${summary.averageRating.toFixed(1)}★`
                                    : '—'}
                                </p>
                              </div>
                            </div>

                            <div className="space-y-1.5 text-[11px]">
                              <div className="flex items-center justify-between">
                                <span className="text-muted">
                                  Pending Replies:
                                </span>
                                <span className="font-semibold tabular-nums text-ink">
                                  {summary?.pendingReplies ?? 0}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-muted">
                                  Google Account:
                                </span>
                                <Badge tone={connectionStatusTone(connStatus)}>
                                  {connStatus ?? 'NOT_CONNECTED'}
                                </Badge>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-muted">
                                  Last Sync:
                                </span>
                                <span className="truncate text-ink-secondary">
                                  {formatSyncTimestamp(
                                    summary?.lastSyncedAt ?? null,
                                  )}
                                </span>
                              </div>
                            </div>

                            {summary?.syncError && (
                              <div className="flex items-start gap-1.5 rounded-lg border border-warning-border bg-warning-bg px-2.5 py-2 text-[11px] text-warning-ink">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span className="line-clamp-2">
                                  {summary.syncError}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="mt-4 pt-3 border-t border-border-subtle">
                            <Button
                              variant="secondary"
                              size="sm"
                              className="w-full justify-between"
                              onClick={() => handleOpenBusinessDashboard(biz)}
                            >
                              <span>Open Business Dashboard</span>
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                          <th className="py-2 pr-3 font-semibold">Business</th>
                          <th className="py-2 pr-3 font-semibold">Status</th>
                          <th className="py-2 pr-3 font-semibold">Locations</th>
                          <th className="py-2 pr-3 font-semibold">Google</th>
                          <th className="py-2 pr-3 font-semibold">Reviews</th>
                          <th className="py-2 pr-3 font-semibold">Last Sync</th>
                          <th className="py-2 font-semibold text-right">
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {bizItems.map((biz) => {
                          const s = biz.portfolioSummary;
                          const connStatus =
                            s?.googleConnectionSummary.latestStatus ?? null;
                          return (
                            <tr key={biz.id} className="hover:bg-surface-subtle/60">
                              <td className="py-2.5 pr-3">
                                <p className="font-semibold text-ink">
                                  {biz.name}
                                </p>
                                {s?.syncError && (
                                  <p className="mt-0.5 text-[11px] text-warning-ink">
                                    Sync issue: {s.syncError}
                                  </p>
                                )}
                              </td>
                              <td className="py-2.5 pr-3">
                                <Badge tone={businessStatusTone(biz.status)}>
                                  {biz.status}
                                </Badge>
                              </td>
                              <td className="py-2.5 pr-3 tabular-nums text-ink-secondary">
                                {s?.locationsCount ?? biz._count.locations}
                              </td>
                              <td className="py-2.5 pr-3">
                                <Badge tone={connectionStatusTone(connStatus)}>
                                  {connStatus ?? 'NOT_CONNECTED'}
                                </Badge>
                              </td>
                              <td className="py-2.5 pr-3 tabular-nums text-ink-secondary">
                                {s?.totalReviews ?? 0} ({s?.pendingReplies ?? 0}{' '}
                                pending)
                              </td>
                              <td className="py-2.5 pr-3 text-muted">
                                {formatSyncTimestamp(s?.lastSyncedAt ?? null)}
                              </td>
                              <td className="py-2.5 text-right">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() =>
                                    handleOpenBusinessDashboard(biz)
                                  }
                                >
                                  Open
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {bizMeta && bizMeta.totalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-border-subtle pt-3 text-xs">
                    <span className="text-muted tabular-nums">
                      Page {bizMeta.page} of {bizMeta.totalPages} (
                      {bizMeta.total} businesses)
                    </span>
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={bizPage <= 1}
                        onClick={() => setBizPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={bizPage >= bizMeta.totalPages}
                        onClick={() => setBizPage((p) => p + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Section D: Location Portfolio */}
          {canViewLocations && (
            <Card>
              <CardHeader className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Location Portfolio</CardTitle>
                  <CardDescription>
                    Authorized Google Business Profile locations across filtered
                    businesses ({locMeta?.total ?? locItems.length} total).
                  </CardDescription>
                </div>
                <div className="inline-flex rounded-lg border border-border bg-surface-subtle p-0.5">
                  <button
                    type="button"
                    onClick={() => setLocViewMode('grid')}
                    aria-label="Location portfolio grid view"
                    className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                      locViewMode === 'grid'
                        ? 'bg-primary text-white shadow-[var(--shadow-xs)]'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocViewMode('list')}
                    aria-label="Location portfolio list view"
                    className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                      locViewMode === 'list'
                        ? 'bg-primary text-white shadow-[var(--shadow-xs)]'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {locationPortfolioQuery.error && (
                  <Alert tone="error">{locationPortfolioQuery.error}</Alert>
                )}
                {locationPortfolioQuery.loading && locItems.length === 0 ? (
                  <LoadingState label="Loading authorized locations..." />
                ) : locItems.length === 0 ? (
                  <EmptyState
                    icon={MapPin}
                    title="No locations match these filters"
                    description="Synced GBP locations appear here once connected or search filters match."
                  />
                ) : locViewMode === 'grid' ? (
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {locItems.map((loc) => (
                      <div
                        key={loc.id}
                        className="flex flex-col justify-between rounded-xl border border-border bg-surface-subtle p-4"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-semibold text-ink">
                                {loc.name}
                              </h3>
                              <p className="truncate text-[11px] font-medium text-primary-ink">
                                {loc.organization?.name ?? 'Business'}
                              </p>
                            </div>
                            <Badge
                              tone={verificationTone(loc.verificationStatus)}
                            >
                              {loc.verificationStatus}
                            </Badge>
                          </div>

                          <p className="line-clamp-2 text-[11px] text-muted">
                            {loc.address ?? 'No address stored'}
                          </p>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="inline-flex items-center gap-1 rounded bg-surface px-2 py-1 font-medium text-ink border border-border-subtle tabular-nums">
                              <Star className="h-3 w-3 text-warning-ink" />
                              {loc.averageRating !== null
                                ? loc.averageRating.toFixed(1)
                                : '—'}
                            </span>
                            <span className="rounded bg-surface px-2 py-1 text-ink-secondary border border-border-subtle tabular-nums">
                              {loc.reviewCount} reviews
                            </span>
                            <span className="rounded bg-surface px-2 py-1 text-warning-ink border border-border-subtle tabular-nums">
                              {loc.pendingReplies} pending
                            </span>
                          </div>

                          <div className="space-y-1 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-muted">Connection:</span>
                              <Badge
                                tone={connectionStatusTone(loc.connectionStatus)}
                              >
                                {loc.connectionStatus ?? 'UNKNOWN'}
                              </Badge>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-muted">Last Sync:</span>
                              <span className="truncate text-ink-secondary">
                                {formatSyncTimestamp(loc.lastSyncedAt)}
                              </span>
                            </div>
                          </div>

                          {loc.syncError && (
                            <div className="flex items-start gap-1.5 rounded-lg border border-warning-border bg-warning-bg px-2.5 py-1.5 text-[11px] text-warning-ink">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span className="line-clamp-2">
                                {loc.syncError}
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="mt-4 pt-3 border-t border-border-subtle">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-full justify-between"
                            onClick={() => handleOpenLocationDashboard(loc)}
                          >
                            <span>Open Location</span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                          <th className="py-2 pr-3 font-semibold">Location</th>
                          <th className="py-2 pr-3 font-semibold">Business</th>
                          <th className="py-2 pr-3 font-semibold">
                            Verification
                          </th>
                          <th className="py-2 pr-3 font-semibold">
                            Rating / Reviews
                          </th>
                          <th className="py-2 pr-3 font-semibold">
                            Connection
                          </th>
                          <th className="py-2 font-semibold text-right">
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {locItems.map((loc) => (
                          <tr key={loc.id} className="hover:bg-surface-subtle/60">
                            <td className="py-2.5 pr-3">
                              <p className="font-semibold text-ink">
                                {loc.name}
                              </p>
                              <p className="text-[11px] text-muted">
                                {loc.address ?? '—'}
                              </p>
                            </td>
                            <td className="py-2.5 pr-3 text-ink-secondary">
                              {loc.organization?.name ?? '—'}
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge
                                tone={verificationTone(loc.verificationStatus)}
                              >
                                {loc.verificationStatus}
                              </Badge>
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums text-ink-secondary">
                              {loc.averageRating !== null
                                ? `${loc.averageRating.toFixed(1)}★`
                                : '—'}{' '}
                              · {loc.reviewCount} ({loc.pendingReplies} pending)
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge
                                tone={connectionStatusTone(loc.connectionStatus)}
                              >
                                {loc.connectionStatus ?? 'UNKNOWN'}
                              </Badge>
                            </td>
                            <td className="py-2.5 text-right">
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => handleOpenLocationDashboard(loc)}
                              >
                                Open Location
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {locMeta && locMeta.totalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-border-subtle pt-3 text-xs">
                    <span className="text-muted tabular-nums">
                      Page {locMeta.page} of {locMeta.totalPages} (
                      {locMeta.total} locations)
                    </span>
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={locPage <= 1}
                        onClick={() => setLocPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={locPage >= locMeta.totalPages}
                        onClick={() => setLocPage((p) => p + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Section E: Subscriptions & Recent Activity Timeline */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Subscription Distribution</CardTitle>
                <CardDescription>
                  Status breakdown across authorized businesses matching current
                  filters
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                  <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
                    <span className="text-muted">Active</span>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-success-ink">
                      {overview.subscriptions.active}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
                    <span className="text-muted">Trialing</span>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-primary-ink">
                      {overview.subscriptions.trialing}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
                    <span className="text-muted">Past Due</span>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-warning-ink">
                      {overview.subscriptions.pastDue}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
                    <span className="text-muted">Expired</span>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-ink-secondary">
                      {overview.subscriptions.expired}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
                    <span className="text-muted">Canceled</span>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-ink-secondary">
                      {overview.subscriptions.canceled}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <div>
                  <CardTitle>Recent Activity Timeline</CardTitle>
                  <CardDescription>
                    Scoped audit events within selected date window
                  </CardDescription>
                </div>
                <Link
                  to="/activity"
                  className="text-xs font-medium text-primary-ink hover:underline"
                >
                  View all
                </Link>
              </CardHeader>
              <CardContent>
                {overview.recentActivity.length === 0 ? (
                  <EmptyState
                    icon={Clock}
                    title="No activity in selected range"
                    description="Authorized audit events for matching businesses appear here."
                  />
                ) : (
                  <ol className="relative ml-2 space-y-3 border-l border-border pl-4">
                    {overview.recentActivity.slice(0, 6).map((entry) => (
                      <li key={entry.id} className="relative text-xs">
                        <span
                          aria-hidden="true"
                          className="absolute -left-[21px] top-1.5 flex h-2.5 w-2.5 items-center justify-center rounded-full border border-primary bg-surface"
                        >
                          <span className="h-1 w-1 rounded-full bg-primary" />
                        </span>
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
                            <span className="truncate font-semibold text-ink">
                              {entry.action}
                            </span>
                            {entry.organization && (
                              <Badge tone="neutral">
                                {entry.organization.name}
                              </Badge>
                            )}
                          </div>
                          <span className="text-[11px] tabular-nums text-muted">
                            {new Date(entry.createdAt).toLocaleString()}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
