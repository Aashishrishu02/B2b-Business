import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { CurrentPlatformAdmin } from '../common/decorators/current-platform-admin.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import { TenantPermissionsGuard } from '../permissions/permissions.guard.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ReviewAuditAction,
  ReviewStatus,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import type { BrandTone } from './ai.types.js';
import type {
  AuthenticatedPlatformAdmin,
  AuthenticatedUser,
  OrganizationContext,
} from '../common/types/auth.types.js';
import { AiReviewService } from './ai-review.service.js';
import {
  AnalyzeReviewDto,
  BatchGenerateDraftsDto,
  GenerateDraftDto,
  SaveReviewDraftDto,
} from './dto/ai-review.dto.js';
import {
  GeminiService,
  validateReplyDraftSafety,
} from './gemini.service.js';

@ApiTags('Google Business AI Assistant')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
@Controller('google')
export class AiReviewController {
  constructor(
    private readonly aiReviewService: AiReviewService,
    private readonly geminiService: GeminiService,
  ) {}

  @Get('ai/status')
  @ApiOperation({
    summary: 'Check Gemini AI configuration readiness (no API keys exposed)',
  })
  getAiStatus() {
    return this.geminiService.getConfigurationStatus();
  }

  @Get('reviews/:reviewId/ai-analysis')
  @RequirePermissions(PERMISSION_KEYS.AI_VIEW)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Retrieve Gemini review analysis, stored AI draft, and active job status for a review',
  })
  async getReviewAiAnalysis(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
  ) {
    return this.aiReviewService.getReviewAiAnalysis(org, user.id, reviewId);
  }

  @RequirePermissions(PERMISSION_KEYS.AI_USE)
  @Throttle({ default: { ttl: 60_000, limit: 15 } })
  @Post('reviews/:reviewId/analyze')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Enqueue asynchronous Gemini review sentiment, topic, language, and risk analysis',
  })
  async analyzeReview(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: AnalyzeReviewDto,
  ) {
    return this.aiReviewService.enqueueAnalyzeReview(
      org,
      user.id,
      reviewId,
      dto,
    );
  }

  @RequirePermissions(PERMISSION_KEYS.AI_GENERATE)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('reviews/:reviewId/generate-draft')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Enqueue asynchronous Gemini contextual reply draft generation for a review',
  })
  async generateDraft(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: GenerateDraftDto,
  ) {
    return this.aiReviewService.enqueueGenerateDraft(
      org,
      user.id,
      reviewId,
      dto,
      false,
    );
  }

  @RequirePermissions(PERMISSION_KEYS.AI_GENERATE)
  @Throttle({ default: { ttl: 60_000, limit: 15 } })
  @Post('reviews/:reviewId/regenerate-draft')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Enqueue asynchronous Gemini reply draft regeneration for a review',
  })
  async regenerateDraft(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: GenerateDraftDto,
  ) {
    return this.aiReviewService.enqueueGenerateDraft(
      org,
      user.id,
      reviewId,
      dto,
      true,
    );
  }

  @RequirePermissions(PERMISSION_KEYS.AI_GENERATE)
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  @Post('locations/:locationId/reviews/generate-drafts')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Enqueue batch Gemini AI reply draft generation for unanswered reviews of a location',
  })
  async generateLocationDrafts(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: BatchGenerateDraftsDto,
  ) {
    return this.aiReviewService.enqueueBatchGenerateDrafts(
      org,
      user.id,
      locationId,
      dto,
    );
  }
}

const PLATFORM_DRAFT_LOCK_PREFIX = 'ai:platform-draft-lock:review:';
const PLATFORM_DRAFT_LOCK_TTL_MS = 60_000;
const RELEASE_PLATFORM_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

@ApiTags('Platform AI Assistant')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/google/:organizationId')
export class PlatformAiReviewController {
  private readonly activeLocalLocks = new Set<string>();

  constructor(
    private readonly geminiService: GeminiService,
    private readonly permissionsService: PermissionsService,
    private readonly prisma: PrismaService,
    private readonly usageService: UsageService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  private async acquireReviewDraftLock(reviewId: string): Promise<() => Promise<void>> {
    if (this.activeLocalLocks.has(reviewId)) {
      throw new ConflictException(
        'Draft generation is already in progress for this review',
      );
    }
    this.activeLocalLocks.add(reviewId);

    const client = this.redisService?.getClient();
    if (!client) {
      return async () => {
        this.activeLocalLocks.delete(reviewId);
      };
    }

    const key = `${PLATFORM_DRAFT_LOCK_PREFIX}${reviewId}`;
    const token = randomUUID();
    let acquired: string | null = null;
    try {
      acquired = await client.set(
        key,
        token,
        'PX',
        PLATFORM_DRAFT_LOCK_TTL_MS,
        'NX',
      );
    } catch {
      this.activeLocalLocks.delete(reviewId);
      return async () => {};
    }

    if (acquired !== 'OK') {
      this.activeLocalLocks.delete(reviewId);
      throw new ConflictException(
        'Draft generation is already in progress for this review',
      );
    }

    return async () => {
      this.activeLocalLocks.delete(reviewId);
      try {
        await client.eval(RELEASE_PLATFORM_LOCK_LUA, 1, key, token);
      } catch {
        // Best-effort Redis lock cleanup; PX TTL protects against orphaned locks
      }
    };
  }

  @Get('ai/status')
  async getAiStatus(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    await this.permissionsService.assertPlatformAccess(
      admin.id,
      admin.role,
      [PERMISSION_KEYS.AI_VIEW],
      organizationId,
    );
    return this.geminiService.getConfigurationStatus();
  }

  @Post('reviews/:reviewId/generate-draft')
  async generateDraft(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: GenerateDraftDto,
  ) {
    await this.permissionsService.assertPlatformAccess(
      admin.id,
      admin.role,
      [PERMISSION_KEYS.AI_GENERATE],
      organizationId,
    );

    const releaseLock = await this.acquireReviewDraftLock(reviewId);
    try {
      const review = await this.prisma.review.findFirst({
        where: { id: reviewId, organizationId },
        include: {
          location: {
            select: {
              id: true,
              name: true,
              primaryCategory: true,
              phoneNumber: true,
            },
          },
        },
      });
      if (!review) {
        throw new NotFoundException('Review not found for this business');
      }
      if (review.remoteDeletedAt) {
        throw new ConflictException(
          'This review was deleted on Google and cannot be updated',
        );
      }
      if (
        review.publishedReply !== null ||
        review.status === ReviewStatus.PUBLISHED ||
        review.status === ReviewStatus.PUBLISH_QUEUED
      ) {
        throw new ConflictException(
          'Cannot edit draft of an already published or queued review',
        );
      }
      if (
        dto.expectedDraftVersion !== undefined &&
        review.draftVersion !== dto.expectedDraftVersion
      ) {
        throw new ConflictException(
          'Draft version changed concurrently. Refresh and try again.',
        );
      }

      const reservationId = dto.idempotencyKey ?? randomUUID();
      const reservation = await this.usageService.reserveQuota({
        reservationId,
        organizationId,
        metricType: UsageMetricType.AI_RESPONSES_GENERATED,
        amount: 1,
        reviewId: review.id,
        mode: 'PLATFORM_GENERATE_DRAFT',
      });

      if (reservation.deduplicated) {
        return {
          id: review.id,
          aiDraft: review.aiDraft,
          sentiment: review.sentiment,
          status: review.status,
          draftVersion: review.draftVersion,
          automationVersion: review.automationVersion,
          deduplicated: true,
        };
      }

      const tone = (dto.tone ?? 'PROFESSIONAL') as BrandTone;
      let settled = false;
      try {
        const output = await this.geminiService.generateReplyDraft({
          locationName: review.location.name,
          primaryCategory: review.location.primaryCategory,
          businessPhone: review.location.phoneNumber,
          reviewerName: review.reviewerName ?? 'Customer',
          starRating: review.starRating,
          comment: review.comment ?? null,
          tone,
          brandVoice: dto.brandVoice,
          regenerateReason: dto.regenerateReason,
        });

        const nextStatus =
          review.status === ReviewStatus.NEW ||
          review.status === ReviewStatus.APPROVED
            ? ReviewStatus.PENDING_APPROVAL
            : review.status;

        const updated = await this.prisma.$transaction(async (tx) => {
          const updatedCount = await tx.review.updateMany({
            where: {
              id: review.id,
              organizationId,
              draftVersion: review.draftVersion,
              remoteDeletedAt: null,
              publishedReply: null,
              status: {
                notIn: [ReviewStatus.PUBLISHED, ReviewStatus.PUBLISH_QUEUED],
              },
            },
            data: {
              aiDraft: output.replyDraft,
              sentiment: output.sentiment,
              latestRiskLevel: output.riskLevel,
              draftVersion: { increment: 1 },
              automationVersion: { increment: 1 },
              status: nextStatus,
              ...(review.status === ReviewStatus.APPROVED
                ? {
                    finalReply: null,
                    autoPublishEligible: false,
                    approvedByUserId: null,
                    approvedByAdminId: null,
                    approvedAt: null,
                    approvedReviewRevision: null,
                    approvedDraftVersion: null,
                    approvalSource: null,
                  }
                : {}),
            },
          });

          if (updatedCount.count === 0) {
            throw new ConflictException(
              'Review draft changed concurrently. Refresh and try again.',
            );
          }

          await this.usageService.settleOrChargeReservation(
            {
              reservationId,
              organizationId,
              metricType: UsageMetricType.AI_RESPONSES_GENERATED,
              amount: 1,
              reviewId: review.id,
            },
            tx,
          );

          await tx.reviewAudit.create({
            data: {
              reviewId: review.id,
              actorPlatformAdminId: admin.id,
              action: ReviewAuditAction.AI_DRAFT_CREATED,
              fromStatus: review.status,
              toStatus: nextStatus,
              details: {
                tone,
                sentiment: output.sentiment,
                model: output.model,
                draftVersion: (review.draftVersion ?? 0) + 1,
              },
            },
          });

          return tx.review.findUniqueOrThrow({
            where: { id: review.id },
            select: {
              id: true,
              aiDraft: true,
              sentiment: true,
              status: true,
              draftVersion: true,
              automationVersion: true,
            },
          });
        });

        settled = true;
        await invalidateAnalyticsCache(this.redisService);

        return {
          ...updated,
          aiDraftModel: output.model,
          analysis: output,
        };
      } catch (err) {
        if (!settled) {
          await this.usageService
            .releaseQuotaReservation(
              reservationId,
              err instanceof Error ? err.message : 'Platform draft generation failed',
              {
                expectedOrganizationId: organizationId,
                expectedReviewId: review.id,
              },
            )
            .catch(() => undefined);
        }
        throw err;
      }
    } finally {
      await releaseLock();
    }
  }

  @Post('reviews/:reviewId/save-draft')
  async saveDraft(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() body: SaveReviewDraftDto,
  ) {
    await this.permissionsService.assertPlatformAccess(
      admin.id,
      admin.role,
      [PERMISSION_KEYS.REVIEWS_REPLY],
      organizationId,
    );

    const draft = body.draft.trim();
    if (!draft) {
      throw new BadRequestException('Reply draft cannot be empty');
    }

    const releaseLock = await this.acquireReviewDraftLock(reviewId);
    try {
      const review = await this.prisma.review.findFirst({
        where: { id: reviewId, organizationId },
        select: {
          id: true,
          status: true,
          draftVersion: true,
          automationVersion: true,
          publishedReply: true,
          remoteDeletedAt: true,
          location: {
            select: {
              phoneNumber: true,
            },
          },
        },
      });
      if (!review) {
        throw new NotFoundException('Review not found for this business');
      }
      if (review.remoteDeletedAt) {
        throw new ConflictException(
          'This review was deleted on Google and cannot be updated',
        );
      }
      if (
        review.publishedReply !== null ||
        review.status === ReviewStatus.PUBLISHED ||
        review.status === ReviewStatus.PUBLISH_QUEUED
      ) {
        throw new ConflictException(
          'Cannot edit draft of an already published or queued review',
        );
      }
      if (
        body.expectedDraftVersion !== undefined &&
        review.draftVersion !== body.expectedDraftVersion
      ) {
        throw new ConflictException(
          'Draft version changed concurrently. Refresh and try again.',
        );
      }

      const allowedPhones = review.location?.phoneNumber
        ? [review.location.phoneNumber]
        : [];
      const { cleanDraft } = validateReplyDraftSafety(draft, allowedPhones);

      const nextStatus = body.submitForApproval
        ? ReviewStatus.PENDING_APPROVAL
        : review.status === ReviewStatus.APPROVED
          ? ReviewStatus.PENDING_APPROVAL
          : review.status;

      const updated = await this.prisma.$transaction(async (tx) => {
        const updatedCount = await tx.review.updateMany({
          where: {
            id: review.id,
            organizationId,
            draftVersion: review.draftVersion,
            remoteDeletedAt: null,
            publishedReply: null,
            status: {
              notIn: [ReviewStatus.PUBLISHED, ReviewStatus.PUBLISH_QUEUED],
            },
          },
          data: {
            aiDraft: cleanDraft,
            status: nextStatus,
            draftVersion: { increment: 1 },
            automationVersion: { increment: 1 },
            ...(review.status === ReviewStatus.APPROVED
              ? {
                  finalReply: null,
                  autoPublishEligible: false,
                  approvedByUserId: null,
                  approvedByAdminId: null,
                  approvedAt: null,
                  approvedReviewRevision: null,
                  approvedDraftVersion: null,
                  approvalSource: null,
                }
              : {}),
          },
        });

        if (updatedCount.count === 0) {
          throw new ConflictException(
            'Review draft changed concurrently. Refresh and try again.',
          );
        }

        await tx.reviewAudit.create({
          data: {
            reviewId: review.id,
            actorPlatformAdminId: admin.id,
            action: ReviewAuditAction.AI_DRAFT_CREATED,
            fromStatus: review.status,
            toStatus: nextStatus,
            details: {
              draftVersion: (review.draftVersion ?? 0) + 1,
            },
          },
        });

        return tx.review.findUniqueOrThrow({
          where: { id: review.id },
          select: {
            id: true,
            aiDraft: true,
            status: true,
            draftVersion: true,
            automationVersion: true,
          },
        });
      });

      await invalidateAnalyticsCache(this.redisService);
      return updated;
    } finally {
      await releaseLock();
    }
  }
}
