import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import {
  BUSINESS_ASSIGNABLE_PERMISSIONS,
  BUSINESS_ROLE_PRESETS,
  PLATFORM_ONLY_PERMISSIONS,
  resolveEffectivePermissionSet,
} from '../common/constants/permissions.constants.js';
import { slugify } from '../common/utils/slug.util.js';
import {
  AuditActorType,
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
} from '../generated/prisma/enums.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateOrganizationDto } from './dto/create-organization.dto.js';
import { UpdateOrganizationDto } from './dto/update-organization.dto.js';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional() private readonly permissionsService?: PermissionsService,
  ) {}

  async createOrganization(
    userId: string,
    dto: CreateOrganizationDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const baseSlug = dto.slug ? dto.slug.trim().toLowerCase() : slugify(dto.name);
    if (!baseSlug) {
      throw new BadRequestException(
        'Could not derive a valid slug from organization name',
      );
    }

    let finalSlug = baseSlug;
    const existingSlug = await this.prisma.organization.findUnique({
      where: { slug: finalSlug },
      select: { id: true },
    });

    if (existingSlug) {
      if (dto.slug) {
        throw new ConflictException(
          `Organization slug "${finalSlug}" is already in use`,
        );
      }
      finalSlug = `${baseSlug.slice(0, 55)}-${Math.random().toString(36).slice(2, 8)}`;
    }

    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: dto.name.trim(),
          slug: finalSlug,
          type: dto.type ?? OrganizationType.BUSINESS,
          status: OrganizationStatus.ACTIVE,
        },
      });

      const membership = await tx.organizationMembership.create({
        data: {
          organizationId: organization.id,
          userId,
          role: OrganizationRole.OWNER,
          status: MembershipStatus.ACTIVE,
          joinedAt: now,
        },
      });

      return { organization, membership };
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId,
      organizationId: result.organization.id,
      action: 'ORGANIZATION_CREATED',
      resourceType: 'Organization',
      resourceId: result.organization.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
        metadata: {
          name: result.organization.name,
          slug: result.organization.slug,
          type: result.organization.type,
        },
    });

    return result;
  }

  async listUserOrganizations(userId: string) {
    if (this.permissionsService) {
      return this.permissionsService.listUserWorkspaceAccess(userId);
    }

    const memberships = await this.prisma.organizationMembership.findMany({
      where: {
        userId,
        status: MembershipStatus.ACTIVE,
        organization: {
          status: OrganizationStatus.ACTIVE,
        },
      },
      include: {
        organization: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    return memberships.map((membership) => ({
      organization: membership.organization,
      membership: {
        id: membership.id,
        role: membership.role,
        status: membership.status,
        joinedAt: membership.joinedAt,
        effectivePermissions: resolveEffectivePermissionSet(
          BUSINESS_ROLE_PRESETS[membership.role] ??
            BUSINESS_ASSIGNABLE_PERMISSIONS,
          [],
          PLATFORM_ONLY_PERMISSIONS,
        ),
      },
    }));
  }

  async getOrganizationDetails(organizationId: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        _count: {
          select: {
            memberships: true,
            googleAccounts: true,
            locations: true,
          },
        },
      },
    });

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    return organization;
  }

  async updateOrganization(
    organizationId: string,
    actorUserId: string,
    dto: UpdateOrganizationDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    if (
      dto.name === undefined &&
      dto.slug === undefined &&
      dto.type === undefined
    ) {
      throw new BadRequestException('At least one field must be provided');
    }

    if (dto.slug) {
      const normalizedSlug = dto.slug.trim().toLowerCase();
      const conflict = await this.prisma.organization.findFirst({
        where: {
          slug: normalizedSlug,
          id: { not: organizationId },
        },
        select: { id: true },
      });

      if (conflict) {
        throw new ConflictException(
          `Organization slug "${normalizedSlug}" is already in use`,
        );
      }
    }

    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.slug !== undefined
          ? { slug: dto.slug.trim().toLowerCase() }
          : {}),
        ...(dto.type !== undefined ? { type: dto.type } : {}),
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId,
      action: 'ORGANIZATION_UPDATED',
      resourceType: 'Organization',
      resourceId: organizationId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        updatedFields: Object.keys(dto).filter(
          (key) => dto[key as keyof UpdateOrganizationDto] !== undefined,
        ),
      },
    });

    return updated;
  }
}
