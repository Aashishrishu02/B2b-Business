import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  DollarSign,
  Eye,
  Globe,
  Laptop,
  Link2,
  MapPin,
  MonitorSmartphone,
  Percent,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { extractApiError } from '../../api/errors';
import { ga4Api, type Ga4ScopeMode } from '../../api/ga4.api';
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
  Ga4DatePreset,
  Ga4DiscoveredProperty,
  Ga4PropertySummary,
  Ga4RealtimeResponse,
  Ga4ReportResponse,
  Ga4StatusResponse,
} from '../../types/ga4';
import {
  MultiSeriesLineChart,
  SingleSeriesChart,
  type MultiSeriesConfig,
} from '../tenant/AnalyticsCharts';

const DATE_PRESETS: Array<{ id: Ga4DatePreset; label: string }> = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'custom', label: 'Custom' },
];

const TRAFFIC_SERIES: MultiSeriesConfig[] = [
  { key: 'totalUsers', label: 'Total Users', color: 'var(--chart-brand)' },
  { key: 'newUsers', label: 'New Users', color: 'var(--chart-green)' },
  { key: 'sessions', label: 'Sessions', color: 'var(--chart-amber)' },
];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysAgoIso(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - days);
  return dt.toISOString().slice(0, 10);
}

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return new Intl.NumberFormat().format(Math.round(value));
}

function formatPercent(fraction: number | null | undefined): string {
  if (fraction === null || fraction === undefined || Number.isNaN(fraction)) {
    return '—';
  }
  const pct = fraction <= 1 && fraction >= 0 ? fraction * 100 : fraction;
  return `${pct.toFixed(1)}%`;
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) {
    return '—';
  }
  const total = Math.max(0, Math.round(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatCurrency(
  value: number | null | undefined,
  currencyCode?: string | null,
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const code = currencyCode && currencyCode.length === 3 ? currencyCode : 'USD';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${code} ${value.toFixed(2)}`;
  }
}

function formatDateLabel(raw: string): string {
  if (/^\d{8}$/.test(raw)) {
    return `${raw.slice(4, 6)}/${raw.slice(6, 8)}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return `${raw.slice(5, 7)}/${raw.slice(8, 10)}`;
  }
  return raw;
}

function connectionTone(
  status: string,
  hasScope: boolean,
): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'ACTIVE' && hasScope) return 'success';
  if (status === 'ACTIVE' && !hasScope) return 'warning';
  if (status === 'REAUTH_REQUIRED' || status === 'REVOKED' || status === 'ERROR') {
    return 'danger';
  }
  return 'neutral';
}

interface ParsedGa4Error {
  message: string;
  code?: string;
  statusCode: number;
}

function parseError(err: unknown): ParsedGa4Error {
  const parsed = extractApiError(err);
  return {
    message: parsed.message,
    code: parsed.code,
    statusCode: parsed.statusCode,
  };
}

export function WebsiteAnalyticsPage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const { activeOrg } = useAuth();
  const {
    admin,
    activeBusinessId,
    activeBusiness,
    activeLocationId,
  } = usePlatformAuth();

  const mode: Ga4ScopeMode = admin ? 'platform' : 'tenant';
  const organizationId = admin
    ? activeBusinessId
    : (activeOrg?.organization.id ?? null);

  const canView = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.ANALYTICS_GOOGLE)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.ANALYTICS_GOOGLE,
      );

  const canManageConnections = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
      );

  const { data: businessLocations } = useBusinessLocations(
    organizationId ?? '',
    mode === 'tenant',
  );

  // Primary status / report / realtime states
  const [status, setStatus] = useState<Ga4StatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<ParsedGa4Error | null>(null);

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
  const [datePreset, setDatePreset] = useState<Ga4DatePreset>('30d');
  const [customFrom, setCustomFrom] = useState<string>(() => daysAgoIso(30));
  const [customTo, setCustomTo] = useState<string>(() => todayIso());

  const [loadedReport, setReport] = useState<Ga4ReportResponse | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<ParsedGa4Error | null>(null);

  const [loadedRealtime, setRealtime] = useState<Ga4RealtimeResponse | null>(null);
  const [realtimeLoading, setRealtimeLoading] = useState(false);
  const [realtimeError, setRealtimeError] = useState<ParsedGa4Error | null>(null);
  const [autoRefreshRealtime, setAutoRefreshRealtime] = useState(true);

  const [geoTab, setGeoTab] = useState<'countries' | 'cities'>('countries');
  const [channelSearch, setChannelSearch] = useState('');

  // Property Mapping Modal state
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [modalConnectionId, setModalConnectionId] = useState<string>('');
  const [discoveredProperties, setDiscoveredProperties] = useState<
    Ga4DiscoveredProperty[]
  >([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState<ParsedGa4Error | null>(
    null,
  );
  const [locationDraftByPropId, setLocationDraftByPropId] = useState<
    Record<string, string>
  >({});
  const [defaultDraftByPropId, setDefaultDraftByPropId] = useState<
    Record<string, boolean>
  >({});
  const [mappingBusyId, setMappingBusyId] = useState<string | null>(null);
  const [authRedirecting, setAuthRedirecting] = useState(false);

  const actionLockRef = useRef(false);

  // Surface OAuth callback result once
  useEffect(() => {
    const outcome = searchParams.get('ga4') ?? searchParams.get('google');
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
    for (const key of ['google', 'ga4', 'message', 'google_error', 'google_connected', 'connectionId']) {
      next.delete(key);
    }
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, toast]);

  // Active selected property derived safely
  const activeProperty: Ga4PropertySummary | null = useMemo(() => {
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
  }, [status?.properties, selectedPropertyMappingId, mode, activeLocationId]);

  const report = loadedReport?.property.id === activeProperty?.id ? loadedReport : null;
  const reportRequest = useRef(0);
  const realtime = loadedRealtime?.property.id === activeProperty?.id ? loadedRealtime : null;
  const realtimeRequest = useRef(0);

  const loadStatus = useCallback(async () => {
    if (!organizationId || !canView) {
      return;
    }
    setStatusLoading(true);
    setStatusError(null);
    try {
      const next = await ga4Api.getStatus(mode, organizationId);
      setStatus(next);
      if (next.connections.length > 0) {
        setModalConnectionId((prev) =>
          prev && next.connections.some((c) => c.id === prev)
            ? prev
            : (next.connections.find((c) => c.hasAnalyticsScope)?.id ??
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
      setReport(null);
      setRealtime(null);
      setDiscoveredProperties([]);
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

  const loadReport = useCallback(
    async (forceRefresh = false) => {
      if (
        !organizationId ||
        !canView ||
        !activeProperty ||
        customRangeInvalid
      ) {
        return;
      }
      const request = ++reportRequest.current;
      setReportLoading(true);
      setReportError(null);
      try {
        const res = await ga4Api.getReport(mode, organizationId, {
          propertyMappingId: activeProperty.id,
          days: datePreset,
          ...(datePreset === 'custom' ? { from: customFrom, to: customTo } : {}),
          ...(forceRefresh ? { refresh: true } : {}),
        });
        if (request === reportRequest.current) setReport(res);
      } catch (err) {
        if (request !== reportRequest.current) return;
        const failure = parseError(err);
        if (failure.statusCode === 401 || failure.statusCode === 403) setReport(null);
        setReportError(failure);
      } finally {
        if (request === reportRequest.current) setReportLoading(false);
      }
    },
    [
      organizationId,
      canView,
      activeProperty,
      datePreset,
      customFrom,
      customTo,
      customRangeInvalid,
      mode,
    ],
  );

  const loadRealtime = useCallback(
    async (forceRefresh = false) => {
      if (!organizationId || !canView || !activeProperty) {
        return;
      }
      const request = ++realtimeRequest.current;
      setRealtimeLoading(true);
      setRealtimeError(null);
      try {
        const res = await ga4Api.getRealtime(mode, organizationId, {
          propertyMappingId: activeProperty.id,
          ...(forceRefresh ? { refresh: true } : {}),
        });
        if (request === realtimeRequest.current) setRealtime(res);
      } catch (err) {
        if (request !== realtimeRequest.current) return;
        const failure = parseError(err);
        if (failure.statusCode === 401 || failure.statusCode === 403) setRealtime(null);
        setRealtimeError(failure);
      } finally {
        if (request === realtimeRequest.current) setRealtimeLoading(false);
      }
    },
    [organizationId, canView, activeProperty, mode],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      await loadReport(false);
    })();
    return () => {
      active = false;
    };
  }, [loadReport]);

  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      await loadRealtime(false);
    })();
    return () => {
      active = false;
    };
  }, [loadRealtime]);

  // Realtime auto-polling every 20s when active and healthy
  useEffect(() => {
    if (
      !autoRefreshRealtime ||
      !organizationId ||
      !canView ||
      !activeProperty ||
      !activeProperty.hasAnalyticsScope ||
      activeProperty.connectionStatus !== 'ACTIVE'
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      // Skip background tabs: realtime data is refreshed when the tab is visible again.
      if (document.hidden) return;
      void loadRealtime(false);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [
    autoRefreshRealtime,
    organizationId,
    canView,
    activeProperty,
    loadRealtime,
  ]);

  const handleAuthorizeGa4 = async (connectionId?: string) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setAuthRedirecting(true);
    try {
      const { authorizationUrl } = await ga4Api.getAuthorizationUrl(
        mode,
        organizationId,
        {
          ...(connectionId ? { connectionId } : {}),
          returnPath: '/website-analytics',
        },
      );
      window.location.assign(authorizationUrl);
    } catch (err) {
      const parsed = parseError(err);
      toast.error('Unable to start Google Analytics OAuth', parsed.message);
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
      const props = await ga4Api.discoverProperties(
        mode,
        organizationId,
        targetConnId,
      );
      setDiscoveredProperties(props);
      const nextLocs: Record<string, string> = {};
      for (const item of props) {
        if (item.mappedLocationId) {
          nextLocs[item.propertyId] = item.mappedLocationId;
        }
      }
      setLocationDraftByPropId((prev) => ({ ...nextLocs, ...prev }));
    } catch (err) {
      setDiscoverError(parseError(err));
    } finally {
      setDiscoverLoading(false);
      actionLockRef.current = false;
    }
  };

  const handleMapProperty = async (item: Ga4DiscoveredProperty) => {
    if (!organizationId || !modalConnectionId || actionLockRef.current) return;
    actionLockRef.current = true;
    setMappingBusyId(item.propertyId);
    try {
      const chosenLocation = locationDraftByPropId[item.propertyId] || null;
      const isDefault =
        defaultDraftByPropId[item.propertyId] ??
        (status?.mappedPropertiesCount ?? 0) === 0;
      const mapped = await ga4Api.mapProperty(mode, organizationId, {
        connectionId: modalConnectionId,
        propertyId: item.propertyId,
        displayName: item.displayName,
        locationId: chosenLocation,
        isDefault,
      });
      toast.success(
        'GA4 Property Mapped',
        `${mapped.displayName} (${mapped.propertyId}) linked successfully.`,
      );
      await loadStatus();
      setSelectedPropertyMappingId(mapped.id);
      await handleDiscoverAfterMutation(modalConnectionId);
    } catch (err) {
      toast.error('Failed to map GA4 property', parseError(err).message);
    } finally {
      setMappingBusyId(null);
      actionLockRef.current = false;
    }
  };

  const handleDiscoverAfterMutation = async (connId: string) => {
    if (!organizationId || !connId) return;
    try {
      const props = await ga4Api.discoverProperties(mode, organizationId, connId);
      setDiscoveredProperties(props);
    } catch {
      // Ignore secondary refresh error
    }
  };

  const handleSetDefaultMapping = async (mappingId: string) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setMappingBusyId(mappingId);
    try {
      await ga4Api.updatePropertyMapping(mode, organizationId, mappingId, {
        isDefault: true,
        isActive: true,
      });
      toast.success('Default GA4 Property Updated');
      await loadStatus();
      setSelectedPropertyMappingId(mappingId);
    } catch (err) {
      toast.error('Could not set default property', parseError(err).message);
    } finally {
      setMappingBusyId(null);
      actionLockRef.current = false;
    }
  };

  const handleDeleteMapping = async (mapping: Ga4PropertySummary) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setMappingBusyId(mapping.id);
    try {
      await ga4Api.deletePropertyMapping(mode, organizationId, mapping.id);
      toast.success('GA4 Mapping Removed', mapping.displayName);
      if (selectedPropertyMappingId === mapping.id) {
        setSelectedPropertyMappingId(null);
      }
      await loadStatus();
      if (modalConnectionId) {
        await handleDiscoverAfterMutation(modalConnectionId);
      }
    } catch (err) {
      toast.error('Failed to remove mapping', parseError(err).message);
    } finally {
      setMappingBusyId(null);
      actionLockRef.current = false;
    }
  };

  const handleRefreshAll = async () => {
    await Promise.all([loadStatus(), loadReport(true), loadRealtime(true)]);
  };

  // Scoped values matching active property so switching business/property never flashes stale data
  const scopedReport =
    report && activeProperty && report.property.id === activeProperty.id
      ? report
      : null;
  const scopedRealtime =
    realtime && activeProperty && realtime.property.id === activeProperty.id
      ? realtime
      : null;

  const filteredChannels = useMemo(() => {
    const list = scopedReport?.channels ?? [];
    const term = channelSearch.trim().toLowerCase();
    if (!term) return list;
    return list.filter((row) => row.channel.toLowerCase().includes(term));
  }, [scopedReport?.channels, channelSearch]);

  const trendChartRows = useMemo(() => {
    return (scopedReport?.trend ?? []).map((row) => ({
      dateLabel: formatDateLabel(row.date),
      totalUsers: row.totalUsers,
      newUsers: row.newUsers,
      sessions: row.sessions,
      totalRevenue: row.totalRevenue,
    }));
  }, [scopedReport?.trend]);

  const revenueChartRows = useMemo(() => {
    return (scopedReport?.trend ?? []).map((row) => ({
      name: formatDateLabel(row.date),
      value: Number(row.totalRevenue.toFixed(2)),
    }));
  }, [scopedReport?.trend]);

  const realtimeChartRows = useMemo(() => {
    return (scopedRealtime?.minuteSeries ?? []).map((pt) => ({
      name: pt.label,
      value: pt.activeUsers,
    }));
  }, [scopedRealtime?.minuteSeries]);

  const deviceChartRows = useMemo(() => {
    return (scopedReport?.devices ?? []).map((d) => ({
      name: d.deviceCategory,
      value: d.totalUsers,
    }));
  }, [scopedReport?.devices]);

  // Empty state when Platform Admin has not selected a business yet
  if (mode === 'platform' && !organizationId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Website Analytics"
        icon={Globe}
        eyebrow="Analytics · GA4"
          description="Google Analytics 4 traffic, acquisition, demographics, revenue, and realtime activity."
        />
        <EmptyState
          icon={Globe}
          title="Select a Business Workspace"
          description="Choose a client business from the workspace selector in the top bar to view or configure its GA4 Website Analytics properties."
        />
      </div>
    );
  }

  // Permission denial guard (defense in depth alongside route guard)
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Website Analytics"
        icon={Globe}
        eyebrow="Analytics · GA4"
          description="Google Analytics 4 traffic and conversion intelligence."
        />
        <EmptyState
          icon={ShieldAlert}
          title="Google Analytics Access Required"
          description="You do not hold the analytics.google permission for this workspace. Ask an administrator to grant Website Analytics access."
        />
      </div>
    );
  }

  if (statusLoading && !status) {
    return <PageSkeleton label="Loading Google Analytics workspace..." />;
  }

  const connections = status?.connections ?? [];
  const properties = status?.properties ?? [];
  const primaryConn =
    connections.find((c) => c.id === activeProperty?.googleConnectionId) ??
    connections.find((c) => c.hasAnalyticsScope) ??
    connections[0] ??
    null;

  const needsReauth =
    primaryConn &&
    (primaryConn.status === 'REAUTH_REQUIRED' ||
      primaryConn.status === 'REVOKED' ||
      primaryConn.status === 'ERROR' ||
      reportError?.code === 'REAUTH_REQUIRED' ||
      realtimeError?.code === 'REAUTH_REQUIRED');

  const needsGa4Scope =
    Boolean(status?.hasActiveConnection) &&
    (!status?.hasAnalyticsScope ||
      reportError?.code === 'GA4_SCOPE_MISSING' ||
      realtimeError?.code === 'GA4_SCOPE_MISSING' ||
      (activeProperty !== null && !activeProperty.hasAnalyticsScope));

  const statusBadgeText = !status?.hasActiveConnection
    ? 'Google Not Connected'
    : needsReauth
      ? 'Reconnect Required'
      : needsGa4Scope
        ? 'GA4 Scope Missing'
        : properties.length === 0
          ? 'No GA4 Property Mapped'
          : `Connected · ${activeProperty?.displayName ?? 'GA4'}`;

  const statusBadgeTone: 'success' | 'warning' | 'danger' | 'neutral' =
    !status?.hasActiveConnection
      ? 'neutral'
      : needsReauth
        ? 'danger'
        : needsGa4Scope || properties.length === 0
          ? 'warning'
          : 'success';

  const errorToShow = reportError ?? realtimeError ?? statusError;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Website Analytics"
        icon={Globe}
        eyebrow="Analytics · GA4"
        description={
          mode === 'platform' && activeBusiness
            ? `GA4 Website Analytics for ${activeBusiness.name}`
            : 'Google Analytics 4 audience, acquisition, revenue, and realtime website activity.'
        }
        badge={
          <Badge tone={statusBadgeTone} dot>
            {statusBadgeText}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManageConnections &&
              status?.oauthConfigured &&
              (!status?.hasActiveConnection || needsReauth || needsGa4Scope) && (
                <Button
                  size="sm"
                  variant="primary"
                  isLoading={authRedirecting}
                  onClick={() => void handleAuthorizeGa4(primaryConn?.id)}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  {needsReauth
                    ? 'Reconnect Google Account'
                    : needsGa4Scope
                      ? 'Authorize GA4 Access'
                      : 'Connect Google Analytics'}
                </Button>
              )}

            {canManageConnections && status?.hasActiveConnection && (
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
                Manage GA4 Properties
              </Button>
            )}

            <Button
              size="sm"
              variant="secondary"
              isLoading={statusLoading || reportLoading}
              onClick={() => void handleRefreshAll()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        }
      />

      {/* OAuth not configured on server */}
      {status && !status.oauthConfigured && (
        <Alert tone="warning" title="Google OAuth Not Configured">
          Configure Google OAuth client credentials on the server before connecting Google Analytics 4 properties.
        </Alert>
      )}

      {/* Actionable GA4 scope or reauth banner */}
      {status && status.hasActiveConnection && (needsReauth || needsGa4Scope) && (
        <Alert
          tone={needsReauth ? 'error' : 'warning'}
          title={
            needsReauth
              ? 'Google Token Needs Reauthorization'
              : 'Incremental Google Analytics Scope Needed'
          }
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>
              {needsReauth
                ? 'Your existing Google connection expired or was revoked. Reconnect to restore GBP sync and GA4 website reporting.'
                : 'Your existing Google Business Profile connection is preserved, but Google Analytics read-only permission (analytics.readonly) has not been granted yet.'}
            </span>
            {canManageConnections && (
              <Button
                size="xs"
                variant="primary"
                isLoading={authRedirecting}
                onClick={() => void handleAuthorizeGa4(primaryConn?.id)}
              >
                {needsReauth ? 'Reconnect Now' : 'Grant GA4 Access'}
              </Button>
            )}
          </div>
        </Alert>
      )}

      {/* API / Permission / Quota errors */}
      {errorToShow &&
        errorToShow.code !== 'GA4_SCOPE_MISSING' &&
        errorToShow.code !== 'REAUTH_REQUIRED' && (
          <Alert
            tone="error"
            title={
              errorToShow.code === 'GA4_API_DISABLED'
                ? 'Google Analytics APIs Disabled in GCP'
                : errorToShow.code === 'GA4_PROPERTY_PERMISSION_DENIED'
                  ? 'Missing GA4 Property Viewer Permission'
                  : errorToShow.code === 'GA4_QUOTA_EXCEEDED'
                    ? 'Google Analytics API Rate Limit Reached'
                    : 'Unable to Load Website Analytics'
            }
          >
            {errorToShow.message}
          </Alert>
        )}

      {/* Empty states for unconfigured connection or unmapped GA4 property */}
      {status && !status.hasActiveConnection && properties.length === 0 ? (
        <EmptyState
          icon={Globe}
          title="No Google Account Connected"
          description="Connect a Google account with Google Analytics 4 read access to discover properties and track website users, revenue, and realtime visitors."
          action={
            canManageConnections && status.oauthConfigured ? (
              <Button
                variant="primary"
                isLoading={authRedirecting}
                onClick={() => void handleAuthorizeGa4()}
              >
                <Plus className="h-4 w-4" />
                Connect Google Analytics
              </Button>
            ) : undefined
          }
        />
      ) : status && properties.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No GA4 Property Mapped Yet"
          description="Discover Google Analytics 4 properties accessible by your connected Google account and link one to this business or a specific location."
          action={
            canManageConnections ? (
              <Button
                variant="primary"
                onClick={() => {
                  if (needsGa4Scope) {
                    void handleAuthorizeGa4(primaryConn?.id);
                  } else {
                    setMapModalOpen(true);
                    if (modalConnectionId) {
                      void handleDiscover(modalConnectionId);
                    }
                  }
                }}
              >
                <Plus className="h-4 w-4" />
                {needsGa4Scope
                  ? 'Authorize & Discover GA4 Properties'
                  : 'Discover & Map GA4 Property'}
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {/* Property Selector & Date Range Bar */}
      {properties.length > 0 && (
        <Card>
          <CardContent className="flex flex-col gap-3 py-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-[230px] max-w-sm">
                <label
                  htmlFor="ga4-property-selector"
                  className="mb-1 block text-[11px] font-medium text-muted"
                >
                  GA4 Property
                </label>
                <select
                  id="ga4-property-selector"
                  value={activeProperty?.id ?? ''}
                  onChange={(e) => setSelectedPropertyMappingId(e.target.value)}
                  className="min-h-9 w-full rounded-[8px] border border-border-input bg-surface px-3 py-1.5 text-[13px] font-medium text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                >
                  {properties.map((prop) => (
                    <option key={prop.id} value={prop.id}>
                      {prop.displayName} ({prop.propertyId})
                      {prop.locationName ? ` — ${prop.locationName}` : ' — Business-wide'}
                      {prop.isDefault ? ' ★' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {activeProperty && (
                <div className="flex flex-wrap items-center gap-1.5 pt-4 lg:pt-4">
                  <Badge tone="neutral">
                    {activeProperty.locationName ?? 'Business-wide'}
                  </Badge>
                  {activeProperty.timeZone && (
                    <Badge tone="neutral">{activeProperty.timeZone}</Badge>
                  )}
                  {scopedReport?.metadata?.cached && (
                    <Badge tone="info">Cached</Badge>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div>
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Date Range
                </span>
                <div className="inline-flex rounded-[8px] border border-border bg-surface-subtle p-0.5">
                  {DATE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setDatePreset(preset.id)}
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
                      htmlFor="ga4-from-date"
                      className="mb-1 block text-[11px] font-medium text-muted"
                    >
                      From
                    </label>
                    <input
                      id="ga4-from-date"
                      type="date"
                      value={customFrom}
                      max={customTo || todayIso()}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      className="min-h-8 rounded-[7px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ga4-to-date"
                      className="mb-1 block text-[11px] font-medium text-muted"
                    >
                      To
                    </label>
                    <input
                      id="ga4-to-date"
                      type="date"
                      value={customTo}
                      min={customFrom}
                      max={todayIso()}
                      onChange={(e) => setCustomTo(e.target.value)}
                      className="min-h-8 rounded-[7px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink focus:border-primary focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {datePreset === 'custom' && customRangeInvalid && (
        <Alert tone="warning" title="Invalid Custom Date Range">
          Select valid From and To dates where the start date is on or before the end date.
        </Alert>
      )}

      {/* Historical KPIs + Charts + Audience + Channels */}
      {activeProperty && (
        <>
          {reportLoading && !scopedReport ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {Array.from({ length: 8 }, (_, idx) => (
                  <SkeletonCard key={idx} />
                ))}
              </div>
              <SkeletonTable rows={4} />
            </div>
          ) : scopedReport ? (
            <div className="space-y-6">
              {/* 8 KPI Summary Cards */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiStatCard
                  label="Total Users"
                  value={formatNumber(scopedReport.kpis.totalUsers)}
                  sub={`${scopedReport.dateRange.startDate} → ${scopedReport.dateRange.endDate}`}
                  icon={Users}
                />
                <KpiStatCard
                  label="New Users"
                  value={formatNumber(scopedReport.kpis.newUsers)}
                  sub={
                    scopedReport.kpis.totalUsers > 0
                      ? `${((scopedReport.kpis.newUsers / scopedReport.kpis.totalUsers) * 100).toFixed(1)}% of total users`
                      : 'First-time visitors'
                  }
                  icon={UserPlus}
                />
                <KpiStatCard
                  label="Returning Users"
                  value={
                    scopedReport.kpis.returningUsers !== null
                      ? formatNumber(scopedReport.kpis.returningUsers)
                      : 'Unavailable'
                  }
                  sub={
                    scopedReport.kpis.returningUsers !== null
                      ? 'Measured via GA4 newVsReturning'
                      : 'Not returned / thresholded'
                  }
                  icon={UserCheck}
                />
                <KpiStatCard
                  label="Sessions"
                  value={formatNumber(scopedReport.kpis.sessions)}
                  sub={`${formatNumber(scopedReport.kpis.activeUsers)} active users`}
                  icon={Activity}
                />
                <KpiStatCard
                  label="Engagement Rate"
                  value={formatPercent(scopedReport.kpis.engagementRate)}
                  sub="Share of engaged sessions"
                  icon={Percent}
                />
                <KpiStatCard
                  label="Avg. Engagement Time"
                  value={formatDuration(scopedReport.kpis.avgEngagementTimePerUserSeconds)}
                  sub={`Avg session: ${formatDuration(scopedReport.kpis.averageSessionDurationSeconds)}`}
                  icon={Clock}
                />
                <KpiStatCard
                  label="Total Revenue"
                  value={formatCurrency(
                    scopedReport.kpis.totalRevenue,
                    scopedReport.metadata.currencyCode,
                  )}
                  sub={
                    scopedReport.metadata.currencyCode
                      ? `Property currency (${scopedReport.metadata.currencyCode})`
                      : 'Ecommerce & event revenue'
                  }
                  icon={DollarSign}
                />
                <KpiStatCard
                  label="Page / Screen Views"
                  value={formatNumber(scopedReport.kpis.screenPageViews)}
                  sub="Total tracked views"
                  icon={Eye}
                />
              </div>

              {(scopedReport.metadata.subjectToThresholding ||
                scopedReport.metadata.dataLossFromOtherRow) && (
                <Alert tone="info" title="GA4 Data Notice">
                  {scopedReport.metadata.subjectToThresholding &&
                    'Some dimensions in this property are subject to Google Analytics data thresholding to protect user privacy. '}
                  {scopedReport.metadata.dataLossFromOtherRow &&
                    'High-cardinality rows were grouped under (other) by Google Analytics.'}
                </Alert>
              )}

              {/* Historical Traffic & Revenue Charts */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
                <Card className="xl:col-span-2">
                  <CardHeader>
                    <CardTitle>Historical Users & Sessions Trend</CardTitle>
                    <CardDescription>
                      Daily total users, new users, and sessions ({scopedReport.dateRange.startDate} to{' '}
                      {scopedReport.dateRange.endDate})
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <MultiSeriesLineChart
                      rows={trendChartRows}
                      xKey="dateLabel"
                      series={TRAFFIC_SERIES}
                      kind="area"
                      height={270}
                      emptyLabel="No GA4 historical trend rows returned for this date range."
                    />
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Revenue Analytics</CardTitle>
                    <CardDescription>
                      Daily GA4 revenue ({scopedReport.metadata.currencyCode ?? 'USD'})
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <SingleSeriesChart
                      rows={revenueChartRows}
                      kind="bar"
                      allowTypeToggle
                      height={270}
                      barColor="var(--chart-green)"
                      seriesLabel="Revenue"
                      emptyLabel="No revenue events recorded in this period."
                    />
                  </CardContent>
                </Card>
              </div>

              {/* Realtime Activity Section */}
              <Card>
                <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-2 w-2 rounded-full bg-success motion-safe:animate-pulse" />
                      <CardTitle>Realtime Website Activity</CardTitle>
                      {scopedRealtime && (
                        <Badge tone="neutral">
                          Updated {new Date(scopedRealtime.fetchedAt).toLocaleTimeString()}
                        </Badge>
                      )}
                    </div>
                    <CardDescription>
                      Active visitors on your website over the last 30 minutes &amp; last 5 minutes.
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAutoRefreshRealtime((prev) => !prev)}
                      className={cn(
                        'rounded-[7px] border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                        autoRefreshRealtime
                          ? 'border-primary-tint-border bg-primary-tint text-primary-ink'
                          : 'border-border bg-surface text-muted hover:text-ink',
                      )}
                    >
                      Live Poll (20s): {autoRefreshRealtime ? 'ON' : 'OFF'}
                    </button>
                    <Button
                      size="xs"
                      variant="secondary"
                      isLoading={realtimeLoading}
                      onClick={() => void loadRealtime(true)}
                    >
                      <RefreshCw className="h-3 w-3" />
                      Refresh Live
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  {scopedRealtime ? (
                    <>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="rounded-[9px] border border-border-subtle bg-surface-subtle p-4">
                          <p className="text-[11px] font-medium text-muted">
                            Realtime Active Users (30m)
                          </p>
                          <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tabular-nums">
                            {formatNumber(scopedRealtime.activeUsers)}
                          </p>
                          <p className="mt-1 text-[11px] text-muted">
                            {formatNumber(scopedRealtime.screenPageViews)} active screen/page views
                          </p>
                        </div>
                        <div className="rounded-[9px] border border-border-subtle bg-surface-subtle p-4">
                          <p className="text-[11px] font-medium text-muted">
                            Last 5 Minutes Active Users
                          </p>
                          <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tabular-nums">
                            {formatNumber(scopedRealtime.last5MinutesActiveUsers)}
                          </p>
                          <p className="mt-1 text-[11px] text-muted">
                            {formatNumber(scopedRealtime.last5MinutesScreenPageViews)} views in last 5 min
                          </p>
                        </div>
                        <div className="rounded-[9px] border border-border-subtle bg-surface-subtle p-4">
                          <p className="text-[11px] font-medium text-muted">
                            Top Realtime Devices
                          </p>
                          {scopedRealtime.devices.length === 0 ? (
                            <p className="mt-2 text-xs text-muted">
                              No active device activity right now.
                            </p>
                          ) : (
                            <div className="mt-2 space-y-1">
                              {scopedRealtime.devices.slice(0, 3).map((d) => (
                                <div
                                  key={d.deviceCategory}
                                  className="flex items-center justify-between text-xs"
                                >
                                  <span className="capitalize text-ink-secondary">
                                    {d.deviceCategory}
                                  </span>
                                  <span className="font-semibold text-ink tabular-nums">
                                    {formatNumber(d.activeUsers)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                        <div className="rounded-[9px] border border-border-subtle p-3.5">
                          <p className="mb-2 text-xs font-semibold text-ink">
                            Active Users Per Minute (Last 30m)
                          </p>
                          <SingleSeriesChart
                            rows={realtimeChartRows}
                            kind="bar"
                            height={185}
                            barColor="var(--chart-brand)"
                            seriesLabel="Active Users"
                            emptyLabel="No active visitors recorded in the last 30 minutes."
                          />
                        </div>

                        <div className="rounded-[9px] border border-border-subtle p-3.5">
                          <p className="mb-2 text-xs font-semibold text-ink">
                            Leading Realtime Countries
                          </p>
                          {scopedRealtime.leadingCountries.length === 0 ? (
                            <p className="py-8 text-center text-xs text-muted">
                              No active country traffic right now.
                            </p>
                          ) : (
                            <div className="space-y-2.5">
                              {scopedRealtime.leadingCountries.slice(0, 6).map((c) => (
                                <div key={c.country} className="space-y-1">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="truncate font-medium text-ink">
                                      {c.country}
                                    </span>
                                    <span className="text-muted tabular-nums">
                                      {formatNumber(c.activeUsers)} ({c.sharePercent}%)
                                    </span>
                                  </div>
                                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
                                    <div
                                      className="h-full rounded-full bg-primary"
                                      style={{
                                        width: `${Math.min(100, Math.max(4, c.sharePercent))}%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="rounded-[9px] border border-border-subtle p-3.5">
                          <p className="mb-2 text-xs font-semibold text-ink">
                            Currently Viewed Pages &amp; Screens
                          </p>
                          {scopedRealtime.currentlyViewedPages.length === 0 ? (
                            <p className="py-8 text-center text-xs text-muted">
                              No active page views right now.
                            </p>
                          ) : (
                            <div className="divide-y divide-border-subtle">
                              {scopedRealtime.currentlyViewedPages.slice(0, 6).map((pg) => (
                                <div
                                  key={pg.screenName}
                                  className="flex items-center justify-between gap-2 py-2 text-xs"
                                >
                                  <span
                                    className="truncate text-ink-secondary"
                                    title={pg.screenName}
                                  >
                                    {pg.screenName}
                                  </span>
                                  <Badge tone="neutral" className="shrink-0 tabular-nums">
                                    {formatNumber(pg.activeUsers)} active
                                  </Badge>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  ) : realtimeLoading ? (
                    <SkeletonTable rows={3} />
                  ) : (
                    <p className="text-xs text-muted">
                      Realtime metrics are currently unavailable.
                    </p>
                  )}
                </CardContent>
              </Card>

              {/* Audience: Devices + Demographics + Countries/Cities */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Device-wise Audience Distribution */}
                <Card>
                  <CardHeader className="flex items-center justify-between">
                    <div>
                      <CardTitle className="flex items-center gap-1.5">
                        <MonitorSmartphone className="h-4 w-4 text-primary-ink" />
                        Device Audience Distribution
                      </CardTitle>
                      <CardDescription>
                        Desktop, mobile, and tablet breakdown
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {scopedReport.devices.length === 0 ? (
                      <p className="py-8 text-center text-xs text-muted">
                        No device category rows returned for this date range.
                      </p>
                    ) : (
                      <>
                        <SingleSeriesChart
                          rows={deviceChartRows}
                          kind="bar"
                          height={190}
                          barColor="var(--chart-brand)"
                          seriesLabel="Users"
                        />
                        <div className="space-y-2">
                          {scopedReport.devices.map((dev) => (
                            <div
                              key={dev.deviceCategory}
                              className="flex items-center justify-between rounded-[8px] border border-border-subtle bg-surface-subtle px-3 py-2 text-xs"
                            >
                              <div className="flex items-center gap-2">
                                <Laptop className="h-3.5 w-3.5 text-muted" />
                                <span className="font-medium capitalize text-ink">
                                  {dev.deviceCategory}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 tabular-nums">
                                <span className="text-muted">
                                  {formatNumber(dev.sessions)} sessions
                                </span>
                                <span className="text-muted">
                                  {formatPercent(dev.engagementRate)} eng.
                                </span>
                                <Badge tone="primary">{dev.sharePercent}%</Badge>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>

                {/* Age-Group Demographics */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-1.5">
                      <Users className="h-4 w-4 text-primary-ink" />
                      Age-Group Demographics
                    </CardTitle>
                    <CardDescription>
                      GA4 userAgeBracket distribution when Signals &amp; thresholds permit
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {(!scopedReport.demographics.available ||
                      scopedReport.demographics.thresholded) && (
                      <Alert
                        tone="warning"
                        title={
                          scopedReport.demographics.thresholded
                            ? 'Demographics Subject to Privacy Thresholding'
                            : 'Demographics Data Unavailable'
                        }
                      >
                        {scopedReport.demographics.reason ||
                          'Google Analytics withheld age-group demographics due to Google Signals settings or low user counts. No values were fabricated.'}
                      </Alert>
                    )}

                    {scopedReport.demographics.ageGroups.length === 0 ? (
                      <div className="flex flex-col items-center justify-center rounded-[9px] border border-dashed border-border bg-surface-subtle px-4 py-10 text-center">
                        <AlertTriangle className="h-5 w-5 text-muted" />
                        <p className="mt-2 text-xs font-medium text-ink">
                          No Age Bracket Data Returned
                        </p>
                        <p className="mt-1 max-w-sm text-[11px] text-muted">
                          Enable Google Signals in your GA4 property settings and accumulate sufficient non-thresholded traffic to populate age-group insights.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {scopedReport.demographics.ageGroups.map((age) => (
                          <div key={age.ageBracket} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-ink">
                                {age.ageBracket}
                              </span>
                              <span className="text-muted tabular-nums">
                                {formatNumber(age.totalUsers)} users ·{' '}
                                {formatNumber(age.sessions)} sessions ({age.sharePercent}%)
                              </span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-surface-muted">
                              <div
                                className="h-full rounded-full bg-primary"
                                style={{
                                  width: `${Math.min(100, Math.max(3, age.sharePercent))}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Country & City Geography Analytics */}
              <Card>
                <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-1.5">
                      <MapPin className="h-4 w-4 text-primary-ink" />
                      Geographic Audience (Countries &amp; Cities)
                    </CardTitle>
                    <CardDescription>
                      Top countries and cities driving website sessions and revenue
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <Tabs
                    items={[
                      {
                        id: 'countries',
                        label: 'Countries',
                        count: scopedReport.countries.length,
                      },
                      {
                        id: 'cities',
                        label: 'Cities',
                        count: scopedReport.cities.length,
                      },
                    ]}
                    value={geoTab}
                    onChange={setGeoTab}
                  />

                  {geoTab === 'countries' ? (
                    scopedReport.countries.length === 0 ? (
                      <p className="py-6 text-center text-xs text-muted">
                        No country-level GA4 data available for this range.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-border-subtle text-muted">
                              <th className="py-2 pr-4 font-medium">Country</th>
                              <th className="py-2 px-3 text-right font-medium">
                                Total Users
                              </th>
                              <th className="py-2 px-3 text-right font-medium">
                                New Users
                              </th>
                              <th className="py-2 px-3 text-right font-medium">
                                Sessions
                              </th>
                              <th className="py-2 px-3 text-right font-medium">
                                Eng. Rate
                              </th>
                              <th className="py-2 pl-3 text-right font-medium">
                                Revenue
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border-subtle">
                            {scopedReport.countries.map((row) => (
                              <tr key={row.country} className="hover:bg-surface-subtle/60">
                                <td className="py-2.5 pr-4 font-medium text-ink">
                                  {row.country}
                                </td>
                                <td className="py-2.5 px-3 text-right tabular-nums text-ink">
                                  {formatNumber(row.totalUsers)}
                                </td>
                                <td className="py-2.5 px-3 text-right tabular-nums text-muted">
                                  {formatNumber(row.newUsers)}
                                </td>
                                <td className="py-2.5 px-3 text-right tabular-nums text-ink">
                                  {formatNumber(row.sessions)}
                                </td>
                                <td className="py-2.5 px-3 text-right tabular-nums text-ink">
                                  {formatPercent(row.engagementRate)}
                                </td>
                                <td className="py-2.5 pl-3 text-right tabular-nums text-ink">
                                  {formatCurrency(
                                    row.totalRevenue,
                                    scopedReport.metadata.currencyCode,
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
                  ) : scopedReport.cities.length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted">
                      No city-level GA4 data available for this range.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border-subtle text-muted">
                            <th className="py-2 pr-4 font-medium">City</th>
                            <th className="py-2 px-3 font-medium">Country</th>
                            <th className="py-2 px-3 text-right font-medium">
                              Total Users
                            </th>
                            <th className="py-2 px-3 text-right font-medium">
                              New Users
                            </th>
                            <th className="py-2 px-3 text-right font-medium">
                              Sessions
                            </th>
                            <th className="py-2 pl-3 text-right font-medium">
                              Eng. Rate
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {scopedReport.cities.map((row) => (
                            <tr
                              key={`${row.city}-${row.country}`}
                              className="hover:bg-surface-subtle/60"
                            >
                              <td className="py-2.5 pr-4 font-medium text-ink">
                                {row.city}
                              </td>
                              <td className="py-2.5 px-3 text-muted">{row.country}</td>
                              <td className="py-2.5 px-3 text-right tabular-nums text-ink">
                                {formatNumber(row.totalUsers)}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums text-muted">
                                {formatNumber(row.newUsers)}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums text-ink">
                                {formatNumber(row.sessions)}
                              </td>
                              <td className="py-2.5 pl-3 text-right tabular-nums text-ink">
                                {formatPercent(row.engagementRate)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Searchable Traffic Acquisition & Channel Performance Table */}
              <Card>
                <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-1.5">
                      <TrendingUp className="h-4 w-4 text-primary-ink" />
                      Traffic Acquisition &amp; Channel Performance
                    </CardTitle>
                    <CardDescription>
                      Session default channel groupings across users, engagement, and revenue
                    </CardDescription>
                  </div>
                  <div className="relative w-full sm:w-72">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                    <input
                      id="ga4-channel-search"
                      type="search"
                      value={channelSearch}
                      onChange={(e) => setChannelSearch(e.target.value)}
                      placeholder="Filter channels (e.g. Organic, Direct)..."
                      aria-label="Filter acquisition channels"
                      className="min-h-8 w-full rounded-[8px] border border-border-input bg-surface pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                </CardHeader>
                <CardContent>
                  {filteredChannels.length === 0 ? (
                    <p className="py-8 text-center text-xs text-muted">
                      {channelSearch.trim()
                        ? `No acquisition channels match "${channelSearch.trim()}".`
                        : 'No acquisition channel rows returned for this date range.'}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border-subtle text-muted">
                            <th className="py-2 pr-4 font-medium">
                              Default Channel Group
                            </th>
                            <th className="py-2 px-3 text-right font-medium">
                              Total Users
                            </th>
                            <th className="py-2 px-3 text-right font-medium">
                              New Users
                            </th>
                            <th className="py-2 px-3 text-right font-medium">
                              Sessions
                            </th>
                            <th className="py-2 px-3 text-right font-medium">
                              Engagement Rate
                            </th>
                            <th className="py-2 px-3 text-right font-medium">
                              Avg. Session
                            </th>
                            <th className="py-2 pl-3 text-right font-medium">
                              Revenue
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {filteredChannels.map((row) => (
                            <tr
                              key={row.channel}
                              className="hover:bg-surface-subtle/60"
                            >
                              <td className="py-2.5 pr-4 font-medium text-ink">
                                {row.channel}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums text-ink">
                                {formatNumber(row.totalUsers)}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums text-muted">
                                {formatNumber(row.newUsers)}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums text-ink">
                                {formatNumber(row.sessions)}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums text-ink">
                                {formatPercent(row.engagementRate)}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums text-muted">
                                {formatDuration(row.averageSessionDurationSeconds)}
                              </td>
                              <td className="py-2.5 pl-3 text-right tabular-nums font-medium text-ink">
                                {formatCurrency(
                                  row.totalRevenue,
                                  scopedReport.metadata.currencyCode,
                                )}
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
          ) : null}
        </>
      )}

      {/* Property Discovery & Mapping Modal */}
      <Modal
        open={mapModalOpen}
        onClose={() => setMapModalOpen(false)}
        title="Discover &amp; Map GA4 Properties"
        description="Link Google Analytics 4 properties from an authorized Google account to this business or an individual GBP location."
        size="xl"
      >
        <div className="space-y-5">
          {connections.length === 0 ? (
            <Alert tone="warning" title="No Active Google Connection">
              Connect a Google account first before discovering GA4 properties.
            </Alert>
          ) : (
            <div className="space-y-3 rounded-[9px] border border-border-subtle bg-surface-subtle p-3.5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Select
                    id="ga4-modal-connection"
                    label="Google Account Connection"
                    value={modalConnectionId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setModalConnectionId(nextId);
                      setDiscoveredProperties([]);
                      setDiscoverError(null);
                    }}
                  >
                    {connections.map((conn) => (
                      <option key={conn.id} value={conn.id}>
                        {conn.googleEmail || conn.id} — {conn.status}
                        {conn.hasAnalyticsScope ? ' (GA4 Scope Granted)' : ' (Needs GA4 Scope)'}
                      </option>
                    ))}
                  </Select>
                </div>

                {connections.find((c) => c.id === modalConnectionId)
                  ?.hasAnalyticsScope ? (
                  <Button
                    size="md"
                    variant="primary"
                    isLoading={discoverLoading}
                    onClick={() => void handleDiscover(modalConnectionId)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Discover GA4 Properties
                  </Button>
                ) : (
                  <Button
                    size="md"
                    variant="primary"
                    isLoading={authRedirecting}
                    onClick={() => void handleAuthorizeGa4(modalConnectionId)}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Authorize GA4 Scope
                  </Button>
                )}
              </div>

              {discoverError && (
                <Alert tone="error" title="Property Discovery Failed">
                  {discoverError.message}
                </Alert>
              )}

              {discoveredProperties.length > 0 && (
                <div className="space-y-2 pt-2">
                  <p className="text-xs font-semibold text-ink">
                    Accessible GA4 Properties ({discoveredProperties.length})
                  </p>
                  <div className="divide-y divide-border-subtle rounded-[8px] border border-border bg-surface">
                    {discoveredProperties.map((prop) => {
                      const locList = businessLocations ?? [];
                      return (
                        <div
                          key={prop.propertyId}
                          className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-ink">
                                {prop.displayName}
                              </span>
                              <Badge tone="neutral">{prop.propertyId}</Badge>
                              {prop.alreadyMapped && (
                                <Badge tone="success">Mapped</Badge>
                              )}
                            </div>
                            <p className="text-[11px] text-muted">
                              Account: {prop.accountDisplayName}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`Assign location for ${prop.displayName}`}
                              value={locationDraftByPropId[prop.propertyId] ?? ''}
                              onChange={(e) =>
                                setLocationDraftByPropId((prev) => ({
                                  ...prev,
                                  [prop.propertyId]: e.target.value,
                                }))
                              }
                              className="min-h-8 rounded-[7px] border border-border-input bg-surface px-2 py-1 text-xs text-ink"
                            >
                              <option value="">Business-wide (All Locations)</option>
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
                                  defaultDraftByPropId[prop.propertyId] ??
                                  properties.length === 0
                                }
                                onChange={(e) =>
                                  setDefaultDraftByPropId((prev) => ({
                                    ...prev,
                                    [prop.propertyId]: e.target.checked,
                                  }))
                                }
                              />
                              Default
                            </label>

                            <Button
                              size="xs"
                              variant={prop.alreadyMapped ? 'secondary' : 'primary'}
                              isLoading={mappingBusyId === prop.propertyId}
                              onClick={() => void handleMapProperty(prop)}
                            >
                              {prop.alreadyMapped ? 'Update Link' : 'Map Property'}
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

          {/* Existing Mapped Properties */}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-ink">
              Mapped Workspace Properties ({properties.length})
            </h4>
            {properties.length === 0 ? (
              <p className="text-xs text-muted">
                No GA4 properties mapped to this workspace yet.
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
                        <Badge tone="neutral">{prop.propertyId}</Badge>
                        {prop.isDefault && <Badge tone="primary">Default</Badge>}
                        <Badge
                          tone={connectionTone(
                            prop.connectionStatus,
                            prop.hasAnalyticsScope,
                          )}
                        >
                          {prop.hasAnalyticsScope ? prop.connectionStatus : 'Missing GA4 Scope'}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted">
                        Scope: {prop.locationName ?? 'Business-wide'} · Account:{' '}
                        {prop.connectionEmail ?? prop.googleConnectionId}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!prop.isDefault && (
                        <Button
                          size="xs"
                          variant="secondary"
                          isLoading={mappingBusyId === prop.id}
                          onClick={() => void handleSetDefaultMapping(prop.id)}
                        >
                          Set Default
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="danger"
                        isLoading={mappingBusyId === prop.id}
                        onClick={() => void handleDeleteMapping(prop)}
                        aria-label={`Remove ${prop.displayName}`}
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

function KpiStatCard({
  label,
  value,
  sub,
  icon: Icon,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: typeof Users;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted">{label}</span>
          <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-primary-tint text-primary-ink">
            <Icon className="h-3.5 w-3.5" />
          </span>
        </div>
        <p className="mt-2 text-xl font-semibold tracking-tight text-ink tabular-nums">
          {value}
        </p>
        {sub && <p className="mt-1 truncate text-[11px] text-muted">{sub}</p>}
      </CardContent>
    </Card>
  );
}
