import { useEffect, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Globe,
  Link2,
  MapPin,
  Phone,
  RefreshCw,
  RotateCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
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
import {
  PERMISSION_KEYS,
  hasTenantPermission,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { evaluatePostConnectStatus } from '../../lib/google-connection-status';
import {
  AgencyClientStatus,
  GoogleAuthModel,
  GoogleConnectionStatus,
  OrganizationRole,
  type BusinessLocationDetail,
  type SyncJobItem,
} from '../../types/api';

const connTone: Record<
  GoogleConnectionStatus,
  'success' | 'warning' | 'neutral'
> = {
  ACTIVE: 'success',
  REAUTH_REQUIRED: 'warning',
  DISCONNECTED: 'neutral',
};

function formatTime(t?: { hours?: number; minutes?: number }): string {
  if (!t) return '00:00';
  const h = String(t.hours ?? 0).padStart(2, '0');
  const m = String(t.minutes ?? 0).padStart(2, '0');
  return `${h}:${m}`;
}

export function LocationsPage() {
  const { activeOrg, canManageOrg, hasRole } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const effectivePerms = activeOrg?.membership.effectivePermissions;
  const canSync = effectivePerms
    ? hasTenantPermission(effectivePerms, PERMISSION_KEYS.LOCATIONS_ADD)
    : hasRole([
        OrganizationRole.OWNER,
        OrganizationRole.ADMIN,
        OrganizationRole.MANAGER,
        OrganizationRole.BUSINESS_MANAGER,
      ]);

  const [searchParams] = useSearchParams();
  const googleConnectedFlag = searchParams.get('google_connected');
  const googleConnectionIdParam = searchParams.get('connectionId');
  const googleErrorParam = searchParams.get('google_error');

  const [searchQuery, setSearchQuery] = useState('');
  const [accountFilter, setAccountFilter] = useState('');
  const [locationSelection, setLocationSelection] = useState<{ organizationId: string | null; id: string } | null>(null);
  const selectedLocationId = locationSelection?.organizationId === orgId ? locationSelection?.id ?? null : null;
  const setSelectedLocationId = (id: string) => setLocationSelection({ organizationId: orgId, id });
  const [connecting, setConnecting] = useState(false);
  const [syncingLocations, setSyncingLocations] = useState(false);
  const [syncingProfileId, setSyncingProfileId] = useState<string | null>(null);
  const [busyConnId, setBusyConnId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [trackedJob, setTrackedJob] = useState<{
    orgId: string;
    jobId: string;
  } | null>(null);
  const [polledState, setPolledState] = useState<{
    orgId: string;
    jobs: SyncJobItem[];
  } | null>(null);
  const [timedOutOrgId, setTimedOutOrgId] = useState<string | null>(null);
  const [connectAuthModel, setConnectAuthModel] = useState<GoogleAuthModel>(
    GoogleAuthModel.OWNER_OAUTH,
  );
  const [connectClientId, setConnectClientId] = useState('');
  const [purgingRetention, setPurgingRetention] = useState(false);
  const [expandedConnIds, setExpandedConnIds] = useState<Record<string, boolean>>(
    {},
  );

  const { data, loading, error, reload } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [
        status,
        connections,
        accounts,
        locations,
        syncJobs,
        clients,
        retentionAudit,
      ] = await Promise.all([
        googleApi.getStatus(orgId),
        googleApi.listConnections(orgId),
        googleApi.listAccounts(orgId),
        googleApi.listLocations(orgId, {
          ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}),
          ...(accountFilter ? { googleAccountId: accountFilter } : {}),
        }),
        googleApi.listSyncJobs(orgId),
        effectivePerms && !hasTenantPermission(effectivePerms, PERMISSION_KEYS.BUSINESSES_VIEW) ? Promise.resolve([]) : agencyApi.listClients(orgId),
        (effectivePerms ? hasTenantPermission(effectivePerms, PERMISSION_KEYS.SETTINGS_VIEW) : canManageOrg) ? googleApi.getRetentionAudit(orgId) : Promise.resolve(null),
      ]);
      return {
        status,
        connections,
        accounts,
        locations,
        syncJobs,
        clients,
        retentionAudit,
      };
    },
    [orgId, searchQuery, accountFilter, canSync, effectivePerms, canManageOrg],
    { enabled: Boolean(orgId) },
  );

  const {
    data: loadedDetail,
    loading: detailLoading,
    reload: reloadDetail,
  } = useAsyncQuery<BusinessLocationDetail | null>(
    async () => {
      if (!orgId || !selectedLocationId || !data?.locations.some((location) => location.id === selectedLocationId)) return null;
      return googleApi.getLocationDetails(orgId, selectedLocationId);
    },
    [orgId, selectedLocationId, data?.locations],
    { enabled: Boolean(orgId && selectedLocationId && data?.locations.some((location) => location.id === selectedLocationId)) },
  );

  const selectedDetail = loadedDetail && loadedDetail.id === selectedLocationId && data?.locations.some((location) => location.id === loadedDetail.id) ? loadedDetail : null;

  const trackedJobId = trackedJob?.orgId === orgId ? trackedJob.jobId : null;
  const pollingTimedOut = Boolean(orgId && timedOutOrgId === orgId);
  const syncJobs =
    orgId && polledState?.orgId === orgId
      ? polledState.jobs
      : (data?.syncJobs ?? []);

  const hasActiveSyncJobs = syncJobs.some(
    (job) => job.status === 'QUEUED' || job.status === 'RUNNING',
  );

  useEffect(() => {
    if (!orgId || pollingTimedOut || (!hasActiveSyncJobs && !trackedJobId)) {
      return;
    }

    let cancelled = false;
    let consecutiveErrors = 0;
    let ticks = 0;
    const MAX_POLL_TICKS = 120; // 5 minutes safety bound at 2.5s interval

    const pollOnce = async () => {
      if (cancelled) return;
      ticks++;
      if (ticks > MAX_POLL_TICKS) {
        setTimedOutOrgId(orgId);
        setTrackedJob(null);
        setActionInfo(null);
        setActionError(
          'Sync status polling timed out after 5 minutes. Click Refresh to check the latest server job state.',
        );
        return;
      }

      try {
        const jobs = await googleApi.listSyncJobs(orgId);
        if (cancelled) return;
        consecutiveErrors = 0;
        setPolledState({ orgId, jobs });

        if (trackedJobId) {
          const tracked = jobs.find((j) => j.id === trackedJobId);
          if (!tracked) {
            setTrackedJob(null);
            setPolledState(null);
            setActionInfo(null);
            await reload();
            return;
          }
          if (tracked.status === 'COMPLETED') {
            setTrackedJob(null);
            setPolledState(null);
            setActionInfo(null);
            setActionSuccess(
              `Synchronized ${tracked.itemsProcessed} Google item(s) cleanly.`,
            );
            await reload();
            return;
          }
          if (tracked.status === 'PARTIAL') {
            setTrackedJob(null);
            setPolledState(null);
            setActionInfo(null);
            setActionError(
              tracked.errorMessage ??
                'Partial synchronization completed with scope errors. Existing cached data was preserved.',
            );
            await reload();
            return;
          }
          if (tracked.status === 'FAILED') {
            setTrackedJob(null);
            setPolledState(null);
            setActionInfo(null);
            setActionError(tracked.errorMessage ?? 'Google sync job failed.');
            await reload();
            return;
          }
          if (tracked.metadata?.retryScheduled) {
            setActionInfo(
              `Retry scheduled (${tracked.errorMessage ?? 'waiting on rate limit'}).`,
            );
          }
          return;
        }

        const stillActive = jobs.some(
          (j) => j.status === 'QUEUED' || j.status === 'RUNNING',
        );
        if (!stillActive) {
          setPolledState(null);
          setActionInfo(null);
          const latestFinished = jobs[0];
          if (latestFinished?.status === 'FAILED' && latestFinished.errorMessage) {
            setActionError(latestFinished.errorMessage);
          }
          await reload();
        }
      } catch (pollErr) {
        consecutiveErrors++;
        if (consecutiveErrors >= 5 && !cancelled) {
          setTimedOutOrgId(orgId);
          setTrackedJob(null);
          setActionInfo(null);
          setActionError(
            extractApiError(pollErr).message ||
              'Unable to check sync job status. Polling stopped.',
          );
        }
      }
    };

    const interval = window.setInterval(() => {
      void pollOnce();
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [orgId, hasActiveSyncJobs, trackedJobId, pollingTimedOut, reload]);

  if (loading && !data) {
    return <LoadingState label="Loading Google Business Profile workspace..." />;
  }

  const configStatus = data?.status ?? null;
  const connections = data?.connections ?? [];
  const accounts = data?.accounts ?? [];
  const locations = data?.locations ?? [];
  const clients = data?.clients ?? [];
  const retentionAudit = data?.retentionAudit ?? null;

  const handleConnectGoogle = async () => {
    if (!orgId) return;
    setConnecting(true);
    setActionError(null);
    try {
      const { authorizationUrl } = await googleApi.getConnectUrl(
        orgId,
        '/locations',
        {
          authModel: connectAuthModel,
          ...(connectClientId ? { agencyClientId: connectClientId } : {}),
        },
      );
      window.location.href = authorizationUrl;
    } catch (err) {
      setActionError(extractApiError(err).message);
      setConnecting(false);
    }
  };

  const handleReconnectGoogle = async (connectionId: string) => {
    if (!orgId) return;
    setBusyConnId(connectionId);
    setActionError(null);
    try {
      const { authorizationUrl } = await googleApi.getReconnectUrl(
        orgId,
        connectionId,
        '/locations',
      );
      window.location.href = authorizationUrl;
    } catch (err) {
      setActionError(extractApiError(err).message);
      setBusyConnId(null);
    }
  };

  const toggleExpandedConnection = (connectionId: string) => {
    setExpandedConnIds((prev) => ({
      ...prev,
      [connectionId]: !prev[connectionId],
    }));
  };

  const handlePurgeExpiredRetention = async () => {
    if (!orgId) return;
    setPurgingRetention(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await googleApi.purgeExpiredRetention(orgId);
      setActionSuccess(
        `30-day retention cleanup complete: ${res.locationsScrubbed} location(s) scrubbed, ${res.expiredReviewsPurged} review(s), ${res.expiredMediaPurged} media, ${res.expiredPostsPurged} post(s), ${res.expiredMetricsPurged} metric row(s) purged.`,
      );
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setPurgingRetention(false);
    }
  };

  const handleDisconnect = async (connectionId: string) => {
    if (!orgId) return;
    setBusyConnId(connectionId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await googleApi.disconnectConnection(orgId, connectionId);
      setActionSuccess('Google connection disconnected and tokens revoked.');
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyConnId(null);
    }
  };

  const handleSyncConnection = async (connectionId: string) => {
    if (!orgId) return;
    setBusyConnId(connectionId);
    setTimedOutOrgId(null);
    setPolledState(null);
    setActionError(null);
    setActionInfo(null);
    setActionSuccess(null);
    try {
      const result = await googleApi.syncConnection(orgId, connectionId, true);
      if ('connectionId' in result) {
        setActionSuccess(
          `Synced ${result.accountsSynced} GBP account(s) and ${result.locationsSynced} location(s).${
            result.warnings.length > 0
              ? ` Notes: ${result.warnings.join(' | ')}`
              : ''
          }`,
        );
      } else if (result.status === 'COMPLETED') {
        setActionSuccess(
          `Synchronized ${result.itemsProcessed} Google item(s) cleanly.`,
        );
      } else if (result.status === 'FAILED') {
        setActionError(result.errorMessage ?? 'Google connection sync failed.');
      } else {
        setTrackedJob({ orgId, jobId: result.id });
        setActionInfo(
          result.metadata?.retryScheduled
            ? `Sync queued for retry (${result.errorMessage ?? 'waiting on rate limit'}).`
            : 'Background sync queued for this Google account (accounts, locations & reviews).',
        );
      }
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyConnId(null);
    }
  };

  const handleSyncSingleAccount = async (accountId: string) => {
    if (!orgId) return;
    setSyncingLocations(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await googleApi.syncAccount(orgId, accountId, false);
      if ('locationsSynced' in res) {
        setActionSuccess(
          `Synced ${res.locationsSynced} location(s) for account.${
            res.warnings.length > 0 ? ` Notes: ${res.warnings.join(' | ')}` : ''
          }`,
        );
      }
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSyncingLocations(false);
    }
  };

  const handleSyncLocations = async () => {
    if (!orgId) return;
    setSyncingLocations(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await googleApi.syncLocations(orgId, {
        ...(accountFilter ? { googleAccountId: accountFilter } : {}),
      });
      setActionSuccess(
        `Synced ${res.locationsSynced} location(s) across ${res.accountsSynced} account(s).${
          res.warnings.length > 0 ? ` Warnings: ${res.warnings.join(' | ')}` : ''
        }`,
      );
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSyncingLocations(false);
    }
  };

  const handleSyncLocationProfile = async (locationId: string) => {
    if (!orgId || hasActiveSyncJobs) return;
    setSyncingProfileId(locationId);
    setTimedOutOrgId(null);
    setPolledState(null);
    setActionError(null);
    setActionInfo(null);
    setActionSuccess(null);
    try {
      const res = await googleApi.syncLocationProfile(orgId, locationId, true);
      if (res && typeof res === 'object' && 'id' in res && typeof res.id === 'string') {
        setTrackedJob({ orgId, jobId: res.id });
        setActionInfo('Background sync queued for this location (reviews, media, posts & analytics).');
      } else {
        setActionSuccess('Location profile, reviews, media, posts, and metrics synchronized.');
      }
      await Promise.all([reload(), reloadDetail()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSyncingProfileId(null);
    }
  };

  const handleRetryFailedSync = async (locationId?: string) => {
    if (!orgId || hasActiveSyncJobs) return;
    setActionError(null);
    setActionInfo(null);
    setActionSuccess(null);
    try {
      const job = await googleApi.retryFailedSync(orgId, { locationId });
      setTrackedJob({ orgId, jobId: job.id });
      setActionInfo('Queued retry for failed sync scope(s). Previously synced data remains preserved.');
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            Google Accounts &amp; Locations
          </h1>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Connect Google Business Profile accounts, sync locations, and inspect
            verified profile metadata.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setTimedOutOrgId(null);
              setPolledState(null);
              void reload();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          {canSync && (
            <Button
              variant="secondary"
              size="sm"
              isLoading={syncingLocations || hasActiveSyncJobs}
              disabled={accounts.length === 0 || hasActiveSyncJobs}
              onClick={() => void handleSyncLocations()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {hasActiveSyncJobs ? 'Sync Running…' : 'Sync Locations'}
            </Button>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Google Authorization Model"
              value={connectAuthModel}
              onChange={(e) =>
                setConnectAuthModel(e.target.value as GoogleAuthModel)
              }
              className="rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
            >
              <option value={GoogleAuthModel.OWNER_OAUTH}>
                Owner OAuth Authorization
              </option>
              <option value={GoogleAuthModel.AGENCY_MANAGER}>
                Agency Manager Access
              </option>
            </select>
            {clients.length > 0 && (
              <select
                aria-label="Client mapping for Google OAuth"
                value={connectClientId}
                onChange={(e) => setConnectClientId(e.target.value)}
                className="rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
              >
                <option value="">Workspace-wide connection</option>
                {clients
                  .filter((c) => c.status !== AgencyClientStatus.DISCONNECTED)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      Client: {c.name}
                    </option>
                  ))}
              </select>
            )}
            <ContinueWithGoogleButton
              size="sm"
              label={
                connections.length === 0
                  ? 'Continue with Google'
                  : 'Add Google Account'
              }
              isLoading={connecting}
              disabled={!configStatus?.configured}
              onClick={() => void handleConnectGoogle()}
            />
          </div>
        </div>
      </div>

      {(() => {
        const postConnectBanner = evaluatePostConnectStatus({
          googleConnectedFlag,
          connectionId: googleConnectionIdParam,
          googleErrorParam,
          connections,
          syncJobs,
        });
        if (!postConnectBanner) return null;
        return (
          <Alert tone={postConnectBanner.tone} title={postConnectBanner.title}>
            {postConnectBanner.message}
          </Alert>
        );
      })()}
      {(error || actionError) && (
        <Alert tone="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{actionError ?? error}</span>
            {canSync && !hasActiveSyncJobs && actionError && (
              <Button
                size="xs"
                variant="secondary"
                onClick={() => void handleRetryFailedSync(selectedLocationId ?? undefined)}
              >
                <RefreshCw className="h-3 w-3" />
                Retry Failed Scopes
              </Button>
            )}
          </div>
        </Alert>
      )}
      {actionInfo && <Alert tone="info">{actionInfo}</Alert>}
      {actionSuccess && <Alert tone="success">{actionSuccess}</Alert>}

      {configStatus && (!configStatus.configured || configStatus.issues.length > 0) && (
        <Alert
          tone="warning"
          title="Google Cloud OAuth configuration requires attention"
        >
          <ul className="list-disc space-y-0.5 pl-4">
            {configStatus.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </Alert>
      )}

      {/* Connected Google OAuth Connections */}
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Google OAuth Connections</CardTitle>
            <CardDescription>
              Encrypted OAuth 2.0 links scoped to {activeOrg?.organization.name}.
            </CardDescription>
          </div>
          {!canManageOrg && (
            <Badge tone="neutral">
              <ShieldAlert className="mr-1 h-3 w-3" />
              OWNER / ADMIN required to connect
            </Badge>
          )}
        </CardHeader>
        <CardContent>
          {connections.length === 0 ? (
            <EmptyState
              icon={Link2}
              title="No Google account connected"
              description="Connect your Google Business Profile account to retrieve authorized business accounts, locations, profile info, and customer reviews."
              action={
                canManageOrg && configStatus?.configured ? (
                  <ContinueWithGoogleButton
                    size="sm"
                    label="Continue with Google"
                    isLoading={connecting}
                    onClick={() => void handleConnectGoogle()}
                  />
                ) : undefined
              }
            />
          ) : (
            <div className="divide-y divide-[#ECEEF1]">
              {connections.map((conn) => {
                const latestJob = syncJobs.find(
                  (j) =>
                    j.googleConnectionId === conn.id &&
                    (j.jobType === 'ACCOUNTS_SYNC' || j.jobType === 'FULL_SYNC'),
                );
                const isJobActive =
                  !pollingTimedOut &&
                  (latestJob?.status === 'QUEUED' ||
                    latestJob?.status === 'RUNNING');
                const isRetrying =
                  isJobActive && Boolean(latestJob?.metadata?.retryScheduled);
                const attemptLabel =
                  latestJob?.metadata?.attempt && latestJob?.metadata?.maxAttempts
                    ? ` (Attempt ${latestJob.metadata.attempt}/${latestJob.metadata.maxAttempts})`
                    : '';
                const connAccounts =
                  conn.googleAccounts ??
                  accounts.filter((a) => a.googleConnectionId === conn.id);
                const connLocationsCount =
                  conn.locationsCount ??
                  connAccounts.reduce(
                    (sum, a) => sum + (a._count?.locations ?? 0),
                    0,
                  );
                const connAccountIds = new Set(connAccounts.map((a) => a.id));
                const connLocations = locations.filter((l) =>
                  connAccountIds.has(l.googleAccountId),
                );
                const isExpanded = Boolean(expandedConnIds[conn.id]);

                return (
                  <div key={conn.id} className="py-3.5 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleExpandedConnection(conn.id)}
                            className="inline-flex items-center gap-1.5 text-left text-sm font-semibold text-[#17181C] hover:text-[#5E6AD2]"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4 text-[#6B7280]" />
                            ) : (
                              <ChevronRight className="h-4 w-4 text-[#6B7280]" />
                            )}
                            <span>{conn.googleEmail ?? conn.googleSubjectId}</span>
                          </button>
                          <Badge tone={connTone[conn.status]}>{conn.status}</Badge>
                          {conn.authModel && (
                            <Badge tone="neutral">{conn.authModel}</Badge>
                          )}
                          {conn.agencyClient && (
                            <Badge tone="info">
                              Client: {conn.agencyClient.name}
                            </Badge>
                          )}
                          {latestJob && (
                            <Badge
                              tone={
                                latestJob.status === 'COMPLETED'
                                  ? 'success'
                                  : latestJob.status === 'FAILED'
                                    ? 'danger'
                                    : isRetrying
                                      ? 'warning'
                                      : isJobActive
                                        ? 'info'
                                        : 'neutral'
                              }
                            >
                              {latestJob.jobType}: {latestJob.status}
                              {attemptLabel}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 pl-5 text-[11px] text-[#6B7280]">
                          {conn._count?.googleAccounts ?? connAccounts.length}{' '}
                          GBP account(s) ·{' '}
                          <strong className="font-medium text-[#17181C]">
                            {connLocationsCount} location(s)
                          </strong>{' '}
                          · Last sync:{' '}
                          {conn.lastSyncedAt
                            ? new Date(conn.lastSyncedAt).toLocaleString()
                            : 'Never'}
                        </p>
                        {conn.lastError && latestJob?.status !== 'COMPLETED' && (
                          <div className="mt-1.5 ml-5 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1.5 text-[11px] text-[#92400E]">
                            {conn.lastError}
                          </div>
                        )}
                        {latestJob?.status === 'FAILED' &&
                          latestJob.errorMessage &&
                          latestJob.errorMessage !== conn.lastError && (
                            <div className="mt-1.5 ml-5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-[11px] text-[#991B1B]">
                              Sync failed: {latestJob.errorMessage}
                            </div>
                          )}
                        {latestJob?.status !== 'FAILED' &&
                          latestJob?.errorMessage && (
                            <p className="mt-0.5 pl-5 text-[11px] text-[#B45309]">
                              Sync status note: {latestJob.errorMessage}
                            </p>
                          )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {canSync &&
                          conn.status === GoogleConnectionStatus.ACTIVE && (
                            <Button
                              size="sm"
                              variant="secondary"
                              isLoading={busyConnId === conn.id || isJobActive}
                              disabled={busyConnId === conn.id || isJobActive}
                              onClick={() => void handleSyncConnection(conn.id)}
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              {isRetrying
                                ? 'Retrying...'
                                : isJobActive
                                  ? 'Syncing...'
                                  : 'Sync'}
                            </Button>
                          )}
                        {canManageOrg && (
                          <Button
                            size="sm"
                            variant={
                              conn.status === GoogleConnectionStatus.ACTIVE
                                ? 'secondary'
                                : 'primary'
                            }
                            disabled={
                              busyConnId === conn.id ||
                              isJobActive ||
                              !configStatus?.configured
                            }
                            onClick={() => void handleReconnectGoogle(conn.id)}
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                            Reconnect
                          </Button>
                        )}
                        {canManageOrg &&
                          conn.status !== GoogleConnectionStatus.DISCONNECTED && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyConnId === conn.id || isJobActive}
                              onClick={() => void handleDisconnect(conn.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                              Disconnect
                            </Button>
                          )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-3 ml-5 space-y-3 rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEEF1] pb-2 text-[11px] text-[#6B7280]">
                          <span>
                            Connected:{' '}
                            {new Date(conn.connectedAt).toLocaleString()}
                          </span>
                          <span>
                            Last token refresh:{' '}
                            {conn.lastRefreshedAt
                              ? new Date(conn.lastRefreshedAt).toLocaleString()
                              : '—'}
                          </span>
                        </div>

                        <div>
                          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                            GBP Accounts ({connAccounts.length})
                          </p>
                          {connAccounts.length === 0 ? (
                            <p className="text-[11px] text-[#6B7280]">
                              {conn.lastSyncedAt
                                ? 'No Google Business Profile accounts were returned for this Google account.'
                                : 'No GBP accounts synced yet. Click Sync to retrieve accessible accounts.'}
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {connAccounts.map((acct) => (
                                <div
                                  key={acct.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2"
                                >
                                  <div>
                                    <p className="font-medium text-[#17181C]">
                                      {acct.accountName ??
                                        acct.accountResourceName}
                                    </p>
                                    <p className="text-[11px] text-[#6B7280]">
                                      {acct.accountResourceName} ·{' '}
                                      {acct._count?.locations ?? 0} location(s)
                                      {acct.lastSyncError
                                        ? ` · Error: ${acct.lastSyncError}`
                                        : ''}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <Badge tone={connTone[acct.status]}>
                                      {acct.status}
                                    </Badge>
                                    {canSync &&
                                      acct.status ===
                                        GoogleConnectionStatus.ACTIVE && (
                                        <Button
                                          size="sm"
                                          variant="secondary"
                                          disabled={syncingLocations}
                                          onClick={() =>
                                            void handleSyncSingleAccount(acct.id)
                                          }
                                        >
                                          Sync Account
                                        </Button>
                                      )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div>
                          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                            Associated Locations ({connLocations.length})
                          </p>
                          {connLocations.length === 0 ? (
                            <p className="text-[11px] text-[#6B7280]">
                              No accessible business locations stored under this
                              Google connection yet.
                            </p>
                          ) : (
                            <div className="grid gap-1.5 sm:grid-cols-2">
                              {connLocations.map((loc) => (
                                <button
                                  key={loc.id}
                                  type="button"
                                  onClick={() => setSelectedLocationId(loc.id)}
                                  className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-left transition-colors hover:border-[#5E6AD2]/40"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-medium text-[#17181C]">
                                      {loc.name}
                                    </p>
                                    <p className="truncate text-[11px] text-[#6B7280]">
                                      {loc.address ??
                                        loc.primaryCategory ??
                                        loc.googleLocationId}
                                    </p>
                                  </div>
                                  <Badge
                                    tone={loc.isActive ? 'success' : 'neutral'}
                                  >
                                    {loc.totalReviewCount} rev
                                  </Badge>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Authorized GBP Accounts */}
      {accounts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Authorized Business Accounts</CardTitle>
            <CardDescription>
              Accounts returned by Google Account Management API (`v1/accounts`).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#ECEEF1] text-[11px] uppercase tracking-wider text-[#6B7280]">
                    <th className="py-2 pr-4 font-semibold">Account Name</th>
                    <th className="py-2 pr-4 font-semibold">Type / Role</th>
                    <th className="py-2 pr-4 font-semibold">Locations</th>
                    <th className="py-2 pr-4 font-semibold">Status</th>
                    <th className="py-2 font-semibold">Last Sync</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEEF1]">
                  {accounts.map((acct) => (
                    <tr key={acct.id}>
                      <td className="py-2.5 pr-4">
                        <p className="font-medium text-[#17181C]">
                          {acct.accountName ?? acct.accountResourceName}
                        </p>
                        <p className="text-[11px] text-[#6B7280]">
                          {acct.accountResourceName}
                        </p>
                      </td>
                      <td className="py-2.5 pr-4 text-[#4B5563]">
                        {acct.accountType ?? '—'} · {acct.role ?? '—'}
                      </td>
                      <td className="py-2.5 pr-4 text-[#374151]">
                        {acct._count?.locations ?? 0}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge tone={connTone[acct.status]}>{acct.status}</Badge>
                      </td>
                      <td className="py-2.5 text-[#6B7280]">
                        {acct.lastSyncedAt
                          ? new Date(acct.lastSyncedAt).toLocaleString()
                          : 'Never'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Business Locations & Detail Inspector */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Business Locations ({locations.length})</CardTitle>
                <CardDescription>
                  Select a location to inspect address, hours, attributes,
                  media, posts, and performance metrics.
                </CardDescription>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#9CA3AF]" />
                <input
                  type="search"
                  placeholder="Search locations by name, address, or category..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search locations"
                  className="h-9 w-full rounded-lg border border-[#D1D5DB] bg-white pr-3 pl-9 text-xs text-[#17181C] placeholder:text-[#9CA3AF] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
                />
              </div>

              <select
                aria-label="Filter locations by Google account"
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="h-9 rounded-lg border border-[#D1D5DB] bg-white px-3 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
              >
                <option value="">All Google accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.accountName ?? a.accountResourceName}
                  </option>
                ))}
              </select>
            </div>
          </CardHeader>
          <CardContent>
            {locations.length === 0 ? (
              <EmptyState
                icon={MapPin}
                title="No business locations imported"
                description="Connect a Google Business Profile account and click Sync Locations to import authorized locations into PostgreSQL."
              />
            ) : (
              <div className="divide-y divide-[#ECEEF1]">
                {locations.map((loc) => {
                  const isSelected = selectedLocationId === loc.id;
                  return (
                    <div
                      key={loc.id}
                      onClick={() => setSelectedLocationId(loc.id)}
                      className={`cursor-pointer rounded-lg p-3 transition-colors ${
                        isSelected
                          ? 'bg-[#EEF0FF]'
                          : 'hover:bg-[#FAFBFC]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[#17181C]">
                            {loc.name}
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            {loc.primaryCategory ?? 'Uncategorized'} · ID:{' '}
                            {loc.googleLocationId}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {loc.averageRating !== null && (
                            <Badge tone="info">
                              {loc.averageRating.toFixed(1)}★ (
                              {loc.totalReviewCount})
                            </Badge>
                          )}
                          <Badge tone={loc.isActive ? 'success' : 'neutral'}>
                            {loc.isActive ? 'Active' : 'Inactive'}
                          </Badge>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#4B5563]">
                        {loc.address && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 text-[#6B7280]" />
                            {loc.address}
                          </span>
                        )}
                        {loc.phoneNumber && (
                          <span className="flex items-center gap-1">
                            <Phone className="h-3.5 w-3.5 text-[#6B7280]" />
                            {loc.phoneNumber}
                          </span>
                        )}
                        {loc.websiteUri && (
                          <span className="flex items-center gap-1">
                            <Globe className="h-3.5 w-3.5 text-[#6B7280]" />
                            {loc.websiteUri}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Location Details Panel */}
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Location Profile Details</CardTitle>
              <CardDescription>
                Complete synced attributes, hours, and media.
              </CardDescription>
            </div>
            {selectedDetail && canSync && (
              <Button
                size="sm"
                variant="secondary"
                isLoading={syncingProfileId === selectedDetail.id || hasActiveSyncJobs}
                disabled={hasActiveSyncJobs}
                onClick={() => void handleSyncLocationProfile(selectedDetail.id)}
              >
                <RefreshCw className="h-3 w-3" />
                {hasActiveSyncJobs ? 'Syncing…' : 'Sync All'}
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {!selectedLocationId ? (
              <EmptyState
                icon={Building2}
                title="Select a location"
                description="Choose a business location from the list to inspect its operating hours, attributes, media, and posts."
              />
            ) : detailLoading || !selectedDetail ? (
              <LoadingState label="Loading location details..." />
            ) : (
              <div className="space-y-4 text-xs">
                <div>
                  <h4 className="text-sm font-semibold text-[#17181C]">
                    {selectedDetail.name}
                  </h4>
                  <p className="text-[11px] text-[#6B7280]">
                    {selectedDetail.googleResourceName}
                  </p>
                  {selectedDetail.description && (
                    <p className="mt-2 leading-relaxed text-[#374151]">
                      {selectedDetail.description}
                    </p>
                  )}
                </div>

                {selectedDetail.websiteUri && (
                  <a
                    href={selectedDetail.websiteUri}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#5E6AD2] hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" />
                    {selectedDetail.websiteUri}
                  </a>
                )}

                <div className="space-y-1.5 border-t border-[#ECEEF1] pt-3">
                  <p className="flex items-center gap-1.5 font-semibold text-[#17181C]">
                    <Clock className="h-3.5 w-3.5 text-[#6B7280]" />
                    Regular Hours
                  </p>
                  {selectedDetail.regularHours?.periods?.length ? (
                    <ul className="space-y-1 text-[#4B5563]">
                      {selectedDetail.regularHours.periods.map((p, idx) => (
                        <li
                          key={`${p.openDay}-${idx}`}
                          className="flex justify-between"
                        >
                          <span>{p.openDay}</span>
                          <span>
                            {formatTime(p.openTime)} – {formatTime(p.closeTime)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[#6B7280]">No operating hours synced.</p>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 border-t border-[#ECEEF1] pt-3 text-center">
                  <div className="rounded-lg bg-[#FAFBFC] p-2">
                    <p className="text-sm font-semibold text-[#17181C]">
                      {selectedDetail._count?.reviews ?? 0}
                    </p>
                    <p className="text-[10px] text-[#6B7280]">Reviews</p>
                  </div>
                  <div className="rounded-lg bg-[#FAFBFC] p-2">
                    <p className="text-sm font-semibold text-[#17181C]">
                      {selectedDetail._count?.mediaItems ?? 0}
                    </p>
                    <p className="text-[10px] text-[#6B7280]">Media</p>
                  </div>
                  <div className="rounded-lg bg-[#FAFBFC] p-2">
                    <p className="text-sm font-semibold text-[#17181C]">
                      {selectedDetail._count?.posts ?? 0}
                    </p>
                    <p className="text-[10px] text-[#6B7280]">Posts</p>
                  </div>
                </div>

                <div className="border-t border-[#ECEEF1] pt-3 text-[11px] text-[#6B7280]">
                  <p>
                    Profile synced:{' '}
                    {selectedDetail.lastProfileSyncAt
                      ? new Date(selectedDetail.lastProfileSyncAt).toLocaleString()
                      : 'Never'}
                  </p>
                  <p>
                    Reviews synced:{' '}
                    {selectedDetail.lastReviewSyncAt
                      ? new Date(selectedDetail.lastReviewSyncAt).toLocaleString()
                      : 'Never'}
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 30-Day Google API Retention & Compliance Audit */}
      {retentionAudit && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>
                Google API 30-Day Content Retention &amp; Compliance Audit
              </CardTitle>
              <CardDescription>
                Policy cap: {retentionAudit.policyDays} calendar days · Client
                disassociation SLA:{' '}
                {retentionAudit.disassociationSlaBusinessDays} business days
              </CardDescription>
            </div>
            {canManageOrg && (
              <Button
                size="sm"
                variant="secondary"
                isLoading={purgingRetention}
                onClick={() => void handlePurgeExpiredRetention()}
              >
                Purge Expired (&gt;30d) Cache
              </Button>
            )}
          </CardHeader>
          <CardContent className="grid gap-3 text-xs sm:grid-cols-5">
            {(
              [
                ['Locations', retentionAudit.counts.locations],
                ['Reviews', retentionAudit.counts.reviews],
                ['Media', retentionAudit.counts.media],
                ['Posts', retentionAudit.counts.posts],
                ['Metrics', retentionAudit.counts.performanceRows],
              ] as const
            ).map(([label, stat]) => (
              <div
                key={label}
                className="rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] p-3"
              >
                <p className="text-[11px] font-medium text-[#6B7280]">
                  {label}
                </p>
                <p className="mt-1 text-base font-semibold text-[#17181C]">
                  {stat.total}
                </p>
                <p className="mt-0.5 text-[11px] text-[#6B7280]">
                  Expired (&gt;30d):{' '}
                  <strong
                    className={
                      stat.expired > 0 ? 'text-[#B91C1C]' : 'text-[#047857]'
                    }
                  >
                    {stat.expired}
                  </strong>
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
