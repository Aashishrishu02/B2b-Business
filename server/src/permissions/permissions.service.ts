import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  BUSINESS_ASSIGNABLE_PERMISSIONS,
  BUSINESS_ROLE_PRESETS,
  PERMISSION_CATALOG,
  PERMISSION_TEMPLATES,
  PLATFORM_ONLY_PERMISSIONS,
  PLATFORM_ROLE_PRESETS,
  TENANT_DISALLOWED_PERMISSIONS,
  UNIMPLEMENTED_PERMISSIONS,
  resolveEffectivePermissionSet,
  type PermissionKey,
} from '../common/constants/permissions.constants.js';
import {
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  PlatformRole,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface ResolvedPermissionBundle {
  basePermissions: PermissionKey[];
  overrides: Array<{ permissionKey: string; granted: boolean }>;
  effectivePermissions: PermissionKey[];
}

export interface ResolvedPlatformAccessScope {
  unrestrictedBusinesses: boolean;
  assignedBusinessIds: string[] | null;
  effectivePermissions: PermissionKey[];
  overrides: Array<{ permissionKey: string; granted: boolean }>;
}

@Injectable()
export class PermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  getCatalogAndPresets() {
    return {
      modules: PERMISSION_CATALOG,
      businessAssignableKeys: BUSINESS_ASSIGNABLE_PERMISSIONS,
      platformOnlyKeys: Array.from(PLATFORM_ONLY_PERMISSIONS),
      presets: {
        platform: {
          [PlatformRole.PLATFORM_MANAGER]:
            PLATFORM_ROLE_PRESETS[PlatformRole.PLATFORM_MANAGER],
        },
        business: {
          [OrganizationRole.ADMIN]: BUSINESS_ROLE_PRESETS[OrganizationRole.ADMIN],
          [OrganizationRole.BUSINESS_MANAGER]:
            BUSINESS_ROLE_PRESETS[OrganizationRole.BUSINESS_MANAGER],
          [OrganizationRole.BUSINESS_STAFF]:
            BUSINESS_ROLE_PRESETS[OrganizationRole.BUSINESS_STAFF],
          [OrganizationRole.BUSINESS_VIEWER]:
            BUSINESS_ROLE_PRESETS[OrganizationRole.BUSINESS_VIEWER],
        },
      },
      templates: PERMISSION_TEMPLATES,
    };
  }

  async resolveTenantPermissions(
    userId: string,
    organizationId: string,
    role: OrganizationRole,
  ): Promise<ResolvedPermissionBundle> {
    const base = [...(BUSINESS_ROLE_PRESETS[role] ?? [])];
    const grants = await this.prisma.userPermissionGrant.findMany({
      where: { userId, organizationId },
      select: { permissionKey: true, granted: true },
    });

    const effectivePermissions = resolveEffectivePermissionSet(
      base,
      grants,
      TENANT_DISALLOWED_PERMISSIONS,
    );

    return {
      basePermissions: base,
      overrides: grants,
      effectivePermissions,
    };
  }

  async assertTenantPermissions(
    userId: string,
    organizationId: string,
    role: OrganizationRole,
    required: PermissionKey[],
  ): Promise<PermissionKey[]> {
    const { effectivePermissions } = await this.resolveTenantPermissions(
      userId,
      organizationId,
      role,
    );
    if (required.length === 0) {
      return effectivePermissions;
    }

    const grantedSet = new Set<PermissionKey>(effectivePermissions);
    const missing = required.filter((perm) => !grantedSet.has(perm));
    if (missing.length > 0) {
      throw new ForbiddenException(
        `Missing required business permission(s): ${missing.join(', ')}`,
      );
    }
    return effectivePermissions;
  }

  async resolvePlatformAccessScope(
    platformAdminId: string,
    role: PlatformRole,
  ): Promise<ResolvedPlatformAccessScope> {
    if (role === PlatformRole.SUPER_ADMIN) {
      return {
        unrestrictedBusinesses: true,
        assignedBusinessIds: null,
        effectivePermissions: [
          ...PLATFORM_ROLE_PRESETS[PlatformRole.SUPER_ADMIN],
        ],
        overrides: [],
      };
    }

    const base = [...(PLATFORM_ROLE_PRESETS[role] ?? [])];
    const [grants, assignments] = await Promise.all([
      this.prisma.platformPermissionGrant.findMany({
        where: { platformAdminId },
        select: { permissionKey: true, granted: true },
      }),
      this.prisma.platformManagerBusinessAssignment.findMany({
        where: {
          platformAdminId,
          organization: {
            status: { not: OrganizationStatus.ARCHIVED },
          },
        },
        select: { organizationId: true },
      }),
    ]);

    const effectivePermissions = resolveEffectivePermissionSet(
      base,
      grants,
      UNIMPLEMENTED_PERMISSIONS,
    );

    // Deny-by-default: only SUPER_ADMIN has unrestricted cross-business access.
    // All non-SUPER_ADMIN platform operators (PLATFORM_MANAGER, PLATFORM_ADMIN, SUPPORT)
    // can access only their explicitly assigned businesses (0 assignments = 0 businesses).
    return {
      unrestrictedBusinesses: false,
      assignedBusinessIds: assignments.map((a) => a.organizationId),
      effectivePermissions,
      overrides: grants,
    };
  }

  async assertPlatformAccess(
    platformAdminId: string,
    role: PlatformRole,
    requiredPermissions: PermissionKey[],
    targetOrganizationId?: string,
  ): Promise<ResolvedPlatformAccessScope> {
    if (targetOrganizationId) {
      const organization = await this.prisma.organization.findUnique({
        where: { id: targetOrganizationId },
        select: { status: true },
      });

      if (!organization || organization.status === OrganizationStatus.ARCHIVED) {
        throw new ForbiddenException(
          'This business is no longer available on the platform',
        );
      }
    }

    const scope = await this.resolvePlatformAccessScope(platformAdminId, role);

    if (
      targetOrganizationId &&
      !scope.unrestrictedBusinesses &&
      scope.assignedBusinessIds !== null &&
      !scope.assignedBusinessIds.includes(targetOrganizationId)
    ) {
      throw new ForbiddenException(
        'You do not have platform assignment access to this business',
      );
    }

    if (requiredPermissions.length > 0) {
      const grantedSet = new Set<PermissionKey>(scope.effectivePermissions);
      const missing = requiredPermissions.filter(
        (perm) => !grantedSet.has(perm),
      );
      if (missing.length > 0) {
        throw new ForbiddenException(
          `Insufficient platform permission(s): ${missing.join(', ')}`,
        );
      }
    }

    return scope;
  }

  async listUserWorkspaceAccess(userId: string) {
    const memberships = await this.prisma.organizationMembership.findMany({
      where: {
        userId,
        status: MembershipStatus.ACTIVE,
        organization: { status: OrganizationStatus.ACTIVE },
      },
      include: { organization: true },
      orderBy: { createdAt: 'asc' },
    });

    const orgIds = memberships.map((m) => m.organizationId);
    const grants =
      orgIds.length > 0
        ? await this.prisma.userPermissionGrant.findMany({
            where: { userId, organizationId: { in: orgIds } },
            select: { organizationId: true, permissionKey: true, granted: true },
          })
        : [];

    const grantsByOrg = new Map<
      string,
      Array<{ permissionKey: string; granted: boolean }>
    >();
    for (const grant of grants) {
      const bucket = grantsByOrg.get(grant.organizationId) ?? [];
      bucket.push({
        permissionKey: grant.permissionKey,
        granted: grant.granted,
      });
      grantsByOrg.set(grant.organizationId, bucket);
    }

    return memberships.map((membership) => {
      const base = [...(BUSINESS_ROLE_PRESETS[membership.role] ?? [])];
      const orgGrants = grantsByOrg.get(membership.organizationId) ?? [];
      const effectivePermissions = resolveEffectivePermissionSet(
        base,
        orgGrants,
        TENANT_DISALLOWED_PERMISSIONS,
      );

      return {
        organization: membership.organization,
        membership: {
          id: membership.id,
          role: membership.role,
          status: membership.status,
          joinedAt: membership.joinedAt,
          effectivePermissions,
        },
      };
    });
  }
}
