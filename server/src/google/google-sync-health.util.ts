export type SyncScope =
  | 'ACCOUNTS'
  | 'LOCATIONS'
  | 'REVIEWS'
  | 'POSTS'
  | 'MEDIA'
  | 'ANALYTICS';

export const ALL_SYNC_SCOPES: SyncScope[] = [
  'ACCOUNTS',
  'LOCATIONS',
  'REVIEWS',
  'POSTS',
  'MEDIA',
  'ANALYTICS',
];

export type ConnectionSyncHealthState =
  | 'SYNCED'
  | 'PARTIAL'
  | 'CONNECTED'
  | 'SYNCING'
  | 'FAILED'
  | 'DISCONNECTED'
  | 'PERMISSION_REQUIRED';

export interface SyncHealthConnectionInput {
  id: string;
  organizationId: string;
  status: string;
  lastError: string | null;
  lastSyncedAt: Date | string | null;
}

export interface SyncHealthJobInput {
  id: string;
  organizationId: string;
  googleConnectionId: string | null;
  jobType: string;
  status: string;
  errorMessage: string | null;
  startedAt: Date | string | null;
  completedAt: Date | string | null;
  createdAt: Date | string;
  metadata?: unknown;
}

export interface UnresolvedScopeError {
  scope: SyncScope;
  jobId: string;
  message: string;
  failedAt: Date | null;
}

export interface DerivedConnectionSyncHealth {
  syncHealth: ConnectionSyncHealthState;
  syncHealthLabel: string;
  lastSyncedAt: Date | null;
  activeError: string | null;
  unresolvedScopes: SyncScope[];
  succeededScopes: SyncScope[];
}

const STALE_ACTIVE_JOB_MS = 15 * 60 * 1000;

const VALID_SCOPES = new Set<string>(ALL_SYNC_SCOPES);

function normalizeScopeList(raw: unknown): SyncScope[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<SyncScope>();
  for (const item of raw) {
    if (typeof item === 'string' && VALID_SCOPES.has(item)) {
      seen.add(item as SyncScope);
    }
  }
  return Array.from(seen);
}

function defaultScopesForJobType(jobType: string): SyncScope[] {
  switch (jobType) {
    case 'ACCOUNTS_SYNC':
      return ['ACCOUNTS'];
    case 'LOCATIONS_SYNC':
      return ['ACCOUNTS', 'LOCATIONS'];
    case 'REVIEWS_SYNC':
      return ['REVIEWS'];
    case 'POSTS_SYNC':
      return ['POSTS'];
    case 'MEDIA_SYNC':
      return ['MEDIA'];
    case 'PERFORMANCE_SYNC':
      return ['ANALYTICS'];
    case 'FULL_SYNC':
    default:
      return [...ALL_SYNC_SCOPES];
  }
}

export function extractJobScopeOutcomes(job: SyncHealthJobInput): {
  succeededScopes: SyncScope[];
  failedScopes: SyncScope[];
  scopeErrors: Partial<Record<SyncScope, string>>;
} {
  const meta =
    job.metadata &&
    typeof job.metadata === 'object' &&
    !Array.isArray(job.metadata)
      ? (job.metadata as Record<string, unknown>)
      : null;
  const summary =
    meta &&
    meta.scopeSummary &&
    typeof meta.scopeSummary === 'object' &&
    !Array.isArray(meta.scopeSummary)
      ? (meta.scopeSummary as Record<string, unknown>)
      : null;

  if (summary) {
    const succeededScopes = normalizeScopeList(summary.succeededScopes);
    const failedScopes = normalizeScopeList(summary.failedScopes);
    const rawErrors =
      summary.scopeErrors &&
      typeof summary.scopeErrors === 'object' &&
      !Array.isArray(summary.scopeErrors)
        ? (summary.scopeErrors as Record<string, unknown>)
        : {};
    const scopeErrors: Partial<Record<SyncScope, string>> = {};
    for (const scope of failedScopes) {
      const msg = rawErrors[scope];
      if (typeof msg === 'string' && msg.trim()) {
        scopeErrors[scope] = msg.trim();
      } else if (job.errorMessage) {
        scopeErrors[scope] = job.errorMessage;
      }
    }
    if (succeededScopes.length > 0 || failedScopes.length > 0) {
      return { succeededScopes, failedScopes, scopeErrors };
    }
  }

  const scopes = defaultScopesForJobType(job.jobType);
  if (job.status === 'COMPLETED') {
    return { succeededScopes: scopes, failedScopes: [], scopeErrors: {} };
  }
  if (job.status === 'FAILED') {
    const scopeErrors: Partial<Record<SyncScope, string>> = {};
    if (job.errorMessage) {
      for (const scope of scopes) {
        scopeErrors[scope] = job.errorMessage;
      }
    }
    return { succeededScopes: [], failedScopes: scopes, scopeErrors };
  }
  if (job.status === 'PARTIAL') {
    // A PARTIAL job without explicit scopeSummary cannot be assumed to have
    // cleared all scopes; treat non-location scopes as unresolved unless explicitly reported.
    const failedScopes: SyncScope[] = ['REVIEWS', 'POSTS', 'MEDIA', 'ANALYTICS'];
    const succeededScopes: SyncScope[] = ['ACCOUNTS', 'LOCATIONS'];
    const scopeErrors: Partial<Record<SyncScope, string>> = {};
    if (job.errorMessage) {
      for (const scope of failedScopes) {
        scopeErrors[scope] = job.errorMessage;
      }
    }
    return { succeededScopes, failedScopes, scopeErrors };
  }

  return { succeededScopes: [], failedScopes: [], scopeErrors: {} };
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

function jobTimestampMs(job: SyncHealthJobInput): number {
  return (
    toDate(job.completedAt)?.getTime() ??
    toDate(job.startedAt)?.getTime() ??
    toDate(job.createdAt)?.getTime() ??
    0
  );
}

function jobMatchesConnection(
  job: SyncHealthJobInput,
  conn: SyncHealthConnectionInput,
): boolean {
  return (
    job.googleConnectionId === conn.id ||
    (!job.googleConnectionId && job.organizationId === conn.organizationId)
  );
}

function formatUnresolvedSummary(
  unresolved: Map<SyncScope, UnresolvedScopeError>,
): string | null {
  if (unresolved.size === 0) return null;
  const parts: string[] = [];
  for (const [scope, info] of unresolved.entries()) {
    parts.push(`${scope}: ${info.message}`);
  }
  return parts.join(' | ');
}

/**
 * Derives current Google connection health from the latest relevant sync result
 * per scope so recovered scopes clear while PARTIAL or failed scopes stay visible.
 */
export function deriveConnectionSyncHealth(
  conn: SyncHealthConnectionInput,
  jobs: SyncHealthJobInput[],
  nowMs = Date.now(),
): DerivedConnectionSyncHealth {
  const connJobs = jobs
    .filter((job) => jobMatchesConnection(job, conn))
    .sort((a, b) => jobTimestampMs(b) - jobTimestampMs(a));

  const latestCompletedOrPartialJob = connJobs.find(
    (job) => job.status === 'COMPLETED' || job.status === 'PARTIAL',
  );
  const latestFinishedJob = connJobs.find(
    (job) =>
      job.status === 'COMPLETED' ||
      job.status === 'PARTIAL' ||
      job.status === 'FAILED',
  );
  const latestRunningJob = connJobs.find(
    (job) => job.status === 'RUNNING' || job.status === 'QUEUED',
  );

  const connSyncedDate = toDate(conn.lastSyncedAt);
  const jobSyncedDate = toDate(
    latestCompletedOrPartialJob?.completedAt ??
      latestCompletedOrPartialJob?.createdAt,
  );
  const lastSyncedAt =
    connSyncedDate && jobSyncedDate
      ? connSyncedDate.getTime() >= jobSyncedDate.getTime()
        ? connSyncedDate
        : jobSyncedDate
      : (connSyncedDate ?? jobSyncedDate ?? null);

  const normalizedStatus = String(conn.status || '').toUpperCase();

  if (normalizedStatus === 'DISCONNECTED') {
    return {
      syncHealth: 'DISCONNECTED',
      syncHealthLabel: 'Disconnected',
      lastSyncedAt,
      activeError: null,
      unresolvedScopes: [],
      succeededScopes: [],
    };
  }

  if (
    normalizedStatus === 'REAUTH_REQUIRED' ||
    normalizedStatus === 'REVOKED' ||
    normalizedStatus === 'EXPIRED' ||
    normalizedStatus === 'PERMISSION_REQUIRED'
  ) {
    return {
      syncHealth: 'PERMISSION_REQUIRED',
      syncHealthLabel: 'Permission Required',
      lastSyncedAt,
      activeError:
        conn.lastError ||
        (latestFinishedJob?.status === 'FAILED' ||
        latestFinishedJob?.status === 'PARTIAL'
          ? latestFinishedJob.errorMessage
          : null) ||
        'Google authorization expired or permissions are required.',
      unresolvedScopes: [],
      succeededScopes: [],
    };
  }

  // Evaluate latest outcome per scope from newest finished job to oldest.
  const settledScopes = new Set<SyncScope>();
  const succeededScopeSet = new Set<SyncScope>();
  const unresolvedScopeMap = new Map<SyncScope, UnresolvedScopeError>();

  const finishedJobs = connJobs.filter(
    (job) =>
      job.status === 'COMPLETED' ||
      job.status === 'PARTIAL' ||
      job.status === 'FAILED',
  );

  for (const job of finishedJobs) {
    const { succeededScopes, failedScopes, scopeErrors } =
      extractJobScopeOutcomes(job);

    for (const scope of succeededScopes) {
      if (!settledScopes.has(scope)) {
        settledScopes.add(scope);
        succeededScopeSet.add(scope);
      }
    }

    for (const scope of failedScopes) {
      if (!settledScopes.has(scope)) {
        settledScopes.add(scope);
        unresolvedScopeMap.set(scope, {
          scope,
          jobId: job.id,
          message:
            scopeErrors[scope] ||
            job.errorMessage ||
            `${scope} synchronization failed`,
          failedAt: toDate(job.completedAt ?? job.createdAt),
        });
      }
    }
  }

  const unresolvedScopes = Array.from(unresolvedScopeMap.keys());
  const succeededScopes = Array.from(succeededScopeSet);
  const latestFinishedMs = latestFinishedJob
    ? jobTimestampMs(latestFinishedJob)
    : 0;

  const activeSyncJob =
    latestRunningJob &&
    jobTimestampMs(latestRunningJob) >= latestFinishedMs &&
    nowMs -
      (toDate(latestRunningJob.startedAt ?? latestRunningJob.createdAt)?.getTime() ??
        0) <=
      STALE_ACTIVE_JOB_MS
      ? latestRunningJob
      : null;

  if (activeSyncJob) {
    const activeMeta =
      activeSyncJob.metadata &&
      typeof activeSyncJob.metadata === 'object' &&
      !Array.isArray(activeSyncJob.metadata)
        ? (activeSyncJob.metadata as Record<string, unknown>)
        : null;
    const retryScheduled = Boolean(activeMeta?.retryScheduled);
    return {
      syncHealth: 'SYNCING',
      syncHealthLabel: 'Syncing',
      lastSyncedAt,
      activeError: retryScheduled ? (activeSyncJob.errorMessage ?? null) : null,
      unresolvedScopes,
      succeededScopes,
    };
  }

  const lastSyncedMs = lastSyncedAt?.getTime() ?? 0;

  if (
    latestFinishedJob?.status === 'FAILED' &&
    (jobTimestampMs(latestFinishedJob) >= lastSyncedMs ||
      unresolvedScopes.length > 0) &&
    succeededScopes.length === 0
  ) {
    return {
      syncHealth: 'FAILED',
      syncHealthLabel: 'Failed',
      lastSyncedAt,
      activeError:
        latestFinishedJob.errorMessage ??
        conn.lastError ??
        'Synchronization failed',
      unresolvedScopes,
      succeededScopes,
    };
  }

  if (
    latestFinishedJob?.status === 'PARTIAL' ||
    unresolvedScopes.length > 0
  ) {
    const summaryError =
      formatUnresolvedSummary(unresolvedScopeMap) ||
      (latestFinishedJob?.status === 'PARTIAL'
        ? latestFinishedJob.errorMessage
        : null) ||
      conn.lastError ||
      'Some synchronization scopes failed and require attention.';

    return {
      syncHealth: 'PARTIAL',
      syncHealthLabel: 'Connected / Partially Synced',
      lastSyncedAt,
      activeError: summaryError,
      unresolvedScopes,
      succeededScopes,
    };
  }

  if (latestCompletedOrPartialJob || lastSyncedAt) {
    return {
      syncHealth: 'SYNCED',
      syncHealthLabel: 'Connected / Synced Successfully',
      lastSyncedAt,
      activeError: null,
      unresolvedScopes: [],
      succeededScopes,
    };
  }

  if (conn.lastError) {
    return {
      syncHealth: 'FAILED',
      syncHealthLabel: 'Failed',
      lastSyncedAt,
      activeError: conn.lastError,
      unresolvedScopes,
      succeededScopes,
    };
  }

  return {
    syncHealth: 'CONNECTED',
    syncHealthLabel: 'Connected',
    lastSyncedAt,
    activeError: null,
    unresolvedScopes: [],
    succeededScopes: [],
  };
}

export function annotateSyncJobs<T extends SyncHealthJobInput>(
  connections: SyncHealthConnectionInput[],
  jobs: T[],
): Array<T & { superseded: boolean; supersededByJobId: string | null }> {
  return jobs.map((job) => {
    if (job.status !== 'FAILED' && job.status !== 'PARTIAL') {
      return { ...job, superseded: false, supersededByJobId: null };
    }

    const failedMs = jobTimestampMs(job);
    const { failedScopes } = extractJobScopeOutcomes(job);
    if (failedScopes.length === 0) {
      return { ...job, superseded: false, supersededByJobId: null };
    }

    const matchingConn = connections.find((c) => jobMatchesConnection(job, c));
    const newerSuccessCandidates = jobs
      .filter((candidate) => {
        if (candidate.id === job.id) return false;
        if (candidate.status !== 'COMPLETED' && candidate.status !== 'PARTIAL') {
          return false;
        }
        const sameConn = job.googleConnectionId
          ? candidate.googleConnectionId === job.googleConnectionId ||
            (!candidate.googleConnectionId &&
              candidate.organizationId === job.organizationId)
          : candidate.organizationId === job.organizationId;
        return sameConn && jobTimestampMs(candidate) > failedMs;
      })
      .sort((a, b) => jobTimestampMs(a) - jobTimestampMs(b));

    const recoveringJobIds = new Set<string>();
    const recoveredAllFailedScopes = failedScopes.every((failedScope) => {
      const recovery = newerSuccessCandidates.find((candidate) => {
        const { succeededScopes } = extractJobScopeOutcomes(candidate);
        return succeededScopes.includes(failedScope);
      });
      if (recovery) {
        recoveringJobIds.add(recovery.id);
        return true;
      }
      return false;
    });

    // Only allow conn.lastSyncedAt fallback if there are no newer PARTIAL jobs and
    // this was a legacy full-sync failure when connection recorded a clean full sync timestamp.
    const connCleanSyncedAfterFailure =
      job.jobType === 'FULL_SYNC' &&
      job.status === 'FAILED' &&
      !newerSuccessCandidates.some((c) => c.status === 'PARTIAL') &&
      matchingConn?.lastSyncedAt &&
      !matchingConn.lastError &&
      (toDate(matchingConn.lastSyncedAt)?.getTime() ?? 0) > failedMs;

    const latestRecoveringJobId =
      newerSuccessCandidates
        .filter((candidate) => recoveringJobIds.has(candidate.id))
        .at(-1)?.id ?? null;

    return {
      ...job,
      superseded: Boolean(
        recoveredAllFailedScopes || connCleanSyncedAfterFailure,
      ),
      supersededByJobId: latestRecoveringJobId,
    };
  });
}
