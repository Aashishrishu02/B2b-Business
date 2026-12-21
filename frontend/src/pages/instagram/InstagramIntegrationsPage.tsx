import { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  ExternalLink,
  Link2,
  RefreshCw,
  Search,
  Trash2,
  Unplug,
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
  instagramApi,
  type DiscoveredInstagramAccount,
  type InstagramAccountSummary,
  type InstagramConnectionSummary,
  type InstagramInsightsPayload,
  type InstagramStatusPayload,
} from '../../api/instagram.api';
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
import { DataTable } from '../../components/ui/DataTable';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { LoadingState } from '../../components/ui/LoadingState';
import { PageHeader } from '../../components/ui/PageHeader';
import { PERMISSION_KEYS, hasPlatformPermission, hasTenantPermission } from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useBusinessLocations } from '../../hooks/useBusinessLocations';
import { useToast } from '../../components/ui/toast-context';

const statusTone: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  ACTIVE: 'success',
  REAUTH_REQUIRED: 'warning',
  DISCONNECTED: 'neutral',
};

function formatNum(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toLocaleString();
}

export function InstagramIntegrationsPage() {
  const { activeOrg } = useAuth();
  const platformAuth = usePlatformAuth();
  const isPlatform = Boolean(platformAuth.admin);
  const organizationId = isPlatform
    ? platformAuth.activeBusinessId
    : activeOrg?.organization.id ?? null;

  const canManage = isPlatform
    ? hasPlatformPermission(platformAuth.admin, PERMISSION_KEYS.INSTAGRAM_MANAGE)
    : hasTenantPermission(activeOrg?.membership?.effectivePermissions, PERMISSION_KEYS.INSTAGRAM_MANAGE);

  const locationsQuery = useBusinessLocations(organizationId ?? '', !isPlatform);
  const locations = locationsQuery.data ?? [];
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [statusData, setStatusData] = useState<InstagramStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredInstagramAccount[]>([]);
  const [discoverNotice, setDiscoverNotice] = useState<string | null>(null);
  const [mapLocations, setMapLocations] = useState<Record<string, string>>({});

  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [preset, setPreset] = useState<'7d' | '30d' | '90d' | 'custom'>('30d');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [insights, setInsights] = useState<InstagramInsightsPayload | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!organizationId) {
      setStatusData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await instagramApi.getStatus(isPlatform, organizationId);
      setStatusData(data);
      setSelectedAccountId((prev) => {
        if (prev && data.accounts.some((a) => a.id === prev && a.isActive)) return prev;
        const firstActive = data.accounts.find((a) => a.isActive);
        return firstActive?.id ?? '';
      });
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [isPlatform, organizationId]);

  const loadInsights = useCallback(
    async (forceRefresh = false) => {
      if (!organizationId || !selectedAccountId) {
        setInsights(null);
        return;
      }
      if (preset === 'custom' && (!startDate || !endDate)) return;
      setInsightsLoading(true);
      setInsightsError(null);
      try {
        const res = await instagramApi.getInsights(isPlatform, organizationId, {
          accountId: selectedAccountId,
          preset,
          ...(preset === 'custom' ? { startDate, endDate } : {}),
          forceRefresh,
        });
        setInsights(res);
      } catch (err) {
        setInsightsError(extractApiError(err).message);
      } finally {
        setInsightsLoading(false);
      }
    },
    [endDate, isPlatform, organizationId, preset, selectedAccountId, startDate],
  );

  useEffect(() => {
    queueMicrotask(() => {
      void loadStatus();
    });
  }, [loadStatus]);

  useEffect(() => {
    queueMicrotask(() => {
      if (selectedAccountId) {
        void loadInsights(false);
      } else {
        setInsights(null);
      }
    });
  }, [loadInsights, selectedAccountId]);

  const connectedParam = searchParams.get('instagram_connected');
  const errorParam = searchParams.get('instagram_error');

  useEffect(() => {
    if (connectedParam) {
      toast.success('Instagram Meta account connected. Discover accounts to map to a location.');
      searchParams.delete('instagram_connected');
      setSearchParams(searchParams, { replace: true });
    } else if (errorParam) {
      toast.error(errorParam);
    }
  }, [connectedParam, errorParam, searchParams, setSearchParams, toast]);

  const handleConnect = async (connectionId?: string) => {
    if (!organizationId) return;
    setBusyAction(connectionId ? `reconnect-${connectionId}` : 'connect');
    try {
      const { authorizationUrl } = await instagramApi.getConnectUrl(isPlatform, organizationId, {
        returnPath: '/instagram',
        ...(connectionId ? { connectionId } : {}),
      });
      window.location.assign(authorizationUrl);
    } catch (err) {
      toast.error(extractApiError(err).message);
      setBusyAction(null);
    }
  };

  const handleRefreshToken = async (conn: InstagramConnectionSummary) => {
    if (!organizationId) return;
    setBusyAction(`refresh-${conn.id}`);
    try {
      await instagramApi.refreshToken(isPlatform, organizationId, conn.id);
      toast.success('Long-lived Meta access token refreshed.');
      await loadStatus();
    } catch (err) {
      toast.error(extractApiError(err).message);
      await loadStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async (conn: InstagramConnectionSummary) => {
    if (!organizationId) return;
    if (!window.confirm('Disconnect this Meta Instagram connection? Mapped accounts will be deactivated.')) return;
    setBusyAction(`disconnect-${conn.id}`);
    try {
      await instagramApi.disconnect(isPlatform, organizationId, conn.id);
      toast.success('Instagram connection disconnected.');
      setDiscovered([]);
      setInsights(null);
      await loadStatus();
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDiscover = async (connectionId?: string) => {
    if (!organizationId) return;
    setDiscovering(true);
    setDiscoverNotice(null);
    try {
      const res = await instagramApi.discover(isPlatform, organizationId, connectionId);
      setDiscovered(res.accounts);
      setDiscoverNotice(res.notice);
      if (res.accounts.length === 0) {
        toast.info('No Instagram Professional accounts found on this Meta connection.');
      } else {
        toast.success(`Discovered ${res.accounts.length} Instagram Professional account(s).`);
      }
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      setDiscovering(false);
    }
  };

  const handleMap = async (acc: DiscoveredInstagramAccount) => {
    if (!organizationId) return;
    setBusyAction(`map-${acc.igUserId}`);
    try {
      const mapped = await instagramApi.mapAccount(isPlatform, organizationId, {
        connectionId: acc.connectionId,
        igUserId: acc.igUserId,
        locationId: mapLocations[acc.igUserId] || null,
        isDefault: (statusData?.accounts.length ?? 0) === 0,
      });
      toast.success(`Mapped @${mapped.username} successfully.`);
      setDiscovered((prev) =>
        prev.map((d) => (d.igUserId === acc.igUserId ? { ...d, alreadyMapped: true } : d)),
      );
      await loadStatus();
      setSelectedAccountId(mapped.id);
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateAccountLocation = async (acc: InstagramAccountSummary, locationId: string) => {
    if (!organizationId) return;
    setBusyAction(`loc-${acc.id}`);
    try {
      await instagramApi.updateAccount(isPlatform, organizationId, acc.id, {
        locationId: locationId || null,
      });
      toast.success(`Updated location mapping for @${acc.username}.`);
      await loadStatus();
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveAccount = async (acc: InstagramAccountSummary) => {
    if (!organizationId) return;
    if (!window.confirm(`Remove mapping for @${acc.username}?`)) return;
    setBusyAction(`remove-${acc.id}`);
    try {
      await instagramApi.removeAccount(isPlatform, organizationId, acc.id);
      toast.success(`Removed @${acc.username}.`);
      await loadStatus();
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      setBusyAction(null);
    }
  };

  if (!organizationId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Instagram Professional Accounts"
          description="Connect Business or Creator accounts via Meta Graph API for read-only profile and insights."
        />
        <EmptyState
          icon={Camera}
          title="Select a business workspace"
          description="Choose a business in the workspace switcher to manage Instagram connections and insights."
        />
      </div>
    );
  }

  if (loading) {
    return <LoadingState label="Loading Instagram integrations…" />;
  }

  if (error) {
    return <ErrorState description={error} onRetry={() => void loadStatus()} />;
  }

  const metaConfig = statusData?.metaConfig;
  const connections = statusData?.connections ?? [];
  const accounts = statusData?.accounts ?? [];
  const activeAccounts = accounts.filter((a) => a.isActive);
  const hasActiveConnection = connections.some((c) => c.status === 'ACTIVE');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Instagram Professional Accounts"
        description="Connect Meta Instagram Business or Creator accounts linked to a Facebook Page to track real profile and media insights (read-only; no live publishing)."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              isLoading={discovering}
              disabled={!canManage || !hasActiveConnection}
              onClick={() => void handleDiscover()}
            >
              <Search className="h-4 w-4" />
              Discover Accounts
            </Button>
            <Button
              size="sm"
              isLoading={busyAction === 'connect'}
              disabled={!canManage || !metaConfig?.configured}
              title={
                !metaConfig?.configured
                  ? `Missing server configuration: ${metaConfig?.missingEnvVars.join(', ') || 'META_APP_ID, META_APP_SECRET'}`
                  : undefined
              }
              onClick={() => void handleConnect()}
            >
              <Link2 className="h-4 w-4" />
              Connect Instagram
            </Button>
          </div>
        }
      />

      {errorParam && (
        <Alert tone="error" title="Instagram connection error">
          {errorParam}
        </Alert>
      )}

      {metaConfig && !metaConfig.configured && (
        <Alert tone="warning" title="Meta App configuration required">
          <p className="text-xs">
            Server environment variables missing:{' '}
            <span className="font-mono font-semibold">
              {metaConfig.missingEnvVars.join(', ')}
            </span>
            . Required Meta permissions:{' '}
            <span className="font-mono">{metaConfig.requiredScopes.join(', ')}</span>.
            No Instagram metrics are fabricated while unconfigured.
          </p>
        </Alert>
      )}

      {metaConfig && (
        <Alert tone="info" title={`Meta Graph API ${metaConfig.graphApiVersion} · Read-only`}>
          <p className="text-xs">{metaConfig.unsupportedNotice}</p>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Meta Connections</CardTitle>
          <CardDescription>
            Encrypted long-lived OAuth tokens (~60-day validity). Refresh before expiry or reconnect if revoked.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {connections.length === 0 ? (
            <EmptyState
              icon={Unplug}
              title="No Meta connections yet"
              description="Connect a Meta account managing your Facebook Page and linked Instagram Professional account."
            />
          ) : (
            <div className="divide-y divide-border-subtle">
              {connections.map((conn) => (
                <div
                  key={conn.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">
                        {conn.metaUserName || conn.metaUserId}
                      </span>
                      <Badge tone={statusTone[conn.status] ?? 'neutral'}>
                        {conn.status}
                      </Badge>
                    </div>
                    <p className="text-muted">
                      Expires:{' '}
                      {conn.tokenExpiresAt
                        ? new Date(conn.tokenExpiresAt).toLocaleDateString()
                        : '—'}{' '}
                      · Last synced:{' '}
                      {conn.lastSyncedAt
                        ? new Date(conn.lastSyncedAt).toLocaleString()
                        : 'Never'}
                    </p>
                    {conn.lastError && (
                      <p className="text-danger-ink">{conn.lastError}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {conn.status === 'ACTIVE' && (
                      <>
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={!canManage}
                          isLoading={busyAction === `refresh-${conn.id}`}
                          onClick={() => void handleRefreshToken(conn)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Refresh Token
                        </Button>
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={!canManage || discovering}
                          onClick={() => void handleDiscover(conn.id)}
                        >
                          Discover
                        </Button>
                      </>
                    )}
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={!canManage || !metaConfig?.configured}
                      isLoading={busyAction === `reconnect-${conn.id}`}
                      onClick={() => void handleConnect(conn.id)}
                    >
                      Reconnect
                    </Button>
                    {conn.status !== 'DISCONNECTED' && (
                      <Button
                        size="xs"
                        variant="danger"
                        disabled={!canManage}
                        isLoading={busyAction === `disconnect-${conn.id}`}
                        onClick={() => void handleDisconnect(conn)}
                      >
                        Disconnect
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {discovered.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Discovered Professional Accounts</CardTitle>
            <CardDescription>
              Map discovered Instagram Business/Creator accounts to this business or a specific location.
              {discoverNotice ? ` ${discoverNotice}` : ''}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {discovered.map((acc) => (
              <div
                key={`${acc.connectionId}:${acc.igUserId}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-subtle p-3 text-xs"
              >
                <div className="flex min-w-0 items-center gap-3">
                  {acc.profilePictureUrl ? (
                    <img
                      src={acc.profilePictureUrl}
                      alt={acc.username}
                      className="h-9 w-9 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-tint text-primary-ink">
                      <Camera className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">@{acc.username}</span>
                      <Badge tone="neutral">{acc.accountType}</Badge>
                      {acc.alreadyMapped && <Badge tone="success">Mapped</Badge>}
                    </div>
                    <p className="text-muted">
                      Page: {acc.facebookPageName} · Followers: {formatNum(acc.followersCount)} · Media: {formatNum(acc.mediaCount)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Location for @${acc.username}`}
                    className="rounded-lg border border-border-input bg-surface px-2.5 py-1.5 text-xs text-ink"
                    value={mapLocations[acc.igUserId] ?? ''}
                    onChange={(e) =>
                      setMapLocations((prev) => ({ ...prev, [acc.igUserId]: e.target.value }))
                    }
                  >
                    <option value="">All locations / Business-wide</option>
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="xs"
                    disabled={!canManage}
                    isLoading={busyAction === `map-${acc.igUserId}`}
                    onClick={() => void handleMap(acc)}
                  >
                    {acc.alreadyMapped ? 'Update Mapping' : 'Map Account'}
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Mapped Accounts</CardTitle>
          <CardDescription>
            Business and location-level Instagram Professional account mappings.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {accounts.length === 0 ? (
            <EmptyState
              icon={Camera}
              title="No Instagram accounts mapped"
              description="Connect a Meta account and click Discover Accounts to map an Instagram Professional profile."
            />
          ) : (
            <div className="space-y-3">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-xs ${
                    selectedAccountId === acc.id
                      ? 'border-primary bg-primary-tint/40'
                      : 'border-border bg-surface'
                  }`}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onClick={() => setSelectedAccountId(acc.id)}
                  >
                    {acc.profilePictureUrl ? (
                      <img
                        src={acc.profilePictureUrl}
                        alt={acc.username}
                        className="h-10 w-10 rounded-full object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-muted text-muted">
                        <Camera className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">@{acc.username}</span>
                        <Badge tone={acc.isActive ? 'success' : 'neutral'}>
                          {acc.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                        <Badge tone="neutral">{acc.accountType}</Badge>
                      </div>
                      <p className="text-muted">
                        {acc.facebookPageName} · Followers: {formatNum(acc.followersCount)} · Last synced:{' '}
                        {acc.lastSyncedAt ? new Date(acc.lastSyncedAt).toLocaleString() : 'Never'}
                      </p>
                      {acc.lastError && <p className="text-danger-ink">{acc.lastError}</p>}
                    </div>
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Mapped location for @${acc.username}`}
                      className="rounded-lg border border-border-input bg-surface px-2.5 py-1.5 text-xs text-ink"
                      value={acc.locationId ?? ''}
                      disabled={!canManage || busyAction === `loc-${acc.id}`}
                      onChange={(e) => void handleUpdateAccountLocation(acc, e.target.value)}
                    >
                      <option value="">Business-wide</option>
                      {locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="xs"
                      variant="danger"
                      disabled={!canManage}
                      isLoading={busyAction === `remove-${acc.id}`}
                      onClick={() => void handleRemoveAccount(acc)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {activeAccounts.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Profile & Media Insights</CardTitle>
                <CardDescription>
                  Live metrics from Meta Graph API v22 (uses <span className="font-mono">views</span> instead of deprecated <span className="font-mono">impressions</span>).
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Select Instagram account"
                  className="rounded-lg border border-border-input bg-surface px-2.5 py-1.5 text-xs text-ink"
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId(e.target.value)}
                >
                  {activeAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      @{a.username}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Date preset"
                  className="rounded-lg border border-border-input bg-surface px-2.5 py-1.5 text-xs text-ink"
                  value={preset}
                  onChange={(e) => setPreset(e.target.value as typeof preset)}
                >
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                  <option value="90d">Last 90 days</option>
                  <option value="custom">Custom range</option>
                </select>
                {preset === 'custom' && (
                  <>
                    <input
                      type="date"
                      aria-label="Start date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="rounded-lg border border-border-input bg-surface px-2.5 py-1.5 text-xs text-ink"
                    />
                    <input
                      type="date"
                      aria-label="End date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="rounded-lg border border-border-input bg-surface px-2.5 py-1.5 text-xs text-ink"
                    />
                  </>
                )}
                <Button
                  size="xs"
                  variant="secondary"
                  isLoading={insightsLoading}
                  onClick={() => void loadInsights(true)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Sync Insights
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {insightsLoading ? (
              <LoadingState label="Fetching Instagram insights…" />
            ) : insightsError ? (
              <ErrorState description={insightsError} onRetry={() => void loadInsights(true)} />
            ) : !insights || insights.status === 'NOT_MAPPED' ? (
              <EmptyState
                icon={Camera}
                title="No active account selected"
                description="Select a mapped Instagram Professional account to view live insights."
              />
            ) : (
              <>
                {insights.warnings.map((w, idx) => (
                  <Alert key={idx} tone="warning">
                    <span className="text-xs">{w}</span>
                  </Alert>
                ))}

                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
                  {[
                    ['Followers', insights.totals.followers],
                    ['Follower Δ', insights.totals.followerCountDelta],
                    ['Reach', insights.totals.reach],
                    ['Views', insights.totals.views],
                    ['Accounts Engaged', insights.totals.accountsEngaged],
                    ['Interactions', insights.totals.totalInteractions],
                  ].map(([label, val]) => (
                    <div
                      key={String(label)}
                      className="rounded-xl border border-border bg-surface-subtle p-3"
                    >
                      <span className="block text-[11px] font-medium uppercase tracking-wide text-muted">
                        {label}
                      </span>
                      <strong className="mt-1 block text-xl font-semibold text-ink tabular-nums">
                        {formatNum(val as number | null)}
                      </strong>
                    </div>
                  ))}
                </div>

                {insights.series.length > 0 && (
                  <div className="h-64 w-full rounded-xl border border-border bg-surface-subtle p-3">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={insights.series}>
                        <CartesianGrid stroke="var(--color-border-subtle)" strokeDasharray="3 3" />
                        <XAxis dataKey="date" tick={{ fill: 'var(--color-muted)', fontSize: 11 }} />
                        <YAxis tick={{ fill: 'var(--color-muted)', fontSize: 11 }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--color-surface-elevated)',
                            borderColor: 'var(--color-border)',
                            color: 'var(--color-ink)',
                            fontSize: 12,
                          }}
                        />
                        <Line type="monotone" dataKey="reach" name="Reach" stroke="var(--chart-brand)" strokeWidth={2} dot={false} />
                        <Line type="monotone" dataKey="followerCountDelta" name="Follower Δ" stroke="var(--color-success)" strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}

                <div>
                  <h3 className="mb-2 text-sm font-semibold text-ink">Recent Media Insights</h3>
                  {insights.media.length === 0 ? (
                    <p className="text-xs text-muted">No recent media returned by Meta Graph API.</p>
                  ) : (
                    <DataTable>
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border text-muted">
                            <th className="px-3 py-2">Media</th>
                            <th className="px-3 py-2">Type</th>
                            <th className="px-3 py-2 text-right">Likes</th>
                            <th className="px-3 py-2 text-right">Comments</th>
                            <th className="px-3 py-2 text-right">Views</th>
                            <th className="px-3 py-2 text-right">Reach</th>
                            <th className="px-3 py-2 text-right">Saves</th>
                            <th className="px-3 py-2 text-right">Shares</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {insights.media.map((m) => (
                            <tr key={m.id}>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-2">
                                  {m.thumbnailUrl && (
                                    <img
                                      src={m.thumbnailUrl}
                                      alt={m.caption?.slice(0, 24) || m.mediaType}
                                      className="h-9 w-9 rounded object-cover"
                                    />
                                  )}
                                  <div className="min-w-0">
                                    <p className="max-w-[220px] truncate text-ink">
                                      {m.caption || 'No caption'}
                                    </p>
                                    {m.permalink && (
                                      <a
                                        href={m.permalink}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
                                      >
                                        View <ExternalLink className="h-3 w-3" />
                                      </a>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className="px-3 py-2">
                                <Badge tone="neutral">{m.mediaType}</Badge>
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-ink">{formatNum(m.likeCount)}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-ink">{formatNum(m.commentsCount)}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-ink">{formatNum(m.views)}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-ink">{formatNum(m.reach)}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-ink">{formatNum(m.saved)}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-ink">{formatNum(m.shares)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </DataTable>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
