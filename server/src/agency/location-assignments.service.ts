import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  AuditActorType,
  OrganizationRole,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsageService } from '../usage/usage.service.js';
import type {
  AssignLocationDto,
  ListLocationAssignmentsQueryDto,
} from './dto/agency.dto.js';

@Injectable()
export class LocationAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional() private readonly usageService?: UsageService,
  ) {}

  async listAssignments(
    org: OrganizationContext,
    query: ListLocationAssignmentsQueryDto,
  ) {
    const isAdminOrOwner =
      org.role === OrganizationRole.OWNER ||
      org.role === OrganizationRole.ADMIN;

    return this.prisma.locationAssignment.findMany({
      where: {
        organizationId: org.organizationId,
        ...(query.locationId ? { locationId: query.locationId } : {}),
        ...(query.agencyClientId
          ? { agencyClientId: query.agencyClientId }
          : {}),
        ...(query.membershipId ? { membershipId: query.membershipId } : {}),
        ...(!query.includeInactive ? { isActive: true } : {}),
        ...(!isAdminOrOwner ? { membershipId: org.membershipId } : {}),
      },
      include: {
        location: {
          select: {
            id: true,
            name: true,
            googleResourceName: true,
            agencyClientId: true,
          },
        },
        agencyClient: {
          select: { id: true, name: true, slug: true, status: true },
        },
        membership: {
          select: {
            id: true,
            role: true,
            status: true,
            user: {
              select: { id: true, name: true, email: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async assignLocation(
    org: OrganizationContext,
    actorUserId: string,
    dto: AssignLocationDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    if (!dto.membershipId && !dto.agencyClientId) {
      throw new BadRequestException(
        'At least one of membershipId or agencyClientId is required',
      );
    }

    const location = await this.prisma.location.findFirst({
      where: { id: dto.locationId, organizationId: org.organizationId },
      select: { id: true, name: true, agencyClientId: true },
    });
    if (!location) {
      throw new NotFoundException('Location not found in this organization');
    }

    if (dto.membershipId) {
      const membership = await this.prisma.organizationMembership.findFirst({
        where: { id: dto.membershipId, organizationId: org.organizationId },
        select: { id: true, role: true },
      });
      if (!membership) {
        throw new NotFoundException(
          'Target organization membership not found in this organization',
        );
      }
      if (
        membership.role === OrganizationRole.VIEWER &&
        (dto.canPublishReply || dto.canManageSettings || dto.canSync)
      ) {
        throw new ForbiddenException(
          'VIEWER memberships cannot be granted sync, publish, or settings permissions',
        );
      }
    }

    if (dto.agencyClientId) {
      const client = await this.prisma.agencyClient.findFirst({
        where: { id: dto.agencyClientId, organizationId: org.organizationId },
        select: { id: true },
      });
      if (!client) {
        throw new NotFoundException(
          'Agency client not found in this organization',
        );
      }

      if (location.agencyClientId !== dto.agencyClientId && this.usageService) {
        await this.usageService.checkQuota(
          org.organizationId,
          UsageMetricType.LOCATIONS_PER_CLIENT,
          1,
          { agencyClientId: dto.agencyClientId },
        );
      }
    }

    const sharedFlags = {
      canView: dto.canView ?? true,
      canSync: dto.canSync ?? false,
      canDraftReply: dto.canDraftReply ?? false,
      canPublishReply: dto.canPublishReply ?? false,
      canManageSettings: dto.canManageSettings ?? false,
      isActive: true,
    };

    const assignment = await this.prisma.$transaction(async (tx) => {
      if (dto.agencyClientId) {
        await tx.location.update({
          where: { id: location.id },
          data: { agencyClientId: dto.agencyClientId },
        });
      }

      if (dto.membershipId) {
        return tx.locationAssignment.upsert({
          where: {
            locationId_membershipId: {
              locationId: location.id,
              membershipId: dto.membershipId,
            },
          },
          create: {
            organizationId: org.organizationId,
            locationId: location.id,
            membershipId: dto.membershipId,
            agencyClientId: dto.agencyClientId ?? null,
            assignedByUserId: actorUserId,
            ...sharedFlags,
          },
          update: {
            ...(dto.agencyClientId !== undefined
              ? { agencyClientId: dto.agencyClientId }
              : {}),
            assignedByUserId: actorUserId,
            ...sharedFlags,
          },
        });
      }

      return tx.locationAssignment.upsert({
        where: {
          locationId_agencyClientId: {
            locationId: location.id,
            agencyClientId: dto.agencyClientId!,
          },
        },
        create: {
          organizationId: org.organizationId,
          locationId: location.id,
          membershipId: null,
          agencyClientId: dto.agencyClientId!,
          assignedByUserId: actorUserId,
          ...sharedFlags,
        },
        update: {
          assignedByUserId: actorUserId,
          ...sharedFlags,
        },
      });
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'LOCATION_ASSIGNED',
      resourceType: 'LocationAssignment',
      resourceId: assignment.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        locationId: location.id,
        membershipId: dto.membershipId ?? null,
        agencyClientId: dto.agencyClientId ?? null,
        permissions: sharedFlags,
      },
    });

    return assignment;
  }

  async unassignLocation(
    org: OrganizationContext,
    actorUserId: string,
    assignmentId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const existing = await this.prisma.locationAssignment.findFirst({
      where: { id: assignmentId, organizationId: org.organizationId },
    });
    if (!existing) {
      throw new NotFoundException('Location assignment not found');
    }

    const updated = await this.prisma.locationAssignment.update({
      where: { id: existing.id },
      data: { isActive: false },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId: org.organizationId,
      action: 'LOCATION_UNASSIGNED',
      resourceType: 'LocationAssignment',
      resourceId: updated.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        locationId: existing.locationId,
        membershipId: existing.membershipId,
        agencyClientId: existing.agencyClientId,
      },
    });

    return updated;
  }
}
