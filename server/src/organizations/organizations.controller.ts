import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { TenantPermissionsGuard } from '../permissions/permissions.guard.js';
import type {
  AuthenticatedUser,
  OrganizationContext,
  RequestWithContext,
} from '../common/types/auth.types.js';
import { CreateOrganizationDto } from './dto/create-organization.dto.js';
import { UpdateOrganizationDto } from './dto/update-organization.dto.js';
import { OrganizationsService } from './organizations.service.js';

@ApiTags('Organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a new organization workspace (authenticated user becomes OWNER)',
  })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrganizationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.organizationsService.createOrganization(user.id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Get()
  @ApiOperation({
    summary: 'List all active organizations the authenticated user belongs to',
  })
  async listMine(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.listUserOrganizations(user.id);
  }

  @Get(':organizationId')
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_VIEW)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Get organization details (requires active membership)',
  })
  async getOne(@CurrentOrganization() org: OrganizationContext) {
    return this.organizationsService.getOrganizationDetails(org.organizationId);
  }

  @Patch(':organizationId')
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_EDIT)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Update organization details (OWNER or ADMIN only)',
  })
  async update(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOrganizationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.organizationsService.updateOrganization(
      org.organizationId,
      user.id,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }
}
