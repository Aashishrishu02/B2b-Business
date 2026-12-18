import { effectivePolicyRevision } from './automation-settings.service.js';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  UnprocessableEntityException,
  forwardRef,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { createHash, randomUUID } from 'node:crypto';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import { GeminiService } from '../ai/gemini.service.js';
import type { ReviewAiAnalysisResult } from '../ai/ai.types.js';
import {
  OutboxStatus,
  ReplyMode,
  ReviewAuditAction,
  ReviewStatus,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { AutomationSettingsService } from './automation-settings.service.js';
import { EmergencyStopService } from './emergency-stop.service.js';
import { ReplyPublishingService } from './reply-publishing.service.js';

export const REVIEW_PROCESSING_OUTBOX_EVENT = 'REVIEW_PROCESSING_REQUESTED';

export const REVIEW_PROCESSING_JOB_OPTIONS = {
  attempts: 3,
  backoff: {
    type: 'exponential' as const,
    delay: 5_000,
  },
  removeOnComplete: {
    count: 500,
    age: 86_400,
  },
  removeOnFail: {
    count: 1_000,
    age: 604_800,
  },
};

export interface ReviewProcessingJobPayload {
  outboxEventId: string;
  organizationId: string;
  locationId: string;
  reviewId: string;
  reviewRevision: number;
  trigger: 'NEW_REVIEW' | 'REVIEW_UPDATED';
}

const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

/**
 * Generates a deterministic UUIDv4-formatted identifier from a seed string so
 * OutboxEvent.id-based quota reservations remain idempotent across retries.
 */
export function deterministicUuidFromSeed(seed: string): string {
  const hash = createHash('sha256').update(seed).digest();
  hash[6] = (hash[6] & 0x0f) | 0x40;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function buildReviewProcessingJobId(
  reviewId: string,
  reviewRevision: number,
): string {
  return `review-proc-${reviewId}-rev-${reviewRevision}`;
}

export function isAnalysisUnsafeOrUncertain(
  analysis: ReviewAiAnalysisResult | null | undefined,
): boolean {
  if (!analysis) return true;
  if (analysis.riskLevel !== 'LOW') return true;
  if (analysis.urgency === 'HIGH' || analysis.urgency === 'CRITICAL') {
    return true;
  }
  if (analysis.escalationIndicators.length > 0) return true;
  if (analysis.safetyWarnings.length > 0) return true;
  return false;
}

@Injectable()
export class ReviewProcessingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReviewProcessingService.name);
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly geminiService: GeminiService,
    private readonly usageService: UsageService,
    private readonly settingsService: AutomationSettingsService,
    private readonly emergencyStopService: EmergencyStopService,
    @Optional() private readonly redisService?: RedisService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.REVIEW_PROCESSING)
    private readonly reviewQueue?: Queue<ReviewProcessingJobPayload>,
    @Optional()
    @Inject(forwardRef(() => ReplyPublishingService))
    private readonly replyPublishingService?: ReplyPublishingService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.reconcileTimer = setInterval(() => {
      void this.reconcileStaleOutboxEvents().catch((err) => {
        this.logger.warn(
          `Review processing outbox reconciliation error: ${
            err instanceof Error ? err.message : 'unknown'
          }`,
        );
      });
    }, 60_000);
    this.reconcileTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
  }

  async dispatchPendingOutboxEvents(
    organizationId?: string,
    locationId?: string,
  ): Promise<number> {
    if (!this.reviewQueue) return 0;

    const now = new Date();
    const pending = await this.prisma.outboxEvent.findMany({
      where: {
        eventType: REVIEW_PROCESSING_OUTBOX_EVENT,
        status: OutboxStatus.PENDING,
        availableAt: { lte: now },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });

    let dispatched = 0;
    for (const evt of pending) {
      const payload = evt.payload as Partial<ReviewProcessingJobPayload> | null;
      if (
        !payload ||
        !payload.organizationId ||
        !payload.locationId ||
        !payload.reviewId ||
        typeof payload.reviewRevision !== 'number'
      ) {
        continue;
      }
      if (organizationId && payload.organizationId !== organizationId) continue;
      if (locationId && payload.locationId !== locationId) continue;

      const claimed = await this.prisma.outboxEvent.updateMany({
        where: { id: evt.id, status: OutboxStatus.PENDING },
        data: { status: OutboxStatus.PROCESSING, attempts: { increment: 1 } },
      });
      if (claimed.count === 0) continue;

      const jobPayload: ReviewProcessingJobPayload = {
        outboxEventId: evt.id,
        organizationId: payload.organizationId,
        locationId: payload.locationId,
        reviewId: payload.reviewId,
        reviewRevision: payload.reviewRevision,
        trigger: payload.trigger ?? 'NEW_REVIEW',
      };
      const jobId = buildReviewProcessingJobId(
        jobPayload.reviewId,
        jobPayload.reviewRevision,
      );

      try {
        await this.reviewQueue.add('process-review', jobPayload, {
          ...REVIEW_PROCESSING_JOB_OPTIONS,
          jobId,
        });
        await this.prisma.outboxEvent.update({
          where: { id: evt.id },
          data: {
            status: OutboxStatus.COMPLETED,
            processedAt: new Date(),
            lastError: null,
          },
        });
        dispatched++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Queue dispatch failed';
        await this.prisma.outboxEvent.update({
          where: { id: evt.id },
          data: {
            status: OutboxStatus.PENDING,
            availableAt: new Date(Date.now() + 30_000),
            lastError: msg.slice(0, 500),
          },
        });
      }
    }

    return dispatched;
  }

  async reconcileStaleOutboxEvents(): Promise<{ requeued: number; stalledRecovered?: number }> {
    const staleThreshold = new Date(Date.now() - 5 * 60_000);
    const reset = await this.prisma.outboxEvent.updateMany({
      where: {
        eventType: REVIEW_PROCESSING_OUTBOX_EVENT,
        status: OutboxStatus.PROCESSING,
        updatedAt: { lt: staleThreshold },
        attempts: { lt: 5 },
      },
      data: {
        status: OutboxStatus.PENDING,
        availableAt: new Date(),
        lastError: 'Recovered stale PROCESSING outbox event',
      },
    });

    let stalledRecovered = 0;
    if (typeof this.prisma.review?.updateMany === 'function') {
      const recovered = await this.prisma.review.updateMany({
        where: {
          status: ReviewStatus.AI_PROCESSING,
          updatedAt: { lt: staleThreshold },
          publishedReply: null,
        },
        data: {
          status: ReviewStatus.FAILED,
          autoPublishEligible: false,
          processingReason:
            'AI processing timed out before completion; ready for retry',
        },
      });
      stalledRecovered = recovered?.count ?? 0;
      if (stalledRecovered > 0) {
        await invalidateAnalyticsCache(this.redisService);
      }
    }

    const dispatched = await this.dispatchPendingOutboxEvents();
    return { requeued: reset.count + dispatched, stalledRecovered };
  }

  async processReviewJob(
    payload: ReviewProcessingJobPayload,
    attemptContext?: { attemptsMade: number; maxAttempts: number; bullmqJobId?: string },
  ): Promise<{ outcome: string; status?: ReviewStatus; autoPublishEligible?: boolean }> {
    const releaseLock = await this.acquireReviewLock(payload.reviewId);
    try {
      const organization = await this.prisma.organization.findUnique({
        where: { id: payload.organizationId },
        select: { status: true },
      });

      if (!organization || organization.status !== 'ACTIVE') {
        return { outcome: 'SKIPPED_INACTIVE_BUSINESS' };
      }

      const review = await this.prisma.review.findFirst({
        where: {
          id: payload.reviewId,
          organizationId: payload.organizationId,
          locationId: payload.locationId,
        },
        include: {
          location: {
            select: {
              id: true,
              name: true,
              primaryCategory: true,
              phoneNumber: true,
              websiteUri: true,
            },
          },
        },
      });

      if (!review) {
        return { outcome: 'SKIPPED_NOT_FOUND' };
      }

      if (review.remoteDeletedAt) {
        return {
          outcome: 'SKIPPED_REMOTE_DELETED',
          status: review.status,
        };
      }

      if (
        review.publishedReply !== null ||
        review.status === ReviewStatus.PUBLISHED
      ) {
        return { outcome: 'SKIPPED_ALREADY_PUBLISHED', status: review.status };
      }

      if (review.reviewRevision !== payload.reviewRevision) {
        return { outcome: 'SKIPPED_STALE_REVISION', status: review.status };
      }

      if (
        review.lastProcessedRevision === payload.reviewRevision &&
        review.autoProcessedAt !== null
      ) {
        return {
          outcome: 'SKIPPED_ALREADY_PROCESSED',
          status: review.status,
          autoPublishEligible: review.autoPublishEligible,
        };
      }

      const emergency = await this.emergencyStopService.getStatus();
      if (!emergency.verified || emergency.active) {
        await this.prisma.review.updateMany({
          where: {
            id: review.id,
            reviewRevision: payload.reviewRevision,
            publishedReply: null,
          },
          data: {
            autoPublishEligible: false,
            processingReason:
              emergency.reason || 'Paused by Global Emergency Stop',
          },
        });
        await invalidateAnalyticsCache(this.redisService);
        return { outcome: 'PAUSED_EMERGENCY_STOP', status: review.status };
      }

      const policy = await this.settingsService.resolveEffectiveLocationPolicy(
        payload.organizationId,
        payload.locationId,
      );

      if (policy.effective.replyMode === ReplyMode.DISABLED) {
        await this.prisma.review.updateMany({
          where: {
            id: review.id,
            reviewRevision: payload.reviewRevision,
            publishedReply: null,
          },
          data: {
            status: ReviewStatus.NEW,
            autoPublishEligible: false,
            automationPolicyVersion: effectivePolicyRevision(policy),
            lastProcessedRevision: payload.reviewRevision,
            autoProcessedAt: new Date(),
            processingReason: 'Automation is disabled for this location',
          },
        });
        await invalidateAnalyticsCache(this.redisService);
        return { outcome: 'SKIPPED_DISABLED', status: ReviewStatus.NEW };
      }

      if (policy.effective.replyMode === ReplyMode.MANUAL) {
        await this.prisma.review.updateMany({
          where: {
            id: review.id,
            reviewRevision: payload.reviewRevision,
            publishedReply: null,
          },
          data: {
            status: ReviewStatus.NEW,
            autoPublishEligible: false,
            automationPolicyVersion: effectivePolicyRevision(policy),
            lastProcessedRevision: payload.reviewRevision,
            autoProcessedAt: new Date(),
            processingReason: 'Manual mode: awaiting user-triggered AI draft',
          },
        });
        return { outcome: 'SKIPPED_MANUAL', status: ReviewStatus.NEW };
      }

      // Mark AI_PROCESSING atomically for this revision (never overwrite PUBLISHED/APPROVED/REJECTED)
      const markedProcessing = await this.prisma.review.updateMany({
        where: {
          id: review.id,
          reviewRevision: payload.reviewRevision,
          publishedReply: null,
          status: {
            notIn: [
              ReviewStatus.PUBLISHED,
              ReviewStatus.APPROVED,
              ReviewStatus.REJECTED,
            ],
          },
        },
        data: {
          status: ReviewStatus.AI_PROCESSING,
          autoPublishEligible: false,
          processingReason: 'Analyzing review and generating AI reply draft',
        },
      });
      if (markedProcessing.count === 0) {
        return { outcome: 'SKIPPED_CONCURRENT_OR_PUBLISHED' };
      }

      const reservationId = deterministicUuidFromSeed(
        `${review.id}:rev:${payload.reviewRevision}:ai_draft`,
      );

      try {
        await this.usageService.reserveQuota({
          reservationId,
          organizationId: payload.organizationId,
          metricType: UsageMetricType.AI_RESPONSES_GENERATED,
          amount: 1,
          reviewId: review.id,
          bullmqJobId:
            attemptContext?.bullmqJobId ??
            buildReviewProcessingJobId(review.id, payload.reviewRevision),
          mode: 'AUTOMATION_PROCESS',
        });
      } catch (err) {
        if (err instanceof QuotaExceededException) {
          await this.prisma.$transaction(async (tx) => {
            await tx.review.updateMany({
              where: {
                id: review.id,
                reviewRevision: payload.reviewRevision,
                publishedReply: null,
              },
              data: {
                status: ReviewStatus.FAILED,
                autoPublishEligible: false,
                lastProcessedRevision: payload.reviewRevision,
                autoProcessedAt: new Date(),
                processingReason:
                  'AI response quota exhausted for the current billing period',
                automationVersion: { increment: 1 },
              },
            });
            await tx.reviewAudit.create({
              data: {
                reviewId: review.id,
                action: ReviewAuditAction.ESCALATED,
                fromStatus: ReviewStatus.AI_PROCESSING,
                toStatus: ReviewStatus.FAILED,
                details: {
                  reason: 'QUOTA_EXHAUSTED',
                  reviewRevision: payload.reviewRevision,
                },
              },
            });
          });
          return { outcome: 'FAILED_QUOTA_EXHAUSTED', status: ReviewStatus.FAILED };
        }
        throw err;
      }

      let aiOutput;
      try {
        aiOutput = await this.geminiService.generateReplyDraft({
          starRating: review.starRating,
          comment: review.comment,
          reviewerName: review.reviewerName,
          locationName: review.location.name,
          primaryCategory: review.location.primaryCategory,
          businessPhone: review.location.phoneNumber,
          businessWebsite: review.location.websiteUri,
          tone: policy.effective.defaultTone,
          customInstructions: policy.effective.customInstructions,
          matchReviewerLanguage: policy.effective.matchReviewerLanguage,
        });
      } catch (err) {
        // Safety / malformed JSON errors escalate cleanly & release reservation
        if (
          err instanceof UnprocessableEntityException ||
          err instanceof BadGatewayException
        ) {
          await this.usageService.releaseQuotaReservation(
            reservationId,
            err.message,
            {
              expectedOrganizationId: payload.organizationId,
              expectedReviewId: review.id,
            },
          );
          await this.prisma.$transaction(async (tx) => {
            await tx.review.updateMany({
              where: {
                id: review.id,
                reviewRevision: payload.reviewRevision,
                publishedReply: null,
              },
              data: {
                status: ReviewStatus.ESCALATED,
                autoPublishEligible: false,
                lastProcessedRevision: payload.reviewRevision,
                autoProcessedAt: new Date(),
                processingReason: err.message.slice(0, 400),
                automationVersion: { increment: 1 },
              },
            });
            await tx.reviewAudit.create({
              data: {
                reviewId: review.id,
                action: ReviewAuditAction.ESCALATED,
                fromStatus: ReviewStatus.AI_PROCESSING,
                toStatus: ReviewStatus.ESCALATED,
                details: {
                  reason: err.message.slice(0, 300),
                  reviewRevision: payload.reviewRevision,
                },
              },
            });
          });
          await invalidateAnalyticsCache(this.redisService);
          return { outcome: 'ESCALATED_SAFETY_OR_PARSE', status: ReviewStatus.ESCALATED };
        }

        const isFinalAttempt =
          attemptContext !== undefined &&
          attemptContext.attemptsMade + 1 >= attemptContext.maxAttempts;
        if (isFinalAttempt) {
          await this.usageService.releaseQuotaReservation(
            reservationId,
            'AI processing exhausted retries',
            {
              expectedOrganizationId: payload.organizationId,
              expectedReviewId: review.id,
            },
          );
          await this.prisma.review.updateMany({
            where: {
              id: review.id,
              reviewRevision: payload.reviewRevision,
              publishedReply: null,
            },
            data: {
              status: ReviewStatus.FAILED,
              autoPublishEligible: false,
              lastProcessedRevision: payload.reviewRevision,
              autoProcessedAt: new Date(),
              processingReason:
                'AI processing failed after maximum retries; ready for manual retry',
              automationVersion: { increment: 1 },
            },
          });
          await invalidateAnalyticsCache(this.redisService);
        }
        throw err;
      }

      // Revalidate review revision, publishedReply, Emergency Stop, and effective policy before committing!
      const [latestReview, latestEmergency, latestPolicy] = await Promise.all([
        this.prisma.review.findUnique({
          where: { id: review.id },
          select: { id: true, reviewRevision: true, publishedReply: true, status: true },
        }),
        this.emergencyStopService.getStatus(),
        this.settingsService.resolveEffectiveLocationPolicy(
          payload.organizationId,
          payload.locationId,
        ),
      ]);

      if (
        !latestReview ||
        latestReview.reviewRevision !== payload.reviewRevision ||
        latestReview.publishedReply !== null ||
        latestReview.status === ReviewStatus.PUBLISHED ||
        latestReview.status === ReviewStatus.APPROVED ||
        latestReview.status === ReviewStatus.REJECTED
      ) {
        await this.usageService.releaseQuotaReservation(
          reservationId,
          'Review modified or published during AI processing',
          {
            expectedOrganizationId: payload.organizationId,
            expectedReviewId: review.id,
          },
        );
        return { outcome: 'DISCARDED_STALE_OR_PUBLISHED' };
      }

      const unsafe = isAnalysisUnsafeOrUncertain(aiOutput);
      const ratingInRange =
        review.starRating >= latestPolicy.effective.minAutoPublishRating &&
        review.starRating <= latestPolicy.effective.maxAutoPublishRating;

      let targetStatus: ReviewStatus;
      let autoPublishEligible = false;
      let processingReason: string;

      if (!latestEmergency.verified || latestEmergency.active) {
        targetStatus = unsafe ? ReviewStatus.ESCALATED : ReviewStatus.PENDING_APPROVAL;
        processingReason =
          'Emergency Stop active during processing; routed for manual review';
      } else if (latestPolicy.effective.replyMode !== ReplyMode.AUTO_PILOT) {
        targetStatus = unsafe ? ReviewStatus.ESCALATED : ReviewStatus.PENDING_APPROVAL;
        processingReason = unsafe
          ? 'High-risk or sensitive review escalated for manual review'
          : 'AI draft generated in Approval Queue mode';
      } else if (unsafe) {
        targetStatus = ReviewStatus.ESCALATED;
        processingReason =
          'Medium/High-risk, urgent, or safety-flagged review escalated to human approval';
      } else if (!ratingInRange || review.starRating < 4) {
        targetStatus = ReviewStatus.PENDING_APPROVAL;
        processingReason = `${review.starRating}★ review routed to manual approval (Auto-Pilot restricted to 4–5★)`;
      } else if (!latestPolicy.effective.autoPublishEligible) {
        targetStatus = ReviewStatus.PENDING_APPROVAL;
        processingReason =
          latestPolicy.effective.eligibilityBlockReason ||
          'Auto-Pilot consent not granted; routed to manual approval';
      } else {
        // Phase 2: mark eligible without publishing or setting PUBLISHED/PUBLISH_QUEUED
        targetStatus = ReviewStatus.PENDING_APPROVAL;
        autoPublishEligible = true;
        processingReason =
          '4–5★ low-risk review eligible for Auto-Pilot (awaiting Phase 3/4 publishing)';
      }

      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.review.updateMany({
          where: {
            id: review.id,
            reviewRevision: payload.reviewRevision,
            publishedReply: null,
            status: {
              notIn: [
                ReviewStatus.PUBLISHED,
                ReviewStatus.APPROVED,
                ReviewStatus.REJECTED,
              ],
            },
          },
          data: {
            sentiment: aiOutput.sentiment,
            aiDraft: aiOutput.replyDraft,
            draftVersion: { increment: 1 },
            latestRiskLevel: aiOutput.riskLevel,
            status: targetStatus,
            autoPublishEligible,
            autoProcessedAt: now,
            lastProcessedRevision: payload.reviewRevision,
            automationPolicyVersion: effectivePolicyRevision(latestPolicy),
            processingReason,
            automationVersion: { increment: 1 },
          },
        });

        if (updated.count === 0) {
          throw new Error('Concurrent review update detected before commit');
        }

        await this.usageService.settleOrChargeReservation(
          {
            reservationId,
            organizationId: payload.organizationId,
            metricType: UsageMetricType.AI_RESPONSES_GENERATED,
            amount: 1,
            reviewId: review.id,
          },
          tx,
        );

        await tx.reviewAudit.create({
          data: {
            reviewId: review.id,
            action:
              targetStatus === ReviewStatus.ESCALATED
                ? ReviewAuditAction.ESCALATED
                : ReviewAuditAction.AI_DRAFT_CREATED,
            fromStatus: ReviewStatus.AI_PROCESSING,
            toStatus: targetStatus,
            details: {
              sentiment: aiOutput.sentiment,
              topics: aiOutput.topics,
              language: aiOutput.language,
              customerIntent: aiOutput.customerIntent,
              urgency: aiOutput.urgency,
              escalationIndicators: aiOutput.escalationIndicators,
              riskLevel: aiOutput.riskLevel,
              safetyWarnings: aiOutput.safetyWarnings,
              model: aiOutput.model,
              analyzedAt: aiOutput.analyzedAt,
              autoPublishEligible,
              policyVersion: effectivePolicyRevision(latestPolicy),
              reviewRevision: payload.reviewRevision,
              processingReason,
            } as object,
          },
        });
      });

      await invalidateAnalyticsCache(this.redisService);

      if (autoPublishEligible && this.replyPublishingService) {
        const liveStatus =
          await this.replyPublishingService.getLivePublishingStatus();
        if (liveStatus.effectiveEnabled) {
          await this.replyPublishingService.enqueueAutoPilotPublish({
            reviewId: review.id,
            organizationId: payload.organizationId,
            locationId: review.locationId,
            reviewRevision: payload.reviewRevision,
            draftVersion: (review.draftVersion ?? 0) + 1,
            automationVersion: (review.automationVersion ?? 0) + 1,
            replyText: aiOutput.replyDraft,
          });
        }
      }

      return {
        outcome: 'PROCESSED',
        status: targetStatus,
        autoPublishEligible,
      };
    } finally {
      await releaseLock();
    }
  }

  private async acquireReviewLock(reviewId: string): Promise<() => Promise<void>> {
    const client = this.redisService?.getClient();
    if (!client) {
      return async () => {};
    }
    const key = `review:proc-lock:${reviewId}`;
    const token = randomUUID();
    const res = await client.set(key, token, 'EX', 120, 'NX');
    if (res !== 'OK') {
      throw new Error(`Review ${reviewId} is currently locked by another worker`);
    }
    return async () => {
      try {
        await client.eval(RELEASE_LOCK_LUA, 1, key, token);
      } catch {
        // best-effort lock release; TTL 120s protects against worker crash
      }
    };
  }
}
