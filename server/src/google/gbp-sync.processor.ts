import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import {
  ConflictException,
  Injectable,
  Logger,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import {
  GoogleConnectionStatus,
  OrganizationStatus,
  SyncJobStatus,
  SyncJobType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  GBP_SYNC_BACKOFF_STRATEGY,
  GBP_SYNC_JOB_OPTIONS,
  QUEUE_NAMES,
} from '../queue/queue.constants.js';
import { RedisService } from '../queue/redis.service.js';
import {
  parseGoogleApiError,
  sanitizeGoogleErrorForLog,
  toNestGoogleException,
} from './gbp-error.util.js';
import {
  extractJobScopeOutcomes,
  type SyncScope,
} from './google-sync-health.util.js';
import { GbpSyncService } from './gbp-sync.service.js';

export interface GbpSyncProgressMetadata {
  completedScopes?: SyncScope[];
  completedLocationScopes?: Record<string, SyncScope[]>;
}

export interface GbpSyncJobPayload {
  syncJobId: string;
  organizationId: string;
  jobType: SyncJobType;
  googleConnectionId?: string;
  googleAccountId?: string;
  locationId?: string;
  agencyClientId?: string;
  actorUserId?: string;
  targetScopes?: SyncScope[];
  retryOfJobId?: string;
}

const ACTIVE_BULLMQ_STATES = new Set([
  'active',
  'waiting',
  'delayed',
  'prioritized',
  'waiting-children',
]);

const STALE_UNQUEUED_GRACE_MS = 30_000;
const STALE_MISSING_REDIS_GRACE_MS = 5_000;

function sanitizeJobIdPart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function buildSafeBullJobId(
  dedupeKey: string,
  syncJobId: string,
): string {
  // BullMQ explicitly forbids ':' inside custom job IDs.
  return `gbp-sync_${sanitizeJobIdPart(dedupeKey)}_${sanitizeJobIdPart(syncJobId)}`;
}

export function computeGbpBackoffDelayMs(
  attemptsMade: number,
  _type?: string,
  err?: Error,
): number {
  if (err) {
    const parsed = parseGoogleApiError(err);
    if (parsed.retryAfterSeconds && parsed.retryAfterSeconds > 0) {
      return Math.min(300_000, Math.max(2_000, parsed.retryAfterSeconds * 1000));
    }
    const exponent = Math.max(0, attemptsMade - 1);
    const base = Math.min(300_000, 5_000 * Math.pow(2, exponent));
    const jitter = Math.floor(Math.random() * Math.min(10_000, Math.floor(base * 0.3)));
    return Math.min(300_000, base + jitter);
  }
  const exponent = Math.max(0, attemptsMade - 1);
  return Math.min(300_000, 5_000 * Math.pow(2, exponent));
}

@Injectable()
export class GbpSyncQueueService implements OnModuleInit {
  private readonly logger = new Logger(GbpSyncQueueService.name);

  constructor(
    @InjectQueue(QUEUE_NAMES.GBP_SYNC)
    private readonly gbpQueue: Queue<GbpSyncJobPayload>,
    private readonly prisma: PrismaService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const recovered = await this.reconcileStaleSyncJobs();
      if (recovered > 0) {
        this.logger.warn(
          `Recovered ${recovered} stale QUEUED/RUNNING GBP sync job(s) on startup.`,
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(`Startup SyncJob reconciliation skipped: ${msg}`);
    }
  }

  async reconcileStaleSyncJobs(organizationId?: string): Promise<number> {
    const activeRows = await this.prisma.syncJob.findMany({
      where: {
        ...(organizationId ? { organizationId } : {}),
        status: { in: [SyncJobStatus.QUEUED, SyncJobStatus.RUNNING] },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });

    if (activeRows.length === 0) {
      return 0;
    }

    let recovered = 0;
    const now = Date.now();

    for (const row of activeRows) {
      const referenceTime =
        row.updatedAt?.getTime?.() ?? row.createdAt.getTime();
      const ageMs = now - referenceTime;

      if (!row.bullmqJobId) {
        if (ageMs >= STALE_UNQUEUED_GRACE_MS) {
          await this.prisma.syncJob
            .update({
              where: { id: row.id },
              data: {
                status: SyncJobStatus.FAILED,
                errorMessage:
                  row.errorMessage ??
                  'Sync job failed to register with BullMQ queue (stale unqueued job recovered).',
                completedAt: new Date(),
              },
            })
            .catch(() => undefined);
          recovered++;
        }
        continue;
      }

      const bullJob = await this.gbpQueue
        .getJob?.(row.bullmqJobId)
        .catch(() => undefined);

      if (!bullJob) {
        if (ageMs >= STALE_MISSING_REDIS_GRACE_MS) {
          await this.prisma.syncJob
            .update({
              where: { id: row.id },
              data: {
                status: SyncJobStatus.FAILED,
                errorMessage:
                  row.errorMessage ??
                  'Queue job is no longer present in Redis (stale job recovered).',
                completedAt: new Date(),
              },
            })
            .catch(() => undefined);
          recovered++;
        }
        continue;
      }

      const bullState = await bullJob.getState().catch(() => undefined);

      if (bullState === 'completed') {
        await this.prisma.syncJob
          .update({
            where: { id: row.id },
            data: {
              status: SyncJobStatus.COMPLETED,
              errorMessage: null,
              completedAt: new Date(),
            },
          })
          .catch(() => undefined);
        recovered++;
      } else if (bullState === 'failed') {
        await this.prisma.syncJob
          .update({
            where: { id: row.id },
            data: {
              status: SyncJobStatus.FAILED,
              errorMessage:
                bullJob.failedReason ||
                row.errorMessage ||
                'Sync job failed in BullMQ worker (recovered).',
              completedAt: new Date(),
            },
          })
          .catch(() => undefined);
        recovered++;
      } else if (
        bullState === 'waiting' ||
        bullState === 'delayed' ||
        bullState === 'prioritized' ||
        bullState === 'waiting-children'
      ) {
        if (
          row.status === SyncJobStatus.RUNNING &&
          ageMs >= STALE_UNQUEUED_GRACE_MS
        ) {
          await this.prisma.syncJob
            .update({
              where: { id: row.id },
              data: { status: SyncJobStatus.QUEUED },
            })
            .catch(() => undefined);
          recovered++;
        }
      } else if (bullState === 'active') {
        // BullMQ owns active-job lease recovery. Failing this row by age alone
        // can make a still-running job look idle and allow a duplicate enqueue.
        continue;
      } else if (ageMs >= STALE_UNQUEUED_GRACE_MS) {
        await this.prisma.syncJob
          .update({
            where: { id: row.id },
            data: {
              status: SyncJobStatus.FAILED,
              errorMessage:
                row.errorMessage ??
                'Sync job entered an unknown queue state (stale job recovered).',
              completedAt: new Date(),
            },
          })
          .catch(() => undefined);
        recovered++;
      }
    }

    return recovered;
  }

  async enqueueSyncJob(params: {
    organizationId: string;
    jobType: SyncJobType;
    triggeredByUserId?: string;
    googleConnectionId?: string;
    googleAccountId?: string;
    locationId?: string;
    agencyClientId?: string;
    targetScopes?: SyncScope[];
    retryOfJobId?: string;
  }) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: params.organizationId },
      select: { status: true },
    });

    if (!organization || organization.status !== OrganizationStatus.ACTIVE) {
      throw new ConflictException(
        'Inactive businesses cannot be synchronized',
      );
    }

    const normalizedTargets = params.targetScopes?.length
      ? Array.from(new Set(params.targetScopes)).sort()
      : undefined;

    const isConnectionWideJob =
      Boolean(params.googleConnectionId) &&
      !normalizedTargets &&
      (params.jobType === SyncJobType.ACCOUNTS_SYNC ||
        params.jobType === SyncJobType.FULL_SYNC);

    const dedupeKey = [
      params.organizationId,
      isConnectionWideJob ? 'CONNECTION_SYNC' : params.jobType,
      params.googleConnectionId ?? 'all',
      params.googleAccountId ?? 'all',
      params.locationId ?? 'all',
      params.agencyClientId ?? 'all',
      normalizedTargets ? normalizedTargets.join(',') : 'all',
    ].join('_');

    const lockClient = this.redisService?.getClient();
    const lockKey = `gbp:enqueue-lock:${dedupeKey}`;
    let lockAcquired = false;
    const lockToken = randomUUID();

    if (lockClient) {
      const ok = await lockClient.set(lockKey, lockToken, 'EX', 60, 'NX');
      lockAcquired = ok === 'OK';
      if (!lockAcquired) {
        const recent = await this.findMatchingActiveSyncJob(params);
        if (recent) {
          return recent;
        }
        throw new ConflictException(
          'Synchronization is being queued. Please retry shortly.',
        );
      }
    }

    try {
      await this.reconcileStaleSyncJobs(params.organizationId).catch(
        () => undefined,
      );
      const activeExisting = await this.findReusableActiveSyncJob(params);
      if (activeExisting) {
        return activeExisting;
      }

      const maxAttempts = GBP_SYNC_JOB_OPTIONS.attempts ?? 5;
      const syncJob = await this.prisma.syncJob.create({
        data: {
          organizationId: params.organizationId,
          jobType: params.jobType,
          status: SyncJobStatus.QUEUED,
          triggeredByUserId: params.triggeredByUserId ?? null,
          googleConnectionId: params.googleConnectionId ?? null,
          locationId: params.locationId ?? null,
          metadata: {
            ...(params.googleAccountId
              ? { googleAccountId: params.googleAccountId }
              : {}),
            ...(params.agencyClientId
              ? { agencyClientId: params.agencyClientId }
              : {}),
            ...(normalizedTargets ? { targetScopes: normalizedTargets } : {}),
            ...(params.retryOfJobId ? { retryOfJobId: params.retryOfJobId } : {}),
            maxAttempts,
            attempt: 0,
          },
        },
      });

      const customJobId = buildSafeBullJobId(dedupeKey, syncJob.id);

      let bullJob: Job<GbpSyncJobPayload>;
      try {
        bullJob = await this.gbpQueue.add(
          params.jobType,
          {
            syncJobId: syncJob.id,
            organizationId: params.organizationId,
            jobType: params.jobType,
            googleConnectionId: params.googleConnectionId,
            googleAccountId: params.googleAccountId,
            locationId: params.locationId,
            agencyClientId: params.agencyClientId,
            actorUserId: params.triggeredByUserId,
            ...(normalizedTargets ? { targetScopes: normalizedTargets } : {}),
            ...(params.retryOfJobId ? { retryOfJobId: params.retryOfJobId } : {}),
          },
          {
            ...GBP_SYNC_JOB_OPTIONS,
            jobId: customJobId,
          },
        );
      } catch (queueError) {
        const msg =
          queueError instanceof Error
            ? queueError.message
            : 'Failed to enqueue sync job';
        this.logger.error(
          `Failed to enqueue BullMQ job for SyncJob ${syncJob.id}: ${msg}`,
        );
        await this.prisma.syncJob.update({
          where: { id: syncJob.id },
          data: {
            status: SyncJobStatus.FAILED,
            errorMessage: msg,
            completedAt: new Date(),
          },
        });
        throw queueError;
      }

      return this.prisma.syncJob.update({
        where: { id: syncJob.id },
        data: { bullmqJobId: bullJob.id ? String(bullJob.id) : customJobId },
      });
    } finally {
      if (lockAcquired && lockClient) {
        await lockClient.eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
          1,
          lockKey,
          lockToken,
        ).catch(() => undefined);
      }
    }
  }

  async retryFailedScopes(params: {
    organizationId: string;
    googleConnectionId?: string;
    locationId?: string;
    jobId?: string;
    triggeredByUserId?: string;
  }) {
    await this.reconcileStaleSyncJobs(params.organizationId).catch(
      () => undefined,
    );

    const active = await this.findReusableActiveSyncJob({
      organizationId: params.organizationId,
      jobType: SyncJobType.FULL_SYNC,
      googleConnectionId: params.googleConnectionId,
      locationId: params.locationId,
    });
    if (active) {
      return active;
    }

    const recentJobs = await this.prisma.syncJob.findMany({
      where: {
        organizationId: params.organizationId,
        ...(params.jobId ? { id: params.jobId } : {}),
        ...(params.googleConnectionId
          ? { googleConnectionId: params.googleConnectionId }
          : {}),
        ...(params.locationId ? { locationId: params.locationId } : {}),
        status: { in: [SyncJobStatus.PARTIAL, SyncJobStatus.FAILED] },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    const targetJob = recentJobs[0];
    if (!targetJob) {
      return this.enqueueSyncJob({
        organizationId: params.organizationId,
        jobType: SyncJobType.FULL_SYNC,
        googleConnectionId: params.googleConnectionId,
        locationId: params.locationId,
        triggeredByUserId: params.triggeredByUserId,
      });
    }

    const { failedScopes } = extractJobScopeOutcomes({
      id: targetJob.id,
      organizationId: targetJob.organizationId,
      googleConnectionId: targetJob.googleConnectionId,
      jobType: targetJob.jobType,
      status: targetJob.status,
      errorMessage: targetJob.errorMessage,
      startedAt: targetJob.startedAt,
      completedAt: targetJob.completedAt,
      createdAt: targetJob.createdAt,
      metadata: targetJob.metadata,
    });

    return this.enqueueSyncJob({
      organizationId: params.organizationId,
      jobType: SyncJobType.FULL_SYNC,
      googleConnectionId: params.googleConnectionId ?? targetJob.googleConnectionId ?? undefined,
      locationId: params.locationId ?? targetJob.locationId ?? undefined,
      triggeredByUserId: params.triggeredByUserId,
      targetScopes: failedScopes.length > 0 ? failedScopes : undefined,
      retryOfJobId: targetJob.id,
    });
  }

  private async findMatchingActiveSyncJob(params: {
    organizationId: string;
    jobType: SyncJobType;
    googleConnectionId?: string;
    googleAccountId?: string;
    locationId?: string;
    agencyClientId?: string;
    targetScopes?: SyncScope[];
  }) {
    const overlappingJobTypes =
      params.googleConnectionId &&
      (params.jobType === SyncJobType.ACCOUNTS_SYNC ||
        params.jobType === SyncJobType.FULL_SYNC)
        ? [SyncJobType.ACCOUNTS_SYNC, SyncJobType.FULL_SYNC]
        : params.jobType === SyncJobType.FULL_SYNC
          ? [SyncJobType.FULL_SYNC]
          : [params.jobType, SyncJobType.FULL_SYNC];

    const candidates = await this.prisma.syncJob.findMany({
      where: {
        organizationId: params.organizationId,
        jobType: { in: overlappingJobTypes },
        ...(params.googleConnectionId
          ? {
              OR: [
                { googleConnectionId: params.googleConnectionId },
                { googleConnectionId: null },
              ],
            }
          : {}),
        ...(params.locationId
          ? { OR: [{ locationId: params.locationId }, { locationId: null }] }
          : { locationId: null }),
        status: { in: [SyncJobStatus.QUEUED, SyncJobStatus.RUNNING] },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    return candidates.find((candidate) => {
      if (
        params.jobType === SyncJobType.FULL_SYNC &&
        candidate.jobType !== SyncJobType.FULL_SYNC
      ) {
        return false;
      }

      if (
        (candidate.googleConnectionId ?? undefined) !== params.googleConnectionId ||
        (candidate.locationId ?? undefined) !== params.locationId
      ) {
        return false;
      }

      const meta = candidate.metadata as Record<string, unknown> | null;

      if ((meta?.googleAccountId ?? undefined) !== params.googleAccountId) {
        return false;
      }

      if ((meta?.agencyClientId ?? undefined) !== params.agencyClientId) {
        return false;
      }

      const requestedScopes = Array.from(
        new Set(params.targetScopes ?? []),
      ).sort();

      const existingScopes = Array.isArray(meta?.targetScopes)
        ? Array.from(new Set(meta.targetScopes)).sort(
            (a, b) => String(a).localeCompare(String(b)),
          )
        : [];

      if (requestedScopes.length || existingScopes.length) {
        return (
          candidate.jobType === params.jobType &&
          requestedScopes.length === existingScopes.length &&
          requestedScopes.every(
            (scope, index) => scope === existingScopes[index],
          )
        );
      }

      return true;
    });
  }

  private async findReusableActiveSyncJob(params: {
    organizationId: string;
    jobType: SyncJobType;
    googleConnectionId?: string;
    googleAccountId?: string;
    locationId?: string;
    agencyClientId?: string;
    targetScopes?: SyncScope[];
  }) {
    const existing = await this.findMatchingActiveSyncJob(params);
    if (!existing) return null;

    if (existing.bullmqJobId) {
      const bullJob = await this.gbpQueue
        .getJob(existing.bullmqJobId)
        .catch(() => undefined);
      if (bullJob) {
        const state = await bullJob.getState().catch(() => undefined);
        if (state && ACTIVE_BULLMQ_STATES.has(state)) {
          return existing;
        }
      }
    } else if (Date.now() - existing.createdAt.getTime() < 30_000) {
      return existing;
    }

    // Stale queued/running DB row that has no active BullMQ job (e.g., after crash or earlier queue bug)
    await this.prisma.syncJob
      .update({
        where: { id: existing.id },
        data: {
          status: SyncJobStatus.FAILED,
          errorMessage: 'Superseded stale sync job that was no longer active in queue',
          completedAt: new Date(),
        },
      })
      .catch(() => undefined);

    return null;
  }

  async listSyncJobs(organizationId: string, limit = 20) {
    await this.reconcileStaleSyncJobs(organizationId).catch(() => undefined);
    return this.prisma.syncJob.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(50, Math.max(1, limit)),
    });
  }
}

@Processor(QUEUE_NAMES.GBP_SYNC, {
  concurrency: 2,
  limiter: {
    max: 8,
    duration: 5_000,
  },
  settings: {
    backoffStrategy: computeGbpBackoffDelayMs,
  },
})
export class GbpSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(GbpSyncProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gbpSyncService: GbpSyncService,
    @Optional() private readonly readCacheRedis?: RedisService,
  ) {
    super();
  }

  async process(job: Job<GbpSyncJobPayload>): Promise<void> {
    const {
      syncJobId,
      organizationId,
      jobType,
      googleConnectionId,
      googleAccountId,
      locationId,
      agencyClientId,
      actorUserId,
      targetScopes,
    } = job.data;

    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { status: true },
    });

    const failAuthorization = async (message: string): Promise<never> => {
      await this.prisma.syncJob.updateMany({
        where: { id: syncJobId, organizationId },
        data: {
          status: SyncJobStatus.FAILED,
          errorMessage: message,
          completedAt: new Date(),
        },
      });
      throw new UnrecoverableError(message);
    };

    if (!organization || organization.status !== OrganizationStatus.ACTIVE) {
      return failAuthorization(
        'Synchronization blocked: business is not active',
      );
    }

    const locationRequired = new Set<SyncJobType>([
      SyncJobType.REVIEWS_SYNC,
      SyncJobType.MEDIA_SYNC,
      SyncJobType.POSTS_SYNC,
      SyncJobType.PERFORMANCE_SYNC,
    ]).has(jobType);
    if (locationRequired && !locationId) {
      return failAuthorization(
        `Synchronization blocked: ${jobType} requires an authorized location`,
      );
    }
    if (
      new Set<SyncJobType>([
        SyncJobType.ACCOUNTS_SYNC,
        SyncJobType.LOCATIONS_SYNC,
      ]).has(jobType) &&
      !googleConnectionId
    ) {
      return failAuthorization(
        `Synchronization blocked: ${jobType} requires an active Google connection`,
      );
    }

    if (locationId) {
      const location = await this.prisma.location.findFirst({
        where: {
          id: locationId,
          organizationId,
          isActive: true,
          ...(agencyClientId ? { agencyClientId } : {}),
          googleAccount: {
            organizationId,
            status: GoogleConnectionStatus.ACTIVE,
            ...(googleAccountId ? { id: googleAccountId } : {}),
            googleConnection: {
              is: {
                organizationId,
                status: GoogleConnectionStatus.ACTIVE,
                ...(googleConnectionId ? { id: googleConnectionId } : {}),
              },
            },
          },
        },
        select: {
          id: true,
          googleAccount: {
            select: { id: true, googleConnectionId: true },
          },
        },
      });

      if (!location) {
        return failAuthorization(
          'Synchronization blocked: location, business, or Google authorization is inactive or mismatched',
        );
      }
    } else if (googleConnectionId) {
      const connection = await this.prisma.googleConnection.findFirst({
        where: {
          id: googleConnectionId,
          organizationId,
          status: GoogleConnectionStatus.ACTIVE,
        },
        select: { id: true },
      });
      if (!connection) {
        return failAuthorization(
          'Synchronization blocked: Google connection is inactive or belongs to another business',
        );
      }

      if (googleAccountId) {
        const account = await this.prisma.googleAccount.findFirst({
          where: {
            id: googleAccountId,
            organizationId,
            googleConnectionId,
            status: GoogleConnectionStatus.ACTIVE,
          },
          select: { id: true },
        });
        if (!account) {
          return failAuthorization(
            'Synchronization blocked: Google account is inactive or outside the authorized connection',
          );
        }
      }
    } else if (googleAccountId) {
      const account = await this.prisma.googleAccount.findFirst({
        where: {
          id: googleAccountId,
          organizationId,
          status: GoogleConnectionStatus.ACTIVE,
          googleConnection: {
            is: {
              organizationId,
              status: GoogleConnectionStatus.ACTIVE,
            },
          },
        },
        select: { id: true },
      });
      if (!account) {
        return failAuthorization(
          'Synchronization blocked: Google account or connection is inactive or outside the authorized business',
        );
      }
    }

    const assertBusinessAvailable = async () => {
      const current = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { status: true },
      });

      if (!current || current.status !== OrganizationStatus.ACTIVE) {
        throw new UnrecoverableError(
          'Synchronization stopped: business is no longer active',
        );
      }
    };

    const maxAttempts = job.opts?.attempts ?? GBP_SYNC_JOB_OPTIONS.attempts ?? 5;
    const currentAttempt = (job.attemptsMade ?? 0) + 1;

    const existingRow = await this.prisma.syncJob
      .findUnique?.({
        where: { id: syncJobId },
        select: { metadata: true, startedAt: true },
      })
      .catch(() => null);

    const baseMetadata =
      existingRow?.metadata && typeof existingRow.metadata === 'object'
        ? (existingRow.metadata as Record<string, unknown>)
        : {};

    await this.prisma.syncJob.update({
      where: { id: syncJobId },
      data: {
        status: SyncJobStatus.RUNNING,
        startedAt: existingRow?.startedAt ?? new Date(),
        errorMessage: null,
        metadata: {
          ...baseMetadata,
          attempt: currentAttempt,
          maxAttempts,
          retryScheduled: false,
        },
      },
    });

    try {
      let itemsProcessed = 0;
      const succeededScopeSet = new Set<SyncScope>();
      const failedScopeSet = new Set<SyncScope>();
      const scopeErrors: Partial<Record<SyncScope, string>> = {};
      const scopeTransient: Partial<Record<SyncScope, boolean>> = {};
      let firstTransientErr: unknown = null;

      const rawTargets = targetScopes?.length
        ? targetScopes
        : Array.isArray(baseMetadata.targetScopes)
          ? (baseMetadata.targetScopes as SyncScope[])
          : [];
      const requestedTargets =
        rawTargets.length > 0 ? new Set<SyncScope>(rawTargets) : null;

      const rawProgress =
        baseMetadata.syncProgress &&
        typeof baseMetadata.syncProgress === 'object' &&
        !Array.isArray(baseMetadata.syncProgress)
          ? (baseMetadata.syncProgress as GbpSyncProgressMetadata)
          : {};
      const completedScopesSet = new Set<SyncScope>(
        Array.isArray(rawProgress.completedScopes)
          ? rawProgress.completedScopes
          : [],
      );
      const completedLocationScopes: Record<string, SyncScope[]> = {};
      if (
        rawProgress.completedLocationScopes &&
        typeof rawProgress.completedLocationScopes === 'object' &&
        !Array.isArray(rawProgress.completedLocationScopes)
      ) {
        for (const [locKey, scopes] of Object.entries(
          rawProgress.completedLocationScopes,
        )) {
          if (Array.isArray(scopes)) {
            completedLocationScopes[locKey] = Array.from(new Set(scopes));
          }
        }
      }

      const recordScopeFailure = (scope: SyncScope, err: unknown) => {
        if (err instanceof UnrecoverableError) {
          throw err;
        }
        failedScopeSet.add(scope);
        const parsed = parseGoogleApiError(err);
        const isSyncLockConflict =
          err instanceof ConflictException &&
          /sync.*already in progress/i.test(err.message);

        const retryable =
          !(err instanceof QuotaExceededException) &&
          (parsed.isTransient || isSyncLockConflict);
        if (retryable) {
          scopeTransient[scope] = true;
          if (!firstTransientErr) firstTransientErr = err;
        } else {
          scopeTransient[scope] = false;
        }
        const msg =
          parsed.category !== 'UNKNOWN'
            ? toNestGoogleException(err, { isBackgroundJob: false }).message
            : err instanceof Error
              ? err.message
              : `${scope} sync failed`;
        scopeErrors[scope] = msg;
      };

      switch (jobType) {
        case SyncJobType.ACCOUNTS_SYNC: {
          if (!googleConnectionId) {
            throw new Error(
              'googleConnectionId is required for ACCOUNTS_SYNC',
            );
          }
          const accounts = await this.gbpSyncService.syncAccountsForConnection(
            organizationId,
            googleConnectionId,
            { isBackgroundJob: true },
          );
          succeededScopeSet.add('ACCOUNTS');
          itemsProcessed = accounts.length;
          break;
        }
        case SyncJobType.LOCATIONS_SYNC: {
          await assertBusinessAvailable();
          const res = await this.gbpSyncService.syncLocationsForOrganization(
            organizationId,
            googleAccountId,
            {
              isBackgroundJob: true,
              googleConnectionId,
              agencyClientId,
              actorUserId,
            },
          );
          succeededScopeSet.add('ACCOUNTS');
          succeededScopeSet.add('LOCATIONS');
          itemsProcessed = res.locationsSynced;
          break;
        }
        case SyncJobType.REVIEWS_SYNC: {
          if (!locationId) {
            throw new Error('locationId is required for REVIEWS_SYNC');
          }
          await assertBusinessAvailable();
          const res = await this.gbpSyncService.syncLocationReviews(
            organizationId,
            locationId,
            { isBackgroundJob: true },
          );
          succeededScopeSet.add('REVIEWS');
          itemsProcessed = res.totalFetched;
          break;
        }
        case SyncJobType.MEDIA_SYNC: {
          if (!locationId) {
            throw new Error('locationId is required for MEDIA_SYNC');
          }
          await assertBusinessAvailable();
          const res = await this.gbpSyncService.syncLocationMedia(
            organizationId,
            locationId,
            { isBackgroundJob: true },
          );
          succeededScopeSet.add('MEDIA');
          itemsProcessed = res.mediaSynced;
          break;
        }
        case SyncJobType.POSTS_SYNC: {
          if (!locationId) {
            throw new Error('locationId is required for POSTS_SYNC');
          }
          await assertBusinessAvailable();
          const res = await this.gbpSyncService.syncLocationPosts(
            organizationId,
            locationId,
            { isBackgroundJob: true },
          );
          succeededScopeSet.add('POSTS');
          itemsProcessed = res.postsSynced;
          break;
        }
        case SyncJobType.PERFORMANCE_SYNC: {
          if (!locationId) {
            throw new Error('locationId is required for PERFORMANCE_SYNC');
          }
          await assertBusinessAvailable();
          const res = await this.gbpSyncService.syncLocationPerformance(
            organizationId,
            locationId,
            30,
            { isBackgroundJob: true },
          );
          succeededScopeSet.add('ANALYTICS');
          itemsProcessed = res.rowsUpserted;
          break;
        }
        case SyncJobType.FULL_SYNC: {
          let locationWhere: Record<string, unknown> = {
            organizationId,
            isActive: true,
          };

          const shouldRunTopLevel =
            (!requestedTargets ||
              requestedTargets.has('ACCOUNTS') ||
              requestedTargets.has('LOCATIONS')) &&
            !completedScopesSet.has('LOCATIONS');

          if (locationId) {
            locationWhere = { id: locationId, organizationId, isActive: true };
            if (!requestedTargets || requestedTargets.has('LOCATIONS')) {
              completedScopesSet.add('LOCATIONS');
              succeededScopeSet.add('LOCATIONS');
            }
          } else if (googleConnectionId) {
            locationWhere = {
              organizationId,
              isActive: true,
              googleAccount: { googleConnectionId },
            };
            if (shouldRunTopLevel) {
              await assertBusinessAvailable();
              try {
                const connRes = await this.gbpSyncService.syncConnectionFull(
                  organizationId,
                  googleConnectionId,
                  { isBackgroundJob: true, actorUserId },
                );
                completedScopesSet.add('ACCOUNTS');
                completedScopesSet.add('LOCATIONS');
                succeededScopeSet.add('ACCOUNTS');
                succeededScopeSet.add('LOCATIONS');
                itemsProcessed += connRes.locationsSynced;
              } catch (connErr) {
                recordScopeFailure('LOCATIONS', connErr);
              }
            } else if (completedScopesSet.has('LOCATIONS')) {
              succeededScopeSet.add('ACCOUNTS');
              succeededScopeSet.add('LOCATIONS');
            }
          } else if (agencyClientId) {
            locationWhere = {
              organizationId,
              isActive: true,
              agencyClientId,
            };
            if (shouldRunTopLevel) {
              await assertBusinessAvailable();
              try {
                const clientRes = await this.gbpSyncService.syncClientConnections(
                  organizationId,
                  agencyClientId,
                  { isBackgroundJob: true, actorUserId },
                );
                completedScopesSet.add('ACCOUNTS');
                completedScopesSet.add('LOCATIONS');
                succeededScopeSet.add('ACCOUNTS');
                succeededScopeSet.add('LOCATIONS');
                itemsProcessed += clientRes.locationsSynced;
              } catch (clientErr) {
                recordScopeFailure('LOCATIONS', clientErr);
              }
            } else if (completedScopesSet.has('LOCATIONS')) {
              succeededScopeSet.add('ACCOUNTS');
              succeededScopeSet.add('LOCATIONS');
            }
          } else if (googleAccountId) {
            locationWhere = {
              organizationId,
              isActive: true,
              googleAccountId,
            };
            if (shouldRunTopLevel) {
              await assertBusinessAvailable();
              try {
                const locRes = await this.gbpSyncService.syncLocationsForOrganization(
                  organizationId,
                  googleAccountId,
                  { isBackgroundJob: true, actorUserId },
                );
                completedScopesSet.add('ACCOUNTS');
                completedScopesSet.add('LOCATIONS');
                succeededScopeSet.add('ACCOUNTS');
                succeededScopeSet.add('LOCATIONS');
                itemsProcessed += locRes.locationsSynced;
              } catch (locErr) {
                recordScopeFailure('LOCATIONS', locErr);
              }
            } else if (completedScopesSet.has('LOCATIONS')) {
              succeededScopeSet.add('ACCOUNTS');
              succeededScopeSet.add('LOCATIONS');
            }
          } else if (shouldRunTopLevel) {
            // Isolate sync per active GoogleConnection so one account's failure doesn't interrupt others
            const activeConns = await this.prisma.googleConnection.findMany({
              where: {
                organizationId,
                status: GoogleConnectionStatus.ACTIVE,
              },
              select: { id: true },
            });
            for (const conn of activeConns) {
              await assertBusinessAvailable();
              try {
                await assertBusinessAvailable();
                const connRes = await this.gbpSyncService.syncConnectionFull(
                  organizationId,
                  conn.id,
                  { isBackgroundJob: true, actorUserId },
                );
                completedScopesSet.add('ACCOUNTS');
                completedScopesSet.add('LOCATIONS');
                succeededScopeSet.add('ACCOUNTS');
                succeededScopeSet.add('LOCATIONS');
                itemsProcessed += connRes.locationsSynced;
              } catch (connErr) {
                recordScopeFailure('LOCATIONS', connErr);
              }
            }
          } else if (completedScopesSet.has('LOCATIONS')) {
            succeededScopeSet.add('ACCOUNTS');
            succeededScopeSet.add('LOCATIONS');
          }

          const locs = await this.prisma.location.findMany({
            where: locationWhere,
            select: { id: true },
          });
          if (locs.length === 0 && failedScopeSet.size === 0) {
            (['REVIEWS', 'MEDIA', 'POSTS', 'ANALYTICS'] as SyncScope[])
              .filter((s) => !requestedTargets || requestedTargets.has(s))
              .forEach((s) => succeededScopeSet.add(s));
          }
          for (const loc of locs) {
            const locDone = new Set<SyncScope>(
              completedLocationScopes[loc.id] ?? [],
            );
            const runLocScope = async (
              scope: SyncScope,
              fn: () => Promise<number>,
            ) => {
              if (locDone.has(scope)) {
                succeededScopeSet.add(scope);
                return;
              }
              if (requestedTargets && !requestedTargets.has(scope)) {
                return;
              }
              await assertBusinessAvailable();
              try {
                const count = await fn();
                itemsProcessed += count;
                locDone.add(scope);
                completedLocationScopes[loc.id] = Array.from(locDone);
                succeededScopeSet.add(scope);
              } catch (scopeErr) {
                recordScopeFailure(scope, scopeErr);
              }
            };

            await runLocScope('REVIEWS', async () => {
              const revRes = await this.gbpSyncService.syncLocationReviews(
                organizationId,
                loc.id,
                { isBackgroundJob: true },
              );
              return revRes.totalFetched;
            });

            await runLocScope('MEDIA', async () => {
              await this.gbpSyncService.syncLocationMedia(
                organizationId,
                loc.id,
                { isBackgroundJob: true },
              );
              return 0;
            });

            await runLocScope('POSTS', async () => {
              await this.gbpSyncService.syncLocationPosts(
                organizationId,
                loc.id,
                { isBackgroundJob: true },
              );
              return 0;
            });

            await runLocScope('ANALYTICS', async () => {
              await this.gbpSyncService.syncLocationPerformance(
                organizationId,
                loc.id,
                30,
                { isBackgroundJob: true },
              );
              return 0;
            });
          }
          break;
        }
        default:
          break;
      }

      await assertBusinessAvailable();
      // If a scope succeeded on one location and failed on another, keep it failed
      for (const failed of failedScopeSet) {
        succeededScopeSet.delete(failed);
      }
      const failedScopes = Array.from(failedScopeSet);
      const succeededScopes = Array.from(succeededScopeSet);
      const syncProgress = {
        completedScopes: Array.from(completedScopesSet),
        completedLocationScopes,
      };
      const transientFailedScopes = failedScopes.filter((s) => scopeTransient[s]);

      if (
        transientFailedScopes.length > 0 &&
        currentAttempt < maxAttempts &&
        firstTransientErr
      ) {
        const parsedTransient = parseGoogleApiError(firstTransientErr);
        const delayMs = computeGbpBackoffDelayMs(
          currentAttempt,
          GBP_SYNC_BACKOFF_STRATEGY,
          firstTransientErr instanceof Error ? firstTransientErr : undefined,
        );
        const retryAfterSeconds =
          parsedTransient.retryAfterSeconds ?? Math.ceil(delayMs / 1000);
        const nextRetryAt = new Date(Date.now() + delayMs).toISOString();
        const partialRetryMsg = `Partial sync — retrying failed scope(s) [${transientFailedScopes.join(', ')}] (attempt ${currentAttempt}/${maxAttempts}; next retry in ${retryAfterSeconds}s): ${failedScopes.map((s) => `${s}: ${scopeErrors[s] ?? 'Sync failed'}`).join(' | ')}`;

        await this.prisma.syncJob.update({
          where: { id: syncJobId },
          data: {
            status: SyncJobStatus.QUEUED,
            itemsProcessed,
            completedAt: null,
            errorMessage: partialRetryMsg,
            metadata: {
              ...baseMetadata,
              attempt: currentAttempt,
              maxAttempts,
              retryScheduled: true,
              retryAfterSeconds,
              nextRetryAt,
              syncProgress,
              scopeSummary: {
                succeededScopes,
                failedScopes,
                scopeErrors,
              },
            },
          },
        });
        if (googleConnectionId && succeededScopes.length > 0) {
          await this.prisma.googleConnection
            ?.updateMany?.({
              where: {
                id: googleConnectionId,
                status: { not: 'DISCONNECTED' },
              },
              data: {
                lastSyncedAt: new Date(),
                lastError: partialRetryMsg,
              },
            })
            ?.catch(() => undefined);
        }
        await invalidateAnalyticsCache(this.readCacheRedis);

        const retryErr =
          firstTransientErr instanceof Error
            ? firstTransientErr
            : new Error(partialRetryMsg);
        (retryErr as unknown as Record<symbol, boolean>)[
          Symbol.for('b2b.gbp.partialRetryHandled')
        ] = true;
        throw retryErr;
      }

      const completedAt = new Date();
      const isPartial = failedScopes.length > 0;
      const partialMessage = isPartial
        ? `Partial sync — failed scope(s) [${failedScopes.join(', ')}]: ${failedScopes.map((s) => `${s}: ${scopeErrors[s] ?? 'Sync failed'}`).join(' | ')}`
        : null;

      await this.prisma.syncJob.update({
        where: { id: syncJobId },
        data: {
          status: isPartial ? SyncJobStatus.PARTIAL : SyncJobStatus.COMPLETED,
          itemsProcessed,
          completedAt,
          errorMessage: partialMessage,
          metadata: {
            ...baseMetadata,
            attempt: currentAttempt,
            maxAttempts,
            retryScheduled: false,
            syncProgress,
            scopeSummary: {
              succeededScopes,
              failedScopes,
              scopeErrors,
            },
          },
        },
      });
      if (googleConnectionId) {
        await this.prisma.googleConnection
          ?.updateMany?.({
            where: {
              id: googleConnectionId,
              status: { not: 'DISCONNECTED' },
            },
            data: isPartial
              ? {
                  lastSyncedAt: completedAt,
                  lastError: partialMessage,
                }
              : {
                  lastSyncedAt: completedAt,
                  lastError: null,
                },
          })
          ?.catch(() => undefined);
      }
      await invalidateAnalyticsCache(this.readCacheRedis);
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        Symbol.for('b2b.gbp.partialRetryHandled') in error
      ) {
        throw error;
      }
      // Earlier sync stages may have persisted data before a later stage failed.
      const parsed = parseGoogleApiError(error);
      const isTransient =
        !(error instanceof UnrecoverableError) &&
        !(error instanceof QuotaExceededException) &&
        (parsed.isTransient || error instanceof ConflictException);
      const hasRetriesRemaining = currentAttempt < maxAttempts;

      const sanitized = sanitizeGoogleErrorForLog(error, {
        syncJobId,
        organizationId,
        jobType,
        googleConnectionId,
        currentAttempt,
        maxAttempts,
      });

      if (isTransient && hasRetriesRemaining) {
        const delayMs = computeGbpBackoffDelayMs(
          currentAttempt,
          GBP_SYNC_BACKOFF_STRATEGY,
          error instanceof Error ? error : undefined,
        );
        const retryAfterSeconds =
          parsed.retryAfterSeconds ?? Math.ceil(delayMs / 1000);
        const nextRetryAt = new Date(Date.now() + delayMs).toISOString();

        this.logger.warn(
          `GBP sync job ${syncJobId} (${jobType}) encountered transient error on attempt ${currentAttempt}/${maxAttempts}; scheduling retry in ${retryAfterSeconds}s: ${JSON.stringify(sanitized)}`,
        );

        await this.prisma.syncJob.update({
          where: { id: syncJobId },
          data: {
            status: SyncJobStatus.QUEUED,
            errorMessage: `${parsed.message} (attempt ${currentAttempt}/${maxAttempts}; retrying in ${retryAfterSeconds}s)`,
            completedAt: null,
            metadata: {
              ...baseMetadata,
              category: parsed.category,
              attempt: currentAttempt,
              maxAttempts,
              retryScheduled: true,
              retryAfterSeconds,
              nextRetryAt,
            },
          },
        });

        throw error;
      }

      const finalMessage =
        parsed.category !== 'UNKNOWN' && !(error instanceof ConflictException)
          ? toNestGoogleException(error, { isBackgroundJob: false }).message
          : error instanceof Error
            ? error.message
            : 'Sync job failed';

      const isUnrecoverable = !isTransient;

      this.logger.error(
        `GBP sync job ${syncJobId} (${jobType}) failed permanently on attempt ${currentAttempt}/${maxAttempts}: ${JSON.stringify(sanitized)}`,
      );

      await this.prisma.syncJob.update({
        where: { id: syncJobId },
        data: {
          status: SyncJobStatus.FAILED,
          errorMessage: finalMessage,
          completedAt: new Date(),
          metadata: {
            ...baseMetadata,
            category: parsed.category,
            attempt: currentAttempt,
            maxAttempts,
            retryScheduled: false,
            unrecoverable: isUnrecoverable,
            ...(parsed.quotaLimitValue !== undefined
              ? { quotaLimitValue: parsed.quotaLimitValue }
              : {}),
            ...(parsed.service ? { service: parsed.service } : {}),
            ...(parsed.consumer ? { consumer: parsed.consumer } : {}),
          },
        },
      });
      if (googleConnectionId) {
        await this.prisma.googleConnection
          ?.updateMany?.({
            where: {
              id: googleConnectionId,
              status: { not: 'DISCONNECTED' },
            },
            data: {
              lastError: finalMessage,
            },
          })
          ?.catch(() => undefined);
      }
      await invalidateAnalyticsCache(this.readCacheRedis);

      if (isUnrecoverable) {
        throw new UnrecoverableError(finalMessage);
      }
      throw error;
    }
  }

  @OnWorkerEvent('failed')
  async onWorkerFailed(
    job: Job<GbpSyncJobPayload> | undefined,
    error: Error,
  ): Promise<void> {
    const syncJobId = job?.data?.syncJobId;
    if (!syncJobId) return;

    const maxAttempts =
      job.opts?.attempts ?? GBP_SYNC_JOB_OPTIONS.attempts ?? 5;
    const isFinal =
      error instanceof UnrecoverableError ||
      (job.attemptsMade ?? 0) >= maxAttempts;

    if (!isFinal) return;

    const existing = await this.prisma.syncJob
      .findUnique?.({
        where: { id: syncJobId },
        select: { status: true },
      })
      .catch(() => null);

    if (
      existing?.status === SyncJobStatus.COMPLETED ||
      existing?.status === SyncJobStatus.FAILED
    ) {
      return;
    }

    await this.prisma.syncJob
      .update({
        where: { id: syncJobId },
        data: {
          status: SyncJobStatus.FAILED,
          errorMessage: error.message || 'GBP sync job failed permanently.',
          completedAt: new Date(),
        },
      })
      .catch(() => undefined);
  }

  @OnWorkerEvent('stalled')
  onWorkerStalled(jobId: string): void {
    this.logger.warn(`BullMQ GBP sync job stalled and is being checked: ${jobId}`);
  }
}
