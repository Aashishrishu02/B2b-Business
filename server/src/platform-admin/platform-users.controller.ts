import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import { CurrentPlatformAdmin } from '../common/decorators/current-platform-admin.decorator.js';
import { PlatformRoles } from '../common/decorators/platform-roles.decorator.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import type {
  AuthenticatedPlatformAdmin,
  RequestWithContext,
} from '../common/types/auth.types.js';
import { PlatformRole } from '../generated/prisma/enums.js';
import { PlatformPermissionsGuard } from '../permissions/permissions.guard.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import {
  CreateManagedUserDto,
  type ManagedAccountKind,
  QueryManagedUsersDto,
  RevokeManagedAccessDto,
  UpdateManagedUserDto,
} from './dto/platform-users.dto.js';
import { PlatformUsersService } from './platform-users.service.js';

function parseAccountKind(raw: string): ManagedAccountKind {
  if (raw === 'BUSINESS_USER' || raw === 'PLATFORM_MANAGER') {
    return raw;
  }
  throw new BadRequestException(
    'Account kind must be BUSINESS_USER or PLATFORM_MANAGER',
  );
}

@ApiTags('Platform User & Permission Management')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard, PlatformPermissionsGuard)
@Controller('platform')
export class PlatformUsersController {
  constructor(
    private readonly platformUsersService: PlatformUsersService,
    private readonly permissionsService: PermissionsService,
  ) {}

  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.TEAM_VIEW)
  @Get('permissions/catalog')
  @ApiOperation({
    summary:
      'Get the 14-module permission matrix catalog and non-SUPER_ADMIN role presets',
  })
  getPermissionCatalog() {
    return this.permissionsService.getCatalogAndPresets();
  }

  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.TEAM_VIEW)
  @Get('users/organizations/:organizationId/locations')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary:
      'List authorized GBP locations for a business within User & Access Management',
  })
  async listAssignableLocations(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.platformUsersService.listAssignableBusinessLocations(
      admin.id,
      admin.role,
      organizationId,
    );
  }

  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.TEAM_VIEW)
  @Get('users')
  @ApiOperation({
    summary:
      'List managed business and platform users with search, filters, and pagination',
  })
  async listUsers(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Query() query: QueryManagedUsersDto,
  ) {
    return this.platformUsersService.listManagedUsers(
      admin.id,
      admin.role,
      query,
    );
  }

  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.TEAM_CREATE)
  @Post('users')
  @ApiOperation({
    summary:
      'Create a business or platform manager account with temporary password, assigned businesses, and custom permissions',
  })
  async createUser(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Body() dto: CreateManagedUserDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformUsersService.createManagedUser(
      admin.id,
      admin.role,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.SUPPORT,
  )
  @RequirePermissions(PERMISSION_KEYS.TEAM_VIEW)
  @Get('users/:kind/:userId')
  @ApiParam({ name: 'kind', enum: ['BUSINESS_USER', 'PLATFORM_MANAGER'] })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Inspect a managed user, assigned businesses, resolved permissions, change history, and activity',
  })
  async getUserDetails(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('kind') kind: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.platformUsersService.getManagedUserDetails(
      admin.id,
      admin.role,
      parseAccountKind(kind),
      userId,
    );
  }

  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS)
  @Patch('users/:kind/:userId')
  @ApiParam({ name: 'kind', enum: ['BUSINESS_USER', 'PLATFORM_MANAGER'] })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Update user details, assigned businesses, role preset, custom permissions, status, or reset temporary password',
  })
  async updateUser(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('kind') kind: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateManagedUserDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformUsersService.updateManagedUser(
      admin.id,
      admin.role,
      parseAccountKind(kind),
      userId,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_MANAGER,
    PlatformRole.PLATFORM_ADMIN,
  )
  @RequirePermissions(PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS)
  @Post('users/:kind/:userId/revoke-access')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'kind', enum: ['BUSINESS_USER', 'PLATFORM_MANAGER'] })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Revoke access for a single business workspace or revoke all access and active sessions',
  })
  async revokeAccess(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('kind') kind: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: RevokeManagedAccessDto,
    @Req() req: RequestWithContext,
  ) {
    return this.platformUsersService.revokeManagedAccess(
      admin.id,
      admin.role,
      parseAccountKind(kind),
      userId,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }
}
