import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AuthService } from '../auth/auth.service.js';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { OrgRoles } from '../common/decorators/org-roles.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { OrganizationRolesGuard } from '../common/guards/organization-roles.guard.js';
import type {
  AuthenticatedUser,
  OrganizationContext,
  RequestWithContext,
} from '../common/types/auth.types.js';
import {
  OrganizationRole,
  SyncJobType,
} from '../generated/prisma/enums.js';
import {
  GoogleCallbackQueryDto,
  GoogleConnectQueryDto,
  ListLocationsQueryDto,
  ListReviewsQueryDto,
  PublishReviewReplyDto,
  SyncLocationsDto,
  SyncTriggerDto,
} from './dto/google.dto.js';
import { GbpRetentionService } from './gbp-retention.service.js';
import { GbpSyncQueueService } from './gbp-sync.processor.js';
import { GbpSyncService } from './gbp-sync.service.js';
import { GoogleOAuthService } from './google-oauth.service.js';

@ApiTags('Google Business Profile')
@Controller('google')
export class GoogleController {
  private readonly logger = new Logger(GoogleController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly oauthService: GoogleOAuthService,
    private readonly gbpSyncService: GbpSyncService,
    private readonly syncQueueService: GbpSyncQueueService,
    private readonly retentionService: GbpRetentionService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly configService: ConfigService,
  ) {}

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('status')
  @ApiOperation({
    summary: 'Check Google OAuth configuration readiness (no secrets exposed)',
  })
  getStatus() {
    return this.oauthService.getConfigurationStatus();
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('connect')
  @ApiOperation({
    summary:
      'Generate Google OAuth 2.0 consent URL (supports owner OAuth and agency manager workflows)',
  })
  async connect(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: GoogleConnectQueryDto,
  ) {
    const allowed = await this.accessPolicy.canManageClientConnection(
      org,
      user.id,
      query.agencyClientId,
    );
    if (!allowed) {
      throw new ForbiddenException(
        'Requires organization OWNER/ADMIN role or CLIENT_OWNER connection permission for the selected client',
      );
    }

    return this.oauthService.createAuthorizationUrl(
      org.organizationId,
      user.id,
      query.returnPath,
      {
        agencyClientId: query.agencyClientId,
        authModel: query.authModel,
      },
    );
  }

  @Public()
  @Get('callback')
  @ApiOperation({
    summary: 'Google OAuth 2.0 callback handler (validates HMAC + Redis state)',
  })
  async callback(
    @Query() query: GoogleCallbackQueryDto,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const frontendUrl = this.configService
      .getOrThrow<string>('frontendUrl')
      .replace(/\/+$/, '');

    if (this.authService.isGoogleLoginState(query.state)) {
      if (query.error) {
        res.redirect(
          `${frontendUrl}/login?google_auth_error=${encodeURIComponent(query.error)}`,
        );
        return;
      }

      try {
        const result = await this.authService.handleGoogleLoginCallback(
          query.code ?? '',
          query.state ?? '',
          {
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          },
        );
        res.redirect(
          `${frontendUrl}${result.returnPath}?google_auth_code=${encodeURIComponent(result.exchangeCode)}`,
        );
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : 'Google Sign-In failed';
        res.redirect(
          `${frontendUrl}/login?google_auth_error=${encodeURIComponent(msg)}`,
        );
      }
      return;
    }

    if (query.error) {
      res.redirect(
        `${frontendUrl}/locations?google_error=${encodeURIComponent(query.error)}`,
      );
      return;
    }

    try {
      const result = await this.oauthService.handleCallback(
        query.code ?? '',
        query.state ?? '',
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      );

      // Enqueue initial full sync in BullMQ without blocking callback redirect
      try {
        await this.syncQueueService.enqueueSyncJob({
          organizationId: result.organizationId,
          jobType: SyncJobType.FULL_SYNC,
          triggeredByUserId: result.userId,
          googleConnectionId: result.connection.id,
        });
      } catch (queueError) {
        this.logger.warn(
          `Initial FULL_SYNC enqueue failed for connection ${result.connection.id}: ${queueError instanceof Error ? queueError.message : 'Unknown error'}`,
        );
      }

      res.redirect(
        `${frontendUrl}${result.returnPath}?google_connected=1&connectionId=${encodeURIComponent(result.connection.id)}`,
      );
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Google connection failed';
      res.redirect(
        `${frontendUrl}/locations?google_error=${encodeURIComponent(msg)}`,
      );
    }
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('connections')
  @ApiOperation({ summary: 'List Google OAuth connections for organization' })
  async listConnections(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const scope = await this.accessPolicy.resolveLocationAccessScope(
      org,
      user.id,
    );
    return this.oauthService.listConnections(
      org.organizationId,
      scope.unrestricted ? null : scope.allowedClientIds,
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
  @OrgRoles(OrganizationRole.OWNER, OrganizationRole.ADMIN)
  @Delete('connections/:connectionId')
  @ApiParam({ name: 'connectionId', format: 'uuid' })
  @ApiOperation({ summary: 'Disconnect and revoke a Google OAuth connection' })
  async disconnect(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.oauthService.disconnectConnection(
      org.organizationId,
      connectionId,
      user.id,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
  )
  @Post('connections/:connectionId/sync-accounts')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'connectionId', format: 'uuid' })
  @ApiOperation({
    summary: 'Sync authorized Google Business Profile accounts for a connection',
  })
  async syncConnectionAccounts(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Body() body: SyncTriggerDto,
  ) {
    if (body.async) {
      return this.syncQueueService.enqueueSyncJob({
        organizationId: org.organizationId,
        jobType: SyncJobType.ACCOUNTS_SYNC,
        triggeredByUserId: user.id,
        googleConnectionId: connectionId,
      });
    }
    return this.gbpSyncService.syncAccountsForConnection(
      org.organizationId,
      connectionId,
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('accounts')
  @ApiOperation({ summary: 'List imported Google Business Profile accounts' })
  async listAccounts(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gbpSyncService.listAccounts(org.organizationId, {
      org,
      userId: user.id,
    });
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('locations')
  @ApiOperation({ summary: 'List imported business locations for organization' })
  async listLocations(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListLocationsQueryDto,
  ) {
    return this.gbpSyncService.listLocations(org.organizationId, query, {
      org,
      userId: user.id,
    });
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
  )
  @Post('locations/sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Synchronize business locations from Google APIs' })
  async syncLocations(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SyncLocationsDto,
  ) {
    if (body.async) {
      return this.syncQueueService.enqueueSyncJob({
        organizationId: org.organizationId,
        jobType: SyncJobType.LOCATIONS_SYNC,
        triggeredByUserId: user.id,
        googleAccountId: body.googleAccountId,
      });
    }
    return this.gbpSyncService.syncLocationsForOrganization(
      org.organizationId,
      body.googleAccountId,
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('locations/:locationId')
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Get complete stored business profile, media, posts, and metrics',
  })
  async getLocation(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
  ) {
    return this.gbpSyncService.getLocationDetails(
      org.organizationId,
      locationId,
      { org, userId: user.id },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
  )
  @Post('locations/:locationId/sync-profile')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Sync location profile, media, posts, performance metrics, and reviews',
  })
  async syncLocationProfile(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() body: SyncTriggerDto,
  ) {
    await this.accessPolicy.assertLocationPermission(
      org,
      user.id,
      locationId,
      'canSync',
    );
    if (body.async) {
      return this.syncQueueService.enqueueSyncJob({
        organizationId: org.organizationId,
        jobType: SyncJobType.FULL_SYNC,
        triggeredByUserId: user.id,
        locationId,
      });
    }

    const reviews = await this.gbpSyncService.syncLocationReviews(
      org.organizationId,
      locationId,
    );
    const media = await this.gbpSyncService
      .syncLocationMedia(org.organizationId, locationId)
      .catch((err: Error) => ({ error: err.message }));
    const posts = await this.gbpSyncService
      .syncLocationPosts(org.organizationId, locationId)
      .catch((err: Error) => ({ error: err.message }));
    const performance = await this.gbpSyncService
      .syncLocationPerformance(org.organizationId, locationId)
      .catch((err: Error) => ({ error: err.message }));

    return {
      reviews,
      media,
      posts,
      performance,
    };
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('reviews')
  @ApiOperation({
    summary: 'List synced reviews across all locations in the organization',
  })
  async listOrganizationReviews(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListReviewsQueryDto,
  ) {
    return this.gbpSyncService.listOrganizationReviews(
      org.organizationId,
      query,
      { org, userId: user.id },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('locations/:locationId/reviews')
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({ summary: 'List synced reviews for a specific location' })
  async listLocationReviews(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Query() query: ListReviewsQueryDto,
  ) {
    return this.gbpSyncService.listLocationReviews(
      org.organizationId,
      locationId,
      query,
      { org, userId: user.id },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
  )
  @Post('locations/:locationId/reviews/sync')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({ summary: 'Sync reviews from Google for a specific location' })
  async syncLocationReviews(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() body: SyncTriggerDto,
  ) {
    await this.accessPolicy.assertLocationPermission(
      org,
      user.id,
      locationId,
      'canSync',
    );
    if (body.async) {
      return this.syncQueueService.enqueueSyncJob({
        organizationId: org.organizationId,
        jobType: SyncJobType.REVIEWS_SYNC,
        triggeredByUserId: user.id,
        locationId,
      });
    }
    return this.gbpSyncService.syncLocationReviews(
      org.organizationId,
      locationId,
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
  )
  @Post('locations/:locationId/reviews/:reviewId/reply')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOperation({
    summary: 'Publish an authorized owner reply to a Google Business review',
  })
  async publishReply(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() body: PublishReviewReplyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.gbpSyncService.publishReviewReply(
      org.organizationId,
      locationId,
      reviewId,
      body.comment,
      user.id,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        consentConfirmed: body.consentConfirmed,
        orgContext: org,
      },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('dashboard')
  @ApiOperation({
    summary: 'Get real PostgreSQL GBP summary metrics for organization dashboard',
  })
  async getDashboard(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gbpSyncService.getDashboardOverview(org.organizationId, {
      org,
      userId: user.id,
    });
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
  )
  @Get('retention-audit')
  @ApiOperation({
    summary: 'Audit Google Business Profile API 30-day cached content retention & offboarding SLA',
  })
  async getRetentionAudit(@CurrentOrganization() org: OrganizationContext) {
    return this.retentionService.getRetentionAuditSummary(org.organizationId);
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
  @OrgRoles(OrganizationRole.OWNER, OrganizationRole.ADMIN)
  @Post('retention-audit/purge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Purge cached Google API content past the 30-day retention policy',
  })
  async purgeExpiredContent(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: RequestWithContext,
  ) {
    return this.retentionService.purgeExpiredContent(
      org.organizationId,
      user.id,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Get('sync-jobs')
  @ApiOperation({ summary: 'List recent GBP background sync jobs' })
  async listSyncJobs(@CurrentOrganization() org: OrganizationContext) {
    return this.syncQueueService.listSyncJobs(org.organizationId);
  }
}
