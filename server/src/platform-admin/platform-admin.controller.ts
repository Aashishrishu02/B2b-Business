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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { QueryAuditLogsDto } from '../audit/dto/query-audit-logs.dto.js';
import { CurrentPlatformAdmin } from '../common/decorators/current-platform-admin.decorator.js';
import { PlatformRoles } from '../common/decorators/platform-roles.decorator.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import { PlatformRolesGuard } from '../common/guards/platform-roles.guard.js';
import type {
  AuthenticatedPlatformAdmin,
  RequestWithContext,
} from '../common/types/auth.types.js';
import { PlatformRole } from '../generated/prisma/enums.js';
import {
  AssignSubscriptionDto,
  CreatePlanDto,
} from '../subscriptions/dto/subscriptions.dto.js';
import {
  PlatformLoginDto,
  PlatformRefreshDto,
  QueryPlatformOrganizationsDto,
  UpdateOrganizationStatusDto,
  UpsertPlatformConfigDto,
} from './dto/platform-admin.dto.js';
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
  @UseGuards(PlatformAdminAuthGuard)
  @Get('me')
  @ApiOperation({ summary: 'Get authenticated Platform Admin profile' })
  async getMe(@CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin) {
    return this.platformAdminService.getAdminProfile(admin.id);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @Get('organizations')
  @ApiOperation({ summary: 'List all SaaS customer organizations' })
  async listOrganizations(@Query() query: QueryPlatformOrganizationsDto) {
    return this.platformAdminService.listOrganizations(query);
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard)
  @PlatformRoles(PlatformRole.SUPER_ADMIN, PlatformRole.PLATFORM_ADMIN)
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
  @UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @Get('plans')
  @ApiOperation({ summary: 'List all subscription plans (including inactive)' })
  async listPlans() {
    return this.platformAdminService.listAllPlans();
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard)
  @PlatformRoles(PlatformRole.SUPER_ADMIN, PlatformRole.PLATFORM_ADMIN)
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
  @UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard)
  @PlatformRoles(PlatformRole.SUPER_ADMIN, PlatformRole.PLATFORM_ADMIN)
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
  @UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard)
  @PlatformRoles(PlatformRole.SUPER_ADMIN, PlatformRole.PLATFORM_ADMIN)
  @Get('configs')
  @ApiOperation({ summary: 'List non-secret platform configuration entries' })
  async listConfigs() {
    return this.platformAdminService.listConfigs();
  }

  @ApiBearerAuth()
  @UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard)
  @PlatformRoles(PlatformRole.SUPER_ADMIN)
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
  @UseGuards(PlatformAdminAuthGuard, PlatformRolesGuard)
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @Get('audit-logs')
  @ApiOperation({ summary: 'List platform-wide audit logs' })
  async listAuditLogs(@Query() query: QueryAuditLogsDto) {
    return this.platformAdminService.listAuditLogs(query);
  }
}
