import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  generateOpaqueToken,
  hashToken,
} from '../common/utils/crypto.util.js';
import { slugify } from '../common/utils/slug.util.js';
import {
  AgencyClientStatus,
  AuditActorType,
  ClientAccessRole,
  ClientInvitationStatus,
  GoogleConnectionStatus,
  MembershipStatus,
  OffboardingStatus,
  OrganizationRole,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import {
  addBusinessDays,
  CLIENT_DISASSOCIATION_SLA_BUSINESS_DAYS,
  GbpRetentionService,
} from '../google/gbp-retention.service.js';
import { GoogleOAuthService } from '../google/google-oauth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsageService } from '../usage/usage.service.js';
import type {
  CreateAgencyClientDto,
  CreateClientInvitationDto,
  DisconnectClientDto,
  UpdateAgencyClientDto,
  UpdateClientMembershipDto,
} from './dto/agency.dto.js';
import { TenantAccessPolicyService } from './tenant-access-policy.service.js';

function defaultPermissionsForClientRole(role: ClientAccessRole) {
  switch (role) {
    case ClientAccessRole.CLIENT_OWNER:
      return {
        canViewAnalytics: true,
        canViewReviews: true,
        canDraftReplies: true,
        canPublishReplies: true,
        canManageConnections: true,
        canTriggerSync: true,
      };
    case ClientAccessRole.CLIENT_MANAGER:
      return {
        canViewAnalytics: true,
        canViewReviews: true,
        canDraftReplies: true,
        canPublishReplies: true,
        canManageConnections: false,
        canTriggerSync: true,
      };
    case ClientAccessRole.CLIENT_VIEWER:
    default:
      return {
        canViewAnalytics: true,
        canViewReviews: true,
        canDraftReplies: false,
        canPublishReplies: false,
        canManageConnections: false,
        canTriggerSync: false,
      };
  }
}

@Injectable()
export class AgencyClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly accessPolicy: TenantAccessPolicyService,
    @Inject(forwardRef(() => GoogleOAuthService))
    private readonly googleOAuthService: GoogleOAuthService,
    @Inject(forwardRef(() => GbpRetentionService))
    private readonly retentionService: GbpRetentionService,
    @Optional() private readonly usageService?: UsageService,
  ) {}

  async listClients(org: OrganizationContext, userId: string) {
    const scope = await this.accessPolicy.resolveLocationAccessScope(
      org,
      userId,
    );

    const whereClause =
      scope.unrestricted || scope.allowedClientIds === null
        ? { organizationId: org.organizationId }
        : {
            organizationId: org.organizationId,
            id: { in: scope.allowedClientIds },
          };

    return this.prisma.agencyClient.findMany({
      where: whereClause,
      include: {
        _count: {
          select: {
            googleConnections: true,
            googleAccounts: true,
            locations: true,
            memberships: true,
            invitations: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createClient(
    org: OrganizationContext,
    actorUserId: string,
    dto: CreateAgencyClientDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    if (this.usageService) {
      await this.usageService.checkQuota(
        org.organizationId,
        UsageMetricType.AGENCY_CLIENTS,
        1,
      );
    }

    const baseSlug = dto.slug ? dto.slug.trim().toLowerCase() : slugify(dto.name);
    if (!baseSlug) {
      throw new BadRequestException(
        'Could not derive a valid slug from client name',
      );
    }

    let finalSlug = baseSlug;
    const existing = await this.prisma.agencyClient.findUnique({
      where: {
        organizationId_slug: {
          organizationId: org.organizationId,
          slug: finalSlug,
        },
      },
      select: { id: true },
    });

    if (existing) {
      if (dto.slug) {
        throw new ConflictException(
          `Client slug "${finalSlug}" is already in use in this workspace`,
        );
      }
      finalSlug = `${baseSlug.slice(0, 52)}-${Math.random().toString(36).slice(2, 7)}`;
    }

    const client = await this.prisma.agencyClient.create({
      data: {
        organizationId: org.organizationId,
        name: dto.name.trim(),
        slug: finalSlug,
        contactName: dto.contactName?.trim() || null,
        contactEmail: dto.contactEmail?.trim().toLowerCase() || null,
        externalRef: dto.externalRef?.trim() || null,
        notes: dto.notes?.trim() || null,
        status: AgencyClientStatus.ACTIVE,
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'AGENCY_CLIENT_CREATED',
      resourceType: 'AgencyClient',
      resourceId: client.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: { name: client.name, slug: client.slug },
    });

    return client;
  }

  async getClientDetails(
    org: OrganizationContext,
    userId: string,
    clientId: string,
  ) {
    const scope = await this.accessPolicy.resolveLocationAccessScope(
      org,
      userId,
    );

    if (
      !scope.unrestricted &&
      scope.allowedClientIds !== null &&
      !scope.allowedClientIds.includes(clientId)
    ) {
      throw new ForbiddenException(
        'You do not have access to this agency client record',
      );
    }

    const client = await this.prisma.agencyClient.findFirst({
      where: { id: clientId, organizationId: org.organizationId },
      include: {
        googleConnections: {
          select: {
            id: true,
            googleEmail: true,
            authModel: true,
            status: true,
            lastError: true,
            connectedAt: true,
            lastRefreshedAt: true,
            disconnectedAt: true,
            offboardingStatus: true,
            _count: {
              select: { googleAccounts: true },
            },
          },
          orderBy: { connectedAt: 'desc' },
        },
        googleAccounts: {
          select: {
            id: true,
            googleConnectionId: true,
            accountName: true,
            accountResourceName: true,
            googleEmail: true,
            status: true,
            lastSyncedAt: true,
            lastSyncError: true,
            _count: {
              select: { locations: true },
            },
          },
        },
        locations: {
          select: {
            id: true,
            name: true,
            address: true,
            primaryCategory: true,
            isActive: true,
            averageRating: true,
            totalReviewCount: true,
            retentionExpiresAt: true,
          },
        },
        memberships: {
          include: {
            user: {
              select: { id: true, name: true, email: true, status: true },
            },
          },
        },
        invitations: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            email: true,
            clientRole: true,
            status: true,
            expiresAt: true,
            acceptedAt: true,
            revokedAt: true,
            createdAt: true,
          },
        },
      },
    });

    if (!client) {
      throw new NotFoundException('Agency client not found');
    }

    const latestSyncByConnectionId = new Map<string, Date>();
    for (const acct of client.googleAccounts ?? []) {
      if (acct.googleConnectionId && acct.lastSyncedAt) {
        const current = latestSyncByConnectionId.get(acct.googleConnectionId);
        if (!current || acct.lastSyncedAt.getTime() > current.getTime()) {
          latestSyncByConnectionId.set(
            acct.googleConnectionId,
            acct.lastSyncedAt,
          );
        }
      }
    }

    return {
      ...client,
      googleConnections: (client.googleConnections ?? []).map((conn) => ({
        ...conn,
        lastSyncedAt: latestSyncByConnectionId.get(conn.id) ?? null,
      })),
    };
  }

  async updateClient(
    org: OrganizationContext,
    actorUserId: string,
    clientId: string,
    dto: UpdateAgencyClientDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const existing = await this.prisma.agencyClient.findFirst({
      where: { id: clientId, organizationId: org.organizationId },
    });
    if (!existing) {
      throw new NotFoundException('Agency client not found');
    }

    const updated = await this.prisma.agencyClient.update({
      where: { id: existing.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.contactName !== undefined
          ? { contactName: dto.contactName?.trim() || null }
          : {}),
        ...(dto.contactEmail !== undefined
          ? { contactEmail: dto.contactEmail?.trim().toLowerCase() || null }
          : {}),
        ...(dto.externalRef !== undefined
          ? { externalRef: dto.externalRef?.trim() || null }
          : {}),
        ...(dto.notes !== undefined
          ? { notes: dto.notes?.trim() || null }
          : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'AGENCY_CLIENT_UPDATED',
      resourceType: 'AgencyClient',
      resourceId: updated.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        updatedFields: Object.keys(dto).filter(
          (k) => dto[k as keyof UpdateAgencyClientDto] !== undefined,
        ),
      },
    });

    return updated;
  }

  async createInvitation(
    org: OrganizationContext,
    actorUserId: string,
    clientId: string,
    dto: CreateClientInvitationDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const client = await this.prisma.agencyClient.findFirst({
      where: { id: clientId, organizationId: org.organizationId },
      select: { id: true, name: true, status: true },
    });
    if (!client) {
      throw new NotFoundException('Agency client not found');
    }
    if (client.status === AgencyClientStatus.DISCONNECTED) {
      throw new BadRequestException(
        'Cannot invite users to a disconnected client record',
      );
    }

    const email = dto.email.trim().toLowerCase();
    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 86400 * 1000);
    const clientRole = dto.clientRole ?? ClientAccessRole.CLIENT_OWNER;

    const invitation = await this.prisma.agencyClientInvitation.create({
      data: {
        organizationId: org.organizationId,
        agencyClientId: client.id,
        email,
        clientRole,
        tokenHash,
        status: ClientInvitationStatus.PENDING,
        invitedByUserId: actorUserId,
        expiresAt,
      },
      select: {
        id: true,
        organizationId: true,
        agencyClientId: true,
        email: true,
        clientRole: true,
        status: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'CLIENT_INVITATION_CREATED',
      resourceType: 'AgencyClientInvitation',
      resourceId: invitation.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: { agencyClientId: client.id, email, clientRole },
    });

    return {
      invitation,
      inviteToken: rawToken,
    };
  }

  async listClientInvitations(
    org: OrganizationContext,
    clientId: string,
    userId?: string,
  ) {
    if (userId) {
      const scope = await this.accessPolicy.resolveLocationAccessScope(
        org,
        userId,
      );
      if (
        !scope.unrestricted &&
        scope.allowedClientIds !== null &&
        !scope.allowedClientIds.includes(clientId)
      ) {
        throw new ForbiddenException(
          'You do not have access to this agency client record',
        );
      }
    }

    const client = await this.prisma.agencyClient.findFirst({
      where: { id: clientId, organizationId: org.organizationId },
      select: { id: true },
    });
    if (!client) {
      throw new NotFoundException('Agency client not found');
    }

    return this.prisma.agencyClientInvitation.findMany({
      where: {
        organizationId: org.organizationId,
        agencyClientId: clientId,
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        clientRole: true,
        status: true,
        expiresAt: true,
        acceptedAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
  }

  async revokeInvitation(
    org: OrganizationContext,
    actorUserId: string,
    clientId: string,
    invitationId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const existing = await this.prisma.agencyClientInvitation.findFirst({
      where: {
        id: invitationId,
        agencyClientId: clientId,
        organizationId: org.organizationId,
      },
    });
    if (!existing) {
      throw new NotFoundException('Client invitation not found');
    }
    if (existing.status !== ClientInvitationStatus.PENDING) {
      throw new BadRequestException('Only pending invitations can be revoked');
    }

    const revoked = await this.prisma.agencyClientInvitation.update({
      where: { id: existing.id },
      data: {
        status: ClientInvitationStatus.REVOKED,
        revokedAt: new Date(),
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'CLIENT_INVITATION_REVOKED',
      resourceType: 'AgencyClientInvitation',
      resourceId: revoked.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: { agencyClientId: clientId, email: existing.email },
    });

    return revoked;
  }

  async listPendingUserInvitations(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    return this.prisma.agencyClientInvitation.findMany({
      where: {
        email: user.email.toLowerCase(),
        status: ClientInvitationStatus.PENDING,
        expiresAt: { gt: new Date() },
      },
      include: {
        organization: { select: { id: true, name: true, slug: true, type: true } },
        agencyClient: { select: { id: true, name: true, slug: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async acceptInvitation(
    actorUserId: string,
    rawToken: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const tokenHash = hashToken(rawToken.trim());
    const now = new Date();

    const [invitation, user] = await Promise.all([
      this.prisma.agencyClientInvitation.findUnique({
        where: { tokenHash },
      }),
      this.prisma.user.findUnique({
        where: { id: actorUserId },
        select: { id: true, email: true },
      }),
    ]);

    if (!invitation) {
      throw new NotFoundException('Client invitation token is invalid');
    }
    if (!user) {
      throw new NotFoundException('Authenticated user not found');
    }
    if (user.email.toLowerCase() !== invitation.email.toLowerCase()) {
      throw new ForbiddenException(
        'This invitation belongs to a different email address',
      );
    }
    if (invitation.status !== ClientInvitationStatus.PENDING) {
      throw new ConflictException(
        `Invitation has already been ${invitation.status.toLowerCase()}`,
      );
    }
    if (invitation.expiresAt <= now) {
      await this.prisma.agencyClientInvitation.update({
        where: { id: invitation.id },
        data: { status: ClientInvitationStatus.EXPIRED },
      });
      throw new BadRequestException('Client invitation has expired');
    }

    const defaultPerms = defaultPermissionsForClientRole(invitation.clientRole);

    const clientMembership = await this.prisma.$transaction(async (tx) => {
      const updatedInvite = await tx.agencyClientInvitation.updateMany({
        where: {
          id: invitation.id,
          status: ClientInvitationStatus.PENDING,
        },
        data: {
          status: ClientInvitationStatus.ACCEPTED,
          acceptedByUserId: actorUserId,
          acceptedAt: now,
        },
      });
      if (updatedInvite.count === 0) {
        throw new ConflictException('Invitation has already been accepted');
      }

      const existingOrgMembership = await tx.organizationMembership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: invitation.organizationId,
            userId: actorUserId,
          },
        },
      });

      if (!existingOrgMembership) {
        await tx.organizationMembership.create({
          data: {
            organizationId: invitation.organizationId,
            userId: actorUserId,
            role: OrganizationRole.VIEWER,
            status: MembershipStatus.ACTIVE,
            invitedByUserId: invitation.invitedByUserId,
            invitedAt: invitation.createdAt,
            joinedAt: now,
          },
        });
      } else if (existingOrgMembership.status !== MembershipStatus.ACTIVE) {
        await tx.organizationMembership.update({
          where: { id: existingOrgMembership.id },
          data: {
            status: MembershipStatus.ACTIVE,
            joinedAt: existingOrgMembership.joinedAt ?? now,
          },
        });
      }

      return tx.clientMembership.upsert({
        where: {
          agencyClientId_userId: {
            agencyClientId: invitation.agencyClientId,
            userId: actorUserId,
          },
        },
        create: {
          organizationId: invitation.organizationId,
          agencyClientId: invitation.agencyClientId,
          userId: actorUserId,
          clientRole: invitation.clientRole,
          status: MembershipStatus.ACTIVE,
          ...defaultPerms,
        },
        update: {
          clientRole: invitation.clientRole,
          status: MembershipStatus.ACTIVE,
          ...defaultPerms,
        },
      });
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: invitation.organizationId,
      action: 'CLIENT_INVITATION_ACCEPTED',
      resourceType: 'ClientMembership',
      resourceId: clientMembership.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        agencyClientId: invitation.agencyClientId,
        invitationId: invitation.id,
        clientRole: clientMembership.clientRole,
      },
    });

    return clientMembership;
  }

  async updateClientMembership(
    org: OrganizationContext,
    actorUserId: string,
    clientId: string,
    clientMembershipId: string,
    dto: UpdateClientMembershipDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const membership = await this.prisma.clientMembership.findFirst({
      where: {
        id: clientMembershipId,
        agencyClientId: clientId,
        organizationId: org.organizationId,
      },
    });
    if (!membership) {
      throw new NotFoundException('Client membership not found');
    }

    const updated = await this.prisma.clientMembership.update({
      where: { id: membership.id },
      data: {
        ...(dto.clientRole !== undefined ? { clientRole: dto.clientRole } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.canViewAnalytics !== undefined
          ? { canViewAnalytics: dto.canViewAnalytics }
          : {}),
        ...(dto.canViewReviews !== undefined
          ? { canViewReviews: dto.canViewReviews }
          : {}),
        ...(dto.canDraftReplies !== undefined
          ? { canDraftReplies: dto.canDraftReplies }
          : {}),
        ...(dto.canPublishReplies !== undefined
          ? { canPublishReplies: dto.canPublishReplies }
          : {}),
        ...(dto.canManageConnections !== undefined
          ? { canManageConnections: dto.canManageConnections }
          : {}),
        ...(dto.canTriggerSync !== undefined
          ? { canTriggerSync: dto.canTriggerSync }
          : {}),
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'CLIENT_MEMBERSHIP_UPDATED',
      resourceType: 'ClientMembership',
      resourceId: updated.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: { agencyClientId: clientId, changes: dto },
    });

    return updated;
  }

  async revokeClientMembership(
    org: OrganizationContext,
    actorUserId: string,
    clientId: string,
    clientMembershipId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const membership = await this.prisma.clientMembership.findFirst({
      where: {
        id: clientMembershipId,
        agencyClientId: clientId,
        organizationId: org.organizationId,
      },
    });
    if (!membership) {
      throw new NotFoundException('Client membership not found');
    }

    const updated = await this.prisma.clientMembership.update({
      where: { id: membership.id },
      data: { status: MembershipStatus.REVOKED },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'CLIENT_MEMBERSHIP_REVOKED',
      resourceType: 'ClientMembership',
      resourceId: updated.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: { agencyClientId: clientId, targetUserId: membership.userId },
    });

    return updated;
  }

  async disconnectClient(
    org: OrganizationContext,
    actorUserId: string,
    clientId: string,
    dto: DisconnectClientDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const canManage = await this.accessPolicy.canManageClientConnection(
      org,
      actorUserId,
      clientId,
    );
    if (!canManage) {
      throw new ForbiddenException(
        'Only organization OWNER/ADMIN or authorized CLIENT_OWNER can disconnect this client',
      );
    }

    const client = await this.prisma.agencyClient.findFirst({
      where: { id: clientId, organizationId: org.organizationId },
      select: { id: true, name: true, status: true },
    });
    if (!client) {
      throw new NotFoundException('Agency client not found');
    }

    const requestedAt = new Date();
    const dueAt = addBusinessDays(
      requestedAt,
      CLIENT_DISASSOCIATION_SLA_BUSINESS_DAYS,
    );

    await this.prisma.agencyClient.update({
      where: { id: client.id },
      data: {
        status: AgencyClientStatus.OFFBOARDING,
        offboardingStatus: OffboardingStatus.IN_PROGRESS,
        offboardingRequestedAt: requestedAt,
        offboardingDueAt: dueAt,
      },
    });

    const connections = await this.prisma.googleConnection.findMany({
      where: {
        organizationId: org.organizationId,
        agencyClientId: client.id,
        status: { not: GoogleConnectionStatus.DISCONNECTED },
      },
      select: { id: true },
    });

    for (const conn of connections) {
      await this.googleOAuthService.disconnectConnection(
        org.organizationId,
        conn.id,
        actorUserId,
        meta,
      );
      await this.prisma.googleConnection.update({
        where: { id: conn.id },
        data: {
          offboardingStatus: OffboardingStatus.COMPLETED,
          offboardingRequestedAt: requestedAt,
          offboardingDueAt: dueAt,
        },
        select: { id: true },
      });
    }

    const completedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.locationAssignment.updateMany({
        where: { organizationId: org.organizationId, agencyClientId: client.id },
        data: { isActive: false },
      }),
      this.prisma.clientMembership.updateMany({
        where: {
          organizationId: org.organizationId,
          agencyClientId: client.id,
          status: { not: MembershipStatus.REVOKED },
        },
        data: { status: MembershipStatus.REVOKED },
      }),
      this.prisma.agencyClientInvitation.updateMany({
        where: {
          organizationId: org.organizationId,
          agencyClientId: client.id,
          status: ClientInvitationStatus.PENDING,
        },
        data: { status: ClientInvitationStatus.REVOKED, revokedAt: completedAt },
      }),
      this.prisma.googleAccount.updateMany({
        where: { organizationId: org.organizationId, agencyClientId: client.id },
        data: { status: GoogleConnectionStatus.DISCONNECTED },
      }),
      this.prisma.agencyClient.update({
        where: { id: client.id },
        data: {
          status: AgencyClientStatus.DISCONNECTED,
          offboardingStatus: OffboardingStatus.COMPLETED,
          offboardingCompletedAt: completedAt,
          disconnectedAt: completedAt,
        },
      }),
    ]);

    const retentionAudit =
      dto.purgeCachedContent !== false
        ? await this.retentionService.purgeClientCachedContent(
            org.organizationId,
            client.id,
            actorUserId,
            meta,
          )
        : null;

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'AGENCY_CLIENT_DISCONNECTED',
      resourceType: 'AgencyClient',
      resourceId: client.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        reason: dto.reason ?? null,
        connectionsRevoked: connections.length,
        purgeCachedContent: dto.purgeCachedContent !== false,
        retentionAuditId: retentionAudit?.id ?? null,
        slaDueAt: dueAt.toISOString(),
        completedAt: completedAt.toISOString(),
      },
    });

    return {
      disconnected: true,
      clientId: client.id,
      connectionsRevoked: connections.length,
      offboardingDueAt: dueAt,
      offboardingCompletedAt: completedAt,
      retentionAudit,
    };
  }
}
