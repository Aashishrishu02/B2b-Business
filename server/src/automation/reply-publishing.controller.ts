import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { CurrentPlatformAdmin } from '../common/decorators/current-platform-admin.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { PlatformRoles } from '../common/decorators/platform-roles.decorator.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import { PlatformRolesGuard } from '../common/guards/platform-roles.guard.js';
import type {
  AuthenticatedPlatformAdmin,
  AuthenticatedUser,
  OrganizationContext,
  RequestWithContext,
} from '../common/types/auth.types.js';
import { PlatformRole } from '../generated/prisma/enums.js';
import {
  PlatformPermissionsGuard,
  TenantPermissionsGuard,
} from '../permissions/permissions.guard.js';
import type { AutomationActor } from './automation-settings.service.js';
import {
  ListPublishingHistoryDto,
  RequestPublishDto,
  DirectPublishReplyDto,
  ToggleLivePublishingDto,
  TogglePublishingControlDto,
} from './dto/reply-publishing.dto.js';
import { ReplyPublishingService } from './reply-publishing.service.js';

function toPlatformActor(
  admin: AuthenticatedPlatformAdmin,
  req: RequestWithContext,
): AutomationActor {
  return {
    kind: 'PLATFORM_ADMIN',
    adminId: admin.id,
    role: admin.role,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

function toUserActor(
  user: AuthenticatedUser,
  org: OrganizationContext,
  req: RequestWithContext,
): AutomationActor {
  return {
    kind: 'USER',
    userId: user.id,
    organizationId: org.organizationId,
    orgContext: org,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

@ApiTags('Platform Reply Publishing')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard, PlatformPermissionsGuard)
@Controller('platform/publishing')
export class PlatformPublishingController {
  constructor(private readonly publishingService: ReplyPublishingService) {}

  @Get('live-status')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiOperation({ summary: 'Get global live GBP reply publishing activation state' })
  getLiveStatus() {
    return this.publishingService.getLivePublishingStatus();
  }

  @Post('live-status')
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Enable or disable live GBP reply publishing (SUPER_ADMIN only)',
  })
  setLiveStatus(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: ToggleLivePublishingDto,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.setLivePublishingEnabled(
      admin.id,
      admin.role,
      dto.enabled,
      dto.reason,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @Get('controls')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiOperation({ summary: 'Get granular live GBP publishing controls across modules' })
  getControls() {
    return this.publishingService.getAllPublishingControls();
  }

  @Post('controls')
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Enable or disable granular live GBP publishing gate (SUPER_ADMIN only)',
  })
  setControl(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: TogglePublishingControlDto,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.setPublishingControl(
      admin.id,
      admin.role,
      dto.feature,
      dto.enabled,
      dto.reason,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @Post('reviews/:reviewId/request')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Request explicit publishing for an approved review' })
  requestPublish(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: RequestPublishDto,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.requestPublish(
      toPlatformActor(admin, req),
      reviewId,
      dto,
    );
  }

  @Post('reviews/:reviewId/direct-publish')
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({
    summary: 'Directly publish a review reply as SUPER_ADMIN without intermediate approval steps',
  })
  directPublish(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: DirectPublishReplyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.directPublish(
      toPlatformActor(admin, req),
      reviewId,
      dto,
    );
  }

  @Get('reviews/:reviewId/status')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Get publishing attempts and status for a review' })
  getReviewStatus(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.getPublishingStatus(
      toPlatformActor(admin, req),
      reviewId,
    );
  }

  @Get('history')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW_LOGS)
  @ApiOperation({ summary: 'List reply publishing history across authorized businesses' })
  listHistory(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query() query: ListPublishingHistoryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.listHistory(
      toPlatformActor(admin, req),
      query,
    );
  }

  @Get('attempts/:attemptId')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW_LOGS)
  @ApiParam({ name: 'attemptId', format: 'uuid' })
  @ApiOperation({ summary: 'Get single reply publishing attempt details' })
  getAttemptDetail(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.getAttemptDetail(
      toPlatformActor(admin, req),
      attemptId,
    );
  }

  @Post('attempts/:attemptId/retry')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'attemptId', format: 'uuid' })
  @ApiOperation({ summary: 'Retry a failed or blocked reply publishing attempt' })
  retryAttempt(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.retryAttempt(
      toPlatformActor(admin, req),
      attemptId,
    );
  }

  @Post('attempts/:attemptId/cancel')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'attemptId', format: 'uuid' })
  @ApiOperation({ summary: 'Cancel an active or queued reply publishing attempt' })
  cancelAttempt(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.cancelAttempt(
      toPlatformActor(admin, req),
      attemptId,
    );
  }

  @Post('attempts/:attemptId/reconcile')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'attemptId', format: 'uuid' })
  @ApiOperation({
    summary: 'Reconcile an uncertain publishing attempt against live Google review state',
  })
  reconcileAttempt(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.reconcileAttempt(
      toPlatformActor(admin, req),
      attemptId,
    );
  }
}

@ApiTags('Tenant Reply Publishing')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
@Controller('publishing')
export class TenantPublishingController {
  constructor(private readonly publishingService: ReplyPublishingService) {}

  @Get('live-status')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiOperation({ summary: 'Get global live GBP reply publishing activation state' })
  getLiveStatus() {
    return this.publishingService.getLivePublishingStatus();
  }

  @Get('controls')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiOperation({ summary: 'Get granular live GBP publishing controls across modules' })
  getControls() {
    return this.publishingService.getAllPublishingControls();
  }

  @Post('reviews/:reviewId/request')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Request explicit publishing for an approved review' })
  requestPublish(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: RequestPublishDto,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.requestPublish(
      toUserActor(user, org, req),
      reviewId,
      dto,
    );
  }

  @Get('reviews/:reviewId/status')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Get publishing attempts and status for a review' })
  getReviewStatus(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.getPublishingStatus(
      toUserActor(user, org, req),
      reviewId,
    );
  }

  @Get('history')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW_LOGS)
  @ApiOperation({ summary: 'List reply publishing history for the organization' })
  listHistory(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: ListPublishingHistoryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.listHistory(
      toUserActor(user, org, req),
      query,
    );
  }

  @Get('attempts/:attemptId')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW_LOGS)
  @ApiParam({ name: 'attemptId', format: 'uuid' })
  @ApiOperation({ summary: 'Get single reply publishing attempt details' })
  getAttemptDetail(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.getAttemptDetail(
      toUserActor(user, org, req),
      attemptId,
    );
  }

  @Post('attempts/:attemptId/retry')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'attemptId', format: 'uuid' })
  @ApiOperation({ summary: 'Retry a failed or blocked reply publishing attempt' })
  retryAttempt(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.retryAttempt(
      toUserActor(user, org, req),
      attemptId,
    );
  }

  @Post('attempts/:attemptId/cancel')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'attemptId', format: 'uuid' })
  @ApiOperation({ summary: 'Cancel an active or queued reply publishing attempt' })
  cancelAttempt(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.cancelAttempt(
      toUserActor(user, org, req),
      attemptId,
    );
  }

  @Post('attempts/:attemptId/reconcile')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'attemptId', format: 'uuid' })
  @ApiOperation({
    summary: 'Reconcile an uncertain publishing attempt against live Google review state',
  })
  reconcileAttempt(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.publishingService.reconcileAttempt(
      toUserActor(user, org, req),
      attemptId,
    );
  }
}
