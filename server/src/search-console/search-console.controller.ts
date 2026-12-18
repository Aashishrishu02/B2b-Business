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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { CurrentPlatformAdmin } from '../common/decorators/current-platform-admin.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import type {
  AuthenticatedPlatformAdmin,
  AuthenticatedUser,
  OrganizationContext,
  RequestWithContext,
} from '../common/types/auth.types.js';
import {
  SearchConsoleConnectQueryDto,
  SearchConsoleDimensionQueryDto,
  SearchConsoleDiscoverQueryDto,
  SearchConsoleListPropertiesQueryDto,
  SearchConsoleMapPropertyDto,
  SearchConsoleOverviewQueryDto,
  SearchConsoleUpdatePropertyMappingDto,
} from './dto/search-console.dto.js';
import {
  SearchConsoleService,
  type SearchConsoleActor,
} from './search-console.service.js';

@ApiTags('Google Search Console')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard)
@Controller('search-console')
export class SearchConsoleController {
  constructor(private readonly searchConsoleService: SearchConsoleService) {}

  private toActor(
    user: AuthenticatedUser,
    orgContext: OrganizationContext,
    req: RequestWithContext,
  ): SearchConsoleActor {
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
    return this.searchConsoleService.getStatus(this.toActor(user, org, req));
  }

  @Get('connect')
  getConnectUrl(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: SearchConsoleConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.getAuthorizationUrl(
      this.toActor(user, org, req),
      query,
    );
  }

  @Get('connections/:connectionId/authorize')
  authorizeConnection(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Query() query: SearchConsoleConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.getAuthorizationUrl(
      this.toActor(user, org, req),
      { ...query, connectionId },
    );
  }

  @Get('discover')
  discoverSites(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: SearchConsoleDiscoverQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.discoverSites(
      this.toActor(user, org, req),
      query,
    );
  }

  @Get('properties')
  listProperties(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: SearchConsoleListPropertiesQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.listProperties(
      this.toActor(user, org, req),
      query,
    );
  }

  @Post('properties')
  mapProperty(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Body() dto: SearchConsoleMapPropertyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.mapProperty(
      this.toActor(user, org, req),
      dto,
    );
  }

  @Patch('properties/:propertyMappingId')
  updatePropertyMapping(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('propertyMappingId', ParseUUIDPipe) propertyMappingId: string,
    @Body() dto: SearchConsoleUpdatePropertyMappingDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.updatePropertyMapping(
      this.toActor(user, org, req),
      propertyMappingId,
      dto,
    );
  }

  @Delete('properties/:propertyMappingId')
  deletePropertyMapping(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('propertyMappingId', ParseUUIDPipe) propertyMappingId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.deletePropertyMapping(
      this.toActor(user, org, req),
      propertyMappingId,
    );
  }

  @Get('overview')
  getOverview(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: SearchConsoleOverviewQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.getOverview(
      this.toActor(user, org, req),
      query,
    );
  }

  @Get('breakdown')
  getBreakdown(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: SearchConsoleDimensionQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.getDimensionBreakdown(
      this.toActor(user, org, req),
      query,
    );
  }
}

@ApiTags('Platform Google Search Console')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/search-console/:organizationId')
export class PlatformSearchConsoleController {
  constructor(private readonly searchConsoleService: SearchConsoleService) {}

  private toActor(
    admin: AuthenticatedPlatformAdmin,
    organizationId: string,
    req: RequestWithContext,
  ): SearchConsoleActor {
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
    return this.searchConsoleService.getStatus(
      this.toActor(admin, organizationId, req),
    );
  }

  @Get('connect')
  getConnectUrl(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: SearchConsoleConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.getAuthorizationUrl(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Get('connections/:connectionId/authorize')
  authorizeConnection(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Query() query: SearchConsoleConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.getAuthorizationUrl(
      this.toActor(admin, organizationId, req),
      { ...query, connectionId },
    );
  }

  @Get('discover')
  discoverSites(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: SearchConsoleDiscoverQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.discoverSites(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Get('properties')
  listProperties(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: SearchConsoleListPropertiesQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.listProperties(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Post('properties')
  mapProperty(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: SearchConsoleMapPropertyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.mapProperty(
      this.toActor(admin, organizationId, req),
      dto,
    );
  }

  @Patch('properties/:propertyMappingId')
  updatePropertyMapping(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('propertyMappingId', ParseUUIDPipe) propertyMappingId: string,
    @Body() dto: SearchConsoleUpdatePropertyMappingDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.updatePropertyMapping(
      this.toActor(admin, organizationId, req),
      propertyMappingId,
      dto,
    );
  }

  @Delete('properties/:propertyMappingId')
  deletePropertyMapping(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('propertyMappingId', ParseUUIDPipe) propertyMappingId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.deletePropertyMapping(
      this.toActor(admin, organizationId, req),
      propertyMappingId,
    );
  }

  @Get('overview')
  getOverview(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: SearchConsoleOverviewQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.getOverview(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Get('breakdown')
  getBreakdown(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: SearchConsoleDimensionQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.searchConsoleService.getDimensionBreakdown(
      this.toActor(admin, organizationId, req),
      query,
    );
  }
}
