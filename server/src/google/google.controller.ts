import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AuthService } from '../auth/auth.service.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { TenantPermissionsGuard } from '../permissions/permissions.guard.js';
import type {
  AuthenticatedUser,
  OrganizationContext,
  RequestWithContext,
} from '../common/types/auth.types.js';
import { SyncJobType } from '../generated/prisma/enums.js';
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
import { PlatformAdminService } from '../platform-admin/platform-admin.service.js';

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
    @Inject(forwardRef(() => PlatformAdminService))
    private readonly platformAdminService: PlatformAdminService,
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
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
    let targetClientId = query.agencyClientId;
    if (query.reconnectConnectionId && !targetClientId) {
      const conn = await this.oauthService.getConnectionScope(
        org.organizationId,
        query.reconnectConnectionId,
      );
      targetClientId = conn.agencyClientId ?? undefined;
    }

    const allowed = await this.accessPolicy.canManageClientConnection(
      org,
      user.id,
      targetClientId,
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
        reconnectConnectionId: query.reconnectConnectionId,
      },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Get('connections/:connectionId/reconnect')
  @ApiParam({ name: 'connectionId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Generate Google OAuth 2.0 reconnect URL for an existing Google connection',
  })
  async reconnectConnection(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Query() query: GoogleConnectQueryDto,
  ) {
    const conn = await this.oauthService.getConnectionScope(
      org.organizationId,
      connectionId,
    );

    const allowed = await this.accessPolicy.canManageClientConnection(
      org,
      user.id,
      conn.agencyClientId ?? undefined,
    );
    if (!allowed) {
      throw new ForbiddenException(
        'Requires organization OWNER/ADMIN role or CLIENT_OWNER connection permission to reconnect',
      );
    }

    return this.oauthService.createAuthorizationUrl(
      org.organizationId,
      user.id,
      query.returnPath,
      {
        reconnectConnectionId: connectionId,
      },
    );
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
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

    if (this.platformAdminService.isSuperAdminGoogleState(query.state)) {
      if (query.error) {
        res.redirect(
          `${frontendUrl}/?google_auth_error=${encodeURIComponent(query.error)}`,
        );
        return;
      }

      try {
        const result =
          await this.platformAdminService.handleSuperAdminGoogleCallback(
            query.code ?? '',
            query.state ?? '',
            {
              ipAddress: req.ip,
              userAgent: req.headers['user-agent'],
            },
          );
        res.redirect(
          `${frontendUrl}/auth/google-callback?platform_google_code=${encodeURIComponent(result.exchangeCode)}`,
        );
      } catch (error) {
        const errorCode =
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          typeof (error as { code?: unknown }).code === 'string'
            ? (error as { code: string }).code
            : undefined;
        this.logger.warn(
          `Super Admin Google OAuth callback failed [requestId=${req.requestId ?? 'none'}, type=${error instanceof Error ? error.name : 'Unknown'}${errorCode ? `, code=${errorCode}` : ''}]`,
        );
        const safeMsg =
          error instanceof HttpException
            ? error.message
            : 'Google authentication failed due to a temporary server error. Please try again.';
        res.redirect(
          `${frontendUrl}/?google_auth_error=${encodeURIComponent(safeMsg)}`,
        );
      }
      return;
    }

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
        const safeMsg =
          error instanceof HttpException
            ? error.message
            : 'Google Sign-In failed due to a temporary server error. Please try again.';
        res.redirect(
          `${frontendUrl}/login?google_auth_error=${encodeURIComponent(safeMsg)}`,
        );
      }
      return;
    }

    const fallbackReturnPath = await this.oauthService.peekStateReturnPath(
      query.state,
    );

    if (query.error) {
      res.redirect(
        `${frontendUrl}${fallbackReturnPath}?google_error=${encodeURIComponent(query.error)}`,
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
      const technicalMsg =
        error instanceof Error ? error.message : 'Google connection failed';
      this.logger.error(
        `Google OAuth callback failed [requestId=${req.requestId ?? 'none'}]: ${technicalMsg}`,
      );
      const clientMsg =
        error instanceof HttpException
          ? error.message
          : 'Google account connection failed due to a temporary server or configuration error. Please try again.';
      res.redirect(
        `${frontendUrl}${fallbackReturnPath}?google_error=${encodeURIComponent(clientMsg)}`,
      );
    }
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_VIEW)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS)
  @Delete('connections/:connectionId')
  @ApiParam({ name: 'connectionId', format: 'uuid' })
  @ApiOperation({ summary: 'Disconnect and revoke a Google OAuth connection' })
  async disconnect(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Req() req: RequestWithContext,
  ) {
    const conn = await this.oauthService.getConnectionScope(
      org.organizationId,
      connectionId,
    );
    const allowed = await this.accessPolicy.canManageClientConnection(
      org,
      user.id,
      conn.agencyClientId ?? undefined,
    );
    if (!allowed) {
      throw new ForbiddenException(
        'Requires organization OWNER/ADMIN role or CLIENT_OWNER connection permission to disconnect',
      );
    }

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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_ADD)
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
    const conn = await this.oauthService.getConnectionScope(
      org.organizationId,
      connectionId,
    );
    const allowed = await this.accessPolicy.canSyncClient(
      org,
      user.id,
      conn.agencyClientId,
    );
    if (!allowed) {
      throw new ForbiddenException(
        'You do not have permission to synchronize this Google connection',
      );
    }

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
      { actorUserId: user.id },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_ADD)
  @Post('connections/:connectionId/sync')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'connectionId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Synchronize GBP accounts and business locations for a single Google connection',
  })
  async syncConnection(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Body() body: SyncTriggerDto,
  ) {
    const conn = await this.oauthService.getConnectionScope(
      org.organizationId,
      connectionId,
    );
    const allowed = await this.accessPolicy.canSyncClient(
      org,
      user.id,
      conn.agencyClientId,
    );
    if (!allowed) {
      throw new ForbiddenException(
        'You do not have permission to synchronize this Google connection',
      );
    }

    if (body.async) {
      return this.syncQueueService.enqueueSyncJob({
        organizationId: org.organizationId,
        jobType: SyncJobType.FULL_SYNC,
        triggeredByUserId: user.id,
        googleConnectionId: connectionId,
      });
    }
    return this.gbpSyncService.syncConnectionFull(
      org.organizationId,
      connectionId,
      { actorUserId: user.id },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_ADD)
  @Post('accounts/:accountId/sync')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'accountId', format: 'uuid' })
  @ApiOperation({
    summary: 'Synchronize business locations for a specific GBP account',
  })
  async syncAccount(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: SyncTriggerDto,
  ) {
    const account = await this.gbpSyncService.getAccountScope(
      org.organizationId,
      accountId,
    );
    const allowed = await this.accessPolicy.canSyncClient(
      org,
      user.id,
      account.agencyClientId,
    );
    if (!allowed) {
      throw new ForbiddenException(
        'You do not have permission to synchronize this Google account',
      );
    }

    if (body.async) {
      return this.syncQueueService.enqueueSyncJob({
        organizationId: org.organizationId,
        jobType: SyncJobType.LOCATIONS_SYNC,
        triggeredByUserId: user.id,
        googleAccountId: accountId,
      });
    }
    return this.gbpSyncService.syncLocationsForOrganization(
      org.organizationId,
      accountId,
      { actorUserId: user.id },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_VIEW)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_VIEW)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_ADD)
  @Post('locations/sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Synchronize business locations from Google APIs' })
  async syncLocations(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SyncLocationsDto,
  ) {
    let targetAccountClientId: string | null = null;
    if (body.googleAccountId) {
      const account = await this.gbpSyncService.getAccountScope(
        org.organizationId,
        body.googleAccountId,
      );
      targetAccountClientId = account.agencyClientId;
      const allowed = await this.accessPolicy.canSyncClient(
        org,
        user.id,
        targetAccountClientId,
      );
      if (!allowed) {
        throw new ForbiddenException(
          'You do not have permission to synchronize this Google account',
        );
      }
    } else {
      const allowed = await this.accessPolicy.canSyncClient(org, user.id, null);
      const scope = await this.accessPolicy.resolveLocationAccessScope(
        org,
        user.id,
      );
      if (
        !allowed &&
        (scope.unrestricted || !scope.allowedClientIds || scope.allowedClientIds.length === 0)
      ) {
        throw new ForbiddenException(
          'You do not have permission to synchronize organization locations',
        );
      }
      if (!scope.unrestricted && scope.allowedClientIds) {
        if (body.async) {
          const jobs = await Promise.all(
            scope.allowedClientIds.map((clientId) =>
              this.syncQueueService.enqueueSyncJob({
                organizationId: org.organizationId,
                jobType: SyncJobType.LOCATIONS_SYNC,
                triggeredByUserId: user.id,
                agencyClientId: clientId,
              }),
            ),
          );
          return jobs[0] ?? { accountsSynced: 0, locationsSynced: 0, warnings: [] };
        }
        return this.gbpSyncService.syncLocationsForOrganization(
          org.organizationId,
          undefined,
          { allowedClientIds: scope.allowedClientIds, actorUserId: user.id },
        );
      }
    }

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
      { actorUserId: user.id },
    );
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_EDIT)
  @Post('sync-retry-failed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retry only failed GBP sync scopes from a partial or failed sync job' })
  async retryFailedSync(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { connectionId?: string; locationId?: string; jobId?: string },
  ) {
    if (body.locationId) {
      await this.accessPolicy.assertLocationPermission(
        org,
        user.id,
        body.locationId,
        'canSync',
      );
    } else {
      const allowed = await this.accessPolicy.canSyncClient(org, user.id, null);
      if (!allowed) {
        throw new ForbiddenException(
          'You do not have permission to retry organization synchronization',
        );
      }
    }
    return this.syncQueueService.retryFailedScopes({
      organizationId: org.organizationId,
      googleConnectionId: body.connectionId,
      locationId: body.locationId,
      jobId: body.jobId,
      triggeredByUserId: user.id,
    });
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_VIEW)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_EDIT)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_VIEW)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_ADD)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.REVIEWS_PUBLISH)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.DASHBOARD_VIEW)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.SETTINGS_VIEW)
  @Get('retention-audit')
  @ApiOperation({
    summary: 'Audit Google Business Profile API 30-day cached content retention & offboarding SLA',
  })
  async getRetentionAudit(@CurrentOrganization() org: OrganizationContext) {
    return this.retentionService.getRetentionAuditSummary(org.organizationId);
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.SETTINGS_EDIT)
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
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_VIEW)
  @Get('sync-jobs')
  @ApiOperation({ summary: 'List recent GBP background sync jobs' })
  async listSyncJobs(@CurrentOrganization() org: OrganizationContext) {
    return this.syncQueueService.listSyncJobs(org.organizationId);
  }
}
