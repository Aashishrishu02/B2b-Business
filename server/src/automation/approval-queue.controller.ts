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
import {
  PlatformPermissionsGuard,
  TenantPermissionsGuard,
} from '../permissions/permissions.guard.js';
import { ApprovalQueueService } from './approval-queue.service.js';
import type { AutomationActor } from './automation-settings.service.js';
import {
  ApproveReplyDto,
  AssignReviewerDto,
  BulkApproveDto,
  EditAndApproveReplyDto,
  ListApprovalQueueDto,
  RegenerateQueueDraftDto,
  RejectReplyDto,
} from './dto/approval-queue.dto.js';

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

@ApiTags('Platform Approval Queue')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard, PlatformPermissionsGuard)
@Controller('platform/approval-queue')
export class PlatformApprovalQueueController {
  constructor(private readonly queueService: ApprovalQueueService) {}

  @Get('summary')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiOperation({ summary: 'Get approval queue summary counts' })
  getSummary(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query('organizationId') organizationId?: string,
    @Query('locationId') locationId?: string,
    @Req() req?: RequestWithContext,
  ) {
    return this.queueService.getSummary(toPlatformActor(admin, req!), {
      organizationId,
      locationId,
    });
  }

  @Get()
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiOperation({ summary: 'List paginated approval queue reviews with filters' })
  listQueue(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query() query: ListApprovalQueueDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.listQueue(toPlatformActor(admin, req), query);
  }

  @Get(':reviewId')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Get individual approval queue review details' })
  getReviewDetail(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.getReviewDetail(
      toPlatformActor(admin, req),
      reviewId,
    );
  }

  @Get(':reviewId/history')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Get approval and rejection audit history' })
  getHistory(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.getHistory(toPlatformActor(admin, req), reviewId);
  }

  @Get(':reviewId/assignable-reviewers')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'List team members eligible for review assignment' })
  listAssignableReviewers(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.listAssignableReviewers(
      toPlatformActor(admin, req),
      reviewId,
    );
  }

  @Post('bulk-approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_APPROVE)
  @ApiOperation({ summary: 'Bulk approve eligible low-risk reviews' })
  bulkApprove(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: BulkApproveDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.bulkApprove(toPlatformActor(admin, req), dto);
  }

  @Post(':reviewId/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_APPROVE)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Approve reply draft (without publishing)' })
  approveReview(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: ApproveReplyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.approveReview(
      toPlatformActor(admin, req),
      reviewId,
      dto,
    );
  }

  @Post(':reviewId/edit-approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(
    PERMISSION_KEYS.AI_EDIT_DRAFT,
    PERMISSION_KEYS.REVIEWS_APPROVE,
  )
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Edit reply text and approve atomically' })
  editAndApproveReview(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: EditAndApproveReplyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.editAndApproveReview(
      toPlatformActor(admin, req),
      reviewId,
      dto,
    );
  }

  @Post(':reviewId/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_APPROVE)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Reject reply draft with mandatory reason' })
  rejectReview(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: RejectReplyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.rejectReview(
      toPlatformActor(admin, req),
      reviewId,
      dto,
    );
  }

  @Post(':reviewId/regenerate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.AI_GENERATE)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Regenerate AI draft and invalidate prior approval' })
  regenerateDraft(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: RegenerateQueueDraftDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.regenerateDraft(
      toPlatformActor(admin, req),
      reviewId,
      dto,
    );
  }

  @Post(':reviewId/assign')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_APPROVE)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Assign or unassign an eligible reviewer' })
  assignReviewer(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: AssignReviewerDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.assignReviewer(
      toPlatformActor(admin, req),
      reviewId,
      dto,
    );
  }
}

@ApiTags('Workspace Approval Queue')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
@Controller('approval-queue')
export class TenantApprovalQueueController {
  constructor(private readonly queueService: ApprovalQueueService) {}

  @Get('summary')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiOperation({ summary: 'Get workspace approval queue summary counts' })
  getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query('locationId') locationId?: string,
    @Req() req?: RequestWithContext,
  ) {
    return this.queueService.getSummary(toUserActor(user, org, req!), {
      organizationId: org.organizationId,
      locationId,
    });
  }

  @Get()
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiOperation({ summary: 'List paginated workspace approval queue reviews' })
  listQueue(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: ListApprovalQueueDto,
    @Req() req: RequestWithContext,
  ) {
    query.organizationId = org.organizationId;
    return this.queueService.listQueue(toUserActor(user, org, req), query);
  }

  @Get(':reviewId')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Get individual workspace review detail' })
  getReviewDetail(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.getReviewDetail(
      toUserActor(user, org, req),
      reviewId,
    );
  }

  @Get(':reviewId/history')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Get approval and rejection audit history' })
  getHistory(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.getHistory(toUserActor(user, org, req), reviewId);
  }

  @Get(':reviewId/assignable-reviewers')
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'List workspace team members eligible for assignment' })
  listAssignableReviewers(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.listAssignableReviewers(
      toUserActor(user, org, req),
      reviewId,
    );
  }

  @Post('bulk-approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_APPROVE)
  @ApiOperation({ summary: 'Bulk approve eligible low-risk workspace reviews' })
  bulkApprove(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Body() dto: BulkApproveDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.bulkApprove(toUserActor(user, org, req), dto);
  }

  @Post(':reviewId/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_APPROVE)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Approve reply draft (without publishing)' })
  approveReview(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: ApproveReplyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.approveReview(
      toUserActor(user, org, req),
      reviewId,
      dto,
    );
  }

  @Post(':reviewId/edit-approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(
    PERMISSION_KEYS.AI_EDIT_DRAFT,
    PERMISSION_KEYS.REVIEWS_APPROVE,
  )
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Edit reply text and approve atomically' })
  editAndApproveReview(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: EditAndApproveReplyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.editAndApproveReview(
      toUserActor(user, org, req),
      reviewId,
      dto,
    );
  }

  @Post(':reviewId/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_APPROVE)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Reject reply draft with mandatory reason' })
  rejectReview(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: RejectReplyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.rejectReview(
      toUserActor(user, org, req),
      reviewId,
      dto,
    );
  }

  @Post(':reviewId/regenerate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.AI_GENERATE)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Regenerate AI draft and invalidate prior approval' })
  regenerateDraft(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: RegenerateQueueDraftDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.regenerateDraft(
      toUserActor(user, org, req),
      reviewId,
      dto,
    );
  }

  @Post(':reviewId/assign')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_APPROVE)
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({ summary: 'Assign or unassign an eligible reviewer' })
  assignReviewer(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: AssignReviewerDto,
    @Req() req: RequestWithContext,
  ) {
    return this.queueService.assignReviewer(
      toUserActor(user, org, req),
      reviewId,
      dto,
    );
  }
}
