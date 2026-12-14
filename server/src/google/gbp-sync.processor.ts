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
import type { SyncScope } from './google-sync-health.util.js';
import { GbpSyncService } from './gbp-sync.service.js';

export interface GbpSyncJobPayload {
  syncJobId: string;
  organizationId: string;
  jobType: SyncJobType;
  googleConnectionId?: string;
  googleAccountId?: string;
  locationId?: string;
  agencyClientId?: string;
  actorUserId?: string;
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
const STALE_RUNNING_TIMEOUT_MS = 15 * 60_000;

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
      orderBy: { createdAt: 'desc' },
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
        const startedMs = row.startedAt?.getTime?.() ?? referenceTime;
        if (now - startedMs >= STALE_RUNNING_TIMEOUT_MS) {
          await this.prisma.syncJob
            .update({
              where: { id: row.id },
              data: {
                status: SyncJobStatus.FAILED,
                errorMessage:
                  row.errorMessage ??
                  'Sync job exceeded maximum execution timeout (stale RUNNING job recovered).',
                completedAt: new Date(),
              },
            })
            .catch(() => undefined);
          recovered++;
        }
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
  }) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: params.organizationId },
      select: { status: true },
    });

    if (!organization || organization.status === OrganizationStatus.ARCHIVED) {
      throw new ConflictException(
        'Archived businesses cannot be synchronized',
      );
    }

    const isConnectionWideJob =
      Boolean(params.googleConnectionId) &&
      (params.jobType === SyncJobType.ACCOUNTS_SYNC ||
        params.jobType === SyncJobType.FULL_SYNC);

    const dedupeKey = [
      params.organizationId,
      isConnectionWideJob ? 'CONNECTION_SYNC' : params.jobType,
      params.googleConnectionId ?? 'all',
      params.googleAccountId ?? 'all',
      params.locationId ?? 'all',
      params.agencyClientId ?? 'all',
    ].join('_');

    const lockClient = this.redisService?.getClient();
    const lockKey = `gbp:enqueue-lock:${dedupeKey}`;
    let lockAcquired = false;

    if (lockClient) {
      const ok = await lockClient.set(lockKey, '1', 'EX', 10, 'NX');
      lockAcquired = ok === 'OK';
      if (!lockAcquired) {
        const recent = await this.findMatchingActiveSyncJob(params);
        if (recent) {
          return recent;
        }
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
        await lockClient.del(lockKey).catch(() => undefined);
      }
    }
  }

  private async findMatchingActiveSyncJob(params: {
    organizationId: string;
    jobType: SyncJobType;
    googleConnectionId?: string;
    googleAccountId?: string;
    locationId?: string;
  }) {
    const overlappingJobTypes =
      params.googleConnectionId &&
      (params.jobType === SyncJobType.ACCOUNTS_SYNC ||
        params.jobType === SyncJobType.FULL_SYNC)
        ? [SyncJobType.ACCOUNTS_SYNC, SyncJobType.FULL_SYNC]
        : [params.jobType];

    const candidates = await this.prisma.syncJob.findMany({
      where: {
        organizationId: params.organizationId,
        jobType: { in: overlappingJobTypes },
        googleConnectionId: params.googleConnectionId ?? null,
        locationId: params.locationId ?? null,
        status: { in: [SyncJobStatus.QUEUED, SyncJobStatus.RUNNING] },
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });

    return candidates.find((candidate) => {
      if (!params.googleAccountId) return true;
      const meta = candidate.metadata as Record<string, unknown> | null;
      return meta?.googleAccountId === params.googleAccountId;
    });
  }

  private async findReusableActiveSyncJob(params: {
    organizationId: string;
    jobType: SyncJobType;
    googleConnectionId?: string;
    googleAccountId?: string;
    locationId?: string;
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
    } = job.data;

    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { status: true },
    });

    if (!organization || organization.status === OrganizationStatus.ARCHIVED) {
      const message = 'Synchronization blocked: business archived';

      await this.prisma.syncJob.updateMany({
        where: { id: syncJobId, organizationId },
        data: {
          status: SyncJobStatus.FAILED,
          errorMessage: message,
          finishedAt: new Date(),
        },
      });

      throw new UnrecoverableError(message);
    }

    const assertBusinessAvailable = async () => {
      const current = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { status: true },
      });

      if (!current || current.status === OrganizationStatus.ARCHIVED) {
        throw new UnrecoverableError(
          'Synchronization stopped: business archived',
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

      const recordScopeFailure = (scope: SyncScope, err: unknown) => {
        if (err instanceof UnrecoverableError) {
          throw err;
        }
        failedScopeSet.add(scope);
        const parsed = parseGoogleApiError(err);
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

          if (locationId) {
            locationWhere = { id: locationId, organizationId, isActive: true };
            succeededScopeSet.add('LOCATIONS');
          } else if (googleConnectionId) {
            await assertBusinessAvailable();
            const connRes = await this.gbpSyncService.syncConnectionFull(
              organizationId,
              googleConnectionId,
              { isBackgroundJob: true, actorUserId },
            );
            succeededScopeSet.add('ACCOUNTS');
            succeededScopeSet.add('LOCATIONS');
            itemsProcessed += connRes.locationsSynced;
            locationWhere = {
              organizationId,
              isActive: true,
              googleAccount: { googleConnectionId },
            };
          } else if (agencyClientId) {
            await assertBusinessAvailable();
            const clientRes = await this.gbpSyncService.syncClientConnections(
              organizationId,
              agencyClientId,
              { isBackgroundJob: true, actorUserId },
            );
            succeededScopeSet.add('ACCOUNTS');
            succeededScopeSet.add('LOCATIONS');
            itemsProcessed += clientRes.locationsSynced;
            locationWhere = {
              organizationId,
              isActive: true,
              agencyClientId,
            };
          } else if (googleAccountId) {
            await assertBusinessAvailable();
            const locRes = await this.gbpSyncService.syncLocationsForOrganization(
              organizationId,
              googleAccountId,
              { isBackgroundJob: true, actorUserId },
            );
            succeededScopeSet.add('ACCOUNTS');
            succeededScopeSet.add('LOCATIONS');
            itemsProcessed += locRes.locationsSynced;
            locationWhere = {
              organizationId,
              isActive: true,
              googleAccountId,
            };
          } else {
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
                succeededScopeSet.add('ACCOUNTS');
                succeededScopeSet.add('LOCATIONS');
                itemsProcessed += connRes.locationsSynced;
              } catch (connErr) {
                recordScopeFailure('LOCATIONS', connErr);
              }
            }
          }

          const locs = await this.prisma.location.findMany({
            where: locationWhere,
            select: { id: true },
          });
          if (locs.length === 0 && failedScopeSet.size === 0) {
            succeededScopeSet.add('REVIEWS');
            succeededScopeSet.add('MEDIA');
            succeededScopeSet.add('POSTS');
            succeededScopeSet.add('ANALYTICS');
          }
          for (const loc of locs) {
            await assertBusinessAvailable();
            try {
              await assertBusinessAvailable();
              const revRes = await this.gbpSyncService.syncLocationReviews(
                organizationId,
                loc.id,
                { isBackgroundJob: true },
              );
              succeededScopeSet.add('REVIEWS');
              itemsProcessed += revRes.totalFetched;
            } catch (revErr) {
              recordScopeFailure('REVIEWS', revErr);
            }

            try {
              await assertBusinessAvailable();
              await this.gbpSyncService.syncLocationMedia(
                organizationId,
                loc.id,
                { isBackgroundJob: true },
              );
              succeededScopeSet.add('MEDIA');
            } catch (mediaErr) {
              recordScopeFailure('MEDIA', mediaErr);
            }

            try {
              await assertBusinessAvailable();
              await this.gbpSyncService.syncLocationPosts(
                organizationId,
                loc.id,
                { isBackgroundJob: true },
              );
              succeededScopeSet.add('POSTS');
            } catch (postsErr) {
              recordScopeFailure('POSTS', postsErr);
            }

            try {
              await assertBusinessAvailable();
              await this.gbpSyncService.syncLocationPerformance(
                organizationId,
                loc.id,
                30,
                { isBackgroundJob: true },
              );
              succeededScopeSet.add('ANALYTICS');
            } catch (perfErr) {
              recordScopeFailure('ANALYTICS', perfErr);
            }
          }
          break;
        }
        default:
          break;
      }

      await assertBusinessAvailable();
      const completedAt = new Date();
      // If a scope succeeded on one location and failed on another, keep it failed
      for (const failed of failedScopeSet) {
        succeededScopeSet.delete(failed);
      }
      const failedScopes = Array.from(failedScopeSet);
      const succeededScopes = Array.from(succeededScopeSet);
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
