import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { CurrentPlatformAdmin } from '../common/decorators/current-platform-admin.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import type {
  AuthenticatedPlatformAdmin,
  AuthenticatedUser,
  OrganizationContext,
  RequestWithContext,
} from '../common/types/auth.types.js';
import {
  InstagramCallbackQueryDto,
  InstagramConnectQueryDto,
  InstagramDiscoverQueryDto,
  InstagramInsightsQueryDto,
  InstagramMapAccountDto,
  InstagramUpdateAccountDto,
} from './dto/instagram.dto.js';
import { InstagramService, type InstagramActor } from './instagram.service.js';

@ApiTags('Instagram Integration')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard)
@Controller('instagram')
export class InstagramController {
  constructor(private readonly instagramService: InstagramService) {}

  private toActor(
    user: AuthenticatedUser,
    orgContext: OrganizationContext,
    req: RequestWithContext,
  ): InstagramActor {
    return {
      kind: 'USER',
      userId: user.id,
      orgContext,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get('status')
  getStatus(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.getStatus(this.toActor(user, org, req));
  }

  @Get('connect')
  getConnectUrl(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: InstagramConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.getAuthorizationUrl(this.toActor(user, org, req), query);
  }

  @Post('connections/:connectionId/refresh')
  refreshToken(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.refreshToken(this.toActor(user, org, req), connectionId);
  }

  @Delete('connections/:connectionId')
  disconnect(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.disconnect(this.toActor(user, org, req), connectionId);
  }

  @Get('discover')
  discoverAccounts(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: InstagramDiscoverQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.discoverAccounts(this.toActor(user, org, req), query);
  }

  @Post('accounts')
  mapAccount(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Body() dto: InstagramMapAccountDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.mapAccount(this.toActor(user, org, req), dto);
  }

  @Patch('accounts/:accountId')
  updateAccount(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() dto: InstagramUpdateAccountDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.updateAccountMapping(
      this.toActor(user, org, req),
      accountId,
      dto,
    );
  }

  @Delete('accounts/:accountId')
  removeAccount(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.removeAccountMapping(this.toActor(user, org, req), accountId);
  }

  @Get('insights')
  getInsights(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: InstagramInsightsQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.getInsights(this.toActor(user, org, req), query);
  }
}

@ApiTags('Platform Instagram Integration')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/instagram/:organizationId')
export class PlatformInstagramController {
  constructor(private readonly instagramService: InstagramService) {}

  private toActor(
    admin: AuthenticatedPlatformAdmin,
    organizationId: string,
    req: RequestWithContext,
  ): InstagramActor {
    return {
      kind: 'PLATFORM_ADMIN',
      adminId: admin.id,
      role: admin.role,
      organizationId,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get('status')
  getStatus(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.getStatus(this.toActor(admin, organizationId, req));
  }

  @Get('connect')
  getConnectUrl(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: InstagramConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.getAuthorizationUrl(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Post('connections/:connectionId/refresh')
  refreshToken(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.refreshToken(
      this.toActor(admin, organizationId, req),
      connectionId,
    );
  }

  @Delete('connections/:connectionId')
  disconnect(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.disconnect(
      this.toActor(admin, organizationId, req),
      connectionId,
    );
  }

  @Get('discover')
  discoverAccounts(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: InstagramDiscoverQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.discoverAccounts(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Post('accounts')
  mapAccount(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: InstagramMapAccountDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.mapAccount(this.toActor(admin, organizationId, req), dto);
  }

  @Patch('accounts/:accountId')
  updateAccount(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() dto: InstagramUpdateAccountDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.updateAccountMapping(
      this.toActor(admin, organizationId, req),
      accountId,
      dto,
    );
  }

  @Delete('accounts/:accountId')
  removeAccount(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.removeAccountMapping(
      this.toActor(admin, organizationId, req),
      accountId,
    );
  }

  @Get('insights')
  getInsights(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: InstagramInsightsQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.instagramService.getInsights(this.toActor(admin, organizationId, req), query);
  }
}

@ApiTags('Instagram OAuth Callback')
@Public()
@Controller('instagram')
export class InstagramOAuthCallbackController {
  constructor(private readonly instagramService: InstagramService) {}

  @Get('callback')
  async callback(@Query() query: InstagramCallbackQueryDto, @Res() res: Response) {
    const { redirectUrl } = await this.instagramService.handleOAuthCallback(query);
    return res.redirect(302, redirectUrl);
  }
}
