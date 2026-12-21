import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { QueryAuditLogsDto } from '../audit/dto/query-audit-logs.dto.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import { AllowPasswordChange } from '../common/decorators/allow-password-change.decorator.js';
import { CurrentPlatformAdmin } from '../common/decorators/current-platform-admin.decorator.js';
import { PlatformRoles } from '../common/decorators/platform-roles.decorator.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import type {
  AuthenticatedPlatformAdmin,
  RequestWithContext,
} from '../common/types/auth.types.js';
import { PlatformRole } from '../generated/prisma/enums.js';
import { PlatformPermissionsGuard } from '../permissions/permissions.guard.js';
import { SkipResponseEnvelope } from '../common/decorators/skip-response-envelope.decorator.js';
import {
  QueryAdminSubscriptionsDto,
  QueryAdminWebhooksDto,
  QueryBillingListDto,
} from '../billing/dto/billing.dto.js';
import {
  AssignSubscriptionDto,
  CreatePlanDto,
  UpdatePlanDto,
  UpdateSubscriptionDto,
} from '../subscriptions/dto/subscriptions.dto.js';
import {
  CreatePlatformBusinessDto,
  PlatformGoogleExchangeDto,
  PlatformLoginDto,
  PlatformRefreshDto,
  PlatformRetryFailedSyncDto,
  PlatformSyncGoogleDto,
  QueryBusinessAnalyticsDto,
  QueryBusinessLocationsDto,
  QueryBusinessMediaDto,
  QueryBusinessOverviewDto,
  QueryBusinessPostsDto,
  QueryBusinessReviewsDto,
  QueryPlatformLocationsDto,
  QueryPlatformOrganizationsDto,
  QueryPlatformOverviewDto,
  UpdateOrganizationStatusDto,
  UpdatePlatformBusinessDto,
  UpsertPlatformConfigDto,
} from './dto/platform-admin.dto.js';
import { PlatformChangePasswordDto } from './dto/platform-users.dto.js';
import { PlatformAdminService } from './platform-admin.service.js';

@ApiTags('Platform Administration')
@PlatformRoute()
@Controller('platform')
export class PlatformAdminController {
  constructor(private readonly platformAdminService: PlatformAdminService) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('auth/login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate a Platform Admin account' })
  async login(
    @Body() dto: PlatformLoginDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.login(dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Get('auth/google/status')
  @ApiOperation({ summary: 'Check if Super Admin Google OAuth login is configured' })
  googleStatus() {
    return this.platformAdminService.getPlatformGoogleStatus();
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Get('auth/google')
  @ApiOperation({ summary: 'Generate Google OAuth 2.0 URL for Super Admin login' })
  async googleLoginUrl(@Query('returnPath') returnPath?: string) {
    return this.platformAdminService.createSuperAdminGoogleLoginUrl(returnPath);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('auth/google/exchange')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Exchange single-use Super Admin Google OAuth code for session tokens' })
  async exchangeGoogleCode(@Body() dto: PlatformGoogleExchangeDto) {
    return this.platformAdminService.exchangeSuperAdminGoogleCode(dto.code);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_VIEW)
  @Get('google/connections')
  @ApiOperation({ summary: 'List Google connections and recent sync jobs across authorized businesses' })
  async listGoogleConnections(@CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin) {
    return this.platformAdminService.listPlatformGoogleConnections(admin.id, admin.role);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Get('google/connect')
  @ApiOperation({ summary: 'Generate Google OAuth URL to connect or reconnect a Google account from unified dashboard' })
  async connectGoogleAccount(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query('organizationId') organizationId?: string,
    @Query('reconnectConnectionId') reconnectConnectionId?: string,
    @Query('returnPath') returnPath?: string,
  ) {
    return this.platformAdminService.createPlatformGoogleConnectUrl(admin.id, admin.role, {
      organizationId,
      reconnectConnectionId,
      returnPath,
    });
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_ADD)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('google/sync-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Trigger idempotent GBP FULL_SYNC across authorized active Google connections' })
  async syncGoogleConnections(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: PlatformSyncGoogleDto,
  ) {
    return this.platformAdminService.syncPlatformGoogleConnections(
      admin.id,
      admin.role,
      dto.connectionId,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_ADD)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('google/sync-retry-failed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retry only failed GBP sync scopes for partial or failed connections' })
  async retryFailedGoogleConnections(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: PlatformRetryFailedSyncDto,
  ) {
    return this.platformAdminService.retryPlatformFailedSync(
      admin.id,
      admin.role,
      { connectionId: dto.connectionId, jobId: dto.jobId },
    );
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Post('auth/refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate Platform Admin refresh token' })
  async refresh(
    @Body() dto: PlatformRefreshDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.refresh(dto.refreshToken, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiBearerAuth()
  @AllowPasswordChange()
  @UseGuards(PlatformAdminAuthGuard)
  @Post('auth/logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke Platform Admin refresh session' })
  async logout(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: PlatformRefreshDto,
  ) {
    return this.platformAdminService.logout(admin.id, dto.refreshToken);
  }

  @ApiBearerAuth()
  @AllowPasswordChange()
  @UseGuards(PlatformAdminAuthGuard)
  @Get('me')
  @ApiOperation({ summary: 'Get authenticated Platform Admin profile and effective permissions' })
  async getMe(@CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin) {
    return this.platformAdminService.getAdminProfile(admin.id);
  }

  @ApiBearerAuth()
  @AllowPasswordChange()
  @UseGuards(PlatformAdminAuthGuard)
  @Post('me/change-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Change own Platform Admin password and clear temporary password requirement',
  })
  async changeOwnPassword(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: PlatformChangePasswordDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.changeOwnPassword(admin.id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.DASHBOARD_VIEW)
  @Get('overview')
  @ApiOperation({
    summary:
      'Get real PostgreSQL overview telemetry across authorized businesses, locations, reviews, performance, and subscriptions',
  })
  async getOverview(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query() query: QueryPlatformOverviewDto,
  ) {
    return this.platformAdminService.getPlatformOverview(
      admin.id,
      admin.role,
      query,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_VIEW)
  @Get('locations')
  @ApiOperation({
    summary:
      'List authorized business locations across portfolio with verification, review stats, and sync status',
  })
  async listPortfolioLocations(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query() query: QueryPlatformLocationsDto,
  ) {
    return this.platformAdminService.listLocationPortfolio(
      query,
      admin.id,
      admin.role,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_VIEW)
  @Get('organizations')
  @ApiOperation({
    summary: 'List all onboarded SaaS customer businesses / organizations',
  })
  async listOrganizations(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query() query: QueryPlatformOrganizationsDto,
  ) {
    return this.platformAdminService.listOrganizations(
      query,
      admin.id,
      admin.role,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_CREATE)
  @Post('organizations')
  @ApiOperation({ summary: 'Onboard a new external business / client organization' })
  async createOrganization(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: CreatePlatformBusinessDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.createBusiness(admin.id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_VIEW)
  @Get('organizations/:organizationId')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Get business overview, Google connections, KPIs, and subscription summary',
  })
  async getOrganizationOverview(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: QueryBusinessOverviewDto,
  ) {
    return this.platformAdminService.getBusinessOverview(
      organizationId,
      query.locationId,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_EDIT)
  @Patch('organizations/:organizationId')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'Update business metadata or lifecycle status' })
  async updateOrganization(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: UpdatePlatformBusinessDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.updateBusiness(
      admin.id,
      organizationId,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_DEACTIVATE)
  @Patch('organizations/:organizationId/status')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'Update organization lifecycle status' })
  async updateOrganizationStatus(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: UpdateOrganizationStatusDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.updateOrganizationStatus(
      admin.id,
      organizationId,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_VIEW)
  @Get('organizations/:organizationId/locations')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'List GBP locations strictly scoped to a business' })
  async listBusinessLocations(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: QueryBusinessLocationsDto,
  ) {
    return this.platformAdminService.listBusinessLocations(
      organizationId,
      query,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
  @Get('organizations/:organizationId/reviews')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'List reviews strictly scoped to a business' })
  async listBusinessReviews(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: QueryBusinessReviewsDto,
  ) {
    return this.platformAdminService.listBusinessReviews(
      organizationId,
      query,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.POSTS_VIEW)
  @Get('organizations/:organizationId/posts')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'List synced GBP posts strictly scoped to a business' })
  async listBusinessPosts(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: QueryBusinessPostsDto,
  ) {
    return this.platformAdminService.listBusinessPosts(organizationId, query);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.MEDIA_VIEW)
  @Get('organizations/:organizationId/media')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'List synced GBP media strictly scoped to a business' })
  async listBusinessMedia(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: QueryBusinessMediaDto,
  ) {
    return this.platformAdminService.listBusinessMedia(organizationId, query);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.ANALYTICS_VIEW)
  @Get('organizations/:organizationId/analytics')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Get analytics, performance metrics, rating breakdown, and usage quotas for a business',
  })
  async getBusinessAnalytics(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: QueryBusinessAnalyticsDto,
  ) {
    return this.platformAdminService.getBusinessAnalytics(organizationId, query);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.TEAM_VIEW)
  @Get('organizations/:organizationId/members')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'List team memberships and client access entries strictly scoped to a business',
  })
  async listBusinessMembers(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.platformAdminService.listBusinessMembers(organizationId);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION)
  @Get('organizations/:organizationId/subscription')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Get subscription, usage summary, and payment transaction history for a business',
  })
  async getBusinessSubscription(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.platformAdminService.getBusinessSubscriptionDetails(
      organizationId,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_VIEW)
  @Get('organizations/:organizationId/audit-logs')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'List activity audit logs strictly scoped to a business',
  })
  async listBusinessAuditLogs(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: QueryAuditLogsDto,
  ) {
    return this.platformAdminService.listBusinessAuditLogs(
      organizationId,
      query,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION)
  @Get('plans')
  @ApiOperation({ summary: 'List all subscription plans (including inactive)' })
  async listPlans() {
    return this.platformAdminService.listAllPlans();
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Post('plans')
  @ApiOperation({ summary: 'Create a new SaaS subscription plan with limits' })
  async createPlan(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: CreatePlanDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.createPlan(admin.id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Patch('plans/:planId')
  @ApiParam({ name: 'planId', format: 'uuid' })
  @ApiOperation({ summary: 'Edit a SaaS plan, pricing, features, limits, or active status' })
  async updatePlan(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: UpdatePlanDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.updatePlan(admin.id, planId, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION)
  @Get('billing/overview')
  @ApiOperation({ summary: 'Get platform billing and subscription overview telemetry' })
  async getBillingOverview() {
    return this.platformAdminService.getAdminBillingOverview();
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION)
  @Get('billing/subscriptions')
  @ApiOperation({ summary: 'List all organization subscriptions' })
  async listBillingSubscriptions(@Query() query: QueryAdminSubscriptionsDto) {
    return this.platformAdminService.listAdminSubscriptions(query);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Patch('billing/subscriptions/:subscriptionId')
  @ApiParam({ name: 'subscriptionId', format: 'uuid' })
  @ApiOperation({ summary: 'Update subscription status, trial end, expiry, or grace period' })
  async updateBillingSubscription(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('subscriptionId', ParseUUIDPipe) subscriptionId: string,
    @Body() dto: UpdateSubscriptionDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.updateOrganizationSubscription(
      admin.id,
      subscriptionId,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_INVOICES)
  @Get('billing/payments')
  @ApiOperation({ summary: 'List all payment transactions across organizations' })
  async listBillingPayments(@Query() query: QueryBillingListDto) {
    return this.platformAdminService.listAdminPayments(query);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Post('billing/payments/:transactionId/reconcile')
  @ApiParam({ name: 'transactionId', format: 'uuid' })
  @ApiOperation({ summary: 'Reconcile a payment transaction with Razorpay Test Mode API' })
  async reconcileBillingPayment(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
  ) {
    return this.platformAdminService.reconcileAdminPayment(
      transactionId,
      admin.id,
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_INVOICES)
  @Get('billing/invoices')
  @ApiOperation({ summary: 'List all billing invoices' })
  async listBillingInvoices(@Query() query: QueryBillingListDto) {
    return this.platformAdminService.listAdminInvoices(query);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_INVOICES)
  @SkipResponseEnvelope()
  @Get('billing/invoices/:invoiceId/download')
  @ApiParam({ name: 'invoiceId', format: 'uuid' })
  @ApiOperation({ summary: 'Download any invoice PDF (Platform Admin)' })
  async downloadBillingInvoice(
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Res() res: Response,
  ) {
    const file = await this.platformAdminService.downloadAdminInvoicePdf(invoiceId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.buffer);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Get('billing/webhooks')
  @ApiOperation({ summary: 'List Razorpay webhook audit events' })
  async listBillingWebhooks(@Query() query: QueryAdminWebhooksDto) {
    return this.platformAdminService.listAdminWebhooks(query);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Post('billing/webhooks/:eventId/retry')
  @ApiParam({ name: 'eventId', format: 'uuid' })
  @ApiOperation({ summary: 'Retry processing a failed or pending webhook event' })
  async retryBillingWebhook(@Param('eventId', ParseUUIDPipe) eventId: string) {
    return this.platformAdminService.retryAdminWebhook(eventId);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Post('billing/lifecycle/run')
  @ApiOperation({ summary: 'Run subscription trial expiry and grace-period sweep now' })
  async runBillingLifecycle() {
    return this.platformAdminService.runBillingLifecycleSweep();
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Post('organizations/:organizationId/subscriptions')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'Assign a subscription plan to an organization' })
  async assignSubscription(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: AssignSubscriptionDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.assignOrganizationSubscription(
      admin.id,
      organizationId,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.SETTINGS_VIEW)
  @Get('configs')
  @ApiOperation({ summary: 'List non-secret platform configuration entries' })
  async listConfigs() {
    return this.platformAdminService.listConfigs();
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
  @RequirePermissions(PERMISSION_KEYS.SETTINGS_EDIT)
  @Put('configs')
  @ApiOperation({
    summary: 'Create or update a non-secret platform configuration entry',
  })
  async upsertConfig(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: UpsertPlatformConfigDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformAdminService.upsertConfig(admin.id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.DASHBOARD_VIEW)
  @Get('audit-logs')
  @ApiOperation({ summary: 'List platform-wide audit logs' })
  async listAuditLogs(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query() query: QueryAuditLogsDto,
  ) {
    return this.platformAdminService.listAuditLogs(
      query,
      admin.id,
      admin.role,
    );
  }
}
