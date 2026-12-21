import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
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
} from '../common/types/auth.types.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export class CreateLocationGroupDto {
  @ApiProperty({ maxLength: 80 })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiPropertyOptional({ example: '#6366f1' })
  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color must be a 6-digit hex code' })
  color?: string;
}

export class UpdateLocationGroupDto {
  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiPropertyOptional({ example: '#6366f1' })
  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color must be a 6-digit hex code' })
  color?: string;
}

export class SetLocationGroupMembersDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  locationIds!: string[];
}

async function listGroupsForOrg(prisma: PrismaService, organizationId: string) {
  const groups = await prisma.locationGroup.findMany({
    where: { organizationId },
    include: {
      members: {
        select: {
          locationId: true,
          location: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: { name: 'asc' },
  });
  return groups.map((g) => ({
    id: g.id,
    organizationId: g.organizationId,
    name: g.name,
    description: g.description,
    color: g.color,
    locationCount: g.members.length,
    locationIds: g.members.map((m) => m.locationId),
    locations: g.members.map((m) => m.location),
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
  }));
}

async function createGroupForOrg(
  prisma: PrismaService,
  organizationId: string,
  dto: CreateLocationGroupDto,
) {
  const name = dto.name.trim();
  if (!name) throw new BadRequestException('Group name is required');
  const existing = await prisma.locationGroup.findUnique({
    where: { organizationId_name: { organizationId, name } },
    select: { id: true },
  });
  if (existing) {
    throw new ConflictException(`A location group named "${name}" already exists`);
  }
  return prisma.locationGroup.create({
    data: {
      organizationId,
      name,
      description: dto.description?.trim() || null,
      color: dto.color || null,
    },
  });
}

async function updateGroupForOrg(
  prisma: PrismaService,
  organizationId: string,
  groupId: string,
  dto: UpdateLocationGroupDto,
) {
  const group = await prisma.locationGroup.findFirst({
    where: { id: groupId, organizationId },
    select: { id: true, name: true },
  });
  if (!group) throw new NotFoundException('Location group not found');
  const nextName = dto.name !== undefined ? dto.name.trim() : group.name;
  if (!nextName) throw new BadRequestException('Group name cannot be empty');
  if (nextName !== group.name) {
    const dup = await prisma.locationGroup.findUnique({
      where: { organizationId_name: { organizationId, name: nextName } },
      select: { id: true },
    });
    if (dup) throw new ConflictException(`A location group named "${nextName}" already exists`);
  }
  return prisma.locationGroup.update({
    where: { id: groupId },
    data: {
      ...(dto.name !== undefined ? { name: nextName } : {}),
      ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
      ...(dto.color !== undefined ? { color: dto.color || null } : {}),
    },
  });
}

async function deleteGroupForOrg(
  prisma: PrismaService,
  organizationId: string,
  groupId: string,
) {
  const group = await prisma.locationGroup.findFirst({
    where: { id: groupId, organizationId },
    select: { id: true },
  });
  if (!group) throw new NotFoundException('Location group not found');
  await prisma.locationGroup.delete({ where: { id: groupId } });
  return { deleted: true, id: groupId };
}

async function setGroupMembersForOrg(
  prisma: PrismaService,
  organizationId: string,
  groupId: string,
  locationIds: string[],
  allowedLocationIds: string[] | null,
) {
  const group = await prisma.locationGroup.findFirst({
    where: { id: groupId, organizationId },
    select: { id: true },
  });
  if (!group) throw new NotFoundException('Location group not found');

  if (allowedLocationIds !== null) {
    const unauthorized = locationIds.filter((id) => !allowedLocationIds.includes(id));
    if (unauthorized.length > 0) {
      throw new ForbiddenException('One or more locations are not assigned to this user');
    }
  }

  if (locationIds.length > 0) {
    const validLocations = await prisma.location.findMany({
      where: { organizationId, id: { in: locationIds } },
      select: { id: true },
    });
    if (validLocations.length !== locationIds.length) {
      throw new BadRequestException('One or more locations do not belong to this business');
    }
  }

  await prisma.$transaction([
    prisma.locationGroupAssignment.deleteMany({ where: { groupId } }),
    ...(locationIds.length > 0
      ? [
          prisma.locationGroupAssignment.createMany({
            data: locationIds.map((locationId) => ({ groupId, locationId })),
            skipDuplicates: true,
          }),
        ]
      : []),
  ]);

  return { groupId, locationIds, locationCount: locationIds.length };
}

@ApiTags('Location Groups')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard)
@Controller('location-groups')
export class LocationGroupsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
  ) {
    await this.permissions.assertTenantPermissions(user.id, org.organizationId, org.role, [
      PERMISSION_KEYS.LOCATIONS_VIEW,
    ]);
    return listGroupsForOrg(this.prisma, org.organizationId);
  }

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Body() dto: CreateLocationGroupDto,
  ) {
    await this.permissions.assertTenantPermissions(user.id, org.organizationId, org.role, [
      PERMISSION_KEYS.LOCATIONS_EDIT,
    ]);
    return createGroupForOrg(this.prisma, org.organizationId, dto);
  }

  @Patch(':groupId')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: UpdateLocationGroupDto,
  ) {
    await this.permissions.assertTenantPermissions(user.id, org.organizationId, org.role, [
      PERMISSION_KEYS.LOCATIONS_EDIT,
    ]);
    return updateGroupForOrg(this.prisma, org.organizationId, groupId, dto);
  }

  @Delete(':groupId')
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ) {
    await this.permissions.assertTenantPermissions(user.id, org.organizationId, org.role, [
      PERMISSION_KEYS.LOCATIONS_EDIT,
    ]);
    return deleteGroupForOrg(this.prisma, org.organizationId, groupId);
  }

  @Put(':groupId/locations')
  async setMembers(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: SetLocationGroupMembersDto,
  ) {
    await this.permissions.assertTenantPermissions(user.id, org.organizationId, org.role, [
      PERMISSION_KEYS.LOCATIONS_EDIT,
    ]);
    const scope = await this.accessPolicy.resolveLocationAccessScope(org, user.id);
    return setGroupMembersForOrg(
      this.prisma,
      org.organizationId,
      groupId,
      dto.locationIds,
      scope.unrestricted ? null : scope.allowedLocationIds ?? [],
    );
  }
}

@ApiTags('Platform Location Groups')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/organizations/:organizationId/location-groups')
export class PlatformLocationGroupsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  @Get()
  async list(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    await this.permissions.assertPlatformAccess(
      admin.id,
      admin.role,
      [PERMISSION_KEYS.LOCATIONS_VIEW],
      organizationId,
    );
    return listGroupsForOrg(this.prisma, organizationId);
  }

  @Post()
  async create(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: CreateLocationGroupDto,
  ) {
    await this.permissions.assertPlatformAccess(
      admin.id,
      admin.role,
      [PERMISSION_KEYS.LOCATIONS_EDIT],
      organizationId,
    );
    return createGroupForOrg(this.prisma, organizationId, dto);
  }

  @Patch(':groupId')
  async update(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: UpdateLocationGroupDto,
  ) {
    await this.permissions.assertPlatformAccess(
      admin.id,
      admin.role,
      [PERMISSION_KEYS.LOCATIONS_EDIT],
      organizationId,
    );
    return updateGroupForOrg(this.prisma, organizationId, groupId, dto);
  }

  @Delete(':groupId')
  async remove(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ) {
    await this.permissions.assertPlatformAccess(
      admin.id,
      admin.role,
      [PERMISSION_KEYS.LOCATIONS_EDIT],
      organizationId,
    );
    return deleteGroupForOrg(this.prisma, organizationId, groupId);
  }

  @Put(':groupId/locations')
  async setMembers(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: SetLocationGroupMembersDto,
  ) {
    await this.permissions.assertPlatformAccess(
      admin.id,
      admin.role,
      [PERMISSION_KEYS.LOCATIONS_EDIT],
      organizationId,
    );
    return setGroupMembersForOrg(
      this.prisma,
      organizationId,
      groupId,
      dto.locationIds,
      null,
    );
  }
}
