import type { GoogleConnectionItem, SyncJobItem } from '../types/api';

export interface PostConnectBanner {
  tone: 'success' | 'info' | 'warning' | 'error';
  title: string;
  message: string;
}

/**
 * Evaluates post-OAuth callback state honestly: never reports GBP synchronization
 * as successful if the sync job failed or the connection carries an API/quota error.
 */
export function evaluatePostConnectStatus(params: {
  googleConnectedFlag: string | null;
  connectionId: string | null;
  googleErrorParam: string | null;
  connections: GoogleConnectionItem[];
  syncJobs: SyncJobItem[];
}): PostConnectBanner | null {
  const {
    googleConnectedFlag,
    connectionId,
    googleErrorParam,
    connections,
    syncJobs,
  } = params;

  if (googleErrorParam) {
    return {
      tone: 'error',
      title: 'Google connection failed',
      message: googleErrorParam,
    };
  }

  if (googleConnectedFlag !== '1') {
    return null;
  }

  const conn =
    (connectionId
      ? connections.find((item) => item.id === connectionId)
      : undefined) ?? connections[0];

  const latestSyncJob = syncJobs.find(
    (job) =>
      (!connectionId || job.googleConnectionId === connectionId) &&
      (job.jobType === 'FULL_SYNC' || job.jobType === 'ACCOUNTS_SYNC'),
  );

  const accountLabel = conn?.googleEmail ?? 'Your Google account';

  if (
    latestSyncJob &&
    (latestSyncJob.status === 'QUEUED' || latestSyncJob.status === 'RUNNING')
  ) {
    return {
      tone: 'info',
      title: 'Google OAuth authorized — syncing Business Profile data',
      message: latestSyncJob.metadata?.retryScheduled
        ? `${accountLabel} authorized. Sync retry scheduled (${latestSyncJob.errorMessage ?? 'waiting on Google API rate limit'}).`
        : `${accountLabel} authorized. Retrieving accessible Google Business Profile accounts and locations...`,
    };
  }

  if (latestSyncJob?.status === 'PARTIAL') {
    const partialError = latestSyncJob.errorMessage ?? conn?.lastError;
    return {
      tone: 'warning',
      title: 'Google account connected with partial GBP synchronization',
      message: partialError
        ? `${accountLabel} authorized and synced available scopes, but some scopes reported errors: ${partialError}`
        : `${accountLabel} authorized, though some Google Business Profile sync scopes could not complete.`,
    };
  }

  const syncError =
    latestSyncJob?.status === 'FAILED'
      ? (latestSyncJob.errorMessage ?? conn?.lastError)
      : latestSyncJob?.status === 'COMPLETED'
        ? null
        : conn?.lastError;

  if (syncError) {
    return {
      tone: 'warning',
      title: 'Google account authorized, but GBP synchronization failed',
      message: `${accountLabel} completed Google OAuth, however Google Business Profile data could not be synced yet: ${syncError}`,
    };
  }

  if (latestSyncJob && latestSyncJob.status === 'COMPLETED') {
    const accountsCount =
      conn?._count?.googleAccounts ?? conn?.googleAccounts?.length ?? 0;
    const locationsCount = conn?.locationsCount ?? 0;

    if (accountsCount === 0 && locationsCount === 0) {
      return {
        tone: 'info',
        title: 'Google account authorized (0 GBP accounts returned)',
        message: `${accountLabel} completed OAuth and synced cleanly, but Google returned no accessible Google Business Profile accounts for this login.`,
      };
    }

    return {
      tone: 'success',
      title: 'Google Business Profile connected and synced',
      message: `${accountLabel} is connected with ${accountsCount} GBP account(s) and ${locationsCount} location(s).`,
    };
  }

  return {
    tone: 'info',
    title: 'Google OAuth authorized — preparing sync',
    message: `${accountLabel} completed OAuth authorization. Checking Google Business Profile account and location synchronization...`,
  };
}
