import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  BadGatewayException,
  ConflictException,
  GatewayTimeoutException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DelayedError, type Job, UnrecoverableError } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import {
  AuditActorType,
  OutboxStatus,
  Prisma,
  ReviewAuditAction,
  UsageMetricType,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { AI_REPLY_JOB_OPTIONS, AiReviewService } from './ai-review.service.js';
import type { AiReviewJobPayload, ReviewAiAnalysisResult } from './ai.types.js';
import {
  GeminiService,
  isTransientGeminiError,
  redactDiagnosticsText,
} from './gemini.service.js';

const AI_WORKER_LOCK_PREFIX = 'ai:worker-lock:review:';
const DEFAULT_AI_WORKER_LOCK_TTL_SECONDS = 90;
const WORKER_LOCK_DELAY_MS = 2_500;
const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

export class WorkerLockBusyError extends Error {
  constructor(message = 'Review AI lock is currently held by another worker.') {
    super(message);
    this.name = 'WorkerLockBusyError';
  }
}

export class LockServiceUnavailableError extends ServiceUnavailableException {
  constructor(message = 'Distributed AI worker lock service is unavailable.') {
    super(message);
  }
}

interface SafeJobErrorInfo {
  code: string;
  publicMessage: string;
  logSummary: string;
}

export function toSafeAiJobError(error: unknown): SafeJobErrorInfo {
  const rawMessage =
    error instanceof Error ? error.message : 'Unknown processing error';
  const logSummary = redactDiagnosticsText(rawMessage).slice(0, 300);

  if (error instanceof WorkerLockBusyError) {
    return {
      code: 'AI_WORKER_LOCK_BUSY',
      publicMessage:
        'Another AI task is currently processing this review. Retrying shortly.',
      logSummary,
    };
  }

  if (error instanceof LockServiceUnavailableError) {
    return {
      code: 'AI_LOCK_UNAVAILABLE',
      publicMessage:
        'Background worker coordination service is temporarily unavailable. Please retry shortly.',
      logSummary,
    };
  }

  if (error instanceof QuotaExceededException) {
    return {
      code: 'AI_QUOTA_EXCEEDED',
      publicMessage: error.message,
      logSummary,
    };
  }

  if (error instanceof ConflictException) {
    return {
      code: 'AI_CONFLICT',
      publicMessage: error.message,
      logSummary,
    };
  }

  if (error instanceof GatewayTimeoutException) {
    return {
      code: 'AI_TIMEOUT',
      publicMessage: 'Gemini AI request timed out. Please retry shortly.',
      logSummary,
    };
  }

  if (error instanceof UnprocessableEntityException) {
    return {
      code: 'AI_SAFETY_BLOCKED',
      publicMessage: error.message,
      logSummary,
    };
  }

  if (error instanceof BadGatewayException) {
    return {
      code: 'AI_INVALID_RESPONSE',
      publicMessage: 'AI provider returned an invalid response. Please retry.',
      logSummary,
    };
  }

  if (error instanceof ServiceUnavailableException) {
    const lower = rawMessage.toLowerCase();
    const isProviderMsg =
      lower.includes('gemini') ||
      lower.includes('rate limit') ||
      lower.includes('credentials') ||
      lower.includes('model');
    return {
      code: isProviderMsg ? 'AI_PROVIDER_UNAVAILABLE' : 'AI_SERVICE_UNAVAILABLE',
      publicMessage: isProviderMsg
        ? rawMessage
        : 'AI background service is temporarily unavailable. Please retry shortly.',
      logSummary,
    };
  }

  if (error instanceof UnrecoverableError) {
    if (rawMessage.includes('no longer exists')) {
      return {
        code: 'AI_REVIEW_NOT_FOUND',
        publicMessage: 'Review no longer exists in this organization.',
        logSummary,
      };
    }
    return {
      code: 'AI_UNRECOVERABLE_ERROR',
      publicMessage: 'AI processing could not be completed for this review.',
      logSummary,
    };
  }

  return {
    code: 'AI_INTERNAL_ERROR',
    publicMessage:
      'AI processing encountered a temporary system error. Please try again shortly.',
    logSummary,
  };
}

@Injectable()
@Processor(QUEUE_NAMES.AI_REPLY_GENERATION, {
  concurrency: 3,
})
export class AiReplyProcessor extends WorkerHost {
  private readonly logger = new Logger(AiReplyProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly geminiService: GeminiService,
    private readonly usageService: UsageService,
    private readonly auditService: AuditService,
    private readonly aiReviewService: AiReviewService,
    @Optional() private readonly redisService?: RedisService,
    @Optional() private readonly configService?: ConfigService,
  ) {
    super();
  }

  async process(
    job: Job<AiReviewJobPayload>,
    token?: string,
  ): Promise<unknown> {
    const {
      jobRequestId,
      organizationId,
      reviewId,
      actorUserId,
      mode,
      tone,
      brandVoice,
      regenerateReason,
    } = job.data;

    const maxAttempts = job.opts?.attempts ?? AI_REPLY_JOB_OPTIONS.attempts;
    const currentAttempt = (job.attemptsMade ?? 0) + 1;

    await this.aiReviewService.updateJobStatus(jobRequestId, {
      status: 'RUNNING',
      attempt: currentAttempt,
      maxAttempts,
      errorCode: null,
      errorMessage: null,
    });

    let releaseLock: (() => Promise<void>) | null = null;
    try {
      releaseLock = await this.acquireWorkerLock(reviewId, job, token);

      // Reliable request-level idempotency check: OutboxEvent settlement or committed ReviewAudit
      const alreadyCommitted = await this.isJobRequestCommitted(
        reviewId,
        jobRequestId,
      );
      if (alreadyCommitted) {
        const completedAt = new Date().toISOString();
        await this.aiReviewService.updateJobStatus(jobRequestId, {
          status: 'COMPLETED',
          attempt: currentAttempt,
          maxAttempts,
          errorCode: null,
          errorMessage: null,
          completedAt,
        });
        await this.aiReviewService.releaseActiveReviewKey(
          organizationId,
          reviewId,
          jobRequestId,
        );
        return { idempotentHit: true, reviewId, jobRequestId };
      }

      const organization = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { status: true },
      });

      if (!organization || organization.status !== 'ACTIVE') {
        throw new UnrecoverableError(
          'AI processing is disabled for inactive businesses',
        );
      }

      const review = await this.prisma.review.findFirst({
        where: {
          id: reviewId,
          location: { organizationId },
        },
        include: {
          location: {
            select: {
              id: true,
              name: true,
              primaryCategory: true,
              phoneNumber: true,
              websiteUri: true,
              organizationId: true,
            },
          },
        },
      });

      if (!review) {
        throw new UnrecoverableError(
          'Review no longer exists in this organization',
        );
      }
      if (review.remoteDeletedAt) {
        throw new UnrecoverableError(
          'Review was deleted on Google and cannot be processed',
        );
      }

      const chargesDraftQuota = mode !== 'ANALYZE';
      let analysisResult: ReviewAiAnalysisResult;
      let replyDraft: string | undefined;

      // Reuse cached Gemini outcome across post-Gemini crashes/DB retries to avoid double billing
      const cachedOutcome =
        await this.aiReviewService.getCachedGeminiResult(jobRequestId);

      if (cachedOutcome) {
        analysisResult = cachedOutcome.analysisResult;
        replyDraft = cachedOutcome.replyDraft;
      } else {
        if (mode === 'ANALYZE') {
          analysisResult = await this.geminiService.analyzeReview({
            starRating: review.starRating,
            comment: review.comment,
            reviewerName: review.reviewerName,
            locationName: review.location.name,
            primaryCategory: review.location.primaryCategory,
            businessPhone: review.location.phoneNumber,
            businessWebsite: review.location.websiteUri,
            tone,
            brandVoice,
          });
        } else {
          const generated = await this.geminiService.generateReplyDraft({
            starRating: review.starRating,
            comment: review.comment,
            reviewerName: review.reviewerName,
            locationName: review.location.name,
            primaryCategory: review.location.primaryCategory,
            businessPhone: review.location.phoneNumber,
            businessWebsite: review.location.websiteUri,
            tone,
            brandVoice,
            regenerateReason,
          });
          replyDraft = generated.replyDraft;
          analysisResult = {
            sentiment: generated.sentiment,
            topics: generated.topics,
            language: generated.language,
            customerIntent: generated.customerIntent,
            urgency: generated.urgency,
            escalationIndicators: generated.escalationIndicators,
            riskLevel: generated.riskLevel,
            safetyWarnings: generated.safetyWarnings,
            model: generated.model,
            analyzedAt: generated.analyzedAt,
            draftGeneratedAt: generated.draftGeneratedAt,
            brandTone: generated.brandTone,
          };
        }

        await this.aiReviewService.cacheGeminiResult(jobRequestId, {
          analysisResult,
          replyDraft,
        });
      }

      const auditDetails: Record<string, unknown> = {
        ...analysisResult,
        jobRequestId,
        mode,
        usageMetric: chargesDraftQuota
          ? UsageMetricType.AI_RESPONSES_GENERATED
          : UsageMetricType.API_OPERATIONS,
      };

      const persisted = await this.prisma.$transaction(async (tx) => {
        const committedInsideTx = await this.isJobRequestCommitted(
          review.id,
          jobRequestId,
          tx,
        );
        if (committedInsideTx) {
          return { duplicateSkipped: true };
        }

        await tx.review.update({
          where: { id: review.id },
          data: {
            sentiment: analysisResult.sentiment,
            ...(replyDraft !== undefined
              ? {
                  aiDraft: replyDraft,
                  draftVersion: { increment: 1 },
                  automationVersion: { increment: 1 },
                }
              : {}),
          },
        });

        await tx.reviewAudit.create({
          data: {
            reviewId: review.id,
            actorUserId: actorUserId || null,
            action: ReviewAuditAction.AI_DRAFT_CREATED,
            fromStatus: review.status,
            toStatus: review.status,
            details: auditDetails as Prisma.InputJsonValue,
          },
        });

        await this.usageService.settleOrChargeReservation(
          {
            reservationId: jobRequestId,
            organizationId,
            metricType: chargesDraftQuota
              ? UsageMetricType.AI_RESPONSES_GENERATED
              : UsageMetricType.API_OPERATIONS,
            amount: 1,
            reviewId: review.id,
            defaultLimitWhenUnconfigured: chargesDraftQuota
              ? null
              : this.aiReviewService.getAnalyzeMonthlyLimit(),
          },
          tx,
        );

        return { duplicateSkipped: false };
      });

      await this.aiReviewService
        .clearCachedGeminiResult(jobRequestId)
        .catch(() => undefined);

      if (!persisted.duplicateSkipped) {
        await invalidateAnalyticsCache(this.redisService);
      }

      if (!persisted.duplicateSkipped) {
        await this.auditService
          .record({
            actorType: AuditActorType.USER,
            userId: actorUserId,
            organizationId,
            action:
              mode === 'ANALYZE'
                ? 'AI_REVIEW_ANALYZED'
                : 'AI_REPLY_DRAFT_GENERATED',
            resourceType: 'Review',
            resourceId: review.id,
            metadata: {
              locationId: review.locationId,
              mode,
              sentiment: analysisResult.sentiment,
              riskLevel: analysisResult.riskLevel,
              language: analysisResult.language,
            },
          })
          .catch(() => undefined);
      }

      await this.aiReviewService.updateJobStatus(jobRequestId, {
        status: 'COMPLETED',
        attempt: currentAttempt,
        maxAttempts,
        errorCode: null,
        errorMessage: null,
        completedAt: new Date().toISOString(),
      });
      await this.aiReviewService.releaseActiveReviewKey(
        organizationId,
        reviewId,
        jobRequestId,
      );

      return {
        reviewId: review.id,
        mode,
        sentiment: analysisResult.sentiment,
        hasDraft: Boolean(replyDraft ?? review.aiDraft),
      };
    } catch (error) {
      if (error instanceof DelayedError) {
        await this.aiReviewService
          .updateJobStatus(jobRequestId, {
            status: 'QUEUED',
            attempt: Math.max(0, currentAttempt - 1),
            maxAttempts,
            errorCode: null,
            errorMessage: null,
          })
          .catch(() => undefined);
        throw error;
      }

      const safe = toSafeAiJobError(error);
      this.logger.warn(
        `AI job ${jobRequestId} (${mode}) attempt ${currentAttempt}/${maxAttempts} error [${safe.code}]: ${safe.logSummary}`,
      );

      if (error instanceof UnrecoverableError) {
        await this.finalizePermanentFailure({
          jobRequestId,
          organizationId,
          reviewId,
          currentAttempt,
          maxAttempts,
          safe,
        });
        throw error;
      }

      const isTransient =
        error instanceof WorkerLockBusyError ||
        error instanceof LockServiceUnavailableError ||
        isTransientGeminiError(error);

      if (error instanceof QuotaExceededException || !isTransient) {
        await this.finalizePermanentFailure({
          jobRequestId,
          organizationId,
          reviewId,
          currentAttempt,
          maxAttempts,
          safe,
        });
        throw new UnrecoverableError(safe.publicMessage);
      }

      const willRetry = currentAttempt < maxAttempts;
      if (willRetry) {
        await this.aiReviewService.updateJobStatus(jobRequestId, {
          status: 'RETRYING',
          attempt: currentAttempt,
          maxAttempts,
          errorCode: safe.code,
          errorMessage: safe.publicMessage,
        });
      } else {
        await this.finalizePermanentFailure({
          jobRequestId,
          organizationId,
          reviewId,
          currentAttempt,
          maxAttempts,
          safe,
        });
      }
      throw error;
    } finally {
      if (releaseLock) {
        await releaseLock();
      }
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<AiReviewJobPayload> | undefined, err: Error) {
    if (!job?.data || err instanceof DelayedError) return;
    const maxAttempts = job.opts?.attempts ?? AI_REPLY_JOB_OPTIONS.attempts;
    const isExhausted =
      (job.attemptsMade ?? 0) >= maxAttempts ||
      err instanceof UnrecoverableError;

    if (isExhausted) {
      const safe = toSafeAiJobError(err);
      this.logger.error(
        `AI job ${job.data.jobRequestId} (${job.data.mode}) failed permanently for review ${job.data.reviewId} [${safe.code}]: ${safe.logSummary}`,
      );
      await this.finalizePermanentFailure({
        jobRequestId: job.data.jobRequestId,
        organizationId: job.data.organizationId,
        reviewId: job.data.reviewId,
        currentAttempt: job.attemptsMade ?? maxAttempts,
        maxAttempts,
        safe,
      });
    }
  }

  private async finalizePermanentFailure(params: {
    jobRequestId: string;
    organizationId: string;
    reviewId: string;
    currentAttempt: number;
    maxAttempts: number;
    safe: SafeJobErrorInfo;
  }): Promise<void> {
    await this.usageService
      .releaseQuotaReservation(params.jobRequestId, params.safe.code)
      .catch(() => undefined);
    await this.aiReviewService
      .clearCachedGeminiResult(params.jobRequestId)
      .catch(() => undefined);
    await this.aiReviewService
      .updateJobStatus(params.jobRequestId, {
        status: 'FAILED',
        attempt: params.currentAttempt,
        maxAttempts: params.maxAttempts,
        errorCode: params.safe.code,
        errorMessage: params.safe.publicMessage,
        completedAt: new Date().toISOString(),
      })
      .catch(() => undefined);
    await this.aiReviewService
      .releaseActiveReviewKey(
        params.organizationId,
        params.reviewId,
        params.jobRequestId,
      )
      .catch(() => undefined);
  }

  private async isJobRequestCommitted(
    reviewId: string,
    jobRequestId: string,
    db: Pick<PrismaService, 'reviewAudit' | 'outboxEvent'> = this.prisma,
  ): Promise<boolean> {
    if (typeof db.outboxEvent?.findUnique === 'function') {
      const reservation = await db.outboxEvent.findUnique({
        where: { id: jobRequestId },
      });
      if (reservation?.status === OutboxStatus.COMPLETED) {
        return true;
      }
    }

    const supportsJsonPath =
      typeof (db as PrismaService).$queryRaw === 'function';
    const matchingAudits = await db.reviewAudit.findMany({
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

    return matchingAudits.some((audit) => {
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

  private async acquireWorkerLock(
    reviewId: string,
    job: Job<AiReviewJobPayload>,
    token?: string,
  ): Promise<() => Promise<void>> {
    let redis: ReturnType<RedisService['getClient']> | null = null;
    try {
      redis = this.redisService?.getClient?.() ?? null;
    } catch {
      redis = null;
    }
    if (!redis || typeof redis.set !== 'function') {
      throw new LockServiceUnavailableError(
        'Redis worker lock client is unavailable.',
      );
    }

    const timeoutMs =
      this.configService?.get<number>('gemini.timeoutMs') ?? 20_000;
    const lockTtlSeconds = Math.max(
      DEFAULT_AI_WORKER_LOCK_TTL_SECONDS,
      Math.ceil((timeoutMs + 30_000) / 1000),
    );
    const key = `${AI_WORKER_LOCK_PREFIX}${reviewId}`;
    const lockToken = randomUUID();

    let acquired: string | null;
    try {
      acquired = await redis.set(
        key,
        lockToken,
        'EX',
        lockTtlSeconds,
        'NX',
      );
    } catch {
      throw new LockServiceUnavailableError(
        'Redis connection error while acquiring worker lock.',
      );
    }

    if (acquired !== 'OK') {
      if (typeof job.moveToDelayed === 'function' && token) {
        await job.moveToDelayed(Date.now() + WORKER_LOCK_DELAY_MS, token);
        throw new DelayedError(
          `Worker lock already held for review ${reviewId}`,
        );
      }
      throw new WorkerLockBusyError(
        `Worker lock already held for review ${reviewId}`,
      );
    }

    return async () => {
      if (typeof redis.eval === 'function') {
        await redis
          .eval(RELEASE_LOCK_LUA, 1, key, lockToken)
          .catch(() => undefined);
      }
    };
  }
}
