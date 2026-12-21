import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Link2,
  Plus,
  RefreshCw,
  RotateCw,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { extractApiError } from '../../api/errors';
import { platformApiService } from '../../api/platform.api';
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
import { DataTable } from '../../components/ui/DataTable';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { PageHeader } from '../../components/ui/PageHeader';
import { SkeletonTable } from '../../components/ui/LoadingState';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';

const connTone: Record<string, 'success' | 'warning' | 'danger' | 'primary' | 'neutral'> = {
  SYNCED: 'success',
  PARTIAL: 'warning',
  CONNECTED: 'success',
  ACTIVE: 'success',
  SYNCING: 'primary',
  FAILED: 'danger',
  PERMISSION_REQUIRED: 'warning',
  REAUTH_REQUIRED: 'warning',
  DISCONNECTED: 'neutral',
};

const jobTone: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'primary'> = {
  COMPLETED: 'success',
  RUNNING: 'primary',
  QUEUED: 'info' as 'primary',
  PARTIAL: 'warning',
  FAILED: 'danger',
};

export function GoogleAccountsPage() {
  const { activeBusinessId, gbpAuthNotice, clearGbpAuthNotice } = usePlatformAuth();
  const [searchParams] = useSearchParams();
  const googleConnectedParam = searchParams.get('google_connected');
  const googleErrorParam = searchParams.get('google_error');

  const [connecting, setConnecting] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingConnId, setSyncingConnId] = useState<string | null>(null);
  const [retryingFailedId, setRetryingFailedId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const query = useAsyncQuery(
    () => platformApiService.listGoogleConnections(),
    [],
    { cacheKey: 'platform-google-connections' },
  );

  const connections = query.data?.connections ?? [];
  const recentJobs = query.data?.recentJobs ?? [];
  const isAnyJobActive =
    connections.some((c) => c.syncHealth === 'SYNCING') ||
    recentJobs.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING');

  const reloadConnections = query.reload;
  useEffect(() => {
    if (!isAnyJobActive) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void reloadConnections();
      }
    }, 4000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isAnyJobActive, reloadConnections]);

  const handleConnectNew = async () => {
    setConnecting(true);
    setActionError(null);
    try {
      const res = await platformApiService.connectGoogleAccount({
        ...(activeBusinessId ? { organizationId: activeBusinessId } : {}),
        returnPath: '/google-accounts',
      });
      window.location.assign(res.authorizationUrl);
    } catch (err) {
      setActionError(extractApiError(err).message);
      setConnecting(false);
    }
  };

  const handleReconnect = async (connectionId: string, organizationId: string) => {
    setConnecting(true);
    setActionError(null);
    try {
      const res = await platformApiService.connectGoogleAccount({
        organizationId,
        reconnectConnectionId: connectionId,
        returnPath: '/google-accounts',
      });
      window.location.assign(res.authorizationUrl);
    } catch (err) {
      setActionError(extractApiError(err).message);
      setConnecting(false);
    }
  };

  const handleSync = async (connectionId?: string) => {
    if (isAnyJobActive && !connectionId) return;
    if (connectionId) setSyncingConnId(connectionId);
    else setSyncingAll(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await platformApiService.syncAllGoogleConnections(connectionId);
      const reused = res.jobs.filter((j) => j.deduplicated).length;
      setActionMessage(
        res.queuedCount > 0
          ? reused === res.queuedCount
            ? 'Synchronization is already active for the selected Google connection(s).'
            : `Queued GBP synchronization for ${res.queuedCount} of ${res.totalConnections} active Google account(s).`
          : 'No active Google connections found to synchronize.',
      );
      await query.reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSyncingAll(false);
      setSyncingConnId(null);
    }
  };

  const handleRetryFailed = async (connectionId?: string, jobId?: string) => {
    const key = jobId ?? connectionId ?? 'all';
    setRetryingFailedId(key);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await platformApiService.retryFailedGoogleSync({
        connectionId,
        jobId,
      });
      setActionMessage(
        res.queuedCount > 0
          ? `Queued targeted retry for failed scope(s) across ${res.queuedCount} connection(s). Previously synced data remains preserved.`
          : 'No failed or partial scopes found to retry.',
      );
      await query.reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setRetryingFailedId(null);
    }
  };

  const unresolvedConnections = connections.filter(
    (c) =>
      (c.syncHealth === 'FAILED' ||
        c.syncHealth === 'PARTIAL' ||
        c.syncHealth === 'PERMISSION_REQUIRED' ||
        c.status === 'REAUTH_REQUIRED') &&
      Boolean(c.lastError),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Google Accounts & GBP Sync"
        description="Connect multiple Google accounts, inspect OAuth status, and manage Google Business Profile synchronization."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleSync()}
              isLoading={syncingAll}
              disabled={connections.length === 0 || isAnyJobActive}
              title={isAnyJobActive ? 'Synchronization is already active in the background' : undefined}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {isAnyJobActive ? 'Sync in Progress…' : 'Sync Now'}
            </Button>
            <ContinueWithGoogleButton
              size="sm"
              label="Connect Another Google Account"
              isLoading={connecting}
              onClick={() => void handleConnectNew()}
            />
          </>
        }
      />

      {gbpAuthNotice && (
        <Alert
          tone={gbpAuthNotice.granted ? 'info' : 'warning'}
          title={
            gbpAuthNotice.granted
              ? 'Google authentication & GBP authorization succeeded'
              : 'GBP permissions required'
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{gbpAuthNotice.message}</span>
            <button
              type="button"
              onClick={clearGbpAuthNotice}
              className="text-xs font-medium underline underline-offset-2"
            >
              Dismiss
            </button>
          </div>
        </Alert>
      )}

      {googleConnectedParam === '1' && (
        <Alert tone="success" title="Google account connected">
          OAuth credentials were encrypted and saved, and an initial GBP sync
          job has been queued.
        </Alert>
      )}

      {(googleErrorParam || actionError) && (
        <Alert tone="error" title="Google connection error">
          {actionError ?? googleErrorParam}
        </Alert>
      )}

      {actionMessage && <Alert tone="info">{actionMessage}</Alert>}

      {unresolvedConnections.length > 0 && (
        <Alert
          tone="warning"
          title="Partial synchronization or authorization notice"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {unresolvedConnections
                .map(
                  (c) =>
                    `${c.googleEmail ?? c.googleSubjectId} (${c.organization.name}): ${c.lastError}`,
                )
                .join(' · ')}
            </span>
            <Button
              size="xs"
              variant="secondary"
              isLoading={retryingFailedId === 'all'}
              disabled={isAnyJobActive || Boolean(retryingFailedId)}
              onClick={() => void handleRetryFailed()}
            >
              <RotateCw className="h-3 w-3" />
              Retry Failed Scopes
            </Button>
          </div>
        </Alert>
      )}

      {query.loading ? (
        <SkeletonTable rows={4} />
      ) : query.error ? (
        <ErrorState
          description={query.error}
          onRetry={() => void query.reload()}
        />
      ) : connections.length === 0 ? (
        <EmptyState
          icon={Link2}
          title="No Google accounts connected"
          description="Connect an authorized Google account to discover accessible Google Business Profile accounts, locations, and customer reviews."
          action={
            <ContinueWithGoogleButton
              size="sm"
              label="Connect Google Account"
              isLoading={connecting}
              onClick={() => void handleConnectNew()}
            />
          }
        />
      ) : (
        <DataTable>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border-subtle bg-surface-subtle text-[11px] font-medium uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-3">Google Account</th>
                <th className="px-4 py-3">Business Scope</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">GBP Accounts</th>
                <th className="px-4 py-3">Last Sync</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {connections.map((conn) => (
                <tr key={conn.id} className="hover:bg-surface-subtle">
                  <td className="px-4 py-3">
                    <p className="font-medium text-ink">
                      {conn.googleEmail ?? conn.googleSubjectId}
                    </p>
                    {conn.lastError &&
                      (conn.syncHealth === 'FAILED' ||
                        conn.syncHealth === 'PERMISSION_REQUIRED' ||
                        conn.status === 'REAUTH_REQUIRED') && (
                        <p className="mt-0.5 flex items-center gap-1 text-[11px] text-danger-ink">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span className="max-w-xs truncate">{conn.lastError}</span>
                        </p>
                      )}
                  </td>
                  <td className="px-4 py-3 text-ink-secondary">
                    {conn.organization.name}
                  </td>
                  <td className="px-4 py-3">
                    <Badge
                      tone={
                        connTone[conn.syncHealth ?? conn.status] ?? 'neutral'
                      }
                      dot
                    >
                      {conn.syncHealthLabel ?? conn.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-ink">
                    {conn.accountsCount}
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {conn.lastSyncedAt
                      ? new Date(conn.lastSyncedAt).toLocaleString()
                      : 'Not synced yet'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      {(conn.syncHealth === 'PARTIAL' || conn.syncHealth === 'FAILED') &&
                        conn.status === 'ACTIVE' && (
                          <Button
                            variant="secondary"
                            size="xs"
                            isLoading={retryingFailedId === conn.id}
                            disabled={isAnyJobActive || Boolean(retryingFailedId)}
                            onClick={() => void handleRetryFailed(conn.id)}
                          >
                            <RotateCw className="h-3 w-3" />
                            Retry Failed
                          </Button>
                        )}
                      <Button
                        variant="secondary"
                        size="xs"
                        isLoading={syncingConnId === conn.id || conn.syncHealth === 'SYNCING'}
                        disabled={conn.status !== 'ACTIVE' || conn.syncHealth === 'SYNCING'}
                        title={conn.syncHealth === 'SYNCING' ? 'Sync already running for this connection' : undefined}
                        onClick={() => void handleSync(conn.id)}
                      >
                        <RotateCw className="h-3 w-3" />
                        {conn.syncHealth === 'SYNCING' ? 'Syncing…' : 'Sync'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          void handleReconnect(conn.id, conn.organizationId)
                        }
                      >
                        <Plus className="h-3 w-3" />
                        Reconnect
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTable>
      )}

      {recentJobs.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Recent Synchronization Jobs</CardTitle>
            <CardDescription>
              Honest BullMQ synchronization status including Google API quota or
              permission blockers.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-border-subtle">
              {recentJobs.slice(0, 10).map((job) => {
                const isSupersededFailure =
                  job.status === 'FAILED' && Boolean(job.superseded);
                return (
                  <div
                    key={job.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {job.status === 'COMPLETED' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-success-ink" />
                        ) : isSupersededFailure ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-muted" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5 text-muted" />
                        )}
                        <span className="font-medium text-ink">
                          {job.jobType}
                        </span>
                        <Badge
                          tone={
                            isSupersededFailure
                              ? 'neutral'
                              : (jobTone[job.status] ?? 'neutral')
                          }
                        >
                          {job.status}
                        </Badge>
                        {isSupersededFailure && (
                          <Badge tone="neutral">
                            Superseded by newer sync
                          </Badge>
                        )}
                        {job.metadata?.retryScheduled && (
                          <Badge tone="warning">
                            Retry #{job.metadata.attempt ?? 1}/{job.metadata.maxAttempts ?? 5}
                            {job.metadata.retryAfterSeconds ? ` in ${job.metadata.retryAfterSeconds}s` : ''}
                          </Badge>
                        )}
                      </div>
                      {job.metadata?.scopeSummary?.succeededScopes?.length ? (
                        <p className="text-[11px] text-success-ink">
                          Synced: {job.metadata.scopeSummary.succeededScopes.join(', ')}
                        </p>
                      ) : null}
                      {job.errorMessage && (
                        <p
                          className={`text-[11px] ${
                            isSupersededFailure
                              ? 'text-muted'
                              : job.metadata?.retryScheduled
                                ? 'text-warning-ink'
                                : 'text-danger-ink'
                          }`}
                        >
                          {job.errorMessage}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {(job.status === 'PARTIAL' || job.status === 'FAILED') &&
                        !isSupersededFailure && (
                          <Button
                            size="xs"
                            variant="secondary"
                            isLoading={retryingFailedId === job.id}
                            disabled={isAnyJobActive || Boolean(retryingFailedId)}
                            onClick={() =>
                              void handleRetryFailed(job.googleConnectionId ?? undefined, job.id)
                            }
                          >
                            Retry Failed
                          </Button>
                        )}
                      <span className="text-[11px] text-muted tabular-nums">
                        {new Date(job.createdAt).toLocaleString()}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Instagram Professional Accounts</CardTitle>
              <CardDescription>
                Connect Meta Instagram Business or Creator accounts linked to a Facebook Page for read-only profile and media insights.
              </CardDescription>
            </div>
            <ButtonLink to="/instagram" size="sm" variant="secondary">
                <Link2 className="h-4 w-4" />
                Manage Instagram
              </ButtonLink>
          </div>
        </CardHeader>
      </Card>
    </div>
  );
}
