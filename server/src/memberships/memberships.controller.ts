import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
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
import { OrgRoles } from '../common/decorators/org-roles.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { OrganizationRolesGuard } from '../common/guards/organization-roles.guard.js';
import type {
  AuthenticatedUser,
  OrganizationContext,
  RequestWithContext,
} from '../common/types/auth.types.js';
import { OrganizationRole } from '../generated/prisma/enums.js';
import { InviteMemberDto } from './dto/invite-member.dto.js';
import { UpdateMembershipDto } from './dto/update-membership.dto.js';
import { MembershipsService } from './memberships.service.js';

@ApiTags('Organization Memberships')
@ApiBearerAuth()
@Controller('organizations/:organizationId/memberships')
@UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
export class MembershipsController {
  constructor(private readonly membershipsService: MembershipsService) {}

  @Get()
  @OrgRoles(
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
  )
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'List members of the organization' })
  async list(@CurrentOrganization() org: OrganizationContext) {
    return this.membershipsService.listOrganizationMembers(org.organizationId);
  }

  @Post()
  @OrgRoles(OrganizationRole.OWNER, OrganizationRole.ADMIN)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'Invite or add a user to the organization' })
  async inviteOrAdd(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: InviteMemberDto,
    @Req() req: RequestWithContext,
  ) {
    return this.membershipsService.inviteOrAddMember(org, user.id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Patch(':membershipId')
  @OrgRoles(OrganizationRole.OWNER, OrganizationRole.ADMIN)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiOperation({ summary: 'Update a member role or status' })
  async update(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @Body() dto: UpdateMembershipDto,
    @Req() req: RequestWithContext,
  ) {
    return this.membershipsService.updateMember(
      org,
      user.id,
      membershipId,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @Delete(':membershipId')
  @OrgRoles(OrganizationRole.OWNER, OrganizationRole.ADMIN)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke an organization membership' })
  async remove(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.membershipsService.removeMember(org, user.id, membershipId, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}

@ApiTags('User Invitations')
@ApiBearerAuth()
@Controller('memberships')
export class UserMembershipsController {
  constructor(private readonly membershipsService: MembershipsService) {}

  @Get('invitations')
  @ApiOperation({ summary: 'List pending organization invitations for user' })
  async listInvitations(@CurrentUser() user: AuthenticatedUser) {
    return this.membershipsService.listUserInvitations(user.id);
  }

  @Post(':membershipId/accept')
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiOperation({ summary: 'Accept a pending organization invitation' })
  async acceptInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.membershipsService.acceptInvitation(user.id, membershipId, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
