import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  ReviewAuditAction,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import type {
  AiJobStatusRecord,
  AiReviewJobMode,
  AiReviewJobPayload,
  ReviewAiAnalysisResult,
} from './ai.types.js';
import type {
  AnalyzeReviewDto,
  BatchGenerateDraftsDto,
  GenerateDraftDto,
} from './dto/ai-review.dto.js';
import { GeminiService } from './gemini.service.js';

const AI_JOB_STATUS_PREFIX = 'ai:job-status:';
const AI_REVIEW_LATEST_JOB_PREFIX = 'ai:review-latest-job:';
const AI_REVIEW_ACTIVE_LOCK_PREFIX = 'ai:review-active:';
const AI_GEMINI_RESULT_CACHE_PREFIX = 'ai:gemini-result:';
const AI_ORG_ANALYZE_RPM_PREFIX = 'ai:org-analyze-rpm:';
const AI_JOB_STATUS_TTL_SECONDS = 86_400;
const AI_ACTIVE_LOCK_TTL_SECONDS = 120;
const AI_GEMINI_RESULT_CACHE_TTL_SECONDS = 3_600;
const DEFAULT_ANALYZE_MONTHLY_LIMIT = 500;
const DEFAULT_ANALYZE_ORG_RPM = 20;
const RELEASE_ACTIVE_KEY_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

export interface CachedGeminiOutcome {
  analysisResult: ReviewAiAnalysisResult;
  replyDraft?: string;
  cachedAt: string;
}

export const AI_REPLY_JOB_OPTIONS = {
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

const ACTIVE_BULL_STATES = new Set([
  'active',
  'waiting',
  'delayed',
  'prioritized',
  'waiting-children',
]);

export function parseReviewAiAnalysisFromAudit(
  details: unknown,
): ReviewAiAnalysisResult | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return null;
  }
  const obj = details as Record<string, unknown>;
  if (typeof obj.sentiment !== 'string' || typeof obj.language !== 'string') {
    return null;
  }
  return {
    sentiment: obj.sentiment as ReviewAiAnalysisResult['sentiment'],
    topics: Array.isArray(obj.topics)
      ? obj.topics.filter((t): t is string => typeof t === 'string')
      : [],
    language: obj.language,
    customerIntent:
      typeof obj.customerIntent === 'string' ? obj.customerIntent : '',
    urgency: (typeof obj.urgency === 'string'
      ? obj.urgency
      : 'LOW') as ReviewAiAnalysisResult['urgency'],
    escalationIndicators: Array.isArray(obj.escalationIndicators)
      ? obj.escalationIndicators.filter(
          (e): e is string => typeof e === 'string',
        )
      : [],
    riskLevel: (typeof obj.riskLevel === 'string'
      ? obj.riskLevel
      : 'UNKNOWN') as ReviewAiAnalysisResult['riskLevel'],
    safetyWarnings: Array.isArray(obj.safetyWarnings)
      ? obj.safetyWarnings.filter((w): w is string => typeof w === 'string')
      : ['Missing safety analysis'],
    model: typeof obj.model === 'string' ? obj.model : 'gemini',
    analyzedAt:
      typeof obj.analyzedAt === 'string'
        ? obj.analyzedAt
        : new Date().toISOString(),
    draftGeneratedAt:
      typeof obj.draftGeneratedAt === 'string' ? obj.draftGeneratedAt : null,
    brandTone:
      typeof obj.brandTone === 'string'
        ? (obj.brandTone as ReviewAiAnalysisResult['brandTone'])
        : undefined,
  };
}

@Injectable()
export class AiReviewService {
  private readonly logger = new Logger(AiReviewService.name);
  private readonly fallbackJobStore = new Map<string, AiJobStatusRecord>();
  private readonly fallbackReviewLatestMap = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly geminiService: GeminiService,
    private readonly usageService: UsageService,
    private readonly accessPolicy: TenantAccessPolicyService,
    @Optional() private readonly redisService?: RedisService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.AI_REPLY_GENERATION)
    private readonly aiQueue?: Queue<AiReviewJobPayload>,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  async enqueueAnalyzeReview(
    org: OrganizationContext,
    actorUserId: string,
    reviewId: string,
    dto: AnalyzeReviewDto,
  ) {
    return this.enqueueSingleReviewJob(
      org,
      actorUserId,
      reviewId,
      'ANALYZE',
      dto,
    );
  }

  async enqueueGenerateDraft(
    org: OrganizationContext,
    actorUserId: string,
    reviewId: string,
    dto: GenerateDraftDto,
    isRegenerate = false,
  ) {
    return this.enqueueSingleReviewJob(
      org,
      actorUserId,
      reviewId,
      isRegenerate ? 'REGENERATE_DRAFT' : 'GENERATE_DRAFT',
      dto,
    );
  }

  async enqueueBatchGenerateDrafts(
    org: OrganizationContext,
    actorUserId: string,
    locationId: string,
    dto: BatchGenerateDraftsDto,
  ) {
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId: org.organizationId },
      select: { id: true, name: true },
    });
    if (!location) {
      throw new NotFoundException('Location not found in this organization');
    }

    await this.accessPolicy.assertLocationPermission(
      org,
      actorUserId,
      locationId,
      'canDraftReply',
    );

    this.geminiService.ensureConfigured();
    this.requireRedisClient();
    if (!this.aiQueue) {
      throw new ServiceUnavailableException(
        'Background AI queue is temporarily unavailable.',
      );
    }

    const limit = Math.min(25, Math.max(1, dto.limit ?? 10));
    const candidates = await this.prisma.review.findMany({
      where: {
        locationId: location.id,
        location: { organizationId: org.organizationId },
        ...(dto.unansweredOnly !== false ? { publishedReply: null } : {}),
        ...(dto.onlyWithoutDraft !== false ? { aiDraft: null } : {}),
      },
      select: { id: true },
      orderBy: [{ googleCreatedAt: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(50, limit * 2),
    });

    if (candidates.length === 0) {
      return {
        locationId: location.id,
        queuedCount: 0,
        deduplicatedCount: 0,
        skippedConflictCount: 0,
        jobs: [] as Array<AiJobStatusRecord & { deduplicated: boolean }>,
      };
    }

    const deduplicatedJobs: Array<AiJobStatusRecord & { deduplicated: boolean }> =
      [];
    const claimedCandidates: Array<{
      reviewId: string;
      jobRequestId: string;
      bullmqJobId: string;
    }> = [];
    let skippedConflictCount = 0;

    for (const candidate of candidates) {
      if (deduplicatedJobs.length + claimedCandidates.length >= limit) {
        break;
      }

      const activeJob = await this.findActiveJobRecord(
        org.organizationId,
        candidate.id,
      );
      if (activeJob) {
        if (activeJob.mode === 'GENERATE_DRAFT') {
          deduplicatedJobs.push({ ...activeJob, deduplicated: true });
        } else {
          skippedConflictCount++;
        }
        continue;
      }

      const jobRequestId = randomUUID();
      const bullmqJobId = this.buildBullMqJobId(
        'GENERATE_DRAFT',
        org.organizationId,
        candidate.id,
        jobRequestId,
      );
      const activeClaimed = await this.claimActiveReviewKey(
        org.organizationId,
        candidate.id,
        jobRequestId,
      );

      if (!activeClaimed) {
        const tracked = await this.getLatestJobForReview(
          org.organizationId,
          candidate.id,
        );
        if (
          tracked &&
          this.isActiveStatus(tracked.status) &&
          tracked.mode === 'GENERATE_DRAFT'
        ) {
          deduplicatedJobs.push({ ...tracked, deduplicated: true });
        } else {
          skippedConflictCount++;
        }
        continue;
      }

      claimedCandidates.push({
        reviewId: candidate.id,
        jobRequestId,
        bullmqJobId,
      });
    }

    if (claimedCandidates.length > 0) {
      try {
        await this.usageService.reserveQuotaBatch({
          organizationId: org.organizationId,
          metricType: UsageMetricType.AI_RESPONSES_GENERATED,
          items: claimedCandidates.map((c) => ({
            reservationId: c.jobRequestId,
            reviewId: c.reviewId,
            amount: 1,
            bullmqJobId: c.bullmqJobId,
            mode: 'GENERATE_DRAFT',
          })),
        });
      } catch (error) {
        await Promise.all(
          claimedCandidates.map((c) =>
            this.releaseActiveReviewKey(
              org.organizationId,
              c.reviewId,
              c.jobRequestId,
            ).catch(() => undefined),
          ),
        );
        throw error;
      }
    }

    const queuedJobs: Array<AiJobStatusRecord & { deduplicated: boolean }> = [];
    for (let idx = 0; idx < claimedCandidates.length; idx++) {
      const candidate = claimedCandidates[idx];
      try {
        const record = await this.dispatchReservedJob({
          jobRequestId: candidate.jobRequestId,
          bullmqJobId: candidate.bullmqJobId,
          organizationId: org.organizationId,
          reviewId: candidate.reviewId,
          locationId: location.id,
          actorUserId,
          mode: 'GENERATE_DRAFT',
          dto,
        });
        queuedJobs.push(record);
      } catch (error) {
        // Release this item AND any remaining unqueued items in this batch cleanly
        const remaining = claimedCandidates.slice(idx);
        await Promise.all(
          remaining.map(async (item) => {
            await this.usageService
              .releaseQuotaReservation(item.jobRequestId, 'Batch enqueue failed')
              .catch(() => undefined);
            await this.releaseActiveReviewKey(
              org.organizationId,
              item.reviewId,
              item.jobRequestId,
            ).catch(() => undefined);
          }),
        );
        if (queuedJobs.length === 0) {
          throw error;
        }
        break;
      }
    }

    const jobs = [...deduplicatedJobs, ...queuedJobs];
    return {
      locationId: location.id,
      queuedCount: queuedJobs.length,
      deduplicatedCount: deduplicatedJobs.length,
      skippedConflictCount,
      jobs,
    };
  }

  async getReviewAiAnalysis(
    org: OrganizationContext,
    actorUserId: string,
    reviewId: string,
  ) {
    const review = await this.prisma.review.findFirst({
      where: {
        id: reviewId,
        location: { organizationId: org.organizationId },
      },
      include: {
        location: {
          select: {
            id: true,
            name: true,
            organizationId: true,
          },
        },
        audits: {
          where: { action: ReviewAuditAction.AI_DRAFT_CREATED },
          orderBy: { createdAt: 'desc' },
          take: 5,
        },
      },
    });

    if (!review) {
      throw new NotFoundException('Review not found in this organization');
    }

    await this.accessPolicy.assertLocationPermission(
      org,
      actorUserId,
      review.locationId,
      'canView',
    );

    const latestAudit = review.audits?.[0] ?? null;
    const aiAnalysis = latestAudit
      ? parseReviewAiAnalysisFromAudit(latestAudit.details)
      : null;

    const latestJob = await this.getLatestJobForReview(
      org.organizationId,
      review.id,
    );

    const history = (review.audits ?? []).map((audit) => ({
      id: audit.id,
      action: audit.action,
      createdAt: audit.createdAt,
      analysis: parseReviewAiAnalysisFromAudit(audit.details),
    }));

    return {
      reviewId: review.id,
      locationId: review.locationId,
      sentiment: review.sentiment,
      aiDraft: review.aiDraft,
      aiAnalysis,
      latestJob,
      history,
    };
  }

  private async enqueueSingleReviewJob(
    org: OrganizationContext,
    actorUserId: string,
    reviewId: string,
    mode: AiReviewJobMode,
    dto: GenerateDraftDto,
  ) {
    const review = await this.prisma.review.findFirst({
      where: {
        id: reviewId,
        location: { organizationId: org.organizationId },
      },
      select: {
        id: true,
        locationId: true,
        aiDraft: true,
        publishedReply: true,
        remoteDeletedAt: true,
      },
    });

    if (!review) {
      throw new NotFoundException('Review not found in this organization');
    }
    if (review.remoteDeletedAt) {
      throw new ConflictException(
        'This review was deleted on Google and cannot be processed.',
      );
    }

    await this.accessPolicy.assertLocationPermission(
      org,
      actorUserId,
      review.locationId,
      'canDraftReply',
    );

    this.geminiService.ensureConfigured();

    if (mode !== 'ANALYZE' && review.publishedReply && mode === 'GENERATE_DRAFT') {
      throw new BadRequestException(
        'This review already has a published reply. Use regenerate-draft if you still want a new draft.',
      );
    }

    return this.enqueueForValidatedReview({
      organizationId: org.organizationId,
      reviewId: review.id,
      locationId: review.locationId,
      actorUserId,
      mode,
      dto,
    });
  }

  private async enqueueForValidatedReview(params: {
    organizationId: string;
    reviewId: string;
    locationId: string;
    actorUserId: string;
    mode: AiReviewJobMode;
    dto: GenerateDraftDto;
  }): Promise<AiJobStatusRecord & { deduplicated: boolean }> {
    const { organizationId, reviewId, locationId, actorUserId, mode, dto } =
      params;

    this.requireRedisClient();
    if (!this.aiQueue) {
      throw new ServiceUnavailableException(
        'Background AI queue is temporarily unavailable.',
      );
    }

    // 1. Check active job for this review; only deduplicate compatible modes
    const existingActiveJob = await this.findActiveJobRecord(
      organizationId,
      reviewId,
    );
    if (existingActiveJob) {
      if (existingActiveJob.mode === mode) {
        return { ...existingActiveJob, deduplicated: true };
      }
      throw this.buildActiveModeConflict(existingActiveJob.mode, mode);
    }

    const jobRequestId = randomUUID();
    const bullmqJobId = this.buildBullMqJobId(
      mode,
      organizationId,
      reviewId,
      jobRequestId,
    );

    if (mode !== 'REGENERATE_DRAFT') {
      const existingBull = await this.aiQueue
        .getJob?.(bullmqJobId)
        .catch(() => null);
      if (existingBull) {
        const bullState = await existingBull.getState().catch(() => null);
        if (bullState && ACTIVE_BULL_STATES.has(bullState)) {
          const tracked = await this.getLatestJobForReview(
            organizationId,
            reviewId,
          );
          if (tracked && tracked.mode === mode) {
            return { ...tracked, deduplicated: true };
          }
          throw this.buildActiveModeConflict(tracked?.mode ?? mode, mode);
        } else if (bullState === 'completed' || bullState === 'failed') {
          await existingBull.remove().catch(() => undefined);
        }
      }
    }

    if (mode === 'ANALYZE') {
      await this.enforceAnalyzeOrgRateLimit(organizationId);
    }

    const activeClaimed = await this.claimActiveReviewKey(
      organizationId,
      reviewId,
      jobRequestId,
    );
    if (!activeClaimed) {
      const tracked = await this.getLatestJobForReview(
        organizationId,
        reviewId,
      );
      if (tracked && this.isActiveStatus(tracked.status)) {
        if (tracked.mode === mode) {
          return { ...tracked, deduplicated: true };
        }
        throw this.buildActiveModeConflict(tracked.mode, mode);
      }
      throw new ConflictException(
        'An AI task for this review is already in progress. Please wait for it to finish.',
      );
    }

    const isAnalyze = mode === 'ANALYZE';
    try {
      await this.usageService.reserveQuota({
        reservationId: jobRequestId,
        organizationId,
        metricType: isAnalyze
          ? UsageMetricType.API_OPERATIONS
          : UsageMetricType.AI_RESPONSES_GENERATED,
        amount: 1,
        reviewId,
        bullmqJobId,
        mode,
        defaultLimitWhenUnconfigured: isAnalyze
          ? this.getAnalyzeMonthlyLimit()
          : null,
      });
    } catch (error) {
      await this.releaseActiveReviewKey(
        organizationId,
        reviewId,
        jobRequestId,
      ).catch(() => undefined);
      throw error;
    }

    try {
      return await this.dispatchReservedJob({
        jobRequestId,
        bullmqJobId,
        organizationId,
        reviewId,
        locationId,
        actorUserId,
        mode,
        dto,
      });
    } catch (error) {
      await this.usageService
        .releaseQuotaReservation(jobRequestId, 'Queue enqueue failed')
        .catch(() => undefined);
      await this.releaseActiveReviewKey(
        organizationId,
        reviewId,
        jobRequestId,
      ).catch(() => undefined);
      throw error;
    }
  }

  private async dispatchReservedJob(params: {
    jobRequestId: string;
    bullmqJobId: string;
    organizationId: string;
    reviewId: string;
    locationId: string;
    actorUserId: string;
    mode: AiReviewJobMode;
    dto: GenerateDraftDto;
  }): Promise<AiJobStatusRecord & { deduplicated: boolean }> {
    const {
      jobRequestId,
      bullmqJobId,
      organizationId,
      reviewId,
      locationId,
      actorUserId,
      mode,
      dto,
    } = params;
    const nowIso = new Date().toISOString();

    const record: AiJobStatusRecord = {
      id: jobRequestId,
      bullmqJobId,
      organizationId,
      reviewId,
      locationId,
      mode,
      status: 'QUEUED',
      attempt: 0,
      maxAttempts: AI_REPLY_JOB_OPTIONS.attempts,
      errorCode: null,
      errorMessage: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      completedAt: null,
    };

    await this.saveJobStatus(record);

    const payload: AiReviewJobPayload = {
      jobRequestId,
      organizationId,
      reviewId,
      locationId,
      actorUserId,
      mode,
      tone: dto.tone,
      brandVoice: dto.brandVoice?.trim() || undefined,
      regenerateReason: dto.regenerateReason?.trim() || undefined,
    };

    try {
      if (!this.aiQueue) {
        throw new ServiceUnavailableException(
          'Background AI queue is temporarily unavailable.',
        );
      }

      const added = await this.aiQueue.add(`review-ai-${mode}`, payload, {
        ...AI_REPLY_JOB_OPTIONS,
        jobId: bullmqJobId,
      });

      const updated: AiJobStatusRecord = {
        ...record,
        bullmqJobId: added.id ? String(added.id) : bullmqJobId,
        updatedAt: new Date().toISOString(),
      };
      await this.saveJobStatus(updated);
      return { ...updated, deduplicated: false };
    } catch (error) {
      const safeError = error instanceof HttpException ? error.message : null;
      this.logger.error(
        `Failed to enqueue AI job ${jobRequestId} for review ${reviewId}: ${error instanceof Error ? error.name : 'Error'}`,
      );
      await this.saveJobStatus({
        ...record,
        status: 'FAILED',
        errorCode: 'AI_QUEUE_UNAVAILABLE',
        errorMessage: safeError ?? 'Background AI queue is temporarily unavailable.',
        updatedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      }).catch(() => undefined);
      throw error;
    }
  }

  async updateJobStatus(
    jobRequestId: string,
    patch: Partial<AiJobStatusRecord>,
  ): Promise<AiJobStatusRecord | null> {
    const existing = await this.getJobStatus(jobRequestId);
    if (!existing) {
      return null;
    }
    const next: AiJobStatusRecord = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.saveJobStatus(next);
    return next;
  }

  async getJobStatus(jobRequestId: string): Promise<AiJobStatusRecord | null> {
    const redis = this.getRedisClient();
    if (redis) {
      try {
        const raw = await redis.get(`${AI_JOB_STATUS_PREFIX}${jobRequestId}`);
        if (raw) {
          return JSON.parse(raw) as AiJobStatusRecord;
        }
      } catch {
        // Fallback to memory
      }
    }
    return this.fallbackJobStore.get(jobRequestId) ?? null;
  }

  async getLatestJobForReview(
    organizationId: string,
    reviewId: string,
  ): Promise<AiJobStatusRecord | null> {
    const mapKey = `${organizationId}:${reviewId}`;
    let latestJobId: string | null = null;
    const redis = this.getRedisClient();
    if (redis) {
      try {
        latestJobId = await redis.get(`${AI_REVIEW_LATEST_JOB_PREFIX}${mapKey}`);
      } catch {
        latestJobId = null;
      }
    }
    if (!latestJobId) {
      latestJobId = this.fallbackReviewLatestMap.get(mapKey) ?? null;
    }
    if (!latestJobId) {
      return null;
    }
    return this.getJobStatus(latestJobId);
  }

  async releaseActiveReviewKey(
    organizationId: string,
    reviewId: string,
    expectedJobId: string,
  ): Promise<void> {
    const key = `${AI_REVIEW_ACTIVE_LOCK_PREFIX}${organizationId}:${reviewId}`;
    const redis = this.getRedisClient();
    if (!redis) {
      return;
    }
    try {
      if (typeof redis.eval === 'function') {
        await redis.eval(RELEASE_ACTIVE_KEY_LUA, 1, key, expectedJobId);
        return;
      }
      const current = await redis.get(key);
      if (current === expectedJobId) {
        await redis.del(key);
      }
    } catch {
      // Best-effort cleanup on lock release
    }
  }

  async cacheGeminiResult(
    jobRequestId: string,
    result: { analysisResult: ReviewAiAnalysisResult; replyDraft?: string },
  ): Promise<void> {
    const redis = this.getRedisClient();
    if (!redis || typeof redis.set !== 'function') {
      return;
    }
    const payload: CachedGeminiOutcome = {
      analysisResult: result.analysisResult,
      ...(result.replyDraft !== undefined
        ? { replyDraft: result.replyDraft }
        : {}),
      cachedAt: new Date().toISOString(),
    };
    try {
      await redis.set(
        `${AI_GEMINI_RESULT_CACHE_PREFIX}${jobRequestId}`,
        JSON.stringify(payload),
        'EX',
        AI_GEMINI_RESULT_CACHE_TTL_SECONDS,
      );
    } catch {
      // Cache write failure is non-fatal
    }
  }

  async getCachedGeminiResult(
    jobRequestId: string,
  ): Promise<CachedGeminiOutcome | null> {
    const redis = this.getRedisClient();
    if (!redis || typeof redis.get !== 'function') {
      return null;
    }
    try {
      const raw = await redis.get(
        `${AI_GEMINI_RESULT_CACHE_PREFIX}${jobRequestId}`,
      );
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CachedGeminiOutcome;
      if (!parsed?.analysisResult?.sentiment) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async clearCachedGeminiResult(jobRequestId: string): Promise<void> {
    const redis = this.getRedisClient();
    if (!redis || typeof redis.del !== 'function') {
      return;
    }
    try {
      await redis.del(`${AI_GEMINI_RESULT_CACHE_PREFIX}${jobRequestId}`);
    } catch {
      // Non-fatal cleanup
    }
  }

  getAnalyzeMonthlyLimit(): number {
    return (
      this.configService?.get<number>('gemini.analyzeMonthlyLimit') ??
      DEFAULT_ANALYZE_MONTHLY_LIMIT
    );
  }

  private isActiveStatus(status: AiJobStatusRecord['status']): boolean {
    return (
      status === 'QUEUED' || status === 'RUNNING' || status === 'RETRYING'
    );
  }

  private buildBullMqJobId(
    mode: AiReviewJobMode,
    _organizationId: string,
    reviewId: string,
    jobRequestId: string,
  ): string {
    return `ai_${mode.toLowerCase()}_${reviewId}_${jobRequestId}`;
  }

  private buildActiveModeConflict(
    activeMode: AiReviewJobMode,
    requestedMode: AiReviewJobMode,
  ): ConflictException {
    return new ConflictException(
      `Cannot start ${requestedMode} while ${activeMode} is already in progress for this review. Please wait for it to finish.`,
    );
  }

  private async findActiveJobRecord(
    organizationId: string,
    reviewId: string,
  ): Promise<AiJobStatusRecord | null> {
    const latest = await this.getLatestJobForReview(organizationId, reviewId);
    if (!latest || !this.isActiveStatus(latest.status)) {
      return null;
    }

    const ageMs = Date.now() - new Date(latest.updatedAt).getTime();
    if (ageMs > 5 * 60_000) {
      return null;
    }

    return latest;
  }

  private async enforceAnalyzeOrgRateLimit(
    organizationId: string,
  ): Promise<void> {
    const redis = this.requireRedisClient();
    const rpmLimit =
      this.configService?.get<number>('gemini.analyzeOrgRpm') ??
      DEFAULT_ANALYZE_ORG_RPM;

    if (typeof (redis as { incr?: unknown }).incr !== 'function') {
      return;
    }

    const key = `${AI_ORG_ANALYZE_RPM_PREFIX}${organizationId}`;
    try {
      const count = await (
        redis as unknown as {
          incr: (k: string) => Promise<number>;
          expire: (k: string, seconds: number) => Promise<number>;
        }
      ).incr(key);
      if (count === 1 && typeof (redis as { expire?: unknown }).expire === 'function') {
        await (
          redis as unknown as {
            expire: (k: string, seconds: number) => Promise<number>;
          }
        ).expire(key, 60);
      }
      if (count > rpmLimit) {
        throw new HttpException(
          `Organization AI analysis rate limit exceeded (${rpmLimit} per minute). Please try again shortly.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new ServiceUnavailableException(
        'Background AI rate-limit state (Redis) is temporarily unavailable.',
      );
    }
  }

  private async claimActiveReviewKey(
    organizationId: string,
    reviewId: string,
    jobRequestId: string,
  ): Promise<boolean> {
    const key = `${AI_REVIEW_ACTIVE_LOCK_PREFIX}${organizationId}:${reviewId}`;
    const redis = this.requireRedisClient();
    try {
      const res = await redis.set(
        key,
        jobRequestId,
        'EX',
        AI_ACTIVE_LOCK_TTL_SECONDS,
        'NX',
      );
      return res === 'OK';
    } catch {
      throw new ServiceUnavailableException(
        'Background AI queue cache (Redis) is temporarily unavailable.',
      );
    }
  }

  private async saveJobStatus(record: AiJobStatusRecord): Promise<void> {
    if(record.status==='FAILED') {
      try { await this.prisma.auditLog.create({data:{actorType:'SYSTEM',organizationId:record.organizationId,
        action:'NOTIFY_AI',resourceType:'Review',resourceId:record.reviewId,
        metadata:{category:'AI',title:'AI reply generation failed',severity:'WARNING',locationId:record.locationId,eventKey:'ai-failed:'+record.id}}}); }
      catch { this.logger.warn('AI failure notification event could not be persisted'); }
    }

    const mapKey = `${record.organizationId}:${record.reviewId}`;
    this.fallbackJobStore.set(record.id, record);
    this.fallbackReviewLatestMap.set(mapKey, record.id);

    const redis = this.getRedisClient();
    if (redis) {
      try {
        await redis.set(
          `${AI_JOB_STATUS_PREFIX}${record.id}`,
          JSON.stringify(record),
          'EX',
          AI_JOB_STATUS_TTL_SECONDS,
        );
        await redis.set(
          `${AI_REVIEW_LATEST_JOB_PREFIX}${mapKey}`,
          record.id,
          'EX',
          AI_JOB_STATUS_TTL_SECONDS,
        );
      } catch {
        // Memory fallback retained for local telemetry
      }
    }
  }

  private requireRedisClient() {
    const redis = this.getRedisClient();
    if (!redis || typeof redis.set !== 'function') {
      throw new ServiceUnavailableException(
        'Background AI queue cache (Redis) is temporarily unavailable.',
      );
    }
    return redis;
  }

  private getRedisClient() {
    try {
      return this.redisService?.getClient?.() ?? null;
    } catch {
      return null;
    }
  }
}
