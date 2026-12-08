import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import {
  OutboxStatus,
  ReviewAuditAction,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import { AiReviewService } from './ai-review.service.js';
import type { AiReviewJobPayload } from './ai.types.js';

const QUOTA_RESERVATION_EVENT_TYPE = 'USAGE_QUOTA_RESERVATION';
const AI_WORKER_LOCK_PREFIX = 'ai:worker-lock:review:';
const AI_RECONCILE_LOCK_KEY = 'ai:reconcile-lock';
const AI_RECONCILE_LOCK_TTL_SECONDS = 60;
const DEFAULT_RECONCILE_MIN_AGE_MS = 15 * 60_000;
const DEFAULT_RECONCILE_INTERVAL_MS = 5 * 60_000;
const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

export type ReconciliationItemDisposition =
  | 'RELEASED'
  | 'SETTLED_COMPLETED'
  | 'SKIPPED_AGE'
  | 'SKIPPED_ACTIVE'
  | 'SKIPPED_OWNERSHIP'
  | 'SKIPPED_INVALID'
  | 'SKIPPED_ALREADY_PROCESSED'
  | 'SKIPPED_ERROR';

export interface ReconcileStaleReservationsOptions {
  minAgeMs?: number;
  batchSize?: number;
  organizationId?: string;
  now?: Date;
}

export interface ReconcileStaleReservationsResult {
  skipped: boolean;
  skipReason?: string;
  scannedCount: number;
  releasedCount: number;
  refundedQuantityTotal: number;
  settledCompletedCount: number;
  skippedCount: number;
  dispositions: Array<{
    reservationId: string;
    disposition: ReconciliationItemDisposition;
    detail: string;
  }>;
}

@Injectable()
export class AiReservationReconciliationService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    AiReservationReconciliationService.name,
  );
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly usageService: UsageService,
    private readonly aiReviewService: AiReviewService,
    @Optional() private readonly redisService?: RedisService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.AI_REPLY_GENERATION)
    private readonly aiQueue?: Queue<AiReviewJobPayload>,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  onModuleInit(): void {
    const nodeEnv =
      this.configService?.get<string>('nodeEnv') ??
      process.env.NODE_ENV ??
      'development';
    const intervalRaw = process.env.AI_RECONCILE_INTERVAL_MS;
    const intervalMs =
      intervalRaw !== undefined
        ? Number(intervalRaw)
        : DEFAULT_RECONCILE_INTERVAL_MS;

    if (
      nodeEnv === 'test' ||
      !Number.isFinite(intervalMs) ||
      intervalMs <= 0
    ) {
      return;
    }

    this.timer = setInterval(() => {
      void this.reconcileStaleReservations().catch((err) => {
        const name = err instanceof Error ? err.name : 'Error';
        this.logger.warn(
          `Scheduled AI stale-reservation reconciliation error (${name})`,
        );
      });
    }, intervalMs);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Reconciles abandoned PENDING quota reservations (e.g., SIGKILL worker crashes or missing BullMQ jobs).
   * Strictly checks age, ownership, completed-job evidence, active retry state, and worker locks before releasing.
   */
  async reconcileStaleReservations(
    options: ReconcileStaleReservationsOptions = {},
  ): Promise<ReconcileStaleReservationsResult> {
    const now = options.now ?? new Date();
    const minAgeMs = Math.max(
      1_000,
      options.minAgeMs ?? DEFAULT_RECONCILE_MIN_AGE_MS,
    );
    const batchSize = Math.min(200, Math.max(1, options.batchSize ?? 50));

    const redis = this.getRedisClient();
    if (!redis || typeof redis.set !== 'function') {
      return {
        skipped: true,
        skipReason: 'REDIS_UNAVAILABLE',
        scannedCount: 0,
        releasedCount: 0,
        refundedQuantityTotal: 0,
        settledCompletedCount: 0,
        skippedCount: 0,
        dispositions: [],
      };
    }

    const lockToken = randomUUID();
    let lockAcquired: string | null = null;
    try {
      lockAcquired = await redis.set(
        AI_RECONCILE_LOCK_KEY,
        lockToken,
        'EX',
        AI_RECONCILE_LOCK_TTL_SECONDS,
        'NX',
      );
    } catch {
      return {
        skipped: true,
        skipReason: 'REDIS_LOCK_ERROR',
        scannedCount: 0,
        releasedCount: 0,
        refundedQuantityTotal: 0,
        settledCompletedCount: 0,
        skippedCount: 0,
        dispositions: [],
      };
    }

    if (lockAcquired !== 'OK') {
      return {
        skipped: true,
        skipReason: 'RECONCILIATION_LOCK_HELD',
        scannedCount: 0,
        releasedCount: 0,
        refundedQuantityTotal: 0,
        settledCompletedCount: 0,
        skippedCount: 0,
        dispositions: [],
      };
    }

    try {
      const cutoff = new Date(now.getTime() - minAgeMs);
      const candidates = await this.prisma.outboxEvent.findMany({
        where: {
          eventType: QUOTA_RESERVATION_EVENT_TYPE,
          status: OutboxStatus.PENDING,
          createdAt: { lte: cutoff },
        },
        orderBy: { createdAt: 'asc' },
        take: batchSize,
      });

      const dispositions: ReconcileStaleReservationsResult['dispositions'] = [];
      let releasedCount = 0;
      let refundedQuantityTotal = 0;
      let settledCompletedCount = 0;
      let skippedCount = 0;

      for (const reservation of candidates) {
        const outcome = await this.reconcileSingleCandidate(
          reservation,
          {
            now,
            minAgeMs,
            organizationIdFilter: options.organizationId,
          },
          redis,
        );
        dispositions.push(outcome);
        if (outcome.disposition === 'RELEASED') {
          releasedCount += 1;
          refundedQuantityTotal += outcome.refundedQuantity;
        } else if (outcome.disposition === 'SETTLED_COMPLETED') {
          settledCompletedCount += 1;
        } else {
          skippedCount += 1;
        }
      }

      if (releasedCount > 0 || settledCompletedCount > 0) {
        this.logger.log(
          `AI reservation reconciliation complete: scanned=${candidates.length}, released=${releasedCount}, refunded=${refundedQuantityTotal}, settledCompleted=${settledCompletedCount}, skipped=${skippedCount}`,
        );
      }

      return {
        skipped: false,
        scannedCount: candidates.length,
        releasedCount,
        refundedQuantityTotal,
        settledCompletedCount,
        skippedCount,
        dispositions: dispositions.map(
          ({ reservationId, disposition, detail }) => ({
            reservationId,
            disposition,
            detail,
          }),
        ),
      };
    } finally {
      if (typeof redis.eval === 'function') {
        await redis
          .eval(RELEASE_LOCK_LUA, 1, AI_RECONCILE_LOCK_KEY, lockToken)
          .catch(() => undefined);
      }
    }
  }

  private async reconcileSingleCandidate(
    reservation: {
      id: string;
      reviewId: string | null;
      status: OutboxStatus;
      payload: unknown;
      createdAt: Date;
    },
    ctx: {
      now: Date;
      minAgeMs: number;
      organizationIdFilter?: string;
    },
    redis: NonNullable<ReturnType<AiReservationReconciliationService['getRedisClient']>>,
  ): Promise<{
    reservationId: string;
    disposition: ReconciliationItemDisposition;
    detail: string;
    refundedQuantity: number;
  }> {
    const reservationAgeMs =
      ctx.now.getTime() - reservation.createdAt.getTime();
    if (reservationAgeMs < ctx.minAgeMs) {
      return {
        reservationId: reservation.id,
        disposition: 'SKIPPED_AGE',
        detail: 'Reservation age is below stale threshold',
        refundedQuantity: 0,
      };
    }

    const payload = (
      reservation.payload &&
      typeof reservation.payload === 'object' &&
      !Array.isArray(reservation.payload)
        ? reservation.payload
        : null
    ) as Record<string, unknown> | null;

    const organizationId =
      payload && typeof payload.organizationId === 'string'
        ? payload.organizationId
        : null;
    const periodStart =
      payload && typeof payload.periodStart === 'string'
        ? payload.periodStart
        : null;
    const periodEnd =
      payload && typeof payload.periodEnd === 'string'
        ? payload.periodEnd
        : null;
    const bullmqJobId =
      payload && typeof payload.bullmqJobId === 'string'
        ? payload.bullmqJobId
        : null;
    const mode =
      payload && typeof payload.mode === 'string' ? payload.mode : null;

    if (!organizationId || !periodStart || !periodEnd) {
      return {
        reservationId: reservation.id,
        disposition: 'SKIPPED_INVALID',
        detail: 'Missing required reservation ownership or period metadata',
        refundedQuantity: 0,
      };
    }

    if (
      ctx.organizationIdFilter &&
      organizationId !== ctx.organizationIdFilter
    ) {
      return {
        reservationId: reservation.id,
        disposition: 'SKIPPED_OWNERSHIP',
        detail: 'Reservation belongs to a different organization filter',
        refundedQuantity: 0,
      };
    }

    // 1. Verify review ownership in DB if review still exists
    if (reservation.reviewId) {
      const review = await this.prisma.review.findFirst({
        where: { id: reservation.reviewId },
        select: {
          id: true,
          location: { select: { organizationId: true } },
        },
      });
      if (review && review.location?.organizationId !== organizationId) {
        return {
          reservationId: reservation.id,
          disposition: 'SKIPPED_OWNERSHIP',
          detail: 'Review organization does not match reservation organization',
          refundedQuantity: 0,
        };
      }
    }

    // 2. Check ReviewAudit for already-committed execution (never refund completed work)
    if (reservation.reviewId) {
      const committedAudit = await this.hasCommittedAuditForReservation(
        reservation.reviewId,
        reservation.id,
      );
      if (committedAudit) {
        await this.usageService.markReservationCompletedIfPending(
          reservation.id,
          organizationId,
        );
        return {
          reservationId: reservation.id,
          disposition: 'SETTLED_COMPLETED',
          detail: 'Committed ReviewAudit already exists; marked COMPLETED',
          refundedQuantity: 0,
        };
      }
    }

    // 3. Check tracked job status in Redis for ownership, completion, or active retry state
    const jobStatus = await this.aiReviewService.getJobStatus(reservation.id);
    if (jobStatus) {
      if (jobStatus.organizationId !== organizationId) {
        return {
          reservationId: reservation.id,
          disposition: 'SKIPPED_OWNERSHIP',
          detail: 'Job status organization does not match reservation',
          refundedQuantity: 0,
        };
      }
      if (jobStatus.status === 'COMPLETED') {
        await this.usageService.markReservationCompletedIfPending(
          reservation.id,
          organizationId,
        );
        return {
          reservationId: reservation.id,
          disposition: 'SETTLED_COMPLETED',
          detail: 'Job status is already COMPLETED; marked COMPLETED',
          refundedQuantity: 0,
        };
      }
      const isActiveStatus =
        jobStatus.status === 'QUEUED' ||
        jobStatus.status === 'RUNNING' ||
        jobStatus.status === 'RETRYING';
      if (isActiveStatus) {
        const statusAgeMs =
          ctx.now.getTime() - new Date(jobStatus.updatedAt).getTime();
        if (statusAgeMs < ctx.minAgeMs) {
          return {
            reservationId: reservation.id,
            disposition: 'SKIPPED_ACTIVE',
            detail: `Job status ${jobStatus.status} was updated recently`,
            refundedQuantity: 0,
          };
        }
      }
    }

    // 4. Verify worker Redis lock is NOT actively held for this review
    if (reservation.reviewId && typeof redis.get === 'function') {
      try {
        const heldWorkerLock = await redis.get(
          `${AI_WORKER_LOCK_PREFIX}${reservation.reviewId}`,
        );
        if (heldWorkerLock) {
          return {
            reservationId: reservation.id,
            disposition: 'SKIPPED_ACTIVE',
            detail: 'Worker Redis lock is currently held for this review',
            refundedQuantity: 0,
          };
        }
      } catch {
        return {
          reservationId: reservation.id,
          disposition: 'SKIPPED_ERROR',
          detail: 'Failed to inspect worker Redis lock safely',
          refundedQuantity: 0,
        };
      }
    }

    // 5. Inspect BullMQ queue state if queue & jobId are available
    const effectiveBullJobId =
      bullmqJobId ??
      jobStatus?.bullmqJobId ??
      (reservation.reviewId && mode
        ? `ai_${mode.toLowerCase()}_${reservation.reviewId}_${reservation.id}`
        : null);

    let releaseReason = 'RECONCILED_STALE_RESERVATION';
    let failureCode = 'AI_RESERVATION_RECONCILED';

    if (this.aiQueue && effectiveBullJobId && typeof this.aiQueue.getJob === 'function') {
      let bullJob: Awaited<ReturnType<Queue<AiReviewJobPayload>['getJob']>> | null =
        null;
      try {
        bullJob = await this.aiQueue.getJob(effectiveBullJobId);
      } catch {
        return {
          reservationId: reservation.id,
          disposition: 'SKIPPED_ERROR',
          detail: 'Unable to inspect BullMQ job state safely',
          refundedQuantity: 0,
        };
      }

      if (bullJob) {
        let bullState: string;
        try {
          bullState = await bullJob.getState();
        } catch {
          return {
            reservationId: reservation.id,
            disposition: 'SKIPPED_ERROR',
            detail: 'Unable to read BullMQ job state safely',
            refundedQuantity: 0,
          };
        }

        if (bullState === 'completed') {
          await this.usageService.markReservationCompletedIfPending(
            reservation.id,
            organizationId,
          );
          return {
            reservationId: reservation.id,
            disposition: 'SETTLED_COMPLETED',
            detail: 'BullMQ job already completed; marked COMPLETED',
            refundedQuantity: 0,
          };
        }

        if (
          bullState === 'waiting' ||
          bullState === 'delayed' ||
          bullState === 'prioritized' ||
          bullState === 'waiting-children'
        ) {
          return {
            reservationId: reservation.id,
            disposition: 'SKIPPED_ACTIVE',
            detail: `BullMQ job is still scheduled (${bullState})`,
            refundedQuantity: 0,
          };
        }

        if (bullState === 'active') {
          // Both reservation age & jobStatus update age exceeded minAgeMs and no worker lock is held -> SIGKILL abandoned
          releaseReason = 'ABANDONED_ACTIVE_JOB';
          failureCode = 'AI_WORKER_ABANDONED';
        } else if (bullState === 'failed') {
          releaseReason = 'RECONCILED_FAILED_BULLMQ_JOB';
          failureCode = 'AI_JOB_FAILED_EXPIRED';
        }
      } else {
        releaseReason = 'MISSING_BULLMQ_JOB';
        failureCode = 'AI_JOB_MISSING';
      }
    }

    // 6. Atomically & idempotently release the reservation under Postgres organization lock
    const released = await this.usageService.releaseQuotaReservation(
      reservation.id,
      releaseReason,
      {
        expectedOrganizationId: organizationId,
        expectedReviewId: reservation.reviewId ?? null,
      },
    );

    if (!released.released) {
      return {
        reservationId: reservation.id,
        disposition: 'SKIPPED_ALREADY_PROCESSED',
        detail: 'Reservation was already settled or released concurrently',
        refundedQuantity: 0,
      };
    }

    if (reservation.reviewId) {
      await this.aiReviewService
        .releaseActiveReviewKey(
          organizationId,
          reservation.reviewId,
          reservation.id,
        )
        .catch(() => undefined);
    }

    await this.aiReviewService
      .clearCachedGeminiResult(reservation.id)
      .catch(() => undefined);

    if (jobStatus && jobStatus.status !== 'COMPLETED') {
      await this.aiReviewService
        .updateJobStatus(reservation.id, {
          status: 'FAILED',
          errorCode: failureCode,
          errorMessage:
            'Background AI task did not complete in time and its quota reservation was safely released.',
          completedAt: ctx.now.toISOString(),
        })
        .catch(() => undefined);
    }

    return {
      reservationId: reservation.id,
      disposition: 'RELEASED',
      detail: releaseReason,
      refundedQuantity: released.refundedQuantity,
    };
  }

  private async hasCommittedAuditForReservation(
    reviewId: string,
    jobRequestId: string,
  ): Promise<boolean> {
    const supportsJsonPath =
      typeof (this.prisma as PrismaService).$queryRaw === 'function';
    const audits = await this.prisma.reviewAudit.findMany({
      where: {
        reviewId,
        action: ReviewAuditAction.AI_DRAFT_CREATED,
        ...(supportsJsonPath
          ? {
              details: {
                path: ['jobRequestId'],
                equals: jobRequestId,
              },
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      ...(supportsJsonPath ? { take: 1 } : {}),
    });

    return audits.some((audit) => {
      if (
        !audit.details ||
        typeof audit.details !== 'object' ||
        Array.isArray(audit.details)
      ) {
        return false;
      }
      return (
        (audit.details as Record<string, unknown>).jobRequestId === jobRequestId
      );
    });
  }

  private getRedisClient() {
    try {
      return this.redisService?.getClient?.() ?? null;
    } catch {
      return null;
    }
  }
}
