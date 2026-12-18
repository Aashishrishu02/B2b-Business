import { effectivePolicyRevision } from './automation-settings.service.js';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  ApprovalSource,
  AuditActorType,
  GoogleConnectionStatus,
  MembershipStatus,
  OutboxStatus,
  PlatformAdminStatus,
  PlatformRole,
  PublishAttemptStatus,
  ReviewAuditAction,
  ReviewStatus,
  UserStatus,
} from '../generated/prisma/enums.js';
import { GbpApiClientService } from '../google/gbp-api-client.service.js';
import { parseGoogleApiError } from '../google/gbp-error.util.js';
import { GoogleOAuthService } from '../google/google-oauth.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { RedisService } from '../queue/redis.service.js';
import {
  AutomationSettingsService,
  type AutomationActor,
} from './automation-settings.service.js';
import type {
  DirectPublishReplyDto,
  ListPublishingHistoryDto,
  RequestPublishDto,
} from './dto/reply-publishing.dto.js';
import {
  readAllFeaturePublishingGates,
  setFeaturePublishingGate,
  type PublishingControlFeature,
} from './live-publishing-controls.util.js';
import { EmergencyStopService } from './emergency-stop.service.js';

export const LIVE_PUBLISHING_CONFIG_KEY = 'automation.live_publishing_enabled';
export const REPLY_PUBLISHING_OUTBOX_EVENT = 'REPLY_PUBLISHING_REQUESTED';

export interface ReplyPublishJobPayload {
  attemptId: string;
  outboxEventId: string;
  organizationId: string;
  locationId: string;
  reviewId: string;
}

export interface LivePublishingStatus {
  envEnabled: boolean;
  configEnabled: boolean;
  effectiveEnabled: boolean;
  updatedAt: string | null;
  updatedByAdminId: string | null;
  reason: string | null;
}

const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

export function buildReplyPublishJobId(attemptId: string): string {
  return `reply-pub-${attemptId}`;
}

export function computeJitteredBackoffMs(
  attemptsMade: number,
  retryAfterSeconds?: number,
): number {
  if (typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0) {
    return Math.min(300_000, retryAfterSeconds * 1000 + Math.floor(Math.random() * 1500));
  }
  const base = Math.min(120_000, 5_000 * Math.pow(2, attemptsMade));
  const jitter = Math.floor(Math.random() * 2_000);
  return base + jitter;
}

@Injectable()
export class ReplyPublishingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReplyPublishingService.name);
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly permissionsService: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly settingsService: AutomationSettingsService,
    private readonly emergencyStopService: EmergencyStopService,
    @Inject(forwardRef(() => GbpApiClientService))
    private readonly apiClient: GbpApiClientService,
    @Inject(forwardRef(() => GoogleOAuthService))
    private readonly oauthService: GoogleOAuthService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly redisService?: RedisService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.REPLY_PUBLISHING)
    private readonly publishQueue?: Queue<ReplyPublishJobPayload>,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.reconcileTimer = setInterval(() => {
      void this.reconcileStaleOutboxEvents().catch((err) => {
        this.logger.warn(
          `Publishing outbox reconciliation error: ${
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

  async getLivePublishingStatus(): Promise<LivePublishingStatus> {
    const envRaw =
      this.configService?.get<string>('LIVE_GBP_PUBLISH_ENABLED') ??
      process.env.LIVE_GBP_PUBLISH_ENABLED ??
      'false';
    const envEnabled = envRaw.trim().toLowerCase() === 'true';

    try {
      const row = await this.prisma.platformConfig.findUnique({
        where: { key: LIVE_PUBLISHING_CONFIG_KEY },
        select: { value: true, updatedAt: true, updatedByAdminId: true },
      });
      if (!row) {
        return {
          envEnabled,
          configEnabled: false,
          effectiveEnabled: false,
          updatedAt: null,
          updatedByAdminId: null,
          reason: null,
        };
      }
      const parsed = JSON.parse(row.value) as {
        enabled?: boolean;
        reason?: string | null;
        updatedAt?: string;
        updatedByAdminId?: string;
      };
      const configEnabled = parsed?.enabled === true;
      return {
        envEnabled,
        configEnabled,
        effectiveEnabled: envEnabled && configEnabled,
        updatedAt: parsed.updatedAt ?? row.updatedAt.toISOString(),
        updatedByAdminId: parsed.updatedByAdminId ?? row.updatedByAdminId,
        reason: typeof parsed.reason === 'string' ? parsed.reason : null,
      };
    } catch {
      return {
        envEnabled,
        configEnabled: false,
        effectiveEnabled: false,
        updatedAt: null,
        updatedByAdminId: null,
        reason: 'Live publishing state could not be verified (fail-closed)',
      };
    }
  }

  async setLivePublishingEnabled(
    actorAdminId: string,
    actorRole: PlatformRole,
    enabled: boolean,
    reason?: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<LivePublishingStatus> {
    if (actorRole !== PlatformRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can control live Google review publishing activation',
      );
    }

    const nowIso = new Date().toISOString();
    const payload = JSON.stringify({
      enabled,
      reason: reason?.trim() || null,
      updatedByAdminId: actorAdminId,
      updatedAt: nowIso,
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.platformConfig.upsert({
        where: { key: LIVE_PUBLISHING_CONFIG_KEY },
        create: {
          key: LIVE_PUBLISHING_CONFIG_KEY,
          value: payload,
          description:
            'Super Admin fail-closed gate for live Google Business Profile reply publishing',
          isPublic: false,
          updatedByAdmin: { connect: { id: actorAdminId } },
        },
        update: {
          value: payload,
          updatedByAdmin: { connect: { id: actorAdminId } },
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.PLATFORM_ADMIN,
          platformAdminId: actorAdminId,
          action: enabled
            ? 'LIVE_GBP_PUBLISHING_ENABLED'
            : 'LIVE_GBP_PUBLISHING_DISABLED',
          resourceType: 'PlatformConfig',
          resourceId: LIVE_PUBLISHING_CONFIG_KEY,
          ipAddress: meta?.ipAddress,
          userAgent: meta?.userAgent,
          metadata: { enabled, reason: reason?.trim() || null },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);
    return this.getLivePublishingStatus();
  }

  async getAllPublishingControls() {
    const [emergencyStop, gates] = await Promise.all([
      this.emergencyStopService.getStatus(),
      readAllFeaturePublishingGates(this.prisma, this.configService),
    ]);
    return {
      emergencyStop,
      envEnabled: gates.reviewReplies.envEnabled,
      gates,
    };
  }

  async setPublishingControl(
    actorAdminId: string,
    actorRole: PlatformRole,
    feature: PublishingControlFeature,
    enabled: boolean,
    reason?: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    await setFeaturePublishingGate(
      this.prisma,
      this.auditService,
      actorAdminId,
      actorRole,
      feature,
      enabled,
      reason,
      meta,
      this.configService,
    );
    await invalidateAnalyticsCache(this.redisService);
    return this.getAllPublishingControls();
  }

  async requestPublish(
    actor: AutomationActor,
    reviewId: string,
    dto: RequestPublishDto,
  ) {
    if (!dto.confirmed) {
      throw new BadRequestException(
        'Explicit confirmation is required before publishing a reply to Google',
      );
    }

    await this.emergencyStopService.assertNotStopped();
    const liveStatus = await this.getLivePublishingStatus();
    if (!liveStatus.effectiveEnabled) {
      throw new ServiceUnavailableException(
        'Live Google review reply publishing is disabled by platform configuration',
      );
    }

    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'PUBLISH');
    if (
      review.publishedReply !== null ||
      review.status === ReviewStatus.PUBLISHED
    ) {
      throw new ConflictException(
        'This review already has a published reply on Google',
      );
    }

    if (review.status !== ReviewStatus.APPROVED) {
      throw new ConflictException(
        `Review must be APPROVED before publishing (current status: ${review.status})`,
      );
    }

    if (
      review.reviewRevision !== dto.expectedReviewRevision ||
      review.draftVersion !== dto.expectedDraftVersion ||
      review.automationVersion !== dto.expectedAutomationVersion
    ) {
      throw new ConflictException(
        'Review state or draft changed concurrently. Refresh and try again.',
      );
    }

    if (
      review.approvedReviewRevision !== review.reviewRevision ||
      review.approvedDraftVersion !== review.draftVersion
    ) {
      throw new ConflictException(
        'Approval snapshot is stale relative to the current review/draft revision',
      );
    }

    const replyText = (review.finalReply ?? '').trim();
    if (!replyText) {
      throw new BadRequestException(
        'A valid non-empty approved reply is required before publishing',
      );
    }

    const activeAttempt = await this.prisma.replyPublishAttempt.findFirst({
      where: {
        reviewId: review.id,
        status: {
          in: [
            PublishAttemptStatus.QUEUED,
            PublishAttemptStatus.PUBLISHING,
            PublishAttemptStatus.RETRYING,
          ],
        },
      },
      select: { id: true },
    });
    if (activeAttempt) {
      throw new ConflictException(
        'A publishing attempt is already active for this review',
      );
    }

    const idempotencyKey = `${review.id}:rev:${review.reviewRevision}:draft:${review.draftVersion}:auto:${review.automationVersion}`;

    const attempt = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.review.updateMany({
        where: {
          id: review.id,
          status: ReviewStatus.APPROVED,
          reviewRevision: dto.expectedReviewRevision,
          draftVersion: dto.expectedDraftVersion,
          automationVersion: dto.expectedAutomationVersion,
          publishedReply: null,
        },
        data: {
          status: ReviewStatus.PUBLISH_QUEUED,
          automationVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Review state changed concurrently. Refresh and try again.',
        );
      }

      const createdAttempt = await tx.replyPublishAttempt.create({
        data: {
          organizationId: review.organizationId!,
          locationId: review.locationId,
          reviewId: review.id,
          approvalSource: review.approvalSource ?? ApprovalSource.HUMAN,
          status: PublishAttemptStatus.QUEUED,
          idempotencyKey,
          replyTextSnapshot: replyText,
          reviewRevision: review.reviewRevision,
          draftVersion: review.draftVersion,
          automationVersion: review.automationVersion,
          requestedByUserId: actor.kind === 'USER' ? actor.userId : null,
          requestedByAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
        },
      });

      await tx.outboxEvent.create({
        data: {
          reviewId: review.id,
          eventType: REPLY_PUBLISHING_OUTBOX_EVENT,
          status: OutboxStatus.PENDING,
          payload: {
            attemptId: createdAttempt.id,
            organizationId: review.organizationId!,
            locationId: review.locationId,
            reviewId: review.id,
          },
        },
      });

      await tx.reviewAudit.create({
        data: {
          reviewId: review.id,
          actorUserId: actor.kind === 'USER' ? actor.userId : null,
          actorPlatformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          action: ReviewAuditAction.PUBLISH_QUEUED,
          fromStatus: ReviewStatus.APPROVED,
          toStatus: ReviewStatus.PUBLISH_QUEUED,
          details: {
            attemptId: createdAttempt.id,
            approvalSource: review.approvalSource ?? ApprovalSource.HUMAN,
            reviewRevision: review.reviewRevision,
            draftVersion: review.draftVersion,
          },
        },
      });

      await this.auditService.record(
        {
          actorType: this.toAuditActorType(actor),
          userId: actor.kind === 'USER' ? actor.userId : undefined,
          platformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
          organizationId: review.organizationId ?? undefined,
          action: 'REPLY_PUBLISH_QUEUED',
          resourceType: 'ReplyPublishAttempt',
          resourceId: createdAttempt.id,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: { reviewId: review.id, locationId: review.locationId },
        },
        tx,
      );

      return createdAttempt;
    });

    await invalidateAnalyticsCache(this.redisService);
    await this.dispatchPendingPublishOutboxEvents(attempt.organizationId, attempt.locationId);
    return this.getAttemptDetail(actor, attempt.id);
  }

  async directPublish(
    actor: AutomationActor,
    reviewId: string,
    dto: DirectPublishReplyDto,
  ) {
    if (actor.kind !== 'PLATFORM_ADMIN' || actor.role !== PlatformRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Direct reply publishing without prior approval is restricted to SUPER_ADMIN',
      );
    }
    if (!dto.confirmed) {
      throw new BadRequestException(
        'Explicit confirmation is required before publishing a reply to Google',
      );
    }

    await this.emergencyStopService.assertNotStopped();
    const liveStatus = await this.getLivePublishingStatus();
    if (!liveStatus.effectiveEnabled) {
      throw new ServiceUnavailableException(
        !liveStatus.envEnabled
          ? 'Live Google review reply publishing is disabled in server configuration (LIVE_GBP_PUBLISH_ENABLED=false)'
          : 'Live Google review reply publishing gate is disabled; enable Review Replies Live Publishing in Publishing Controls',
      );
    }

    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'PUBLISH');
    if (
      review.publishedReply !== null ||
      review.status === ReviewStatus.PUBLISHED
    ) {
      throw new ConflictException(
        'This review already has a published reply on Google',
      );
    }
    if (
      dto.expectedReviewRevision !== undefined &&
      review.reviewRevision !== dto.expectedReviewRevision
    ) {
      throw new ConflictException(
        'Review content updated concurrently. Refresh and try again.',
      );
    }

    const replyText = (
      dto.replyText ??
      review.finalReply ??
      review.aiDraft ??
      ''
    ).trim();
    if (!replyText) {
      throw new BadRequestException(
        'Enter or generate a non-empty reply before publishing to Google',
      );
    }

    const activeAttempt = await this.prisma.replyPublishAttempt.findFirst({
      where: {
        reviewId: review.id,
        status: {
          in: [
            PublishAttemptStatus.QUEUED,
            PublishAttemptStatus.PUBLISHING,
            PublishAttemptStatus.RETRYING,
          ],
        },
      },
      select: { id: true },
    });
    if (activeAttempt) {
      throw new ConflictException(
        'A publishing attempt is already active for this review',
      );
    }

    const nextDraftVersion = review.draftVersion + 1;
    const nextAutomationVersion = review.automationVersion + 1;
    const idempotencyKey = `${review.id}:rev:${review.reviewRevision}:draft:${nextDraftVersion}:auto:${nextAutomationVersion}`;

    const attempt = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.review.updateMany({
        where: {
          id: review.id,
          reviewRevision: review.reviewRevision,
          draftVersion: review.draftVersion,
          automationVersion: review.automationVersion,
          publishedReply: null,
        },
        data: {
          finalReply: replyText,
          draftVersion: nextDraftVersion,
          automationVersion: nextAutomationVersion,
          approvedByAdminId: actor.adminId,
          approvedAt: new Date(),
          approvalSource: ApprovalSource.HUMAN,
          approvedReviewRevision: review.reviewRevision,
          approvedDraftVersion: nextDraftVersion,
          status: ReviewStatus.PUBLISH_QUEUED,
          lastPublishError: null,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Review state changed concurrently. Refresh and try again.',
        );
      }

      const createdAttempt = await tx.replyPublishAttempt.create({
        data: {
          organizationId: review.organizationId!,
          locationId: review.locationId,
          reviewId: review.id,
          approvalSource: ApprovalSource.HUMAN,
          status: PublishAttemptStatus.QUEUED,
          idempotencyKey,
          replyTextSnapshot: replyText,
          reviewRevision: review.reviewRevision,
          draftVersion: nextDraftVersion,
          automationVersion: nextAutomationVersion,
          requestedByUserId: null,
          requestedByAdminId: actor.adminId,
        },
      });

      await tx.outboxEvent.create({
        data: {
          reviewId: review.id,
          eventType: REPLY_PUBLISHING_OUTBOX_EVENT,
          status: OutboxStatus.PENDING,
          payload: {
            attemptId: createdAttempt.id,
            organizationId: review.organizationId!,
            locationId: review.locationId,
            reviewId: review.id,
          },
        },
      });

      await tx.reviewAudit.create({
        data: {
          reviewId: review.id,
          actorUserId: null,
          actorPlatformAdminId: actor.adminId,
          action: ReviewAuditAction.PUBLISH_QUEUED,
          fromStatus: review.status,
          toStatus: ReviewStatus.PUBLISH_QUEUED,
          details: {
            attemptId: createdAttempt.id,
            directPublish: true,
            reviewRevision: review.reviewRevision,
            draftVersion: nextDraftVersion,
          },
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.PLATFORM_ADMIN,
          platformAdminId: actor.adminId,
          organizationId: review.organizationId ?? undefined,
          action: 'REPLY_DIRECT_PUBLISH_QUEUED',
          resourceType: 'ReplyPublishAttempt',
          resourceId: createdAttempt.id,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: { reviewId: review.id, locationId: review.locationId },
        },
        tx,
      );

      return createdAttempt;
    });

    await invalidateAnalyticsCache(this.redisService);
    await invalidateAnalyticsCache(this.redisService);
    await this.dispatchPendingPublishOutboxEvents(attempt.organizationId, attempt.locationId);
    return this.getAttemptDetail(actor, attempt.id);
  }

  /**
   * Called by Phase 2 ReviewProcessingService when ALL Auto-Pilot conditions
   * AND live publishing activation hold on a newly processed 4-5 star low-risk review.
   */
  async enqueueAutoPilotPublish(params: {
    reviewId: string;
    organizationId: string;
    locationId: string;
    reviewRevision: number;
    draftVersion: number;
    automationVersion: number;
    replyText: string;
  }): Promise<{ enqueued: boolean; attemptId?: string }> {
    const emergency = await this.emergencyStopService.getStatus();
    const liveStatus = await this.getLivePublishingStatus();
    if (!emergency.verified || emergency.active || !liveStatus.effectiveEnabled) {
      return { enqueued: false };
    }

    const policy = await this.settingsService.resolveEffectiveLocationPolicy(
      params.organizationId,
      params.locationId,
    );
    if (!policy.effective.autoPublishEligible) {
      return { enqueued: false };
    }

    const idempotencyKey = `${params.reviewId}:rev:${params.reviewRevision}:draft:${params.draftVersion}:auto:${params.automationVersion}`;

    const attempt = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.review.updateMany({
        where: {
          id: params.reviewId,
          reviewRevision: params.reviewRevision,
          draftVersion: params.draftVersion,
          automationVersion: params.automationVersion,
          autoPublishEligible: true,
          autoRepublishBlocked: false,
          remoteDeletedAt: null,
          publishedReply: null,
          status: ReviewStatus.PENDING_APPROVAL,
        },
        data: {
          finalReply: params.replyText,
          status: ReviewStatus.PUBLISH_QUEUED,
          approvalSource: ApprovalSource.AUTOMATION,
          approvedAt: new Date(),
          approvedReviewRevision: params.reviewRevision,
          approvedDraftVersion: params.draftVersion,
          automationVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        return null;
      }

      const createdAttempt = await tx.replyPublishAttempt.create({
        data: {
          organizationId: params.organizationId,
          locationId: params.locationId,
          reviewId: params.reviewId,
          approvalSource: ApprovalSource.AUTOMATION,
          status: PublishAttemptStatus.QUEUED,
          idempotencyKey,
          replyTextSnapshot: params.replyText,
          reviewRevision: params.reviewRevision,
          draftVersion: params.draftVersion,
          automationVersion: params.automationVersion,
        },
      });

      await tx.outboxEvent.create({
        data: {
          reviewId: params.reviewId,
          eventType: REPLY_PUBLISHING_OUTBOX_EVENT,
          status: OutboxStatus.PENDING,
          payload: {
            attemptId: createdAttempt.id,
            organizationId: params.organizationId,
            locationId: params.locationId,
            reviewId: params.reviewId,
          },
        },
      });

      await tx.reviewAudit.create({
        data: {
          reviewId: params.reviewId,
          action: ReviewAuditAction.AUTO_APPROVED,
          fromStatus: ReviewStatus.PENDING_APPROVAL,
          toStatus: ReviewStatus.PUBLISH_QUEUED,
          details: {
            attemptId: createdAttempt.id,
            approvalSource: ApprovalSource.AUTOMATION,
            reviewRevision: params.reviewRevision,
            draftVersion: params.draftVersion,
          },
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.SYSTEM,
          organizationId: params.organizationId,
          action: 'REPLY_AUTO_APPROVED_AND_QUEUED',
          resourceType: 'ReplyPublishAttempt',
          resourceId: createdAttempt.id,
          metadata: { reviewId: params.reviewId, locationId: params.locationId },
        },
        tx,
      );

      return createdAttempt;
    });

    if (!attempt) {
      return { enqueued: false };
    }

    await invalidateAnalyticsCache(this.redisService);
    await this.dispatchPendingPublishOutboxEvents(
      params.organizationId,
      params.locationId,
    );
    return { enqueued: true, attemptId: attempt.id };
  }

  async reconcileRemoteReviewState(params: {
    reviewId: string;
    organizationId: string;
    locationId: string;
    verifyRemote: () => Promise<{ exists: boolean; hasReply: boolean }>;
  }): Promise<'UNCHANGED' | 'REMOTE_DELETED' | 'REMOTE_REPLY_REMOVED'> {
    const lock = await this.acquireReviewLock(params.reviewId);

    try {
      if (!(await lock.owned())) {
        throw new ConflictException(
          'Review reconciliation lock was lost before verification',
        );
      }

      const remote = await params.verifyRemote();
      if (!(await lock.owned())) {
        throw new ConflictException(
          'Review reconciliation lock expired during verification',
        );
      }

      if (remote.exists && remote.hasReply) return 'UNCHANGED';

      const remoteDeleted = !remote.exists;
      const now = new Date();
      const result = await this.prisma.$transaction(async (tx) => {
        const reviewUpdate = await tx.review.updateMany({
          where: {
            id: params.reviewId,
            organizationId: params.organizationId,
            locationId: params.locationId,
            remoteDeletedAt: null,
            ...(remoteDeleted
              ? {}
              : {
                  OR: [
                    { publishedReply: { not: null } },
                    { status: ReviewStatus.PUBLISHED },
                  ],
                }),
          },
          data: remoteDeleted
            ? {
                remoteDeletedAt: now,
                autoRepublishBlocked: true,
                autoPublishEligible: false,
                automationVersion: { increment: 1 },
              }
            : {
                remoteReplyRemovedAt: now,
                autoRepublishBlocked: true,
                autoPublishEligible: false,
                publishedReply: null,
                publishedReplyUpdatedAt: null,
                publishedAt: null,
                status: ReviewStatus.NEW,
                lastPublishError:
                  'The Google reply was removed remotely; automatic republication is blocked.',
                automationVersion: { increment: 1 },
              },
        });

        if (reviewUpdate.count !== 1) return false;

        await tx.replyPublishAttempt.updateMany({
          where: {
            reviewId: params.reviewId,
            organizationId: params.organizationId,
            locationId: params.locationId,
            status: {
              in: [
                PublishAttemptStatus.QUEUED,
                PublishAttemptStatus.PUBLISHING,
                PublishAttemptStatus.RETRYING,
              ],
            },
          },
          data: {
            status: PublishAttemptStatus.BLOCKED,
            nextRetryAt: null,
            lastErrorCategory: remoteDeleted
              ? 'REMOTE_REVIEW_DELETED'
              : 'REMOTE_REPLY_REMOVED',
            lastErrorMessage: remoteDeleted
              ? 'Google confirmed that this review no longer exists.'
              : 'Google confirmed that the reply was removed; queued republication was blocked.',
          },
        });

        await tx.reviewAudit.create({
          data: {
            reviewId: params.reviewId,
            action: ReviewAuditAction.REVIEW_INGESTED,
            details: {
              trigger: remoteDeleted
                ? 'REMOTE_REVIEW_DELETED'
                : 'REMOTE_REPLY_REMOVED',
              reconciledAt: now.toISOString(),
              queuedPublishingAttemptsBlocked: true,
            },
          },
        });

        return true;
      });

      if (result) {
        await invalidateAnalyticsCache(this.redisService);
      }

      return result
        ? remoteDeleted
          ? 'REMOTE_DELETED'
          : 'REMOTE_REPLY_REMOVED'
        : 'UNCHANGED';
    } finally {
      await lock.release();
    }
  }

  async dispatchPendingPublishOutboxEvents(
    organizationId?: string,
    locationId?: string,
  ): Promise<number> {
    if (!this.publishQueue) return 0;

    const pending = await this.prisma.outboxEvent.findMany({
      where: {
        eventType: REPLY_PUBLISHING_OUTBOX_EVENT,
        status: OutboxStatus.PENDING,
        availableAt: { lte: new Date() },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });

    let dispatched = 0;
    for (const evt of pending) {
      const payload = evt.payload as Partial<ReplyPublishJobPayload> | null;
      if (
        !payload ||
        !payload.attemptId ||
        !payload.organizationId ||
        !payload.locationId ||
        !payload.reviewId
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

      try {
        await this.publishQueue.add(
          'publish-reply',
          {
            attemptId: payload.attemptId,
            outboxEventId: evt.id,
            organizationId: payload.organizationId,
            locationId: payload.locationId,
            reviewId: payload.reviewId,
          },
          {
            attempts: 5,
            removeOnComplete: { count: 500, age: 86_400 },
            removeOnFail: { count: 1_000, age: 604_800 },
            jobId: `${buildReplyPublishJobId(payload.attemptId)}-${evt.id}`,
          },
        );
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
        await this.prisma.outboxEvent.update({
          where: { id: evt.id },
          data: {
            status: OutboxStatus.PENDING,
            availableAt: new Date(Date.now() + 30_000),
            lastError: (err instanceof Error ? err.message : 'Queue dispatch failed').slice(0, 500),
          },
        });
      }
    }

    return dispatched;
  }

  async reconcileStaleOutboxEvents(): Promise<{ requeued: number }> {
    const staleThreshold = new Date(Date.now() - 5 * 60_000);
    const reset = await this.prisma.outboxEvent.updateMany({
      where: {
        eventType: REPLY_PUBLISHING_OUTBOX_EVENT,
        status: OutboxStatus.PROCESSING,
        updatedAt: { lt: staleThreshold },
        attempts: { lt: 5 },
      },
      data: {
        status: OutboxStatus.PENDING,
        availableAt: new Date(),
        lastError: 'Recovered stale publishing outbox event',
      },
    });
    const dispatched = await this.dispatchPendingPublishOutboxEvents();

    const recovered = await this.recoverStuckPublishAttempts();

    if (recovered > 0) {
      this.logger.warn(
        `Recovered ${recovered} interrupted publishing attempts; reconciliation required`,
      );
    }

    return { requeued: reset.count + dispatched };
  }

  async recoverStuckPublishAttempts(): Promise<number> {
    if (!this.publishQueue) return 0;

    const threshold = new Date(Date.now() - 5 * 60_000);

    const candidates = await this.prisma.replyPublishAttempt.findMany({
      where: {
        status: {
          in: [
            PublishAttemptStatus.QUEUED,
            PublishAttemptStatus.PUBLISHING,
            PublishAttemptStatus.RETRYING,
          ],
        },
        updatedAt: { lt: threshold },
      },
      orderBy: { updatedAt: 'asc' },
      take: 50,
    });

    let recovered = 0;

    for (const candidate of candidates) {
      try {
        const lock = await this.acquireReviewLock(candidate.reviewId);

        try {
          if (!(await lock.owned())) continue;

          const current =
            await this.prisma.replyPublishAttempt.findUnique({
              where: { id: candidate.id },
            });

          if (
            !current ||
            current.status !== candidate.status ||
            current.updatedAt.getTime() !==
              candidate.updatedAt.getTime()
          ) {
            continue;
          }

          const events = await this.prisma.outboxEvent.findMany({
            where: {
              reviewId: current.reviewId,
              eventType: REPLY_PUBLISHING_OUTBOX_EVENT,
              payload: {
                path: ['attemptId'],
                equals: current.id,
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
          });

          const latestEvent = events[0];

          if (
            !latestEvent ||
            latestEvent.status !== OutboxStatus.COMPLETED
          ) {
            continue;
          }

          const jobId =
            `${buildReplyPublishJobId(current.id)}-${latestEvent.id}`;

          let job = await this.publishQueue.getJob(jobId);

          if (!job) {
            job = await this.publishQueue.getJob(
              buildReplyPublishJobId(current.id),
            );
          }

          if (
            !job ||
            job.data?.attemptId !== current.id ||
            job.data?.outboxEventId !== latestEvent.id ||
            job.data?.reviewId !== current.reviewId ||
            job.data?.organizationId !== current.organizationId ||
            job.data?.locationId !== current.locationId
          ) {
            continue;
          }

          const state = await job.getState();

          if (state !== 'failed' && state !== 'completed') {
            continue;
          }

          if (!(await lock.owned())) continue;

          const result =
            await this.prisma.replyPublishAttempt.updateMany({
              where: {
                id: current.id,
                status: current.status,
                updatedAt: current.updatedAt,
              },
              data: {
                status:
                  PublishAttemptStatus.RECONCILIATION_REQUIRED,
                nextRetryAt: null,
                lastErrorCategory: 'INTERRUPTED_PUBLICATION',
                lastErrorCode: null,
                lastErrorMessage:
                  'Publishing job ended without a consistent database result. Verify the reply on Google before retrying.',
              },
            });

          recovered += result.count;
        } finally {
          await lock.release();
        }
      } catch (error) {
        this.logger.warn(
          `Publishing recovery skipped attempt=${candidate.id}; type=${
            error instanceof Error ? error.name : 'unknown'
          }`,
        );
      }
    }

    return recovered;
  }

  async executePublishJob(
    attemptId: string,
    attemptContext?: { attemptsMade: number; maxAttempts: number },
  ): Promise<{
    outcome: 'PUBLISHED' | 'RECONCILED' | 'BLOCKED' | 'PERMANENT_FAILURE' | 'RETRY_DELAYED' | 'SKIPPED';
    reason?: string;
    retryDelayMs?: number;
  }> {
    const initialAttempt =
      await this.prisma.replyPublishAttempt.findUnique({
        where: { id: attemptId },
      });

    if (!initialAttempt) {
      return {
        outcome: 'PERMANENT_FAILURE',
        reason: 'Publish attempt not found',
      };
    }

    const releaseLock =
      await this.acquireReviewLock(initialAttempt.reviewId);

    try {
      const attempt = await this.prisma.replyPublishAttempt.findUnique({
        where: { id: attemptId },
      });
      if (!attempt) {
        return { outcome: 'PERMANENT_FAILURE', reason: 'Publish attempt not found' };
      }

      if (
        attempt.status === PublishAttemptStatus.PUBLISHED ||
        attempt.status === PublishAttemptStatus.CANCELLED ||
        attempt.status === PublishAttemptStatus.BLOCKED ||
        attempt.status === PublishAttemptStatus.FAILED ||
        attempt.status === PublishAttemptStatus.RECONCILIATION_REQUIRED
      ) {
        return { outcome: 'SKIPPED', reason: `Attempt already ${attempt.status}` };
      }

      if (attempt.status === PublishAttemptStatus.PUBLISHING) {
        await this.prisma.replyPublishAttempt.updateMany({
          where: {
            id: attempt.id,
            status: PublishAttemptStatus.PUBLISHING,
          },
          data: {
            status: PublishAttemptStatus.RECONCILIATION_REQUIRED,
            lastErrorCategory: 'INTERRUPTED_PUBLICATION',
            lastErrorMessage:
              'Previous publication interrupted; reconcile remote state before retry.',
          },
        });

        return {
          outcome: 'PERMANENT_FAILURE',
          reason: 'INTERRUPTED_PUBLICATION',
        };
      }

      // Immediate Pre-Publish Revalidation
      const [emergency, liveStatus, review] = await Promise.all([
        this.emergencyStopService.getStatus(),
        this.getLivePublishingStatus(),
        this.prisma.review.findFirst({
          where: {
            id: attempt.reviewId,
            organizationId: attempt.organizationId,
            locationId: attempt.locationId,
          },
          include: {
            organization: { select: { id: true, type: true, status: true } },
            location: {
              include: {
                googleAccount: {
                  include: { googleConnection: true },
                },
              },
            },
          },
        }),
      ]);

      if (!emergency.verified || emergency.active) {
        await this.markBlocked(
          attempt,
          'EMERGENCY_STOP',
          emergency.reason || 'Global Emergency Stop is active',
          ReviewStatus.APPROVED,
        );
        return { outcome: 'BLOCKED', reason: 'EMERGENCY_STOP' };
      }

      if (!liveStatus.effectiveEnabled) {
        await this.markBlocked(
          attempt,
          'LIVE_PUBLISHING_DISABLED',
          'Live Google review reply publishing is disabled',
          ReviewStatus.APPROVED,
        );
        return { outcome: 'BLOCKED', reason: 'LIVE_PUBLISHING_DISABLED' };
      }

      if (!review || !review.organization) {
        await this.markBlocked(
          attempt,
          'REVIEW_NOT_FOUND',
          'Review no longer exists in expected organization/location',
          ReviewStatus.FAILED,
        );
        return { outcome: 'PERMANENT_FAILURE', reason: 'REVIEW_NOT_FOUND' };
      }

      if (review.organization.status !== 'ACTIVE') {
        await this.markBlocked(
          attempt,
          'BUSINESS_INACTIVE',
          'Publishing is disabled for inactive businesses',
          review.status,
        );
        return { outcome: 'BLOCKED', reason: 'BUSINESS_INACTIVE' };
      }

      if (
        attempt.approvalSource === ApprovalSource.AUTOMATION &&
        review.autoRepublishBlocked
      ) {
        await this.markBlocked(
          attempt,
          'REMOTE_REPLY_REMOVAL_BLOCK',
          'Automatic reply republication was blocked after remote reconciliation',
          ReviewStatus.NEW,
        );
        return { outcome: 'BLOCKED', reason: 'REMOTE_REPLY_REMOVAL_BLOCK' };
      }

      if (
        review.status === ReviewStatus.REJECTED ||
        review.status === ReviewStatus.PUBLISHED ||
        review.publishedReply !== null
      ) {
        await this.markBlocked(
          attempt,
          'INVALID_REVIEW_STATE',
          `Review is ${review.status} and cannot be published`,
          review.status,
        );
        return { outcome: 'BLOCKED', reason: 'INVALID_REVIEW_STATE' };
      }

      if (
        review.reviewRevision !== attempt.reviewRevision ||
        review.draftVersion !== attempt.draftVersion ||
        review.approvedReviewRevision !== attempt.reviewRevision ||
        review.approvedDraftVersion !== attempt.draftVersion ||
        review.approvalSource !== attempt.approvalSource ||
        (review.finalReply ?? '').trim() !== attempt.replyTextSnapshot
      ) {
        await this.markBlocked(
          attempt,
          'STALE_APPROVAL_SNAPSHOT',
          'Review content or approved draft changed before publishing',
          ReviewStatus.PENDING_APPROVAL,
        );
        return { outcome: 'BLOCKED', reason: 'STALE_APPROVAL_SNAPSHOT' };
      }

      if (attempt.approvalSource === ApprovalSource.AUTOMATION) {
        const policy = await this.settingsService.resolveEffectiveLocationPolicy(
          attempt.organizationId,
          attempt.locationId,
        );
        const ratingOk =
          review.starRating >= policy.effective.minAutoPublishRating &&
          review.starRating <= policy.effective.maxAutoPublishRating;
        if (review.automationPolicyVersion !== effectivePolicyRevision(policy) || !policy.effective.autoPublishEligible || !ratingOk) {
          await this.markBlocked(
            attempt,
            'AUTOPUBLISH_CONSENT_OR_POLICY_REVOKED',
            policy.effective.eligibilityBlockReason ||
              'Auto-Pilot policy or Super Admin consent was revoked',
            ReviewStatus.PENDING_APPROVAL,
          );
          return {
            outcome: 'BLOCKED',
            reason: 'AUTOPUBLISH_CONSENT_OR_POLICY_REVOKED',
          };
        }
      } else {
        const authStillValid = await this.verifyHumanAuthorizationStillValid(
          review,
          attempt,
        );
        if (!authStillValid) {
          await this.markBlocked(
            attempt,
            'AUTHORIZATION_REVOKED',
            'Approving or publishing actor is no longer active or authorized',
            ReviewStatus.APPROVED,
          );
          return { outcome: 'BLOCKED', reason: 'AUTHORIZATION_REVOKED' };
        }
      }

      const conn = review.location.googleAccount.googleConnection;
      if (
        !conn ||
        conn.organizationId !== attempt.organizationId ||
        conn.status !== GoogleConnectionStatus.ACTIVE
      ) {
        await this.markBlocked(
          attempt,
          'GOOGLE_CONNECTION_INACTIVE',
          'Google OAuth connection is missing, disconnected, or requires reauthentication',
          ReviewStatus.FAILED,
        );
        return { outcome: 'BLOCKED', reason: 'GOOGLE_CONNECTION_INACTIVE' };
      }

      const executingAttempt = await this.prisma.replyPublishAttempt.update({
        where: { id: attempt.id },
        data: {
          status: PublishAttemptStatus.PUBLISHING,
          attemptCount: { increment: 1 },
        },
      });

      const auth = await this.oauthService.getAuthorizedClient(
        attempt.organizationId,
        conn.id,
      );

      // Reconcile remote Google review state before sending a write!
      let remoteReview;
      try {
        remoteReview = await this.apiClient.getReview(
          auth,
          review.location.googleAccount.accountResourceName,
          review.location.googleLocationId,
          review.googleReviewId,
        );
      } catch (getErr) {
        const parsedGet = parseGoogleApiError(getErr);
        this.logger.warn(
          `GBP GET review failed: attempt=${attempt.id}, category=${parsedGet.category}, status=${parsedGet.statusCode ?? 'unknown'}`,
        );
        if (
          parsedGet.statusCode === 404 ||
          parsedGet.category === 'QUOTA_ZERO' ||
          parsedGet.category === 'API_DISABLED' ||
          parsedGet.isAuthRevoked
        ) {
          return this.handleNonRetryableGoogleError(attempt, review, conn.id, parsedGet);
        }
        // Uncertain remote state: do not blindly issue PUT
        await this.prisma.replyPublishAttempt.update({
          where: { id: attempt.id },
          data: {
            status: PublishAttemptStatus.RECONCILIATION_REQUIRED,
            lastErrorCategory: parsedGet.category,
            lastErrorCode: String(parsedGet.statusCode ?? ''),
            lastErrorMessage: parsedGet.message.slice(0, 500),
          },
        });
        await this.prisma.review.updateMany({
          where: { id: review.id, status: review.status, reviewRevision: attempt.reviewRevision, draftVersion: attempt.draftVersion, finalReply: attempt.replyTextSnapshot },
          data: {
            status: ReviewStatus.FAILED,
            lastPublishError:
              'Could not verify remote Google review state before publishing; reconciliation required.',
          },
        });
        return { outcome: 'PERMANENT_FAILURE', reason: 'REMOTE_VERIFY_FAILED' };
      }

      const existingRemoteReply = remoteReview.reviewReply?.comment?.trim() ?? null;
      if (existingRemoteReply) {
        const remoteUpdatedAt = remoteReview.reviewReply?.updateTime
          ? new Date(remoteReview.reviewReply.updateTime)
          : new Date();
        if (existingRemoteReply === attempt.replyTextSnapshot.trim()) {
          const finalized = await this.finalizePublishedSuccess(
            attempt,
            review,
            existingRemoteReply,
            remoteUpdatedAt,
            true,
          );
          return finalized ? { outcome: 'RECONCILED' } : { outcome: 'PERMANENT_FAILURE', reason: 'LOCAL_STATE_CHANGED_AFTER_REMOTE_WRITE' };
        }
        // Different external reply exists -> block and preserve remote reply without overwriting
        await this.prisma.$transaction(async (tx) => {
          await tx.replyPublishAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PublishAttemptStatus.BLOCKED,
              lastErrorCategory: 'EXTERNAL_REPLY_EXISTS',
              lastErrorMessage:
                'A different reply already exists on Google; automated overwrite is blocked.',
              remoteVerifiedAt: new Date(),
            },
          });
          await tx.review.updateMany({
            where: { id: review.id, status: review.status, reviewRevision: attempt.reviewRevision, draftVersion: attempt.draftVersion, finalReply: attempt.replyTextSnapshot },
            data: {
              publishedReply: existingRemoteReply,
              publishedReplyUpdatedAt: remoteUpdatedAt,
              publishedAt: remoteUpdatedAt,
              status: ReviewStatus.PUBLISHED,
              lastPublishError: null,
            },
          });
        });
        return { outcome: 'BLOCKED', reason: 'EXTERNAL_REPLY_EXISTS' };
      }

      // Remote verification can take time. Revalidate mutable policy, actors and
      // snapshot again immediately before PUT, after the awaited Google GET.
      const [preWriteStop, preWriteLive, currentReview] = await Promise.all([
        this.emergencyStopService.getStatus(),
        this.getLivePublishingStatus(),
        this.prisma.review.findFirst({
          where: { id: attempt.reviewId, organizationId: attempt.organizationId, locationId: attempt.locationId },
          include: { organization: { select: { id: true, type: true, status: true } } },
        }),
      ]);
      let currentPolicyValid = true;
      if (attempt.approvalSource === ApprovalSource.AUTOMATION) {
        const currentPolicy = await this.settingsService.resolveEffectiveLocationPolicy(attempt.organizationId, attempt.locationId);
        currentPolicyValid = currentPolicy.effective.autoPublishEligible &&
          !currentReview?.autoRepublishBlocked &&
          !currentReview?.remoteDeletedAt &&
          currentReview?.automationPolicyVersion === effectivePolicyRevision(currentPolicy) &&
          currentReview.starRating >= currentPolicy.effective.minAutoPublishRating &&
          currentReview.starRating <= currentPolicy.effective.maxAutoPublishRating;
      } else if (currentReview) {
        currentPolicyValid = await this.verifyHumanAuthorizationStillValid(currentReview, attempt);
      }
      if (!preWriteStop.verified || preWriteStop.active || !preWriteLive.effectiveEnabled ||
          !currentPolicyValid || !currentReview || currentReview.organization?.status !== 'ACTIVE' || currentReview.status !== ReviewStatus.PUBLISH_QUEUED ||
          currentReview.publishedReply !== null || currentReview.reviewRevision !== attempt.reviewRevision ||
          currentReview.draftVersion !== attempt.draftVersion ||
          currentReview.approvedReviewRevision !== attempt.reviewRevision ||
          currentReview.approvedDraftVersion !== attempt.draftVersion ||
          currentReview.approvalSource !== attempt.approvalSource ||
          (currentReview.finalReply ?? '').trim() !== attempt.replyTextSnapshot) {
        await this.markBlocked(attempt, 'PRE_WRITE_AUTHORIZATION_CHANGED',
          'Authorization, policy or review state changed during remote verification', ReviewStatus.PENDING_APPROVAL);
        return { outcome: 'BLOCKED', reason: 'PRE_WRITE_AUTHORIZATION_CHANGED' };
      }

      // A slow GET may outlive the Redis lease. Never write with lost ownership.
      if (!(await releaseLock.owned())) {
        await this.prisma.replyPublishAttempt.update({where:{id:attempt.id},data:{status:PublishAttemptStatus.RECONCILIATION_REQUIRED,lastErrorCategory:'PUBLISH_LOCK_LOST',lastErrorMessage:'Publishing lease lost during remote verification; manual reconciliation required.'}});
        return {outcome:'PERMANENT_FAILURE',reason:'PUBLISH_LOCK_LOST'};
      }
      // Execute Google Business Profile PUT reply
      let remoteWriteCompleted = false;
      try {
        const replyRes = await this.apiClient.replyToReview(
          auth,
          review.location.googleAccount.accountResourceName,
          review.location.googleLocationId,
          review.googleReviewId,
          attempt.replyTextSnapshot,
        );
        remoteWriteCompleted = true;
        if (!(await releaseLock.owned())) {
          await this.prisma.replyPublishAttempt.update({where:{id:attempt.id},data:{status:PublishAttemptStatus.RECONCILIATION_REQUIRED,lastErrorCategory:'PUBLISH_LOCK_LOST_AFTER_WRITE',lastErrorMessage:'Remote request completed after publishing lease was lost; explicit reconciliation required.'}});
          return {outcome:'PERMANENT_FAILURE',reason:'PUBLISH_LOCK_LOST_AFTER_WRITE'};
        }
        const remoteUpdatedAt = replyRes.updateTime
          ? new Date(replyRes.updateTime)
          : new Date();
        // Phase 2 requirement: Fetch the review again from Google to verify the published reply.
        let verifiedRemote: Awaited<ReturnType<typeof this.apiClient.getReview>> | null = null;
        let verifyErr: unknown = null;
        const maxVerifyReads = process.env.NODE_ENV === 'test' ? 2 : 3;
        for (let readAttempt = 0; readAttempt < maxVerifyReads; readAttempt += 1) {
          try {
            const fetched = await this.apiClient.getReview(
              auth,
              review.location.googleAccount.accountResourceName,
              review.location.googleLocationId,
              review.googleReviewId,
            );
            if (fetched.reviewReply?.comment?.trim()) {
              verifiedRemote = fetched;
              break;
            }
          } catch (err) {
            verifyErr = err;
          }
          if (readAttempt + 1 < maxVerifyReads) {
            const verifyWaitMs = process.env.NODE_ENV === 'test' ? 5 : (readAttempt + 1) * 2000;
            await new Promise((r) => setTimeout(r, verifyWaitMs));
          }
        }

        const verifiedComment = verifiedRemote?.reviewReply?.comment?.trim() ?? null;
        const expectedComment = attempt.replyTextSnapshot.trim();
        if (!verifiedComment) {
          await this.prisma.replyPublishAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PublishAttemptStatus.RECONCILIATION_REQUIRED,
              lastErrorCategory: verifyErr ? 'POST_WRITE_VERIFICATION_FAILED' : 'POST_WRITE_REPLY_UNCONFIRMED',
              lastErrorMessage:
                'Reply PUT completed, but follow-up Google read-back did not confirm the reply yet. Reconcile before retrying.',
            },
          });
          return {
            outcome: 'PERMANENT_FAILURE',
            reason: verifyErr ? 'POST_WRITE_VERIFICATION_FAILED' : 'POST_WRITE_REPLY_UNCONFIRMED',
          };
        }
        if (verifiedComment !== expectedComment) {
          await this.prisma.$transaction(async (tx) => {
            await tx.replyPublishAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PublishAttemptStatus.RECONCILIATION_REQUIRED,
                remoteVerifiedAt: new Date(),
                lastErrorCategory: 'POST_WRITE_REPLY_MISMATCH',
                lastErrorMessage:
                  'Google returned a different reply text during post-write verification; manual reconciliation required.',
              },
            });
          });
          return { outcome: 'PERMANENT_FAILURE', reason: 'POST_WRITE_REPLY_MISMATCH' };
        }
        const verifiedUpdatedAt = verifiedRemote?.reviewReply?.updateTime
          ? new Date(verifiedRemote.reviewReply.updateTime)
          : remoteUpdatedAt;
        const finalized = await this.finalizePublishedSuccess(
          attempt,
          review,
          verifiedComment,
          verifiedUpdatedAt,
          false,
        );
        if (finalized) {
          await invalidateAnalyticsCache(this.redisService);
        }
        return finalized ? { outcome: 'PUBLISHED' } : { outcome: 'PERMANENT_FAILURE', reason: 'LOCAL_STATE_CHANGED_AFTER_REMOTE_WRITE' };
      } catch (pubErr) {
        if (remoteWriteCompleted) {
          // Persistence failure after a successful transport is an uncertain
          // local outcome, never a reason to transmit another PUT.
          await this.prisma.replyPublishAttempt.update({where:{id:attempt.id},data:{status:PublishAttemptStatus.RECONCILIATION_REQUIRED,lastErrorCategory:'POST_PUBLICATION_PERSISTENCE_FAILED',lastErrorMessage:'Remote write completed but local persistence failed; reconcile explicitly.'}});
          return {outcome:'PERMANENT_FAILURE',reason:'POST_PUBLICATION_PERSISTENCE_FAILED'};
        }
        const parsed = parseGoogleApiError(pubErr);
        this.logger.warn(
          `GBP PUT reply failed: attempt=${attempt.id}, category=${parsed.category}, status=${parsed.statusCode ?? 'unknown'}`,
        );
        if (
          parsed.category === 'QUOTA_ZERO' ||
          parsed.category === 'API_DISABLED' ||
          parsed.isAuthRevoked ||
          parsed.statusCode === 404
        ) {
          return this.handleNonRetryableGoogleError(attempt, review, conn.id, parsed);
        }

        // DelayedError does not increment BullMQ attemptsMade. Persisted count
        // bounds retries across delays and worker restarts.
        const attemptsMade = Math.max(attemptContext?.attemptsMade ?? 0, executingAttempt.attemptCount - 1);
        const maxAttempts = Math.min(attemptContext?.maxAttempts ?? attempt.maxAttempts, attempt.maxAttempts);

        // If timeout or uncertain 5xx after sending PUT, mark RECONCILIATION_REQUIRED on final attempt,
        // or schedule retry (next attempt will check remote state first!)
        if (attemptsMade + 1 < maxAttempts && parsed.isTransient) {
          const delayMs = computeJitteredBackoffMs(
            attemptsMade,
            parsed.retryAfterSeconds,
          );
          await this.prisma.replyPublishAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PublishAttemptStatus.RETRYING,
              nextRetryAt: new Date(Date.now() + delayMs),
              lastErrorCategory: parsed.category,
              lastErrorCode: String(parsed.statusCode ?? ''),
              lastErrorMessage: parsed.message.slice(0, 500),
            },
          });
          return {
            outcome: 'RETRY_DELAYED',
            retryDelayMs: delayMs,
            reason: parsed.category,
          };
        }

        const isUncertain =
          parsed.category === 'TRANSIENT_UPSTREAM' ||
          parsed.statusCode === 504 ||
          parsed.statusCode === 502;
        const finalAttemptStatus = isUncertain
          ? PublishAttemptStatus.RECONCILIATION_REQUIRED
          : PublishAttemptStatus.FAILED;

        await this.prisma.$transaction(async (tx) => {
          await tx.replyPublishAttempt.update({
            where: { id: attempt.id },
            data: {
              status: finalAttemptStatus,
              lastErrorCategory: parsed.category,
              lastErrorCode: String(parsed.statusCode ?? ''),
              lastErrorMessage: parsed.message.slice(0, 500),
            },
          });
          await tx.review.updateMany({
            where: { id: review.id, status: review.status, reviewRevision: attempt.reviewRevision, draftVersion: attempt.draftVersion, finalReply: attempt.replyTextSnapshot },
            data: {
              status: ReviewStatus.FAILED,
              lastPublishError: parsed.message.slice(0, 500),
            },
          });
          await tx.reviewAudit.create({
            data: {
              reviewId: review.id,
              actorUserId: attempt.requestedByUserId,
              actorPlatformAdminId: attempt.requestedByAdminId,
              action: ReviewAuditAction.PUBLISH_FAILED,
              fromStatus: ReviewStatus.PUBLISH_QUEUED,
              toStatus: ReviewStatus.FAILED,
              details: {
                attemptId: attempt.id,
                category: parsed.category,
                statusCode: parsed.statusCode ?? null,
                reconciliationRequired: isUncertain,
              },
            },
          });
        });

        await invalidateAnalyticsCache(this.redisService);
        return { outcome: 'PERMANENT_FAILURE', reason: parsed.category };
      }
    } finally {
      await releaseLock.release();
    }
  }

  async retryAttempt(actor: AutomationActor, attemptId: string) {
    await this.emergencyStopService.assertNotStopped();
    const liveStatus = await this.getLivePublishingStatus();
    if (!liveStatus.effectiveEnabled) {
      throw new ServiceUnavailableException(
        'Live Google review reply publishing is disabled',
      );
    }

    const initialAttempt = await this.loadAndAuthorizeAttempt(
      actor,
      attemptId,
      'PUBLISH',
    );

    const lock = await this.acquireReviewLock(
      initialAttempt.reviewId,
    );

    try {
      if (!(await lock.owned())) {
        throw new ConflictException(
          'Publishing lock unavailable',
        );
      }

      await this.emergencyStopService.assertNotStopped();

      if (!(await this.getLivePublishingStatus()).effectiveEnabled) {
        throw new ServiceUnavailableException(
          'Live Google review reply publishing is disabled',
        );
      }

      const attempt = await this.loadAndAuthorizeAttempt(
        actor,
        attemptId,
        'PUBLISH',
      );
      if (
        attempt.status !== PublishAttemptStatus.FAILED &&
        attempt.status !== PublishAttemptStatus.BLOCKED
      ) {
        throw new ConflictException(
          `Only FAILED or BLOCKED attempts can be retried (current status: ${attempt.status})`,
        );
      }

      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.replyPublishAttempt.updateMany({
          where: {
            id: attempt.id,
            status: {
              in: [
                PublishAttemptStatus.FAILED,
                PublishAttemptStatus.BLOCKED,
              ],
            },
          },
          data: {
            status: PublishAttemptStatus.QUEUED,
            nextRetryAt: null,
            lastErrorCategory: null,
            lastErrorCode: null,
            lastErrorMessage: null,
            ...(attempt.attemptCount >= attempt.maxAttempts
              ? { maxAttempts: attempt.attemptCount + 3 }
              : {}),
          },
        });
        if (claimed.count !== 1) {
          throw new ConflictException(
            'Publishing attempt is no longer eligible for retry',
          );
        }

        const updated = await tx.review.updateMany({
          where: {
            id: attempt.reviewId,
            organizationId: attempt.organizationId,
            locationId: attempt.locationId,
            status: {
              in: [ReviewStatus.APPROVED, ReviewStatus.FAILED],
            },
            reviewRevision: attempt.reviewRevision,
            draftVersion: attempt.draftVersion,
            finalReply: attempt.replyTextSnapshot,
            publishedReply: null,
          },
          data: {
            status: ReviewStatus.PUBLISH_QUEUED,
            lastPublishError: null,
          },
        });

        if (updated.count !== 1) {
          throw new ConflictException(
            'Review changed or is no longer eligible for retry',
          );
        }
        await tx.outboxEvent.create({
          data: {
            reviewId: attempt.reviewId,
            eventType: REPLY_PUBLISHING_OUTBOX_EVENT,
            status: OutboxStatus.PENDING,
            payload: {
              attemptId: attempt.id,
              organizationId: attempt.organizationId,
              locationId: attempt.locationId,
              reviewId: attempt.reviewId,
            },
          },
        });
      });
    } finally {
      await lock.release();
    }

    await invalidateAnalyticsCache(this.redisService);
    await this.dispatchPendingPublishOutboxEvents(
      initialAttempt.organizationId,
      initialAttempt.locationId,
    );

    return this.getAttemptDetail(actor, initialAttempt.id);
  }

  async cancelAttempt(actor: AutomationActor, attemptId: string) {
    const initialAttempt = await this.loadAndAuthorizeAttempt(
      actor,
      attemptId,
      'PUBLISH',
    );

    const lock = await this.acquireReviewLock(
      initialAttempt.reviewId,
    );

    try {
      if (!(await lock.owned())) {
        throw new ConflictException(
          'Publishing lock unavailable',
        );
      }

      const attempt = await this.loadAndAuthorizeAttempt(
        actor,
        attemptId,
        'PUBLISH',
      );
      if (
        attempt.status !== PublishAttemptStatus.QUEUED &&
        attempt.status !== PublishAttemptStatus.RETRYING &&
        attempt.status !== PublishAttemptStatus.BLOCKED
      ) {
        throw new ConflictException(
          `Attempt in status ${attempt.status} cannot be cancelled`,
        );
      }

      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.replyPublishAttempt.updateMany({
          where: {
            id: attempt.id,
            status: attempt.status,
            updatedAt: attempt.updatedAt,
          },
          data: {
            status: PublishAttemptStatus.CANCELLED,
            cancelledAt: new Date(),
            cancelledByUserId: actor.kind === 'USER' ? actor.userId : null,
            cancelledByAdminId:
              actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          },
        });
        if (claimed.count !== 1) {
          throw new ConflictException(
            'Publishing attempt changed during cancellation',
          );
        }

        await tx.review.updateMany({
          where: {
            id: attempt.reviewId,
            organizationId: attempt.organizationId,
            locationId: attempt.locationId,
            reviewRevision: attempt.reviewRevision,
            draftVersion: attempt.draftVersion,
            finalReply: attempt.replyTextSnapshot,
            publishedReply: null,
            status: { in: [ReviewStatus.PUBLISH_QUEUED, ReviewStatus.FAILED] },
          },
          data: { status: ReviewStatus.APPROVED },
        });
      });

      await invalidateAnalyticsCache(this.redisService);
      return this.getAttemptDetail(actor, attempt.id);
    } finally {
      await lock.release();
    }
  }

  async reconcileAttempt(actor: AutomationActor, attemptId: string) {
    const initialAttempt = await this.loadAndAuthorizeAttempt(
      actor,
      attemptId,
      'PUBLISH',
    );

    const lock = await this.acquireReviewLock(
      initialAttempt.reviewId,
    );

    try {
      if (!(await lock.owned())) {
        throw new ConflictException(
          'Publishing lock unavailable; reconciliation blocked',
        );
      }

      const attempt = await this.loadAndAuthorizeAttempt(
        actor,
        attemptId,
        'PUBLISH',
      );

      const eligibleStatuses: PublishAttemptStatus[] = [
        PublishAttemptStatus.FAILED,
        PublishAttemptStatus.BLOCKED,
        PublishAttemptStatus.RECONCILIATION_REQUIRED,
      ];

      if (!eligibleStatuses.includes(attempt.status)) {
        throw new ConflictException(
          'Publishing attempt is not eligible for reconciliation',
        );
      }

      const review = await this.prisma.review.findUnique({
        where: { id: attempt.reviewId },
        include: {
          location: {
            include: { googleAccount: { include: { googleConnection: true } } },
          },
        },
      });
      if (!review || !review.location.googleAccount.googleConnection) {
        throw new BadRequestException('No active Google connection for location');
      }

      const auth = await this.oauthService.getAuthorizedClient(
        attempt.organizationId,
        review.location.googleAccount.googleConnection.id,
      );
      const remote = await this.apiClient.getReview(
        auth,
        review.location.googleAccount.accountResourceName,
        review.location.googleLocationId,
        review.googleReviewId,
      );

      const remoteReply = remote.reviewReply?.comment?.trim() ?? null;
      const remoteUpdatedAt = remote.reviewReply?.updateTime
        ? new Date(remote.reviewReply.updateTime)
        : new Date();

      if (!(await lock.owned())) {
        throw new ConflictException(
          'Publishing lock expired during reconciliation',
        );
      }

      if (remoteReply && remoteReply === attempt.replyTextSnapshot.trim()) {
        await this.finalizePublishedSuccess(
          attempt,
          review,
          remoteReply,
          remoteUpdatedAt,
          true,
        );
      } else if (remoteReply) {
        await this.prisma.$transaction(async (tx) => {
          await tx.replyPublishAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PublishAttemptStatus.BLOCKED,
              lastErrorCategory: 'EXTERNAL_REPLY_EXISTS',
              lastErrorMessage:
                'A different reply already exists on Google; manual review required.',
              remoteVerifiedAt: new Date(),
            },
          });
          await tx.review.updateMany({
            where: { id: review.id, status: review.status, reviewRevision: attempt.reviewRevision, draftVersion: attempt.draftVersion, finalReply: attempt.replyTextSnapshot },
            data: {
              publishedReply: remoteReply,
              publishedReplyUpdatedAt: remoteUpdatedAt,
              publishedAt: remoteUpdatedAt,
              status: ReviewStatus.PUBLISHED,
            },
          });
        });
      } else {
        await this.prisma.$transaction(async (tx) => {
          const updated = await tx.review.updateMany({
            where: {
              id: review.id,
              status: review.status,
              reviewRevision: attempt.reviewRevision,
              draftVersion: attempt.draftVersion,
              finalReply: attempt.replyTextSnapshot,
              publishedReply: null,
            },
            data: {
              status: ReviewStatus.APPROVED,
              lastPublishError: null,
            },
          });

          if (updated.count !== 1) {
            throw new ConflictException(
              'Review changed during reconciliation',
            );
          }

          const claimed = await tx.replyPublishAttempt.updateMany({
            where: {
              id: attempt.id,
              status: attempt.status,
              updatedAt: attempt.updatedAt,
            },
            data: {
              status: PublishAttemptStatus.FAILED,
              remoteVerifiedAt: new Date(),
              lastErrorCategory: 'REMOTE_NOT_PUBLISHED',
              lastErrorCode: null,
              lastErrorMessage:
                'Verified on Google that no reply was published yet; safe to retry.',
            },
          });

          if (claimed.count !== 1) {
            throw new ConflictException(
              'Publishing attempt changed during reconciliation',
            );
          }
        });
      }

      await invalidateAnalyticsCache(this.redisService);
      return this.getAttemptDetail(actor, attempt.id);
    } finally {
      await lock.release();
    }
  }

  async getPublishingStatus(actor: AutomationActor, reviewId: string) {
    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'VIEW');
    const attempts = await this.prisma.replyPublishAttempt.findMany({
      where: { reviewId: review.id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: {
        requestedByUser: { select: { id: true, name: true, email: true } },
        requestedByAdmin: { select: { id: true, name: true, email: true } },
      },
    });
    return {
      reviewId: review.id,
      reviewStatus: review.status,
      latestAttempt: attempts[0] ?? null,
      attempts,
    };
  }

  async listHistory(actor: AutomationActor, query: ListPublishingHistoryDto) {
    const where: Prisma.ReplyPublishAttemptWhereInput = {};
    if (actor.kind === 'USER') {
      if (
        query.organizationId &&
        query.organizationId !== actor.organizationId
      ) {
        throw new ForbiddenException('Cross-organization access denied');
      }
      where.organizationId = actor.organizationId;
      const locScope = await this.accessPolicy.resolveLocationAccessScope(
        actor.orgContext,
        actor.userId,
      );
      if (!locScope.unrestricted) {
        const allowed = locScope.allowedLocationIds ?? [];
        if (query.locationId && !allowed.includes(query.locationId)) {
          throw new ForbiddenException('Location access denied');
        }
        where.locationId = query.locationId ? query.locationId : { in: allowed };
      } else if (query.locationId) {
        where.locationId = query.locationId;
      }
    } else {
      const scope = await this.permissionsService.resolvePlatformAccessScope(
        actor.adminId,
        actor.role,
      );
      if (!scope.unrestrictedBusinesses) {
        const allowed = scope.assignedBusinessIds ?? [];
        if (query.organizationId && !allowed.includes(query.organizationId)) {
          throw new ForbiddenException('Business access denied');
        }
        where.organizationId = query.organizationId
          ? query.organizationId
          : { in: allowed };
      } else if (query.organizationId) {
        where.organizationId = query.organizationId;
      }
      if (query.locationId) {
        where.locationId = query.locationId;
      }
    }

    if (query.approvalSource) where.approvalSource = query.approvalSource;
    if (query.status) where.status = query.status;

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [total, items] = await Promise.all([
      this.prisma.replyPublishAttempt.count({ where }),
      this.prisma.replyPublishAttempt.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          organization: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
          review: {
            select: {
              id: true,
              reviewerName: true,
              starRating: true,
              status: true,
            },
          },
          requestedByUser: { select: { id: true, name: true, email: true } },
          requestedByAdmin: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getAttemptDetail(actor: AutomationActor, attemptId: string) {
    return this.loadAndAuthorizeAttempt(actor, attemptId, 'VIEW');
  }

  private async finalizePublishedSuccess(
    attempt: {
      id: string;
      organizationId: string;
      locationId: string;
      reviewId: string;
      reviewRevision: number;
      draftVersion: number;
      replyTextSnapshot: string;
      approvalSource: ApprovalSource;
      requestedByUserId: string | null;
      requestedByAdminId: string | null;
    },
    review: { id: string; status: ReviewStatus },
    publishedComment: string,
    remoteUpdatedAt: Date,
    reconciled: boolean,
  ): Promise<boolean> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const persisted = await tx.review.updateMany({
        where: {
          id: review.id,
          status: review.status,
          reviewRevision: attempt.reviewRevision,
          draftVersion: attempt.draftVersion,
          finalReply: attempt.replyTextSnapshot,
          publishedReply: null,
        },
        data: {
          publishedReply: publishedComment,
          publishedReplyUpdatedAt: remoteUpdatedAt,
          publishedAt: now,
          status: ReviewStatus.PUBLISHED,
          lastPublishError: null,
          automationVersion: { increment: 1 },
        },
      });
      if (persisted.count !== 1) {
        await tx.replyPublishAttempt.update({
          where: { id: attempt.id },
          data: {
            status: PublishAttemptStatus.RECONCILIATION_REQUIRED,
            remoteVerifiedAt: now,
            lastErrorCategory: 'LOCAL_STATE_CHANGED_AFTER_REMOTE_WRITE',
            lastErrorMessage: 'Remote reply observed, but local state changed during publication. Manual reconciliation required.',
          },
        });
        return false;
      }
      await tx.replyPublishAttempt.update({
        where: { id: attempt.id },
        data: {
          status: PublishAttemptStatus.PUBLISHED,
          publishedAt: now,
          remoteVerifiedAt: now,
          lastErrorCategory: null,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      });
      await tx.reviewReply.create({
        data: {
          organizationId: attempt.organizationId,
          reviewId: review.id,
          authorUserId:
            attempt.approvalSource === ApprovalSource.HUMAN
              ? attempt.requestedByUserId
              : null,
          authorPlatformAdminId:
            attempt.approvalSource === ApprovalSource.HUMAN
              ? attempt.requestedByAdminId
              : null,
          comment: publishedComment,
          status: ReviewStatus.PUBLISHED,
          googleUpdatedAt: remoteUpdatedAt,
          publishedAt: now,
        },
      });
      await tx.reviewAudit.create({
        data: {
          reviewId: review.id,
          actorUserId: attempt.requestedByUserId,
          actorPlatformAdminId: attempt.requestedByAdminId,
          action: ReviewAuditAction.PUBLISHED,
          fromStatus: review.status,
          toStatus: ReviewStatus.PUBLISHED,
          details: {
            attemptId: attempt.id,
            approvalSource: attempt.approvalSource,
            reconciled,
          },
        },
      });
      await this.auditService.record(
        {
          actorType:
            attempt.approvalSource === ApprovalSource.AUTOMATION
              ? AuditActorType.SYSTEM
              : attempt.requestedByAdminId
                ? AuditActorType.PLATFORM_ADMIN
                : AuditActorType.USER,
          userId: attempt.requestedByUserId ?? undefined,
          platformAdminId: attempt.requestedByAdminId ?? undefined,
          organizationId: attempt.organizationId,
          action: reconciled
            ? 'GBP_REVIEW_REPLY_RECONCILED_PUBLISHED'
            : 'GBP_REVIEW_REPLY_PUBLISHED',
          resourceType: 'Review',
          resourceId: review.id,
          metadata: {
            attemptId: attempt.id,
            locationId: attempt.locationId,
            approvalSource: attempt.approvalSource,
          },
        },
        tx,
      );
      return true;
    });
  }

  private async handleNonRetryableGoogleError(
    attempt: {
      id: string;
      reviewId: string;
      requestedByUserId: string | null;
      requestedByAdminId: string | null;
    },
    review: { id: string; status: ReviewStatus },
    connectionId: string,
    parsed: ReturnType<typeof parseGoogleApiError>,
  ) {
    if (parsed.isAuthRevoked) {
      await this.oauthService.markReauthRequired(connectionId, parsed.message);
    }
    const attemptStatus =
      parsed.category === 'QUOTA_ZERO' ||
      parsed.category === 'API_DISABLED' ||
      parsed.isAuthRevoked
        ? PublishAttemptStatus.BLOCKED
        : PublishAttemptStatus.FAILED;

    await this.prisma.$transaction(async (tx) => {
      await tx.replyPublishAttempt.update({
        where: { id: attempt.id },
        data: {
          status: attemptStatus,
          lastErrorCategory: parsed.category,
          lastErrorCode: String(parsed.statusCode ?? ''),
          lastErrorMessage: parsed.message.slice(0, 500),
        },
      });
      await tx.review.update({
        where: { id: review.id },
        data: {
          status: ReviewStatus.FAILED,
          lastPublishError: parsed.message.slice(0, 500),
        },
      });
      await tx.reviewAudit.create({
        data: {
          reviewId: review.id,
          actorUserId: attempt.requestedByUserId,
          actorPlatformAdminId: attempt.requestedByAdminId,
          action: ReviewAuditAction.PUBLISH_FAILED,
          fromStatus: review.status,
          toStatus: ReviewStatus.FAILED,
          details: { attemptId: attempt.id, category: parsed.category },
        },
      });
    });

    await invalidateAnalyticsCache(this.redisService);
    return {
      outcome:
        attemptStatus === PublishAttemptStatus.BLOCKED
          ? ('BLOCKED' as const)
          : ('PERMANENT_FAILURE' as const),
      reason: parsed.category,
    };
  }

  private async markBlocked(
    attempt: { id: string; reviewId: string },
    category: string,
    message: string,
    nextReviewStatus: ReviewStatus,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.replyPublishAttempt.update({
        where: { id: attempt.id },
        data: {
          status: PublishAttemptStatus.BLOCKED,
          lastErrorCategory: category,
          lastErrorMessage: message.slice(0, 500),
        },
      });
      await tx.review.updateMany({
        where: {
          id: attempt.reviewId,
          status: ReviewStatus.PUBLISH_QUEUED,
        },
        data: {
          status: nextReviewStatus,
          lastPublishError: message.slice(0, 500),
          ...(nextReviewStatus === ReviewStatus.PENDING_APPROVAL
            ? { autoPublishEligible: false }
            : {}),
        },
      });
    });
    await invalidateAnalyticsCache(this.redisService);
  }

  private async verifyHumanAuthorizationStillValid(
    review: {
      organizationId: string | null;
      locationId: string;
      approvedByUserId: string | null;
      approvedByAdminId: string | null;
      organization: { id: string; type: any } | null;
    },
    attempt: { requestedByUserId: string | null; requestedByAdminId: string | null },
  ): Promise<boolean> {
    if (!review.organizationId || !review.organization) return false;

    const checkUser = async (userId: string, perm: any) => {
      const m = await this.prisma.organizationMembership.findFirst({
        where: {
          organizationId: review.organizationId!,
          userId,
          status: MembershipStatus.ACTIVE,
          user: { status: UserStatus.ACTIVE },
        },
      });
      if (!m) return false;
      const perms = await this.permissionsService.resolveTenantPermissions(
        userId,
        review.organizationId!,
        m.role,
      );
      if (!perms.effectivePermissions.includes(perm)) return false;
      const locScope = await this.accessPolicy.resolveLocationAccessScope(
        {
          organizationId: review.organizationId!,
          organizationType: review.organization!.type,
          membershipId: m.id,
          role: m.role,
          locationAccessMode: m.locationAccessMode,
        },
        userId,
      );
      return (
        locScope.unrestricted ||
        (locScope.allowedLocationIds ?? []).includes(review.locationId)
      );
    };

    const checkAdmin = async (adminId: string, perm: any) => {
      const admin = await this.prisma.platformAdmin.findUnique({
        where: { id: adminId },
        select: { id: true, status: true, role: true },
      });
      if (!admin || admin.status !== PlatformAdminStatus.ACTIVE) return false;
      const scope = await this.permissionsService.resolvePlatformAccessScope(
        admin.id,
        admin.role,
      );
      if (
        !scope.unrestrictedBusinesses &&
        !(scope.assignedBusinessIds ?? []).includes(review.organizationId!)
      ) {
        return false;
      }
      return (
        admin.role === PlatformRole.SUPER_ADMIN ||
        scope.effectivePermissions.includes(perm)
      );
    };

    if (review.approvedByUserId) {
      if (!(await checkUser(review.approvedByUserId, PERMISSION_KEYS.REVIEWS_APPROVE))) {
        return false;
      }
    } else if (review.approvedByAdminId) {
      if (!(await checkAdmin(review.approvedByAdminId, PERMISSION_KEYS.REVIEWS_APPROVE))) {
        return false;
      }
    } else {
      return false;
    }

    if (attempt.requestedByUserId) {
      return checkUser(attempt.requestedByUserId, PERMISSION_KEYS.REVIEWS_PUBLISH);
    }
    if (attempt.requestedByAdminId) {
      return checkAdmin(attempt.requestedByAdminId, PERMISSION_KEYS.REVIEWS_PUBLISH);
    }
    return false;
  }

  private async loadAndAuthorizeReview(
    actor: AutomationActor,
    reviewId: string,
    mode: 'VIEW' | 'PUBLISH',
  ) {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: {
        organization: { select: { id: true, name: true, type: true } },
        location: { select: { id: true, name: true } },
      },
    });
    if (!review || !review.organizationId) {
      throw new NotFoundException('Review not found');
    }
    if (mode === 'PUBLISH' && review.remoteDeletedAt) {
      throw new ConflictException(
        'This review was deleted on Google and cannot receive a published reply',
      );
    }

    if (actor.kind === 'USER') {
      if (review.organizationId !== actor.organizationId) {
        throw new ForbiddenException('Cross-organization access denied');
      }
      await this.accessPolicy.assertLocationPermission(
        actor.orgContext,
        actor.userId,
        review.locationId,
        mode === 'VIEW' ? 'canView' : 'canPublishReply',
      );
      if (mode === 'PUBLISH') {
        const perms = await this.permissionsService.resolveTenantPermissions(
          actor.userId,
          actor.organizationId,
          actor.orgContext.role,
        );
        if (!perms.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_PUBLISH)) {
          throw new ForbiddenException('Missing reviews.publish permission');
        }
      }
    } else {
      const scope = await this.permissionsService.resolvePlatformAccessScope(
        actor.adminId,
        actor.role,
      );
      if (
        !scope.unrestrictedBusinesses &&
        !(scope.assignedBusinessIds ?? []).includes(review.organizationId)
      ) {
        throw new ForbiddenException('Business access denied');
      }
      if (mode === 'PUBLISH' && !scope.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_PUBLISH)) {
        throw new ForbiddenException('Missing reviews.publish permission');
      }
    }

    return review;
  }

  private async loadAndAuthorizeAttempt(
    actor: AutomationActor,
    attemptId: string,
    mode: 'VIEW' | 'PUBLISH',
  ) {
    const attempt = await this.prisma.replyPublishAttempt.findUnique({
      where: { id: attemptId },
      include: {
        organization: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
        review: {
          select: {
            id: true,
            reviewerName: true,
            starRating: true,
            status: true,
            publishedReply: true,
          },
        },
        requestedByUser: { select: { id: true, name: true, email: true } },
        requestedByAdmin: { select: { id: true, name: true, email: true } },
      },
    });
    if (!attempt) {
      throw new NotFoundException('Publishing attempt not found');
    }
    await this.loadAndAuthorizeReview(actor, attempt.reviewId, mode);
    return attempt;
  }

  private async acquireReviewLock(reviewId: string): Promise<{ release: () => Promise<void>; owned: () => Promise<boolean> }> {
    const client = this.redisService?.getClient();
    if (!client) {
      throw new ConflictException(
        'Redis publishing lock unavailable',
      );
    }
    const key = `review:pub-lock:${reviewId}`;
    const token = randomUUID();
    const res = await client.set(key, token, 'EX', 120, 'NX');
    if (res !== 'OK') {
      throw new Error(`Review ${reviewId} is already locked by another publisher`);
    }
    return { owned: async () => (await client.get(key)) === token, release: async () => {
      try {
        await client.eval(RELEASE_LOCK_LUA, 1, key, token);
      } catch {
        // best-effort release
      }
    } };
  }

  private toAuditActorType(actor: AutomationActor): AuditActorType {
    return actor.kind === 'PLATFORM_ADMIN'
      ? AuditActorType.PLATFORM_ADMIN
      : AuditActorType.USER;
  }
}
