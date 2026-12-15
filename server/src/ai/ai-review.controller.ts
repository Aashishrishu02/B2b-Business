import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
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
} from '../generated/prisma/enums.js';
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
} from './dto/ai-review.dto.js';
import { GeminiService } from './gemini.service.js';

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

@ApiTags('Platform AI Assistant')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/google/:organizationId')
export class PlatformAiReviewController {
  constructor(
    private readonly geminiService: GeminiService,
    private readonly permissionsService: PermissionsService,
    private readonly prisma: PrismaService,
  ) {}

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
    if (review.status === ReviewStatus.PUBLISHED) {
      throw new ConflictException('Cannot edit draft of an already published review');
    }

    const tone = (dto.tone ?? 'PROFESSIONAL') as BrandTone;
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

    const updated = await this.prisma.review.update({
      where: { id: review.id },
      data: {
        aiDraft: output.replyDraft,
        sentiment: output.sentiment,
        ...(review.status === ReviewStatus.NEW
          ? { status: ReviewStatus.PENDING_APPROVAL }
          : {}),
      },
      select: {
        id: true,
        aiDraft: true,
        sentiment: true,
        status: true,
      },
    });

    await this.prisma.reviewAudit.create({
      data: {
        reviewId: review.id,
        actorPlatformAdminId: admin.id,
        action: ReviewAuditAction.AI_DRAFT_CREATED,
        fromStatus: review.status,
        toStatus: updated.status,
        details: {
          tone,
          sentiment: output.sentiment,
          model: output.model,
        },
      },
    });

    return {
      ...updated,
      aiDraftModel: output.model,
      analysis: output,
    };
  }

  @Post('reviews/:reviewId/save-draft')
  async saveDraft(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() body: { draft: string; submitForApproval?: boolean },
  ) {
    await this.permissionsService.assertPlatformAccess(
      admin.id,
      admin.role,
      [PERMISSION_KEYS.REVIEWS_REPLY],
      organizationId,
    );

    const draft = String(body?.draft ?? '').trim();
    if (!draft) {
      throw new BadRequestException('Reply draft cannot be empty');
    }

    const review = await this.prisma.review.findFirst({
      where: { id: reviewId, organizationId },
      select: { id: true, status: true },
    });
    if (!review) {
      throw new NotFoundException('Review not found for this business');
    }
    if (review.status === ReviewStatus.PUBLISHED) {
      throw new ConflictException('Cannot edit draft of an already published review');
    }

    const nextStatus = body.submitForApproval
      ? ReviewStatus.PENDING_APPROVAL
      : review.status;

    const updated = await this.prisma.review.update({
      where: { id: review.id },
      data: {
        aiDraft: draft,
        status: nextStatus,
      },
      select: {
        id: true,
        aiDraft: true,
        status: true,
      },
    });

    await this.prisma.reviewAudit.create({
      data: {
        reviewId: review.id,
        actorPlatformAdminId: admin.id,
        action: ReviewAuditAction.AI_DRAFT_CREATED,
        fromStatus: review.status,
        toStatus: updated.status,
      },
    });

    return updated;
  }
}
