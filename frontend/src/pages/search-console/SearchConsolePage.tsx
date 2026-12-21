import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Award,
  CheckCircle2,
  Clock,
  Eye,
  Filter,
  Globe,
  Link2,
  MousePointerClick,
  Percent,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
  SearchCheck,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { extractApiError } from '../../api/errors';
import {
  searchConsoleApi,
  type SearchConsoleScopeMode,
} from '../../api/search-console.api';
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
import { Select } from '../../components/ui/Input';
import {
  PageSkeleton,
  SkeletonCard,
  SkeletonTable,
} from '../../components/ui/LoadingState';
import { Modal } from '../../components/ui/Modal';
import { PageHeader } from '../../components/ui/PageHeader';
import { Pagination } from '../../components/ui/Pagination';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/toast-context';
import {
  hasPlatformPermission,
  hasTenantPermission,
  PERMISSION_KEYS,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useBusinessLocations } from '../../hooks/useBusinessLocations';
import { cn } from '../../lib/cn';
import type {
  SearchConsoleComparisonDelta,
  SearchConsoleDatePreset,
  SearchConsoleDimension,
  SearchConsoleDimensionResponse,
  SearchConsoleDiscoveredSite,
  SearchConsoleOverviewResponse,
  SearchConsolePropertySummary,
  SearchConsoleSearchType,
  SearchConsoleSortField,
  SearchConsoleStatusResponse,
} from '../../types/search-console';

const DATE_PRESETS: Array<{ id: SearchConsoleDatePreset; label: string }> = [
  { id: '7d', label: '7D' },
  { id: '28d', label: '28D' },
  { id: '90d', label: '90D' },
  { id: 'custom', label: 'Custom' },
];

const SEARCH_TYPE_OPTIONS: Array<{
  value: SearchConsoleSearchType;
  label: string;
}> = [
  { value: 'web', label: 'Web Search' },
  { value: 'image', label: 'Image Search' },
  { value: 'video', label: 'Video Search' },
  { value: 'news', label: 'News Tab' },
  { value: 'discover', label: 'Discover' },
  { value: 'googleNews', label: 'Google News' },
];

type ChartMetricKey = 'clicks' | 'impressions' | 'ctrPercent' | 'position';

const CHART_METRICS: Array<{
  key: ChartMetricKey;
  label: string;
  color: string;
  axis: 'left' | 'right';
}> = [
  { key: 'clicks', label: 'Clicks', color: 'var(--chart-brand)', axis: 'left' },
  { key: 'impressions', label: 'Impressions', color: 'var(--chart-green)', axis: 'right' },
  { key: 'ctrPercent', label: 'Avg. CTR (%)', color: 'var(--chart-amber)', axis: 'right' },
  { key: 'position', label: 'Avg. Position', color: 'var(--chart-pink)', axis: 'right' },
];

const DIMENSION_TABS: Array<{ id: SearchConsoleDimension; label: string }> = [
  { id: 'query', label: 'Queries' },
  { id: 'page', label: 'Pages' },
  { id: 'country', label: 'Countries' },
  { id: 'device', label: 'Devices' },
  { id: 'date', label: 'Dates' },
];

function daysAgoIso(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - days);
  return dt.toISOString().slice(0, 10);
}

function formatNumber(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return new Intl.NumberFormat().format(Math.round(val));
}

function formatCtrPercent(ctrRatio: number | null | undefined): string {
  if (ctrRatio === null || ctrRatio === undefined || Number.isNaN(ctrRatio)) {
    return '—';
  }
  return `${(ctrRatio * 100).toFixed(2)}%`;
}

function formatPosition(pos: number | null | undefined): string {
  if (pos === null || pos === undefined || Number.isNaN(pos)) {
    return 'Unavailable';
  }
  return `#${pos.toFixed(1)}`;
}

function formatDateLabel(raw: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return `${raw.slice(5, 7)}/${raw.slice(8, 10)}`;
  }
  return raw;
}

function dimensionColumnLabel(dim: SearchConsoleDimension): string {
  switch (dim) {
    case 'query':
      return 'Top Query';
    case 'page':
      return 'Landing Page';
    case 'country':
      return 'Country Code';
    case 'device':
      return 'Device';
    case 'date':
      return 'Date';
  }
}

function permissionBadgeLabel(level?: string | null): string {
  switch (level) {
    case 'siteOwner':
      return 'Owner';
    case 'siteFullUser':
      return 'Full User';
    case 'siteRestrictedUser':
      return 'Restricted';
    case 'siteUnverifiedUser':
      return 'Unverified';
    default:
      return level || 'Verified';
  }
}

interface ParsedGscError {
  message: string;
  code?: string;
  statusCode: number;
}

function parseError(err: unknown): ParsedGscError {
  const parsed = extractApiError(err);
  return {
    message: parsed.message,
    code: parsed.code,
    statusCode: parsed.statusCode,
  };
}

export function SearchConsolePage() {
  const toast = useToast();
  const palette = {
    grid: 'var(--chart-grid)', axis: 'var(--chart-axis)', tick: 'var(--chart-tick)',
    tooltipBg: 'var(--chart-tooltip-bg)', tooltipBorder: 'var(--chart-tooltip-border)',
    tooltipText: 'var(--color-ink)',
  };
  const [searchParams, setSearchParams] = useSearchParams();

  const { activeOrg } = useAuth();
  const {
    admin,
    activeBusinessId,
    activeBusiness,
    activeLocationId,
  } = usePlatformAuth();

  const mode: SearchConsoleScopeMode = admin ? 'platform' : 'tenant';
  const organizationId = admin
    ? activeBusinessId
    : (activeOrg?.organization.id ?? null);

  const canView = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.SEARCH_CONSOLE_VIEW)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.SEARCH_CONSOLE_VIEW,
      );

  const canManage = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.SEARCH_CONSOLE_MANAGE)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.SEARCH_CONSOLE_MANAGE,
      );

  const { data: businessLocations } = useBusinessLocations(
    organizationId ?? '',
    mode === 'tenant',
  );

  // Scoped property selection so org switch automatically resets selection cleanly
  const [selectedPropertyState, setSelectedPropertyState] = useState<{
    orgId: string | null;
    id: string | null;
  }>({ orgId: null, id: null });
  const selectedPropertyMappingId =
    selectedPropertyState.orgId === organizationId
      ? selectedPropertyState.id
      : null;
  const setSelectedPropertyMappingId = useCallback(
    (id: string | null) => {
      setSelectedPropertyState({ orgId: organizationId, id });
    },
    [organizationId],
  );

  // Status & overview state
  const [status, setStatus] = useState<SearchConsoleStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<ParsedGscError | null>(null);

  // Controls
  const [datePreset, setDatePreset] = useState<SearchConsoleDatePreset>('28d');
  const [customFrom, setCustomFrom] = useState<string>(() => daysAgoIso(30));
  const [customTo, setCustomTo] = useState<string>(() => daysAgoIso(2));
  const [searchType, setSearchType] = useState<SearchConsoleSearchType>('web');
  const [includeFreshData, setIncludeFreshData] = useState<boolean>(false);

  // Global report filters
  const [queryFilter, setQueryFilter] = useState('');
  const [pageFilter, setPageFilter] = useState('');
  const [deviceFilter, setDeviceFilter] = useState<
    '' | 'DESKTOP' | 'MOBILE' | 'TABLET'
  >('');

  // Overview + chart metric toggles
  const [loadedOverview, setOverview] = useState<SearchConsoleOverviewResponse | null>(
    null,
  );
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<ParsedGscError | null>(
    null,
  );
  const [activeMetrics, setActiveMetrics] = useState<ChartMetricKey[]>([
    'clicks',
    'impressions',
  ]);

  // Dimension Breakdown table state
  const [activeDimension, setActiveDimension] =
    useState<SearchConsoleDimension>('query');
  const [tableSearch, setTableSearch] = useState('');
  const [sortBy, setSortBy] = useState<SearchConsoleSortField>('clicks');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [tablePage, setTablePage] = useState(1);
  const [tableLimit, setTableLimit] = useState(25);
  const [loadedBreakdown, setBreakdown] =
    useState<SearchConsoleDimensionResponse | null>(null);
  const [breakdownLoading, setBreakdownLoading] = useState(false);
  const [breakdownError, setBreakdownError] = useState<ParsedGscError | null>(
    null,
  );

  // Property Mapping Modal
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [modalConnectionId, setModalConnectionId] = useState<string>('');
  const [discoveredSites, setDiscoveredSites] = useState<
    SearchConsoleDiscoveredSite[]
  >([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState<ParsedGscError | null>(
    null,
  );
  const [locationDraftBySiteUrl, setLocationDraftBySiteUrl] = useState<
    Record<string, string>
  >({});
  const [defaultDraftBySiteUrl, setDefaultDraftBySiteUrl] = useState<
    Record<string, boolean>
  >({});
  const [mappingBusyKey, setMappingBusyKey] = useState<string | null>(null);
  const [authRedirecting, setAuthRedirecting] = useState(false);

  const actionLockRef = useRef(false);

  // Surface OAuth callback result once
  useEffect(() => {
    const outcome = searchParams.get('gsc') ?? searchParams.get('google');
    const failed = searchParams.has('google_error') || outcome === 'error';
    const returned = searchParams.get('google_connected') === '1' || outcome === 'connected';
    if (!failed && !returned) return;
    if (failed) {
      toast.error('Google authorization failed', 'Check your Google permissions and try again.');
    } else {
      // The status endpoint determines actual grants, never URL parameters.
      toast.info('Checking Google connection', 'Verifying access to your properties.');
    }
    const next = new URLSearchParams(searchParams);
    for (const key of ['google', 'gsc', 'message', 'google_error', 'google_connected', 'connectionId']) {
      next.delete(key);
    }
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, toast]);

  const activeProperty: SearchConsolePropertySummary | null = useMemo(() => {
    const list = status?.properties ?? [];
    if (list.length === 0) return null;
    if (selectedPropertyMappingId) {
      const explicit = list.find((p) => p.id === selectedPropertyMappingId);
      if (explicit) return explicit;
    }
    if (mode === 'platform' && activeLocationId) {
      const locMatch = list.find((p) => p.locationId === activeLocationId);
      if (locMatch) return locMatch;
    }
    return list.find((p) => p.isDefault) ?? list[0];
  }, [
    status?.properties,
    selectedPropertyMappingId,
    mode,
    activeLocationId,
  ]);

  const overview = loadedOverview?.property.id === activeProperty?.id ? loadedOverview : null;
  const overviewRequest = useRef(0);
  const breakdown = loadedBreakdown?.property.id === activeProperty?.id ? loadedBreakdown : null;
  const breakdownRequest = useRef(0);

  const loadStatus = useCallback(async () => {
    if (!organizationId || !canView) return;
    setStatusLoading(true);
    setStatusError(null);
    try {
      const next = await searchConsoleApi.getStatus(mode, organizationId);
      setStatus(next);
      if (next.connections.length > 0) {
        setModalConnectionId((prev) =>
          prev && next.connections.some((c) => c.id === prev)
            ? prev
            : (next.connections.find((c) => c.hasSearchConsoleScope)?.id ??
              next.connections[0].id),
        );
      }
    } catch (err) {
      setStatusError(parseError(err));
    } finally {
      setStatusLoading(false);
    }
  }, [mode, organizationId, canView]);

  useEffect(() => {
    if (!organizationId || !canView) return;
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      setOverview(null);
      setBreakdown(null);
      setDiscoveredSites([]);
      setDiscoverError(null);
      await loadStatus();
    })();
    return () => {
      active = false;
    };
  }, [organizationId, canView, loadStatus]);

  const customRangeInvalid = useMemo(() => {
    if (datePreset !== 'custom') return false;
    if (!customFrom || !customTo) return true;
    return customFrom > customTo;
  }, [datePreset, customFrom, customTo]);

  const loadOverview = useCallback(
    async (forceRefresh = false) => {
      if (
        !organizationId ||
        !canView ||
        !activeProperty ||
        customRangeInvalid
      ) {
        return;
      }
      const request = ++overviewRequest.current;
      setOverviewLoading(true);
      setOverviewError(null);
      try {
        const res = await searchConsoleApi.getOverview(mode, organizationId, {
          propertyMappingId: activeProperty.id,
          days: datePreset,
          ...(datePreset === 'custom'
            ? { from: customFrom, to: customTo }
            : {}),
          searchType,
          includeFreshData,
          ...(queryFilter.trim() ? { queryFilter: queryFilter.trim() } : {}),
          ...(pageFilter.trim() ? { pageFilter: pageFilter.trim() } : {}),
          ...(deviceFilter ? { deviceFilter } : {}),
          ...(forceRefresh ? { refresh: true } : {}),
        });
        if (request === overviewRequest.current) setOverview(res);
      } catch (err) {
        if (request !== overviewRequest.current) return;
        const failure = parseError(err);
        if (failure.statusCode === 401 || failure.statusCode === 403) setOverview(null);
        setOverviewError(failure);
      } finally {
        if (request === overviewRequest.current) setOverviewLoading(false);
      }
    },
    [
      organizationId,
      canView,
      activeProperty,
      customRangeInvalid,
      mode,
      datePreset,
      customFrom,
      customTo,
      searchType,
      includeFreshData,
      queryFilter,
      pageFilter,
      deviceFilter,
    ],
  );

  const loadBreakdown = useCallback(
    async (forceRefresh = false) => {
      if (
        !organizationId ||
        !canView ||
        !activeProperty ||
        customRangeInvalid
      ) {
        return;
      }
      const request = ++breakdownRequest.current;
      setBreakdownLoading(true);
      setBreakdownError(null);
      try {
        const res = await searchConsoleApi.getDimensionBreakdown(
          mode,
          organizationId,
          {
            propertyMappingId: activeProperty.id,
            dimension: activeDimension,
            days: datePreset,
            ...(datePreset === 'custom'
              ? { from: customFrom, to: customTo }
              : {}),
            searchType,
            includeFreshData,
            ...(queryFilter.trim() ? { queryFilter: queryFilter.trim() } : {}),
            ...(pageFilter.trim() ? { pageFilter: pageFilter.trim() } : {}),
            ...(deviceFilter ? { deviceFilter } : {}),
            ...(tableSearch.trim() ? { search: tableSearch.trim() } : {}),
            sortBy,
            sortDir,
            page: tablePage,
            limit: tableLimit,
            ...(forceRefresh ? { refresh: true } : {}),
          },
        );
        if (request === breakdownRequest.current) setBreakdown(res);
      } catch (err) {
        if (request !== breakdownRequest.current) return;
        const failure = parseError(err);
        if (failure.statusCode === 401 || failure.statusCode === 403) setBreakdown(null);
        setBreakdownError(failure);
      } finally {
        if (request === breakdownRequest.current) setBreakdownLoading(false);
      }
    },
    [
      organizationId,
      canView,
      activeProperty,
      customRangeInvalid,
      mode,
      activeDimension,
      datePreset,
      customFrom,
      customTo,
      searchType,
      includeFreshData,
      queryFilter,
      pageFilter,
      deviceFilter,
      tableSearch,
      sortBy,
      sortDir,
      tablePage,
      tableLimit,
    ],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      await loadOverview(false);
    })();
    return () => {
      active = false;
    };
  }, [loadOverview]);

  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      await loadBreakdown(false);
    })();
    return () => {
      active = false;
    };
  }, [loadBreakdown]);

  const handleAuthorizeSearchConsole = async (connectionId?: string) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setAuthRedirecting(true);
    try {
      const { authorizationUrl } = await searchConsoleApi.getAuthorizationUrl(
        mode,
        organizationId,
        {
          ...(connectionId ? { connectionId } : {}),
          returnPath: '/search-console',
        },
      );
      window.location.assign(authorizationUrl);
    } catch (err) {
      toast.error(
        'Unable to start Search Console OAuth',
        parseError(err).message,
      );
      setAuthRedirecting(false);
      actionLockRef.current = false;
    }
  };

  const handleDiscover = async (connId?: string) => {
    const targetConnId = connId || modalConnectionId;
    if (!organizationId || !targetConnId || actionLockRef.current) return;
    actionLockRef.current = true;
    setDiscoverLoading(true);
    setDiscoverError(null);
    try {
      const sites = await searchConsoleApi.discoverSites(
        mode,
        organizationId,
        targetConnId,
      );
      setDiscoveredSites(sites);
      const nextLocs: Record<string, string> = {};
      for (const s of sites) {
        if (s.mappedLocationId) nextLocs[s.siteUrl] = s.mappedLocationId;
      }
      setLocationDraftBySiteUrl((prev) => ({ ...nextLocs, ...prev }));
    } catch (err) {
      setDiscoverError(parseError(err));
    } finally {
      setDiscoverLoading(false);
      actionLockRef.current = false;
    }
  };

  const refreshDiscoveredAfterMutation = async (connId: string) => {
    if (!organizationId || !connId) return;
    try {
      const sites = await searchConsoleApi.discoverSites(
        mode,
        organizationId,
        connId,
      );
      setDiscoveredSites(sites);
    } catch {
      // Ignore secondary refresh error
    }
  };

  const handleMapSite = async (site: SearchConsoleDiscoveredSite) => {
    if (!organizationId || !modalConnectionId || actionLockRef.current) return;
    actionLockRef.current = true;
    setMappingBusyKey(site.siteUrl);
    try {
      const chosenLocation = locationDraftBySiteUrl[site.siteUrl] || null;
      const isDefault =
        defaultDraftBySiteUrl[site.siteUrl] ??
        (status?.mappedPropertiesCount ?? 0) === 0;
      const mapped = await searchConsoleApi.mapProperty(mode, organizationId, {
        connectionId: modalConnectionId,
        siteUrl: site.siteUrl,
        displayName: site.displayName,
        locationId: chosenLocation,
        isDefault,
      });
      toast.success(
        'Search Console Property Mapped',
        `${mapped.displayName} linked successfully.`,
      );
      await loadStatus();
      setSelectedPropertyMappingId(mapped.id);
      await refreshDiscoveredAfterMutation(modalConnectionId);
    } catch (err) {
      toast.error('Failed to map Search Console site', parseError(err).message);
    } finally {
      setMappingBusyKey(null);
      actionLockRef.current = false;
    }
  };

  const handleSetDefaultMapping = async (mappingId: string) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setMappingBusyKey(mappingId);
    try {
      await searchConsoleApi.updatePropertyMapping(
        mode,
        organizationId,
        mappingId,
        { isDefault: true, isActive: true },
      );
      toast.success('Default Search Console Property Updated');
      await loadStatus();
      setSelectedPropertyMappingId(mappingId);
    } catch (err) {
      toast.error('Could not set default property', parseError(err).message);
    } finally {
      setMappingBusyKey(null);
      actionLockRef.current = false;
    }
  };

  const handleDeleteMapping = async (mapping: SearchConsolePropertySummary) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setMappingBusyKey(mapping.id);
    try {
      await searchConsoleApi.deletePropertyMapping(
        mode,
        organizationId,
        mapping.id,
      );
      toast.success('Search Console Property Disconnected', mapping.displayName);
      if (selectedPropertyMappingId === mapping.id) {
        setSelectedPropertyMappingId(null);
      }
      await loadStatus();
      if (modalConnectionId) {
        await refreshDiscoveredAfterMutation(modalConnectionId);
      }
    } catch (err) {
      toast.error('Failed to disconnect property', parseError(err).message);
    } finally {
      setMappingBusyKey(null);
      actionLockRef.current = false;
    }
  };

  const handleRefreshAll = async () => {
    await Promise.all([loadStatus(), loadOverview(true), loadBreakdown(true)]);
  };

  const toggleMetric = (key: ChartMetricKey) => {
    setActiveMetrics((prev) => {
      if (prev.includes(key)) {
        return prev.length > 1 ? prev.filter((k) => k !== key) : prev;
      }
      return [...prev, key];
    });
  };

  const handleSort = (field: SearchConsoleSortField) => {
    setTablePage(1);
    if (sortBy === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(field);
      setSortDir(field === 'position' || field === 'key' ? 'asc' : 'desc');
    }
  };

  const scopedOverview =
    overview && activeProperty && overview.property.id === activeProperty.id
      ? overview
      : null;
  const scopedBreakdown =
    breakdown && activeProperty && breakdown.property.id === activeProperty.id
      ? breakdown
      : null;

  const chartData = useMemo(() => {
    return (scopedOverview?.dailySeries ?? []).map((row) => ({
      dateLabel: formatDateLabel(row.date),
      rawDate: row.date,
      clicks: row.clicks,
      impressions: row.impressions,
      ctrPercent: Number((row.ctr * 100).toFixed(2)),
      position: row.position,
    }));
  }, [scopedOverview?.dailySeries]);

  const showLeftAxis = activeMetrics.includes('clicks');
  const showRightAxis = activeMetrics.some((k) => k !== 'clicks');

  if (mode === 'platform' && !organizationId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Search Console"
        icon={SearchCheck}
        eyebrow="Analytics · Search"
          description="Google Search Console clicks, impressions, CTR, rankings, and organic performance."
        />
        <EmptyState
          icon={Search}
          title="Select a Business Workspace"
          description="Choose a client business from the workspace selector in the top bar to view or map Google Search Console properties."
        />
      </div>
    );
  }

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Search Console"
        icon={SearchCheck}
        eyebrow="Analytics · Search"
          description="Google Search Console clicks, impressions, CTR, and rankings."
        />
        <EmptyState
          icon={ShieldAlert}
          title="Search Console Access Required"
          description="You do not hold the search_console.view permission for this workspace. Ask an administrator to grant Search Console access."
        />
      </div>
    );
  }

  if (statusLoading && !status) {
    return <PageSkeleton label="Loading Google Search Console workspace..." />;
  }

  const connections = status?.connections ?? [];
  const properties = status?.properties ?? [];
  const primaryConn =
    connections.find((c) => c.id === activeProperty?.googleConnectionId) ??
    connections.find((c) => c.hasSearchConsoleScope) ??
    connections[0] ??
    null;

  const needsReauth =
    primaryConn &&
    (primaryConn.status === 'REAUTH_REQUIRED' ||
      primaryConn.status === 'REVOKED' ||
      primaryConn.status === 'ERROR' ||
      overviewError?.code === 'REAUTH_REQUIRED' ||
      breakdownError?.code === 'REAUTH_REQUIRED');

  const needsScope =
    Boolean(status?.hasActiveConnection) &&
    (!status?.hasSearchConsoleScope ||
      overviewError?.code === 'GSC_SCOPE_MISSING' ||
      breakdownError?.code === 'GSC_SCOPE_MISSING' ||
      (activeProperty !== null && !activeProperty.hasSearchConsoleScope));

  const statusBadgeText = !status?.hasActiveConnection
    ? 'Google Not Connected'
    : needsReauth
      ? 'Reconnect Required'
      : needsScope
        ? 'GSC Scope Missing'
        : properties.length === 0
          ? 'No Site Property Mapped'
          : `Connected · ${activeProperty?.displayName ?? 'Search Console'}`;

  const statusBadgeTone: 'success' | 'warning' | 'danger' | 'neutral' =
    !status?.hasActiveConnection
      ? 'neutral'
      : needsReauth
        ? 'danger'
        : needsScope || properties.length === 0
          ? 'warning'
          : 'success';

  const errorToShow = overviewError ?? breakdownError ?? statusError;
  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Search Console"
        icon={SearchCheck}
        eyebrow="Analytics · Search"
        description={
          mode === 'platform' && activeBusiness
            ? `Google Search Console organic search performance for ${activeBusiness.name}`
            : 'Monitor Search clicks, impressions, CTR, rankings, queries, pages, and device breakdowns.'
        }
        badge={
          <Badge tone={statusBadgeTone} dot>
            {statusBadgeText}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManage &&
              status?.oauthConfigured &&
              (!status?.hasActiveConnection || needsReauth || needsScope) && (
                <Button
                  size="sm"
                  variant="primary"
                  isLoading={authRedirecting}
                  onClick={() =>
                    void handleAuthorizeSearchConsole(primaryConn?.id)
                  }
                >
                  <Link2 className="h-3.5 w-3.5" />
                  {needsReauth
                    ? 'Reconnect Google Account'
                    : needsScope
                      ? 'Authorize Search Console'
                      : 'Connect Search Console'}
                </Button>
              )}

            {canManage && status?.hasActiveConnection && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setMapModalOpen(true);
                  if (modalConnectionId) {
                    void handleDiscover(modalConnectionId);
                  }
                }}
              >
                <Settings2 className="h-3.5 w-3.5" />
                Manage GSC Properties
              </Button>
            )}

            <Button
              size="sm"
              variant="secondary"
              isLoading={statusLoading || overviewLoading}
              onClick={() => void handleRefreshAll()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        }
      />

      {status && !status.oauthConfigured && (
        <Alert tone="warning" title="Google OAuth Not Configured">
          Configure Google OAuth client credentials on the server before connecting Google Search Console properties.
        </Alert>
      )}

      {status && status.hasActiveConnection && (needsReauth || needsScope) && (
        <Alert
          tone={needsReauth ? 'error' : 'warning'}
          title={
            needsReauth
              ? 'Google Token Needs Reauthorization'
              : 'Incremental Search Console Scope Needed'
          }
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>
              {needsReauth
                ? 'Your existing Google connection expired or was revoked. Reconnect to restore GBP, GA4, and Search Console reporting.'
                : 'Your existing Google Business Profile and GA4 connections are preserved, but Search Console read permission (webmasters.readonly) has not been granted yet.'}
            </span>
            {canManage && (
              <Button
                size="xs"
                variant="primary"
                isLoading={authRedirecting}
                onClick={() =>
                  void handleAuthorizeSearchConsole(primaryConn?.id)
                }
              >
                {needsReauth ? 'Reconnect Now' : 'Grant GSC Access'}
              </Button>
            )}
          </div>
        </Alert>
      )}

      {errorToShow &&
        errorToShow.code !== 'GSC_SCOPE_MISSING' &&
        errorToShow.code !== 'REAUTH_REQUIRED' && (
          <Alert
            tone="error"
            title={
              errorToShow.code === 'GSC_API_DISABLED'
                ? 'Google Search Console API Disabled in GCP'
                : errorToShow.code === 'GSC_SITE_PERMISSION_DENIED'
                  ? 'Missing Search Console Site Permission'
                  : errorToShow.code === 'GSC_QUOTA_EXCEEDED'
                    ? 'Search Console API Rate Limit Reached'
                    : 'Unable to Load Search Console Data'
            }
          >
            {errorToShow.message}
          </Alert>
        )}

      {/* Unconnected / Unmapped Empty States */}
      {status && !status.hasActiveConnection && properties.length === 0 ? (
        <EmptyState
          icon={Globe}
          title="No Google Account Connected"
          description="Connect a Google account verified in Google Search Console to map Domain or URL-prefix sites and analyze organic search rankings and queries."
          action={
            canManage && status.oauthConfigured ? (
              <Button
                variant="primary"
                isLoading={authRedirecting}
                onClick={() => void handleAuthorizeSearchConsole()}
              >
                <Plus className="h-4 w-4" />
                Connect Google Search Console
              </Button>
            ) : undefined
          }
        />
      ) : status && properties.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No Search Console Property Mapped Yet"
          description="Discover verified Domain (sc-domain:) or URL-prefix Search Console sites from your Google account and map one to this workspace or a GBP location."
          action={
            canManage ? (
              <Button
                variant="primary"
                onClick={() => {
                  if (needsScope) {
                    void handleAuthorizeSearchConsole(primaryConn?.id);
                  } else {
                    setMapModalOpen(true);
                    if (modalConnectionId) {
                      void handleDiscover(modalConnectionId);
                    }
                  }
                }}
              >
                <Plus className="h-4 w-4" />
                {needsScope
                  ? 'Authorize & Discover Sites'
                  : 'Discover & Map Site'}
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {/* Property Selector, Search Type, Date Range & Filters */}
      {properties.length > 0 && (
        <Card>
          <CardContent className="space-y-4 py-4">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[240px] max-w-sm">
                  <label
                    htmlFor="gsc-property-selector"
                    className="mb-1 block text-[11px] font-medium text-muted"
                  >
                    Search Console Property
                  </label>
                  <select
                    id="gsc-property-selector"
                    value={activeProperty?.id ?? ''}
                    onChange={(e) => {
                      setTablePage(1);
                      setSelectedPropertyMappingId(e.target.value);
                    }}
                    className="min-h-9 w-full rounded-[8px] border border-border-input bg-surface px-3 py-1.5 text-[13px] font-medium text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    {properties.map((prop) => (
                      <option key={prop.id} value={prop.id}>
                        {prop.displayName} (
                        {prop.propertyType === 'DOMAIN' ? 'Domain' : 'URL-prefix'})
                        {prop.locationName
                          ? ` — ${prop.locationName}`
                          : ' — Business-wide'}
                        {prop.isDefault ? ' ★' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="gsc-search-type"
                    className="mb-1 block text-[11px] font-medium text-muted"
                  >
                    Search Type
                  </label>
                  <select
                    id="gsc-search-type"
                    value={searchType}
                    onChange={(e) => {
                      setTablePage(1);
                      setSearchType(e.target.value as SearchConsoleSearchType);
                    }}
                    className="min-h-9 rounded-[8px] border border-border-input bg-surface px-3 py-1.5 text-[13px] font-medium text-ink focus:border-primary focus:outline-none"
                  >
                    {SEARCH_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {activeProperty && (
                  <div className="flex flex-wrap items-center gap-1.5 pb-1">
                    <Badge tone="neutral">
                      {activeProperty.propertyType === 'DOMAIN'
                        ? 'Domain Property'
                        : 'URL-Prefix'}
                    </Badge>
                    <Badge tone="info">
                      {permissionBadgeLabel(activeProperty.permissionLevel)}
                    </Badge>
                    {scopedOverview?.metadata?.cached && (
                      <Badge tone="neutral">Cached</Badge>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <span className="mb-1 block text-[11px] font-medium text-muted">
                    Date Range
                  </span>
                  <div className="inline-flex rounded-[8px] border border-border bg-surface-subtle p-0.5">
                    {DATE_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setTablePage(1);
                          setDatePreset(preset.id);
                        }}
                        className={cn(
                          'rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                          datePreset === preset.id
                            ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                            : 'text-muted hover:text-ink',
                        )}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {datePreset === 'custom' && (
                  <div className="flex flex-wrap items-end gap-2">
                    <div>
                      <label
                        htmlFor="gsc-from-date"
                        className="mb-1 block text-[11px] font-medium text-muted"
                      >
                        From
                      </label>
                      <input
                        id="gsc-from-date"
                        type="date"
                        value={customFrom}
                        max={customTo || todayIso}
                        onChange={(e) => {
                          setTablePage(1);
                          setCustomFrom(e.target.value);
                        }}
                        className="min-h-8 rounded-[7px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="gsc-to-date"
                        className="mb-1 block text-[11px] font-medium text-muted"
                      >
                        To
                      </label>
                      <input
                        id="gsc-to-date"
                        type="date"
                        value={customTo}
                        min={customFrom}
                        max={todayIso}
                        onChange={(e) => {
                          setTablePage(1);
                          setCustomTo(e.target.value);
                        }}
                        className="min-h-8 rounded-[7px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
                      />
                    </div>
                  </div>
                )}

                <label className="inline-flex min-h-9 items-center gap-2 rounded-[8px] border border-border bg-surface-subtle px-3 py-1.5 text-xs font-medium text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeFreshData}
                    onChange={(e) => {
                      setTablePage(1);
                      setIncludeFreshData(e.target.checked);
                    }}
                  />
                  Include fresh data
                </label>
              </div>
            </div>

            {/* Dimension Pre-filters & Freshness Notice */}
            <div className="flex flex-col gap-2.5 border-t border-border-subtle pt-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
                  <Filter className="h-3 w-3" />
                  Filters:
                </span>
                <input
                  id="gsc-query-filter"
                  type="text"
                  value={queryFilter}
                  onChange={(e) => {
                    setTablePage(1);
                    setQueryFilter(e.target.value);
                  }}
                  placeholder="Query contains..."
                  aria-label="Filter by search query substring"
                  className="min-h-8 w-40 rounded-[7px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink placeholder:text-muted-light"
                />
                <input
                  id="gsc-page-filter"
                  type="text"
                  value={pageFilter}
                  onChange={(e) => {
                    setTablePage(1);
                    setPageFilter(e.target.value);
                  }}
                  placeholder="Page URL contains..."
                  aria-label="Filter by page URL substring"
                  className="min-h-8 w-44 rounded-[7px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink placeholder:text-muted-light"
                />
                <select
                  aria-label="Filter by device category"
                  value={deviceFilter}
                  onChange={(e) => {
                    setTablePage(1);
                    setDeviceFilter(
                      e.target.value as '' | 'DESKTOP' | 'MOBILE' | 'TABLET',
                    );
                  }}
                  className="min-h-8 rounded-[7px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
                >
                  <option value="">All Devices</option>
                  <option value="MOBILE">Mobile</option>
                  <option value="DESKTOP">Desktop</option>
                  <option value="TABLET">Tablet</option>
                </select>
                {(queryFilter || pageFilter || deviceFilter) && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setQueryFilter('');
                      setPageFilter('');
                      setDeviceFilter('');
                      setTablePage(1);
                    }}
                  >
                    Reset Filters
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-muted">
                <Clock className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
                <span>
                  {scopedOverview?.metadata.freshnessNote ??
                    'Finalized Search Console metrics reflect ~48h Google indexing latency.'}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {datePreset === 'custom' && customRangeInvalid && (
        <Alert tone="warning" title="Invalid Custom Date Range">
          Select valid From and To dates where start date is on or before end date.
        </Alert>
      )}

      {/* KPIs, Interactive Chart, and Dimension Tabs */}
      {activeProperty && (
        <>
          {overviewLoading && !scopedOverview ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {Array.from({ length: 4 }, (_, idx) => (
                  <SkeletonCard key={idx} />
                ))}
              </div>
              <SkeletonTable rows={5} />
            </div>
          ) : scopedOverview ? (
            <div className="space-y-6">
              {/* 4 Core KPI Cards with Previous Period Comparisons */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <GscKpiCard
                  label="Total Clicks"
                  value={formatNumber(scopedOverview.kpis.clicks)}
                  delta={scopedOverview.comparisons.clicks}
                  hasPrevious={scopedOverview.previousKpis.hasData}
                  previousFormatted={formatNumber(
                    scopedOverview.previousKpis.clicks,
                  )}
                  icon={MousePointerClick}
                />
                <GscKpiCard
                  label="Total Impressions"
                  value={formatNumber(scopedOverview.kpis.impressions)}
                  delta={scopedOverview.comparisons.impressions}
                  hasPrevious={scopedOverview.previousKpis.hasData}
                  previousFormatted={formatNumber(
                    scopedOverview.previousKpis.impressions,
                  )}
                  icon={Eye}
                />
                <GscKpiCard
                  label="Average CTR"
                  value={formatCtrPercent(scopedOverview.kpis.ctr)}
                  delta={scopedOverview.comparisons.ctr}
                  hasPrevious={scopedOverview.previousKpis.hasData}
                  previousFormatted={formatCtrPercent(
                    scopedOverview.previousKpis.ctr,
                  )}
                  icon={Percent}
                />
                <GscKpiCard
                  label="Average Position"
                  value={formatPosition(scopedOverview.kpis.position)}
                  delta={scopedOverview.comparisons.position}
                  hasPrevious={
                    scopedOverview.previousKpis.hasData &&
                    scopedOverview.previousKpis.position !== null
                  }
                  previousFormatted={formatPosition(
                    scopedOverview.previousKpis.position,
                  )}
                  isPosition
                  icon={Award}
                />
              </div>

              {/* Interactive Daily Performance Chart with Metric Selection */}
              <Card>
                <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle>Daily Search Performance Trend</CardTitle>
                    <CardDescription>
                      {scopedOverview.dateRange.startDate} to{' '}
                      {scopedOverview.dateRange.endDate} (vs prior{' '}
                      {scopedOverview.dateRange.previousStartDate} →{' '}
                      {scopedOverview.dateRange.previousEndDate})
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {CHART_METRICS.map((m) => {
                      const enabled = activeMetrics.includes(m.key);
                      return (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => toggleMetric(m.key)}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-[7px] border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                            enabled
                              ? 'border-border-input bg-surface text-ink shadow-[var(--shadow-xs)]'
                              : 'border-border bg-surface-subtle text-muted hover:text-ink',
                          )}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{
                              backgroundColor: enabled
                                ? m.color
                                : 'currentColor',
                              opacity: enabled ? 1 : 0.4,
                            }}
                          />
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </CardHeader>
                <CardContent>
                  {chartData.length === 0 ? (
                    <div className="flex h-64 items-center justify-center rounded-[8px] border border-dashed border-border bg-surface-subtle text-xs text-muted">
                      No daily Search Console records returned for this selection.
                    </div>
                  ) : (
                    <div className="h-[290px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart
                          data={chartData}
                          margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                        >
                          <CartesianGrid
                            stroke={palette.grid}
                            strokeDasharray="3 3"
                            vertical={false}
                          />
                          <XAxis
                            dataKey="dateLabel"
                            tick={{ fontSize: 11, fill: palette.tick }}
                            axisLine={{ stroke: palette.axis }}
                            tickLine={false}
                          />
                          {showLeftAxis && (
                            <YAxis
                              yAxisId="left"
                              tick={{ fontSize: 11, fill: palette.tick }}
                              axisLine={false}
                              tickLine={false}
                              width={48}
                            />
                          )}
                          {showRightAxis && (
                            <YAxis
                              yAxisId="right"
                              orientation="right"
                              tick={{ fontSize: 11, fill: palette.tick }}
                              axisLine={false}
                              tickLine={false}
                              width={54}
                            />
                          )}
                          <Tooltip
                            contentStyle={{
                              backgroundColor: palette.tooltipBg,
                              borderColor: palette.tooltipBorder,
                              borderRadius: '8px',
                              color: palette.tooltipText,
                              fontSize: '12px',
                            }}
                          />
                          {activeMetrics.includes('clicks') && (
                            <Line
                              yAxisId="left"
                              type="monotone"
                              dataKey="clicks"
                              name="Clicks"
                              stroke="var(--chart-brand)"
                              strokeWidth={2.2}
                              dot={false}
                              activeDot={{ r: 4 }}
                            />
                          )}
                          {activeMetrics.includes('impressions') && (
                            <Line
                              yAxisId="right"
                              type="monotone"
                              dataKey="impressions"
                              name="Impressions"
                              stroke="var(--chart-green)"
                              strokeWidth={2}
                              dot={false}
                              activeDot={{ r: 4 }}
                            />
                          )}
                          {activeMetrics.includes('ctrPercent') && (
                            <Line
                              yAxisId="right"
                              type="monotone"
                              dataKey="ctrPercent"
                              name="Avg. CTR (%)"
                              stroke="var(--chart-amber)"
                              strokeWidth={2}
                              dot={false}
                            />
                          )}
                          {activeMetrics.includes('position') && (
                            <Line
                              yAxisId="right"
                              type="monotone"
                              dataKey="position"
                              name="Avg. Position"
                              stroke="var(--chart-pink)"
                              strokeWidth={2}
                              dot={false}
                              connectNulls
                            />
                          )}
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Tabbed Performance Tables: Queries, Pages, Countries, Devices, Dates */}
              <Card>
                <CardHeader className="space-y-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <CardTitle>Search Performance Breakdown</CardTitle>
                      <CardDescription>
                        Explore clicks, impressions, CTR, and rankings across search dimensions
                      </CardDescription>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative w-full sm:w-64">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                        <input
                          id="gsc-table-search"
                          type="search"
                          value={tableSearch}
                          onChange={(e) => {
                            setTablePage(1);
                            setTableSearch(e.target.value);
                          }}
                          placeholder={`Filter ${activeDimension} rows...`}
                          aria-label="Filter breakdown table rows"
                          className="min-h-8 w-full rounded-[8px] border border-border-input bg-surface pl-8 pr-3 py-1 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:outline-none"
                        />
                      </div>

                      <select
                        aria-label="Rows per page"
                        value={tableLimit}
                        onChange={(e) => {
                          setTablePage(1);
                          setTableLimit(Number(e.target.value));
                        }}
                        className="min-h-8 rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
                      >
                        <option value={10}>10 / page</option>
                        <option value={25}>25 / page</option>
                        <option value={50}>50 / page</option>
                      </select>
                    </div>
                  </div>

                  <Tabs
                    items={DIMENSION_TABS}
                    value={activeDimension}
                    onChange={(nextDim) => {
                      setActiveDimension(nextDim);
                      setTablePage(1);
                      setSortBy(nextDim === 'date' ? 'key' : 'clicks');
                      setSortDir('desc');
                    }}
                  />
                </CardHeader>

                <CardContent className="p-0">
                  {breakdownLoading && !scopedBreakdown ? (
                    <div className="p-4">
                      <SkeletonTable rows={5} />
                    </div>
                  ) : scopedBreakdown && !scopedBreakdown.supported ? (
                    <div className="p-5">
                      <Alert
                        tone="info"
                        title="Dimension Unsupported for Selected Search Type"
                      >
                        {scopedBreakdown.unsupportedReason}
                      </Alert>
                    </div>
                  ) : scopedBreakdown ? (
                    <>
                      {scopedBreakdown.totals.apiTruncated && (
                        <div className="px-5 pt-4">
                          <Alert tone="info" title="API Row Window Notice">
                            Showing top 5,000 rows returned by Google Search Console for this query. Narrow filters or date ranges to inspect additional long-tail entries.
                          </Alert>
                        </div>
                      )}

                      {scopedBreakdown.rows.length === 0 ? (
                        <p className="px-5 py-10 text-center text-xs text-muted">
                          {tableSearch.trim()
                            ? `No ${activeDimension} rows match "${tableSearch.trim()}".`
                            : `No Search Console data found for ${activeDimension} in this range.`}
                        </p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-border-subtle bg-surface-subtle text-muted">
                                <SortableTh
                                  label={dimensionColumnLabel(activeDimension)}
                                  field="key"
                                  sortBy={sortBy}
                                  sortDir={sortDir}
                                  onSort={handleSort}
                                  align="left"
                                />
                                <SortableTh
                                  label="Clicks"
                                  field="clicks"
                                  sortBy={sortBy}
                                  sortDir={sortDir}
                                  onSort={handleSort}
                                  align="right"
                                />
                                <SortableTh
                                  label="Impressions"
                                  field="impressions"
                                  sortBy={sortBy}
                                  sortDir={sortDir}
                                  onSort={handleSort}
                                  align="right"
                                />
                                <SortableTh
                                  label="CTR"
                                  field="ctr"
                                  sortBy={sortBy}
                                  sortDir={sortDir}
                                  onSort={handleSort}
                                  align="right"
                                />
                                <SortableTh
                                  label="Avg. Position"
                                  field="position"
                                  sortBy={sortBy}
                                  sortDir={sortDir}
                                  onSort={handleSort}
                                  align="right"
                                />
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border-subtle">
                              {scopedBreakdown.rows.map((row) => (
                                <tr
                                  key={row.key}
                                  className="hover:bg-surface-subtle/60"
                                >
                                  <td
                                    className="max-w-[340px] truncate px-4 py-2.5 font-medium text-ink"
                                    title={row.key}
                                  >
                                    {activeDimension === 'country'
                                      ? row.key.toUpperCase()
                                      : row.key}
                                  </td>
                                  <td className="px-4 py-2.5 text-right tabular-nums text-ink">
                                    {formatNumber(row.clicks)}
                                    <span className="ml-1.5 text-[10px] text-muted">
                                      ({row.clickSharePercent}%)
                                    </span>
                                  </td>
                                  <td className="px-4 py-2.5 text-right tabular-nums text-ink">
                                    {formatNumber(row.impressions)}
                                  </td>
                                  <td className="px-4 py-2.5 text-right tabular-nums text-ink">
                                    {formatCtrPercent(row.ctr)}
                                  </td>
                                  <td className="px-4 py-2.5 text-right tabular-nums text-ink">
                                    {formatPosition(row.position)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      <Pagination
                        page={scopedBreakdown.pagination.page}
                        totalPages={scopedBreakdown.pagination.totalPages}
                        totalItems={scopedBreakdown.pagination.totalItems}
                        pageSize={scopedBreakdown.pagination.limit}
                        onPageChange={setTablePage}
                      />
                    </>
                  ) : null}
                </CardContent>
              </Card>
            </div>
          ) : null}
        </>
      )}

      {/* Property Discovery & Mapping Modal */}
      <Modal
        open={mapModalOpen}
        onClose={() => setMapModalOpen(false)}
        title="Discover &amp; Map Search Console Properties"
        description="Link verified Domain (sc-domain:) or URL-prefix Search Console sites to this business or a specific GBP location."
        size="xl"
      >
        <div className="space-y-5">
          {connections.length === 0 ? (
            <Alert tone="warning" title="No Active Google Connection">
              Connect a Google account first before discovering Search Console sites.
            </Alert>
          ) : (
            <div className="space-y-3 rounded-[9px] border border-border-subtle bg-surface-subtle p-3.5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Select
                    id="gsc-modal-connection"
                    label="Google Account Connection"
                    value={modalConnectionId}
                    onChange={(e) => {
                      setModalConnectionId(e.target.value);
                      setDiscoveredSites([]);
                      setDiscoverError(null);
                    }}
                  >
                    {connections.map((conn) => (
                      <option key={conn.id} value={conn.id}>
                        {conn.googleEmail || conn.id} — {conn.status}
                        {conn.hasSearchConsoleScope
                          ? ' (GSC Scope Granted)'
                          : ' (Needs GSC Scope)'}
                      </option>
                    ))}
                  </Select>
                </div>

                {connections.find((c) => c.id === modalConnectionId)
                  ?.hasSearchConsoleScope ? (
                  <Button
                    size="md"
                    variant="primary"
                    isLoading={discoverLoading}
                    onClick={() => void handleDiscover(modalConnectionId)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Discover Search Console Sites
                  </Button>
                ) : (
                  <Button
                    size="md"
                    variant="primary"
                    isLoading={authRedirecting}
                    onClick={() =>
                      void handleAuthorizeSearchConsole(modalConnectionId)
                    }
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Authorize GSC Scope
                  </Button>
                )}
              </div>

              {discoverError && (
                <Alert tone="error" title="Site Discovery Failed">
                  {discoverError.message}
                </Alert>
              )}

              {discoveredSites.length > 0 && (
                <div className="space-y-2 pt-2">
                  <p className="text-xs font-semibold text-ink">
                    Accessible Search Console Properties ({discoveredSites.length})
                  </p>
                  <div className="divide-y divide-border-subtle rounded-[8px] border border-border bg-surface">
                    {discoveredSites.map((site) => {
                      const locList = businessLocations ?? [];
                      return (
                        <div
                          key={site.siteUrl}
                          className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-ink">
                                {site.displayName}
                              </span>
                              <Badge tone="neutral">
                                {site.propertyType === 'DOMAIN'
                                  ? 'Domain'
                                  : 'URL-prefix'}
                              </Badge>
                              <Badge tone={site.verified ? 'success' : 'danger'}>
                                {permissionBadgeLabel(site.permissionLevel)}
                              </Badge>
                              {site.alreadyMapped && (
                                <Badge tone="primary">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Mapped
                                </Badge>
                              )}
                            </div>
                            <p className="truncate text-[11px] text-muted">
                              {site.siteUrl}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`Assign location for ${site.displayName}`}
                              value={locationDraftBySiteUrl[site.siteUrl] ?? ''}
                              onChange={(e) =>
                                setLocationDraftBySiteUrl((prev) => ({
                                  ...prev,
                                  [site.siteUrl]: e.target.value,
                                }))
                              }
                              className="min-h-8 rounded-[7px] border border-border-input bg-surface px-2 py-1 text-xs text-ink"
                            >
                              <option value="">
                                Business-wide (All Locations)
                              </option>
                              {locList.map((loc) => (
                                <option key={loc.id} value={loc.id}>
                                  {loc.name}
                                </option>
                              ))}
                            </select>

                            <label className="inline-flex items-center gap-1.5 text-[11px] text-muted cursor-pointer">
                              <input
                                type="checkbox"
                                checked={
                                  defaultDraftBySiteUrl[site.siteUrl] ??
                                  properties.length === 0
                                }
                                onChange={(e) =>
                                  setDefaultDraftBySiteUrl((prev) => ({
                                    ...prev,
                                    [site.siteUrl]: e.target.checked,
                                  }))
                                }
                              />
                              Default
                            </label>

                            <Button
                              size="xs"
                              variant={site.alreadyMapped ? 'secondary' : 'primary'}
                              disabled={!site.verified}
                              isLoading={mappingBusyKey === site.siteUrl}
                              onClick={() => void handleMapSite(site)}
                            >
                              {!site.verified
                                ? 'Unverified'
                                : site.alreadyMapped
                                  ? 'Update Link'
                                  : 'Map Site'}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Existing Mapped Sites */}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-ink">
              Mapped Search Console Properties ({properties.length})
            </h4>
            {properties.length === 0 ? (
              <p className="text-xs text-muted">
                No Search Console properties mapped to this workspace yet.
              </p>
            ) : (
              <div className="divide-y divide-border-subtle rounded-[8px] border border-border bg-surface">
                {properties.map((prop) => (
                  <div
                    key={prop.id}
                    className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-ink">
                          {prop.displayName}
                        </span>
                        <Badge tone="neutral">
                          {prop.propertyType === 'DOMAIN' ? 'Domain' : 'URL-prefix'}
                        </Badge>
                        {prop.isDefault && <Badge tone="primary">Default</Badge>}
                        <Badge
                          tone={
                            prop.connectionStatus === 'ACTIVE' &&
                            prop.hasSearchConsoleScope
                              ? 'success'
                              : 'warning'
                          }
                        >
                          {prop.hasSearchConsoleScope
                            ? prop.connectionStatus
                            : 'Missing GSC Scope'}
                        </Badge>
                      </div>
                      <p className="truncate text-[11px] text-muted">
                        {prop.siteUrl} · Scope: {prop.locationName ?? 'Business-wide'} ·{' '}
                        {prop.connectionEmail ?? prop.googleConnectionId}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!prop.isDefault && (
                        <Button
                          size="xs"
                          variant="secondary"
                          isLoading={mappingBusyKey === prop.id}
                          onClick={() => void handleSetDefaultMapping(prop.id)}
                        >
                          Set Default
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="danger"
                        isLoading={mappingBusyKey === prop.id}
                        onClick={() => void handleDeleteMapping(prop)}
                        aria-label={`Disconnect ${prop.displayName}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}

function GscKpiCard({
  label,
  value,
  delta,
  hasPrevious,
  previousFormatted,
  isPosition = false,
  icon: Icon,
}: {
  label: string;
  value: string;
  delta: SearchConsoleComparisonDelta;
  hasPrevious: boolean;
  previousFormatted: string;
  isPosition?: boolean;
  icon: typeof MousePointerClick;
}) {
  const diff = delta.delta;
  const positive = diff !== null && diff > 0;
  const negative = diff !== null && diff < 0;

  let badgeText = 'No prior data';
  if (hasPrevious && diff !== null) {
    if (isPosition) {
      badgeText = `${positive ? '+' : ''}${diff.toFixed(1)} pos`;
    } else if (delta.deltaPercent !== null) {
      badgeText = `${delta.deltaPercent >= 0 ? '+' : ''}${delta.deltaPercent}%`;
    } else {
      badgeText = `${diff >= 0 ? '+' : ''}${diff.toFixed(2)}`;
    }
  }

  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted">{label}</span>
          <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-primary-tint text-primary-ink">
            <Icon className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="mt-2 flex items-baseline justify-between gap-2">
          <p className="text-xl font-semibold tracking-tight text-ink tabular-nums">
            {value}
          </p>
          <Badge
            tone={
              !hasPrevious || diff === null || diff === 0
                ? 'neutral'
                : positive
                  ? 'success'
                  : negative
                    ? 'danger'
                    : 'neutral'
            }
          >
            {badgeText}
          </Badge>
        </div>
        <p className="mt-1 truncate text-[11px] text-muted">
          {hasPrevious ? `Previous period: ${previousFormatted}` : 'No previous-period data'}
        </p>
      </CardContent>
    </Card>
  );
}

function SortableTh({
  label,
  field,
  sortBy,
  sortDir,
  onSort,
  align,
}: {
  label: string;
  field: SearchConsoleSortField;
  sortBy: SearchConsoleSortField;
  sortDir: 'asc' | 'desc';
  onSort: (field: SearchConsoleSortField) => void;
  align: 'left' | 'right';
}) {
  const active = sortBy === field;
  const Icon = !active
    ? ArrowUpDown
    : sortDir === 'asc'
      ? ArrowUp
      : ArrowDown;

  return (
    <th
      className={cn(
        'px-4 py-2.5 font-medium whitespace-nowrap',
        align === 'right' ? 'text-right' : 'text-left',
      )}
    >
      <button
        type="button"
        onClick={() => onSort(field)}
        className={cn(
          'inline-flex items-center gap-1 font-medium hover:text-ink cursor-pointer',
          active ? 'text-ink' : 'text-muted',
          align === 'right' && 'flex-row-reverse',
        )}
      >
        <span>{label}</span>
        <Icon className="h-3 w-3" />
      </button>
    </th>
  );
}
