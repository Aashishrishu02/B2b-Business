import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  forwardRef,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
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
import { SyncJobType } from '../generated/prisma/enums.js';
import { SyncTriggerDto } from '../google/dto/google.dto.js';
import { GbpSyncQueueService } from '../google/gbp-sync.processor.js';
import { GbpSyncService } from '../google/gbp-sync.service.js';
import { AgencyClientsService } from './agency-clients.service.js';
import {
  AcceptClientInvitationDto,
  AssignLocationDto,
  CreateAgencyClientDto,
  CreateClientInvitationDto,
  DisconnectClientDto,
  ListLocationAssignmentsQueryDto,
  UpdateAgencyClientDto,
  UpdateClientMembershipDto,
} from './dto/agency.dto.js';
import { LocationAssignmentsService } from './location-assignments.service.js';
import { TenantAccessPolicyService } from './tenant-access-policy.service.js';

@ApiTags('Agency Clients & Access Assignments')
@ApiBearerAuth()
@Controller('agency')
export class AgencyController {
  constructor(
    private readonly clientsService: AgencyClientsService,
    private readonly assignmentsService: LocationAssignmentsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    @Inject(forwardRef(() => GbpSyncService))
    private readonly gbpSyncService: GbpSyncService,
    @Inject(forwardRef(() => GbpSyncQueueService))
    private readonly syncQueueService: GbpSyncQueueService,
  ) {}

  @Get('invitations/pending')
  @ApiOperation({
    summary: 'List pending agency client invitations for the current user',
  })
  async listPendingInvitations(@CurrentUser() user: AuthenticatedUser) {
    return this.clientsService.listPendingUserInvitations(user.id);
  }

  @Post('invitations/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Accept a single-use agency client invitation token',
  })
  async acceptInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AcceptClientInvitationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.clientsService.acceptInvitation(user.id, dto.token, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_VIEW)
  @Get('clients')
  @ApiOperation({ summary: 'List agency clients visible to the current user' })
  async listClients(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.clientsService.listClients(org, user.id);
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_EDIT)
  @Post('clients')
  @ApiOperation({ summary: 'Create a new agency client record' })
  async createClient(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAgencyClientDto,
    @Req() req: RequestWithContext,
  ) {
    return this.clientsService.createClient(org, user.id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_VIEW)
  @Get('clients/:clientId')
  @ApiParam({ name: 'clientId', format: 'uuid' })
  @ApiOperation({ summary: 'Get details, memberships, and locations of a client' })
  async getClient(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
  ) {
    return this.clientsService.getClientDetails(org, user.id, clientId);
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_EDIT)
  @Patch('clients/:clientId')
  @ApiParam({ name: 'clientId', format: 'uuid' })
  @ApiOperation({ summary: 'Update an agency client record' })
  async updateClient(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() dto: UpdateAgencyClientDto,
    @Req() req: RequestWithContext,
  ) {
    return this.clientsService.updateClient(org, user.id, clientId, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.TEAM_CREATE)
  @Post('clients/:clientId/invitations')
  @ApiParam({ name: 'clientId', format: 'uuid' })
  @ApiOperation({ summary: 'Invite a client stakeholder to an agency client' })
  async createInvitation(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() dto: CreateClientInvitationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.clientsService.createInvitation(org, user.id, clientId, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.TEAM_VIEW)
  @Get('clients/:clientId/invitations')
  @ApiParam({ name: 'clientId', format: 'uuid' })
  @ApiOperation({ summary: 'List invitations sent for an agency client' })
  async listInvitations(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
  ) {
    return this.clientsService.listClientInvitations(org, clientId, user.id);
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Post('clients/:clientId/sync')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'clientId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Synchronize all active Google Business Profile connections and locations for a specific agency client',
  })
  async syncClient(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: SyncTriggerDto,
  ) {
    await this.clientsService.getClientDetails(org, user.id, clientId);
    const allowed = await this.accessPolicy.canSyncClient(
      org,
      user.id,
      clientId,
    );
    if (!allowed) {
      throw new ForbiddenException(
        'You do not have permission to synchronize Google accounts for this client',
      );
    }

    if (body.async) {
      return this.syncQueueService.enqueueSyncJob({
        organizationId: org.organizationId,
        jobType: SyncJobType.FULL_SYNC,
        triggeredByUserId: user.id,
        agencyClientId: clientId,
      });
    }

    return this.gbpSyncService.syncClientConnections(
      org.organizationId,
      clientId,
      { actorUserId: user.id },
    );
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS)
  @Delete('clients/:clientId/invitations/:invitationId')
  @ApiParam({ name: 'clientId', format: 'uuid' })
  @ApiParam({ name: 'invitationId', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke a pending client invitation' })
  async revokeInvitation(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.clientsService.revokeInvitation(
      org,
      user.id,
      clientId,
      invitationId,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS)
  @Patch('clients/:clientId/memberships/:clientMembershipId')
  @ApiParam({ name: 'clientId', format: 'uuid' })
  @ApiParam({ name: 'clientMembershipId', format: 'uuid' })
  @ApiOperation({ summary: 'Update client-specific access permissions' })
  async updateClientMembership(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('clientMembershipId', ParseUUIDPipe) clientMembershipId: string,
    @Body() dto: UpdateClientMembershipDto,
    @Req() req: RequestWithContext,
  ) {
    return this.clientsService.updateClientMembership(
      org,
      user.id,
      clientId,
      clientMembershipId,
      dto,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS)
  @Delete('clients/:clientId/memberships/:clientMembershipId')
  @ApiParam({ name: 'clientId', format: 'uuid' })
  @ApiParam({ name: 'clientMembershipId', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke a client membership' })
  async revokeClientMembership(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('clientMembershipId', ParseUUIDPipe) clientMembershipId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.clientsService.revokeClientMembership(
      org,
      user.id,
      clientId,
      clientMembershipId,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard)
  @Post('clients/:clientId/disconnect')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'clientId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Disconnect client, revoke Google OAuth tokens, track 7-business-day SLA, and purge cached GBP content',
  })
  async disconnectClient(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() dto: DisconnectClientDto,
    @Req() req: RequestWithContext,
  ) {
    return this.clientsService.disconnectClient(org, user.id, clientId, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.BUSINESSES_VIEW)
  @Get('location-assignments')
  @ApiOperation({
    summary: 'List location assignments for team members and clients',
  })
  async listAssignments(
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: ListLocationAssignmentsQueryDto,
  ) {
    return this.assignmentsService.listAssignments(org, query);
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_EDIT)
  @Post('location-assignments')
  @ApiOperation({
    summary:
      'Assign a location to an organization member or agency client with granular permissions',
  })
  async assignLocation(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AssignLocationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.assignmentsService.assignLocation(org, user.id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.LOCATIONS_EDIT)
  @Delete('location-assignments/:assignmentId')
  @ApiParam({ name: 'assignmentId', format: 'uuid' })
  @ApiOperation({ summary: 'Deactivate a location assignment' })
  async unassignLocation(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.assignmentsService.unassignLocation(org, user.id, assignmentId, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
