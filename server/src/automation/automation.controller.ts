import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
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
  ApiQuery,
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
import { AutomationOverviewService } from './automation-overview.service.js';
import {
  AutomationSettingsService,
  type AutomationActor,
} from './automation-settings.service.js';
import {
  QueryAutomationOverviewDto,
  QueryAutomationTimelineDto,
} from './dto/automation-overview.dto.js';
import {
  AutomationConsentDto,
  EmergencyStopDto,
  UpdateLocationAutomationDto,
  UpdateOrganizationAutomationDto,
} from './dto/automation.dto.js';
import { EmergencyStopService } from './emergency-stop.service.js';

function getRequestMeta(req: RequestWithContext) {
  return {
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

function toPlatformActor(
  admin: AuthenticatedPlatformAdmin,
  req: RequestWithContext,
): AutomationActor {
  return {
    kind: 'PLATFORM_ADMIN',
    adminId: admin.id,
    role: admin.role,
    ...getRequestMeta(req),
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
    ...getRequestMeta(req),
  };
}

@ApiTags('Platform Review Automation')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard, PlatformPermissionsGuard)
@Controller('platform/automation')
export class PlatformAutomationController {
  constructor(
    private readonly settingsService: AutomationSettingsService,
    private readonly emergencyStopService: EmergencyStopService,
    private readonly overviewService: AutomationOverviewService,
  ) {}

  @Get('overview')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW)
  @ApiOperation({ summary: 'Get scoped automation overview, monitoring, analytics, and system health' })
  getOverview(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query() query: QueryAutomationOverviewDto,
    @Req() req: RequestWithContext,
  ) {
    return this.overviewService.getOverview(toPlatformActor(admin, req), query);
  }

  @Get('timeline')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW_LOGS)
  @ApiOperation({ summary: 'Get scoped automation & review audit timeline' })
  getTimeline(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query() query: QueryAutomationTimelineDto,
    @Req() req: RequestWithContext,
  ) {
    return this.overviewService.getTimeline(toPlatformActor(admin, req), query);
  }

  @Get('emergency-stop')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW)
  @ApiOperation({ summary: 'Get global AI review automation emergency stop state' })
  getEmergencyStop() {
    return this.emergencyStopService.getStatus();
  }

  @Post('emergency-stop')
  @HttpCode(HttpStatus.OK)
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_EMERGENCY_STOP)
  @ApiOperation({
    summary: 'Activate or deactivate global AI review automation emergency stop (SUPER_ADMIN only)',
  })
  setEmergencyStop(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: EmergencyStopDto,
    @Req() req: RequestWithContext,
  ) {
    return this.emergencyStopService.setEmergencyStop(
      admin.id,
      admin.role,
      dto.active,
      dto.reason,
      getRequestMeta(req),
    );
  }

  @Get('organizations/:organizationId')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'Get business-level automation defaults' })
  getOrganizationSettings(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.getOrganizationSettings(
      toPlatformActor(admin, req),
      organizationId,
    );
  }

  @Patch('organizations/:organizationId')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_MANAGE)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'Update business-level automation defaults' })
  updateOrganizationSettings(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: UpdateOrganizationAutomationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.updateOrganizationSettings(
      toPlatformActor(admin, req),
      organizationId,
      dto,
    );
  }

  @Post('organizations/:organizationId/consent/grant')
  @HttpCode(HttpStatus.OK)
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Grant explicit business-level auto-publishing consent (SUPER_ADMIN only)',
  })
  grantOrganizationConsent(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: AutomationConsentDto,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.setOrganizationConsent(
      toPlatformActor(admin, req),
      organizationId,
      true,
      dto,
    );
  }

  @Post('organizations/:organizationId/consent/revoke')
  @HttpCode(HttpStatus.OK)
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Revoke business-level auto-publishing consent (SUPER_ADMIN only)',
  })
  revokeOrganizationConsent(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: AutomationConsentDto,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.setOrganizationConsent(
      toPlatformActor(admin, req),
      organizationId,
      false,
      dto,
    );
  }

  @Get('organizations/:organizationId/locations/:locationId')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({ summary: 'Get location automation settings and effective policy' })
  getLocationSettings(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.getLocationSettings(
      toPlatformActor(admin, req),
      organizationId,
      locationId,
    );
  }

  @Patch('organizations/:organizationId/locations/:locationId')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_MANAGE)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({ summary: 'Update location automation settings or inheritance' })
  updateLocationSettings(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: UpdateLocationAutomationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.updateLocationSettings(
      toPlatformActor(admin, req),
      organizationId,
      locationId,
      dto,
    );
  }

  @Post('organizations/:organizationId/locations/:locationId/consent/grant')
  @HttpCode(HttpStatus.OK)
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Grant explicit location-level auto-publishing consent (SUPER_ADMIN only)',
  })
  grantLocationConsent(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: AutomationConsentDto,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.setLocationConsent(
      toPlatformActor(admin, req),
      organizationId,
      locationId,
      true,
      dto,
    );
  }

  @Post('organizations/:organizationId/locations/:locationId/consent/revoke')
  @HttpCode(HttpStatus.OK)
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Revoke location-level auto-publishing consent (SUPER_ADMIN only)',
  })
  revokeLocationConsent(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: AutomationConsentDto,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.setLocationConsent(
      toPlatformActor(admin, req),
      organizationId,
      locationId,
      false,
      dto,
    );
  }

  @Get('organizations/:organizationId/history')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW_LOGS)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOperation({ summary: 'Retrieve automation policy and consent change history' })
  getPolicyHistory(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query('locationId') locationId?: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @Req() req?: RequestWithContext,
  ) {
    return this.settingsService.getPolicyHistory(
      toPlatformActor(admin, req!),
      organizationId,
      locationId,
      limit ?? 30,
    );
  }
}

@ApiTags('Workspace Review Automation')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
@Controller('automation')
export class TenantAutomationController {
  constructor(
    private readonly settingsService: AutomationSettingsService,
    private readonly emergencyStopService: EmergencyStopService,
    private readonly overviewService: AutomationOverviewService,
  ) {}

  @Get('overview')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW)
  @ApiOperation({ summary: 'Get workspace automation overview, monitoring, analytics, and system health' })
  getOverview(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: QueryAutomationOverviewDto,
    @Req() req: RequestWithContext,
  ) {
    return this.overviewService.getOverview(toUserActor(user, org, req), query);
  }

  @Get('timeline')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW_LOGS)
  @ApiOperation({ summary: 'Get workspace automation & review audit timeline' })
  getTimeline(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: QueryAutomationTimelineDto,
    @Req() req: RequestWithContext,
  ) {
    return this.overviewService.getTimeline(toUserActor(user, org, req), query);
  }

  @Get('emergency-stop')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW)
  @ApiOperation({ summary: 'View global automation emergency stop state' })
  getEmergencyStop() {
    return this.emergencyStopService.getStatus();
  }

  @Get('organization')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW)
  @ApiOperation({ summary: 'Get active organization automation defaults' })
  getOrganizationSettings(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.getOrganizationSettings(
      toUserActor(user, org, req),
      org.organizationId,
    );
  }

  @Patch('organization')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_MANAGE)
  @ApiOperation({ summary: 'Update active organization automation defaults' })
  updateOrganizationSettings(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Body() dto: UpdateOrganizationAutomationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.updateOrganizationSettings(
      toUserActor(user, org, req),
      org.organizationId,
      dto,
    );
  }

  @Get('locations/:locationId')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW)
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({ summary: 'Get location automation settings and effective policy' })
  getLocationSettings(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.getLocationSettings(
      toUserActor(user, org, req),
      org.organizationId,
      locationId,
    );
  }

  @Patch('locations/:locationId')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_MANAGE)
  @ApiParam({ name: 'locationId', format: 'uuid' })
  @ApiOperation({ summary: 'Update location automation settings within assigned scope' })
  updateLocationSettings(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: UpdateLocationAutomationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.settingsService.updateLocationSettings(
      toUserActor(user, org, req),
      org.organizationId,
      locationId,
      dto,
    );
  }

  @Get('history')
  @RequirePermissions(PERMISSION_KEYS.AUTOMATION_VIEW_LOGS)
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOperation({ summary: 'Retrieve automation policy history for active business' })
  getPolicyHistory(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query('locationId') locationId?: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @Req() req?: RequestWithContext,
  ) {
    return this.settingsService.getPolicyHistory(
      toUserActor(user, org, req!),
      org.organizationId,
      locationId,
      limit ?? 30,
    );
  }
}
