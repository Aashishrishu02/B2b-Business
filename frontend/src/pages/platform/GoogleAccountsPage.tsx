import { useState } from 'react';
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
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const query = useAsyncQuery(
    () => platformApiService.listGoogleConnections(),
    [],
  );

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
    if (connectionId) setSyncingConnId(connectionId);
    else setSyncingAll(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await platformApiService.syncAllGoogleConnections(connectionId);
      setActionMessage(
        res.queuedCount > 0
          ? `Queued GBP synchronization for ${res.queuedCount} of ${res.totalConnections} active Google account(s).`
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

  const connections = query.data?.connections ?? [];
  const recentJobs = query.data?.recentJobs ?? [];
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
              disabled={connections.length === 0}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync Now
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
          title="Active Google synchronization or authorization issue"
        >
          {unresolvedConnections
            .map(
              (c) =>
                `${c.googleEmail ?? c.googleSubjectId} (${c.organization.name}): ${c.lastError}`,
            )
            .join(' · ')}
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
            <thead className="border-b border-[#ECEEF1] bg-[#FAFBFC] text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              <tr>
                <th className="px-4 py-3">Google Account</th>
                <th className="px-4 py-3">Business Scope</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">GBP Accounts</th>
                <th className="px-4 py-3">Last Sync</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEEF1]">
              {connections.map((conn) => (
                <tr key={conn.id} className="hover:bg-[#FAFBFC]">
                  <td className="px-4 py-3">
                    <p className="font-medium text-[#17181C]">
                      {conn.googleEmail ?? conn.googleSubjectId}
                    </p>
                    {conn.lastError &&
                      (conn.syncHealth === 'FAILED' ||
                        conn.syncHealth === 'PERMISSION_REQUIRED' ||
                        conn.status === 'REAUTH_REQUIRED') && (
                        <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[#DC2626]">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span className="max-w-xs truncate">{conn.lastError}</span>
                        </p>
                      )}
                  </td>
                  <td className="px-4 py-3 text-[#4B5563]">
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
                  <td className="px-4 py-3 tabular-nums text-[#17181C]">
                    {conn.accountsCount}
                  </td>
                  <td className="px-4 py-3 text-[#6B7280]">
                    {conn.lastSyncedAt
                      ? new Date(conn.lastSyncedAt).toLocaleString()
                      : 'Not synced yet'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        variant="secondary"
                        size="xs"
                        isLoading={syncingConnId === conn.id}
                        disabled={conn.status !== 'ACTIVE'}
                        onClick={() => void handleSync(conn.id)}
                      >
                        <RotateCw className="h-3 w-3" />
                        Sync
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
            <div className="divide-y divide-[#ECEEF1]">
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
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
                        ) : isSupersededFailure ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#6B7280]" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5 text-[#6B7280]" />
                        )}
                        <span className="font-medium text-[#17181C]">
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
                      </div>
                      {job.errorMessage && (
                        <p
                          className={`text-[11px] ${
                            isSupersededFailure
                              ? 'text-[#6B7280]'
                              : 'text-[#DC2626]'
                          }`}
                        >
                          {job.errorMessage}
                        </p>
                      )}
                    </div>
                    <span className="text-[11px] text-[#6B7280] tabular-nums">
                      {new Date(job.createdAt).toLocaleString()}
                    </span>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
