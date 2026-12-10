import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  AuditActorType,
  MembershipStatus,
  OrganizationRole,
  UserStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InviteMemberDto } from './dto/invite-member.dto.js';
import { UpdateMembershipDto } from './dto/update-membership.dto.js';

@Injectable()
export class MembershipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async listOrganizationMembers(organizationId: string) {
    return this.prisma.organizationMembership.findMany({
      where: { organizationId },
      select: {
        id: true,
        organizationId: true,
        userId: true,
        role: true,
        status: true,
        invitedByUserId: true,
        invitedAt: true,
        joinedAt: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            status: true,
          },
        },
      },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async inviteOrAddMember(
    org: OrganizationContext,
    actorUserId: string,
    dto: InviteMemberDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    if (
      dto.role === OrganizationRole.OWNER &&
      org.role !== OrganizationRole.OWNER
    ) {
      throw new ForbiddenException(
        'Only an organization OWNER can assign the OWNER role',
      );
    }

    if (
      dto.role === OrganizationRole.ADMIN &&
      org.role !== OrganizationRole.OWNER &&
      org.role !== OrganizationRole.ADMIN
    ) {
      throw new ForbiddenException(
        'Only an organization OWNER or ADMIN can assign the ADMIN role',
      );
    }

    const email = dto.email.trim().toLowerCase();
    const targetUser = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, name: true, status: true },
    });

    if (!targetUser || targetUser.status !== UserStatus.ACTIVE) {
      throw new NotFoundException(
        'No active user account found with the specified email',
      );
    }

    const existing = await this.prisma.organizationMembership.findUnique({
      where: {
        organizationId_userId: {
          organizationId: org.organizationId,
          userId: targetUser.id,
        },
      },
    });

    if (
      existing &&
      (existing.status === MembershipStatus.ACTIVE ||
        existing.status === MembershipStatus.INVITED)
    ) {
      throw new ConflictException(
        'User is already a member or has a pending invitation in this organization',
      );
    }

    const now = new Date();

    const membership = existing
      ? await this.prisma.organizationMembership.update({
          where: { id: existing.id },
          data: {
            role: dto.role,
            status: MembershipStatus.INVITED,
            invitedByUserId: actorUserId,
            invitedAt: now,
            joinedAt: null,
          },
          include: {
            user: {
              select: { id: true, email: true, name: true, status: true },
            },
          },
        })
      : await this.prisma.organizationMembership.create({
          data: {
            organizationId: org.organizationId,
            userId: targetUser.id,
            role: dto.role,
            status: MembershipStatus.INVITED,
            invitedByUserId: actorUserId,
            invitedAt: now,
            joinedAt: null,
          },
          include: {
            user: {
              select: { id: true, email: true, name: true, status: true },
            },
          },
        });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'ORGANIZATION_MEMBER_ADDED',
      resourceType: 'OrganizationMembership',
      resourceId: membership.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        targetUserId: targetUser.id,
        role: membership.role,
        status: membership.status,
      },
    });

    return membership;
  }

  async updateMember(
    org: OrganizationContext,
    actorUserId: string,
    membershipId: string,
    dto: UpdateMembershipDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    if (dto.role === undefined && dto.status === undefined) {
      throw new BadRequestException('At least one field must be provided');
    }

    const membership = await this.prisma.organizationMembership.findFirst({
      where: {
        id: membershipId,
        organizationId: org.organizationId,
      },
    });

    if (!membership) {
      throw new NotFoundException('Membership not found in this organization');
    }

    if (membership.userId === actorUserId && org.role !== OrganizationRole.OWNER) {
      throw new ForbiddenException(
        'You cannot modify your own organization role or membership status',
      );
    }

    if (
      (membership.role === OrganizationRole.OWNER ||
        dto.role === OrganizationRole.OWNER) &&
      org.role !== OrganizationRole.OWNER
    ) {
      throw new ForbiddenException(
        'Only an organization OWNER can modify or assign the OWNER role',
      );
    }

    if (
      (membership.role === OrganizationRole.ADMIN ||
        dto.role === OrganizationRole.ADMIN) &&
      org.role !== OrganizationRole.OWNER &&
      org.role !== OrganizationRole.ADMIN
    ) {
      throw new ForbiddenException(
        'Only an organization OWNER or ADMIN can modify or assign the ADMIN role',
      );
    }

    if (
      membership.status === MembershipStatus.INVITED &&
      dto.status !== undefined &&
      dto.status !== MembershipStatus.REVOKED
    ) {
      throw new BadRequestException(
        'Pending invitations can only be accepted by the invited user or revoked',
      );
    }

    if (
      membership.status === MembershipStatus.REVOKED &&
      dto.status !== undefined &&
      dto.status !== MembershipStatus.REVOKED
    ) {
      throw new BadRequestException(
        'Revoked memberships must be re-invited instead of reactivated directly',
      );
    }

    const demotingOwner =
      membership.role === OrganizationRole.OWNER &&
      membership.status === MembershipStatus.ACTIVE &&
      ((dto.role !== undefined && dto.role !== OrganizationRole.OWNER) ||
        (dto.status !== undefined && dto.status !== MembershipStatus.ACTIVE));

    const updated = await this.prisma.$transaction(async (tx) => {
      if (demotingOwner) {
        await this.ensureNotLastActiveOwner(
          tx,
          org.organizationId,
          membership.id,
        );
      }

      return tx.organizationMembership.update({
        where: { id: membership.id },
        data: {
          ...(dto.role !== undefined ? { role: dto.role } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
        },
        include: {
          user: {
            select: { id: true, email: true, name: true, status: true },
          },
        },
      });
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'ORGANIZATION_MEMBER_UPDATED',
      resourceType: 'OrganizationMembership',
      resourceId: membership.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        previousRole: membership.role,
        newRole: updated.role,
        previousStatus: membership.status,
        newStatus: updated.status,
      },
    });

    return updated;
  }

  async removeMember(
    org: OrganizationContext,
    actorUserId: string,
    membershipId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<{ removed: boolean }> {
    const membership = await this.prisma.organizationMembership.findFirst({
      where: {
        id: membershipId,
        organizationId: org.organizationId,
      },
    });

    if (!membership) {
      throw new NotFoundException('Membership not found in this organization');
    }

    if (
      membership.role === OrganizationRole.OWNER &&
      org.role !== OrganizationRole.OWNER
    ) {
      throw new ForbiddenException(
        'Only an organization OWNER can remove another OWNER',
      );
    }

    if (
      membership.role === OrganizationRole.ADMIN &&
      org.role !== OrganizationRole.OWNER &&
      org.role !== OrganizationRole.ADMIN
    ) {
      throw new ForbiddenException(
        'Only an organization OWNER or ADMIN can remove an ADMIN',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      if (
        membership.role === OrganizationRole.OWNER &&
        membership.status === MembershipStatus.ACTIVE
      ) {
        await this.ensureNotLastActiveOwner(
          tx,
          org.organizationId,
          membership.id,
        );
      }

      await tx.organizationMembership.update({
        where: { id: membership.id },
        data: { status: MembershipStatus.REVOKED },
      });
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'ORGANIZATION_MEMBER_REVOKED',
      resourceType: 'OrganizationMembership',
      resourceId: membership.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: { targetUserId: membership.userId },
    });

    return { removed: true };
  }

  async listUserInvitations(userId: string) {
    return this.prisma.organizationMembership.findMany({
      where: {
        userId,
        status: MembershipStatus.INVITED,
      },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
          },
        },
      },
      orderBy: { invitedAt: 'desc' },
    });
  }

  async acceptInvitation(
    userId: string,
    membershipId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const membership = await this.prisma.organizationMembership.findFirst({
      where: {
        id: membershipId,
        userId,
      },
    });

    if (!membership) {
      throw new NotFoundException('Invitation not found');
    }

    if (membership.status !== MembershipStatus.INVITED) {
      throw new BadRequestException('Membership invitation is not pending');
    }

    const updated = await this.prisma.organizationMembership.update({
      where: { id: membership.id },
      data: {
        status: MembershipStatus.ACTIVE,
        joinedAt: new Date(),
      },
      include: {
        organization: {
          select: { id: true, name: true, slug: true, status: true },
        },
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId,
      organizationId: membership.organizationId,
      action: 'ORGANIZATION_INVITATION_ACCEPTED',
      resourceType: 'OrganizationMembership',
      resourceId: membership.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  private async ensureNotLastActiveOwner(
    tx: Prisma.TransactionClient,
    organizationId: string,
    excludingMembershipId: string,
  ): Promise<void> {
    const otherActiveOwners = await tx.organizationMembership.count({
      where: {
        organizationId,
        role: OrganizationRole.OWNER,
        status: MembershipStatus.ACTIVE,
        id: { not: excludingMembershipId },
      },
    });

    if (otherActiveOwners === 0) {
      throw new BadRequestException(
        'Cannot demote or remove the last active OWNER of an organization',
      );
    }
  }
}
