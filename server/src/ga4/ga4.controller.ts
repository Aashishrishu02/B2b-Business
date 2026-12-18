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
  Ga4ConnectQueryDto,
  Ga4DiscoverPropertiesQueryDto,
  Ga4ListPropertiesQueryDto,
  Ga4MapPropertyDto,
  Ga4RealtimeQueryDto,
  Ga4ReportQueryDto,
  Ga4UpdatePropertyMappingDto,
} from './dto/ga4.dto.js';
import { Ga4Service, type Ga4Actor } from './ga4.service.js';

@ApiTags('Google Analytics GA4')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard)
@Controller('ga4')
export class Ga4Controller {
  constructor(private readonly ga4Service: Ga4Service) {}

  private toActor(
    user: AuthenticatedUser,
    orgContext: OrganizationContext,
    req: RequestWithContext,
  ): Ga4Actor {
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
    return this.ga4Service.getStatus(this.toActor(user, org, req));
  }

  @Get('connect')
  getConnectUrl(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: Ga4ConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.getAuthorizationUrl(this.toActor(user, org, req), query);
  }

  @Get('connections/:connectionId/authorize')
  authorizeConnection(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Query() query: Ga4ConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.getAuthorizationUrl(this.toActor(user, org, req), {
      ...query,
      connectionId,
    });
  }

  @Get('discover')
  discoverProperties(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: Ga4DiscoverPropertiesQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.discoverProperties(
      this.toActor(user, org, req),
      query,
    );
  }

  @Get('properties')
  listProperties(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: Ga4ListPropertiesQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.listProperties(this.toActor(user, org, req), query);
  }

  @Post('properties')
  mapProperty(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Body() dto: Ga4MapPropertyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.mapProperty(this.toActor(user, org, req), dto);
  }

  @Patch('properties/:propertyMappingId')
  updatePropertyMapping(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('propertyMappingId', ParseUUIDPipe) propertyMappingId: string,
    @Body() dto: Ga4UpdatePropertyMappingDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.updatePropertyMapping(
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
    return this.ga4Service.deletePropertyMapping(
      this.toActor(user, org, req),
      propertyMappingId,
    );
  }

  @Get('report')
  getReport(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: Ga4ReportQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.getHistoricalReport(
      this.toActor(user, org, req),
      query,
    );
  }

  @Get('realtime')
  getRealtime(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: Ga4RealtimeQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.getRealtimeReport(
      this.toActor(user, org, req),
      query,
    );
  }
}

@ApiTags('Platform Google Analytics GA4')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/ga4/:organizationId')
export class PlatformGa4Controller {
  constructor(private readonly ga4Service: Ga4Service) {}

  private toActor(
    admin: AuthenticatedPlatformAdmin,
    organizationId: string,
    req: RequestWithContext,
  ): Ga4Actor {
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
    return this.ga4Service.getStatus(this.toActor(admin, organizationId, req));
  }

  @Get('connect')
  getConnectUrl(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Ga4ConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.getAuthorizationUrl(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Get('connections/:connectionId/authorize')
  authorizeConnection(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Query() query: Ga4ConnectQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.getAuthorizationUrl(
      this.toActor(admin, organizationId, req),
      { ...query, connectionId },
    );
  }

  @Get('discover')
  discoverProperties(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Ga4DiscoverPropertiesQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.discoverProperties(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Get('properties')
  listProperties(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Ga4ListPropertiesQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.listProperties(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Post('properties')
  mapProperty(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: Ga4MapPropertyDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.mapProperty(
      this.toActor(admin, organizationId, req),
      dto,
    );
  }

  @Patch('properties/:propertyMappingId')
  updatePropertyMapping(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('propertyMappingId', ParseUUIDPipe) propertyMappingId: string,
    @Body() dto: Ga4UpdatePropertyMappingDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.updatePropertyMapping(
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
    return this.ga4Service.deletePropertyMapping(
      this.toActor(admin, organizationId, req),
      propertyMappingId,
    );
  }

  @Get('report')
  getReport(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Ga4ReportQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.getHistoricalReport(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Get('realtime')
  getRealtime(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Ga4RealtimeQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.ga4Service.getRealtimeReport(
      this.toActor(admin, organizationId, req),
      query,
    );
  }
}
