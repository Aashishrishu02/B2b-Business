import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { OrgRoles } from '../common/decorators/org-roles.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { OrganizationRolesGuard } from '../common/guards/organization-roles.guard.js';
import type {
  AuthenticatedUser,
  OrganizationContext,
} from '../common/types/auth.types.js';
import { OrganizationRole } from '../generated/prisma/enums.js';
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
@UseGuards(OrganizationMemberGuard)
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

  @UseGuards(OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
    OrganizationRole.STAFF,
  )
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

  @UseGuards(OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
    OrganizationRole.STAFF,
  )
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

  @UseGuards(OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
    OrganizationRole.STAFF,
  )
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

  @UseGuards(OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
    OrganizationRole.STAFF,
  )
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
