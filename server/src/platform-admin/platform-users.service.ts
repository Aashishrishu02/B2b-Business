import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { AuditService } from '../audit/audit.service.js';
import {
  BUSINESS_ROLE_PRESETS,
  PERMISSION_KEYS,
  PLATFORM_ONLY_PERMISSIONS,
  PLATFORM_ROLE_PRESETS,
  VALID_PERMISSION_SET,
  resolveEffectivePermissionSet,
  type PermissionKey,
} from '../common/constants/permissions.constants.js';
import { hashPassword } from '../common/utils/crypto.util.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  AuditActorType,
  LocationAccessMode,
  MembershipStatus,
  OrganizationRole,
  PlatformAdminStatus,
  PlatformRole,
  UserStatus,
} from '../generated/prisma/enums.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import type {
  BusinessLocationAssignmentInputDto,
  CreateManagedUserDto,
  ManagedAccountKind,
  QueryManagedUsersDto,
  RevokeManagedAccessDto,
  UpdateManagedUserDto,
} from './dto/platform-users.dto.js';

const ASSIGNABLE_BUSINESS_ROLES = new Set<string>([
  OrganizationRole.ADMIN,
  OrganizationRole.BUSINESS_MANAGER,
  OrganizationRole.BUSINESS_STAFF,
  OrganizationRole.BUSINESS_VIEWER,
  OrganizationRole.MANAGER,
  OrganizationRole.STAFF,
  OrganizationRole.VIEWER,
]);

interface NormalizedBusinessPlanItem {
  organizationId: string;
  locationAccessMode: LocationAccessMode;
  locationIds: string[];
}

function deriveLocationAssignmentFlags(
  effectivePermissions: readonly PermissionKey[],
) {
  const granted = new Set<PermissionKey>(effectivePermissions);
  return {
    canView: true,
    canSync: granted.has(PERMISSION_KEYS.LOCATIONS_ADD),
    canDraftReply:
      granted.has(PERMISSION_KEYS.AI_GENERATE) ||
      granted.has(PERMISSION_KEYS.AI_EDIT_DRAFT) ||
      granted.has(PERMISSION_KEYS.REVIEWS_REPLY),
    canPublishReply: granted.has(PERMISSION_KEYS.REVIEWS_PUBLISH),
    canManageSettings:
      granted.has(PERMISSION_KEYS.LOCATIONS_EDIT) ||
      granted.has(PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS),
  };
}

function normalizeSelectedPermissions(
  raw: string[] | undefined,
  allowPlatformOnly: boolean,
): PermissionKey[] | undefined {
  if (!raw) return undefined;
  const normalized: PermissionKey[] = [];
  for (const key of raw) {
    if (!VALID_PERMISSION_SET.has(key)) {
      throw new BadRequestException(`Unknown permission key: ${key}`);
    }
    const typed = key as PermissionKey;
    if (typed === PERMISSION_KEYS.AUTOMATION_EMERGENCY_STOP) {
      throw new ForbiddenException(
        'automation.emergency_stop is exclusive to SUPER_ADMIN and cannot be delegated',
      );
    }
    if (!allowPlatformOnly && PLATFORM_ONLY_PERMISSIONS.has(typed)) {
      throw new ForbiddenException(
        `Business accounts cannot be granted platform-only permission: ${typed}`,
      );
    }
    if (!normalized.includes(typed)) {
      normalized.push(typed);
    }
  }
  return normalized;
}

function diffOverridesFromBase(
  basePermissions: readonly PermissionKey[],
  desiredPermissions: readonly PermissionKey[],
): Array<{ permissionKey: PermissionKey; granted: boolean }> {
  const baseSet = new Set<PermissionKey>(basePermissions);
  const desiredSet = new Set<PermissionKey>(desiredPermissions);
  const overrides: Array<{ permissionKey: PermissionKey; granted: boolean }> =
    [];

  for (const key of desiredSet) {
    if (!baseSet.has(key)) {
      overrides.push({ permissionKey: key, granted: true });
    }
  }
  for (const key of baseSet) {
    if (!desiredSet.has(key)) {
      overrides.push({ permissionKey: key, granted: false });
    }
  }
  return overrides;
}

@Injectable()
export class PlatformUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly permissionsService: PermissionsService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  async listAssignableBusinessLocations(
    actorAdminId: string,
    actorRole: PlatformRole,
    organizationId: string,
  ) {
    const actorScope = await this.permissionsService.resolvePlatformAccessScope(
      actorAdminId,
      actorRole,
    );
    if (
      !actorScope.unrestrictedBusinesses &&
      !(actorScope.assignedBusinessIds ?? []).includes(organizationId)
    ) {
      throw new ForbiddenException(
        'You do not have platform assignment access to inspect locations for this business',
      );
    }

    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true },
    });
    if (!org) {
      throw new NotFoundException('Business organization not found');
    }

    return this.prisma.location.findMany({
      where: { organizationId },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        organizationId: true,
        name: true,
        address: true,
        primaryCategory: true,
        isActive: true,
      },
    });
  }

  private async normalizeAndValidateBusinessPlans(
    actorScope: {
      unrestrictedBusinesses: boolean;
      assignedBusinessIds: string[] | null;
    },
    businessAssignments: BusinessLocationAssignmentInputDto[] | undefined,
    assignedBusinessIds: string[] | undefined,
  ): Promise<NormalizedBusinessPlanItem[] | undefined> {
    if (businessAssignments === undefined && assignedBusinessIds === undefined) {
      return undefined;
    }

    let plans: NormalizedBusinessPlanItem[];
    if (businessAssignments !== undefined) {
      const seenOrgs = new Set<string>();
      plans = [];
      for (const entry of businessAssignments) {
        if (seenOrgs.has(entry.organizationId)) {
          throw new BadRequestException(
            `Duplicate business assignment entry for organization ${entry.organizationId}`,
          );
        }
        seenOrgs.add(entry.organizationId);
        plans.push({
          organizationId: entry.organizationId,
          locationAccessMode:
            entry.locationAccessMode === LocationAccessMode.SELECTED_LOCATIONS
              ? LocationAccessMode.SELECTED_LOCATIONS
              : LocationAccessMode.ALL_LOCATIONS,
          locationIds:
            entry.locationAccessMode === LocationAccessMode.SELECTED_LOCATIONS
              ? Array.from(new Set(entry.locationIds ?? []))
              : [],
        });
      }
    } else {
      const uniqueOrgIds = Array.from(new Set(assignedBusinessIds ?? []));
      plans = uniqueOrgIds.map((organizationId) => ({
        organizationId,
        locationAccessMode: LocationAccessMode.ALL_LOCATIONS,
        locationIds: [],
      }));
    }

    const requestedBusinessIds = plans.map((p) => p.organizationId);
    if (
      !actorScope.unrestrictedBusinesses &&
      actorScope.assignedBusinessIds !== null
    ) {
      const forbiddenOrg = requestedBusinessIds.find(
        (id) => !actorScope.assignedBusinessIds!.includes(id),
      );
      if (forbiddenOrg) {
        throw new ForbiddenException(
          'You cannot assign a business you do not have access to',
        );
      }
    }

    if (requestedBusinessIds.length > 0) {
      const foundOrgs = await this.prisma.organization.findMany({
        where: { id: { in: requestedBusinessIds } },
        select: { id: true },
      });
      if (foundOrgs.length !== requestedBusinessIds.length) {
        throw new NotFoundException(
          'One or more assigned businesses were not found',
        );
      }
    }

    // Validate all explicitly selected locations belong strictly to each entry's organization
    const allRequestedLocationIds = Array.from(
      new Set(plans.flatMap((p) => p.locationIds)),
    );
    if (allRequestedLocationIds.length > 0) {
      const foundLocations = await this.prisma.location.findMany({
        where: { id: { in: allRequestedLocationIds } },
        select: { id: true, organizationId: true },
      });
      const locOrgMap = new Map(
        foundLocations.map((loc) => [loc.id, loc.organizationId]),
      );

      for (const plan of plans) {
        for (const locId of plan.locationIds) {
          const ownerOrgId = locOrgMap.get(locId);
          if (!ownerOrgId) {
            throw new NotFoundException(
              `Assigned location ${locId} was not found`,
            );
          }
          if (ownerOrgId !== plan.organizationId) {
            throw new BadRequestException(
              'Selected location does not belong to the assigned business',
            );
          }
        }
      }
    }

    return plans;
  }

  private async assertProtectedSuperAdminImmutable(targetRole: PlatformRole) {
    if (targetRole === PlatformRole.SUPER_ADMIN) {
      const activeSuperCount = await this.prisma.platformAdmin.count({
        where: {
          role: PlatformRole.SUPER_ADMIN,
          status: PlatformAdminStatus.ACTIVE,
        },
      });
      throw new ForbiddenException(
        activeSuperCount <= 1
          ? 'Cannot modify or remove the last active SUPER_ADMIN account'
          : 'SUPER_ADMIN accounts cannot be modified through User Management',
      );
    }
  }

  async listManagedUsers(
    actorAdminId: string,
    actorRole: PlatformRole,
    query: QueryManagedUsersDto,
  ) {
    const actorScope = await this.permissionsService.resolvePlatformAccessScope(
      actorAdminId,
      actorRole,
    );

    if (query.organizationId && !actorScope.unrestrictedBusinesses && !actorScope.assignedBusinessIds?.includes(query.organizationId)) {
      throw new ForbiddenException('Business is outside your authorized scope');
    }

    const search = query.search?.trim().toLowerCase() ?? '';
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const items: Array<{
      id: string;
      accountKind: ManagedAccountKind;
      name: string;
      email: string;
      role: string;
      status: string;
      mustChangePassword: boolean;
      lastLoginAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
      assignedBusinessesCount: number;
      assignedBusinesses: Array<{
        id: string;
        name: string;
        slug: string;
        role?: string;
        status?: string;
        locationAccessMode?: LocationAccessMode;
        assignedLocationsCount?: number;
        assignedLocations?: Array<{
          id: string;
          name: string;
          address: string | null;
        }>;
      }>;
      effectivePermissionsCount: number;
    }> = [];

    if (query.accountKind !== 'PLATFORM_MANAGER') {
      const userWhere: Prisma.UserWhereInput = {
        ...(query.status && query.status !== 'ALL'
          ? { status: query.status as UserStatus }
          : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(query.organizationId
          ? {
              memberships: {
                some: {
                  organizationId: query.organizationId,
                  status: { not: MembershipStatus.REVOKED },
                },
              },
            }
          : !actorScope.unrestrictedBusinesses &&
              actorScope.assignedBusinessIds !== null
            ? {
                memberships: {
                  some: {
                    organizationId: { in: actorScope.assignedBusinessIds },
                    status: { not: MembershipStatus.REVOKED },
                  },
                },
              }
            : {}),
      };

      const users = await this.prisma.user.findMany({
        where: userWhere,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          email: true,
          status: true,
          mustChangePassword: true,
          lastLoginAt: true,
          createdAt: true,
          updatedAt: true,
          memberships: {
            where: {
              status: { not: MembershipStatus.REVOKED },
              ...(!actorScope.unrestrictedBusinesses &&
              actorScope.assignedBusinessIds !== null
                ? { organizationId: { in: actorScope.assignedBusinessIds } }
                : {}),
            },
            select: {
              id: true,
              role: true,
              status: true,
              locationAccessMode: true,
              organization: {
                select: { id: true, name: true, slug: true },
              },
              locationAssignments: {
                where: { isActive: true },
                select: {
                  location: {
                    select: { id: true, name: true, address: true },
                  },
                },
              },
            },
          },
          permissionGrants: {
            select: { organizationId: true, permissionKey: true, granted: true },
          },
        },
      });

      for (const user of users) {
        const primaryMembership = user.memberships[0];
        const primaryRole = primaryMembership?.role ?? OrganizationRole.BUSINESS_VIEWER;
        const primaryOrgId = primaryMembership?.organization.id;
        const grants = primaryOrgId
          ? user.permissionGrants.filter((g) => g.organizationId === primaryOrgId)
          : [];
        const effective = resolveEffectivePermissionSet(
          BUSINESS_ROLE_PRESETS[primaryRole] ?? [],
          grants,
          PLATFORM_ONLY_PERMISSIONS,
        );

        items.push({
          id: user.id,
          accountKind: 'BUSINESS_USER',
          name: user.name,
          email: user.email,
          role: primaryMembership ? primaryMembership.role : 'UNASSIGNED',
          status: user.status,
          mustChangePassword: user.mustChangePassword,
          lastLoginAt: user.lastLoginAt,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
          assignedBusinessesCount: user.memberships.length,
          assignedBusinesses: user.memberships.map((m) => ({
            id: m.organization.id,
            name: m.organization.name,
            slug: m.organization.slug,
            role: m.role,
            status: m.status,
            locationAccessMode: m.locationAccessMode,
            assignedLocationsCount:
              m.locationAccessMode === LocationAccessMode.SELECTED_LOCATIONS
                ? m.locationAssignments.length
                : undefined,
            assignedLocations: m.locationAssignments
              .filter((la) => la.location)
              .map((la) => la.location!),
          })),
          effectivePermissionsCount: effective.length,
        });
      }
    }

    if (
      query.accountKind !== 'BUSINESS_USER' &&
      actorRole === PlatformRole.SUPER_ADMIN
    ) {
      const adminWhere: Prisma.PlatformAdminWhereInput = {
        role: { not: PlatformRole.SUPER_ADMIN },
        ...(query.status &&
        query.status !== 'ALL' &&
        query.status !== UserStatus.DEACTIVATED
          ? { status: query.status as PlatformAdminStatus }
          : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(query.organizationId
          ? {
              businessAssignments: {
                some: { organizationId: query.organizationId },
              },
            }
          : {}),
      };

      const admins = await this.prisma.platformAdmin.findMany({
        where: adminWhere,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          status: true,
          mustChangePassword: true,
          lastLoginAt: true,
          createdAt: true,
          updatedAt: true,
          permissionGrants: {
            select: { permissionKey: true, granted: true },
          },
          businessAssignments: {
            select: {
              organization: {
                select: { id: true, name: true, slug: true },
              },
            },
          },
        },
      });

      for (const pAdmin of admins) {
        if (query.status === UserStatus.DEACTIVATED) continue;
        const effective = resolveEffectivePermissionSet(
          PLATFORM_ROLE_PRESETS[pAdmin.role] ?? [],
          pAdmin.permissionGrants,
        );
        items.push({
          id: pAdmin.id,
          accountKind: 'PLATFORM_MANAGER',
          name: pAdmin.name,
          email: pAdmin.email,
          role: pAdmin.role,
          status: pAdmin.status,
          mustChangePassword: pAdmin.mustChangePassword,
          lastLoginAt: pAdmin.lastLoginAt,
          createdAt: pAdmin.createdAt,
          updatedAt: pAdmin.updatedAt,
          assignedBusinessesCount: pAdmin.businessAssignments.length,
          assignedBusinesses: pAdmin.businessAssignments.map((a) => ({
            id: a.organization.id,
            name: a.organization.name,
            slug: a.organization.slug,
          })),
          effectivePermissionsCount: effective.length,
        });
      }
    }

    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const total = items.length;
    const skip = (page - 1) * limit;
    const paged = items.slice(skip, skip + limit);

    return {
      items: paged,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async createManagedUser(
    actorAdminId: string,
    actorRole: PlatformRole,
    dto: CreateManagedUserDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    if (actorRole !== PlatformRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can create team accounts, assign businesses or locations, or grant permissions',
      );
    }

    const email = dto.email.trim().toLowerCase();
    const actorScope = await this.permissionsService.resolvePlatformAccessScope(
      actorAdminId,
      actorRole,
    );

    const businessPlans =
      (await this.normalizeAndValidateBusinessPlans(
        actorScope,
        dto.businessAssignments,
        dto.assignedBusinessIds ?? [],
      )) ?? [];
    const requestedBusinessIds = businessPlans.map((p) => p.organizationId);

    const passwordHash = await hashPassword(dto.temporaryPassword);
    const now = new Date();

    if (dto.accountKind === 'PLATFORM_MANAGER') {
      if (actorRole !== PlatformRole.SUPER_ADMIN) {
        throw new ForbiddenException(
          'Only SUPER_ADMIN can create platform manager accounts',
        );
      }

      if (dto.role !== PlatformRole.PLATFORM_MANAGER) {
        throw new ForbiddenException(
          'Only PLATFORM_MANAGER role can be provisioned through User Management; SUPER_ADMIN accounts must never be created here',
        );
      }

      if (dto.status === UserStatus.DEACTIVATED) {
        throw new BadRequestException(
          'Platform accounts support ACTIVE or SUSPENDED statuses',
        );
      }

      const targetAdminStatus =
        (dto.status as PlatformAdminStatus | undefined) ??
        PlatformAdminStatus.ACTIVE;

      const [existingAdmin, existingUserCollision] = await Promise.all([
        this.prisma.platformAdmin.findUnique({
          where: { email },
          select: { id: true },
        }),
        this.prisma.user.findUnique({
          where: { email },
          select: { id: true },
        }),
      ]);
      if (existingAdmin || existingUserCollision) {
        throw new ConflictException(
          'An account with this email already exists',
        );
      }

      const base = PLATFORM_ROLE_PRESETS[PlatformRole.PLATFORM_MANAGER];
      const desired =
        normalizeSelectedPermissions(dto.selectedPermissions, true) ?? [...base];
      const overrides = diffOverridesFromBase(base, desired);

      const created = await this.prisma.$transaction(async (tx) => {
        const admin = await tx.platformAdmin.create({
          data: {
            email,
            name: dto.name.trim(),
            passwordHash,
            role: PlatformRole.PLATFORM_MANAGER,
            status: targetAdminStatus,
            mustChangePassword: true,
          },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            status: true,
            mustChangePassword: true,
            lastLoginAt: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        if (overrides.length > 0) {
          await tx.platformPermissionGrant.createMany({
            data: overrides.map((o) => ({
              platformAdminId: admin.id,
              permissionKey: o.permissionKey,
              granted: o.granted,
              updatedByAdminId: actorAdminId,
            })),
          });
        }

        if (requestedBusinessIds.length > 0) {
          await tx.platformManagerBusinessAssignment.createMany({
            data: requestedBusinessIds.map((orgId) => ({
              platformAdminId: admin.id,
              organizationId: orgId,
              assignedByAdminId: actorAdminId,
            })),
          });
        }

        await tx.permissionChangeLog.create({
          data: {
            targetType: 'PLATFORM_ADMIN',
            targetPlatformAdminId: admin.id,
            actorType: AuditActorType.PLATFORM_ADMIN,
            actorPlatformAdminId: actorAdminId,
            newRole: PlatformRole.PLATFORM_MANAGER,
            addedPermissions: desired,
            removedPermissions: [],
            summary: `Provisioned PLATFORM_MANAGER with ${requestedBusinessIds.length} assigned business(es)`,
          },
        });

        await this.auditService.record(
          {
            actorType: AuditActorType.PLATFORM_ADMIN,
            platformAdminId: actorAdminId,
            action: 'PLATFORM_MANAGER_CREATED',
            resourceType: 'PlatformAdmin',
            resourceId: admin.id,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            metadata: {
              email: admin.email,
              role: admin.role,
              assignedBusinessCount: requestedBusinessIds.length,
              mustChangePassword: true,
            },
          },
          tx,
        );

        return admin;
      });

      await invalidateAnalyticsCache(this.redisService);

      return {
        accountKind: 'PLATFORM_MANAGER' as const,
        user: created,
        assignedBusinessIds: requestedBusinessIds,
        effectivePermissions: desired,
      };
    }

    // BUSINESS_USER creation
    if (!ASSIGNABLE_BUSINESS_ROLES.has(dto.role)) {
      throw new ForbiddenException(
        `Role "${dto.role}" cannot be assigned through business user management`,
      );
    }

    if (requestedBusinessIds.length === 0) {
      throw new BadRequestException(
        'At least one assigned business is required for a business user account',
      );
    }

    const [existingUser, existingAdminCollision] = await Promise.all([
      this.prisma.user.findUnique({
        where: { email },
        select: { id: true },
      }),
      this.prisma.platformAdmin.findUnique({
        where: { email },
        select: { id: true },
      }),
    ]);
    if (existingUser || existingAdminCollision) {
      throw new ConflictException(
        'An account with this email already exists',
      );
    }

    const targetRole = dto.role as OrganizationRole;
    const base = BUSINESS_ROLE_PRESETS[targetRole] ?? [];
    const desired =
      normalizeSelectedPermissions(dto.selectedPermissions, false) ?? [...base];

    // Prevent actor from granting permissions beyond their own authority
    if (actorRole !== PlatformRole.SUPER_ADMIN) {
      const actorSet = new Set<PermissionKey>(actorScope.effectivePermissions);
      const excess = desired.filter((perm) => !actorSet.has(perm));
      if (excess.length > 0) {
        throw new ForbiddenException(
          `Cannot grant permissions outside your own authority: ${excess.join(', ')}`,
        );
      }
    }

    const targetUserStatus =
      (dto.status as UserStatus | undefined) ?? UserStatus.ACTIVE;

    const overrides = diffOverridesFromBase(base, desired);
    const locationFlags = deriveLocationAssignmentFlags(desired);

    const createdUser = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          name: dto.name.trim(),
          passwordHash,
          isEmailVerified: true,
          emailVerifiedAt: now,
          status: targetUserStatus,
          mustChangePassword: true,
        },
        select: {
          id: true,
          email: true,
          name: true,
          status: true,
          isEmailVerified: true,
          mustChangePassword: true,
          lastLoginAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      for (const plan of businessPlans) {
        const { organizationId, locationAccessMode, locationIds } = plan;
        const membership = await tx.organizationMembership.create({
          data: {
            organizationId,
            userId: user.id,
            role: targetRole,
            status: MembershipStatus.ACTIVE,
            locationAccessMode,
            joinedAt: now,
          },
        });

        if (
          locationAccessMode === LocationAccessMode.SELECTED_LOCATIONS &&
          locationIds.length > 0
        ) {
          await tx.locationAssignment.createMany({
            data: locationIds.map((locationId) => ({
              organizationId,
              locationId,
              membershipId: membership.id,
              ...locationFlags,
              isActive: true,
            })),
          });
        }

        if (overrides.length > 0) {
          await tx.userPermissionGrant.createMany({
            data: overrides.map((o) => ({
              userId: user.id,
              organizationId,
              permissionKey: o.permissionKey,
              granted: o.granted,
              updatedByAdminId: actorAdminId,
            })),
          });
        }

        await tx.permissionChangeLog.create({
          data: {
            targetType: 'USER',
            targetUserId: user.id,
            organizationId,
            actorType: AuditActorType.PLATFORM_ADMIN,
            actorPlatformAdminId: actorAdminId,
            newRole: targetRole,
            addedPermissions: desired,
            removedPermissions: [],
            summary:
              locationAccessMode === LocationAccessMode.SELECTED_LOCATIONS
                ? `Provisioned ${targetRole} with ${locationIds.length} assigned location(s) and ${desired.length} permissions`
                : `Provisioned ${targetRole} with ALL_LOCATIONS and ${desired.length} permissions`,
          },
        });
      }

      await this.auditService.record(
        {
          actorType: AuditActorType.PLATFORM_ADMIN,
          platformAdminId: actorAdminId,
          organizationId: requestedBusinessIds[0],
          action: 'MANAGED_USER_CREATED',
          resourceType: 'User',
          resourceId: user.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            email: user.email,
            role: targetRole,
            status: targetUserStatus,
            assignedBusinessIds: requestedBusinessIds,
            locationAssignmentsSummary: businessPlans.map((p) => ({
              organizationId: p.organizationId,
              locationAccessMode: p.locationAccessMode,
              locationCount: p.locationIds.length,
            })),
            mustChangePassword: true,
          },
        },
        tx,
      );

      return user;
    });

    await invalidateAnalyticsCache(this.redisService);

    return {
      accountKind: 'BUSINESS_USER' as const,
      user: createdUser,
      role: targetRole,
      assignedBusinessIds: requestedBusinessIds,
      businessAssignments: businessPlans,
      effectivePermissions: desired,
    };
  }

  async getManagedUserDetails(
    actorAdminId: string,
    actorRole: PlatformRole,
    accountKind: ManagedAccountKind,
    targetId: string,
  ) {
    const actorScope = await this.permissionsService.resolvePlatformAccessScope(
      actorAdminId,
      actorRole,
    );

    if (accountKind === 'PLATFORM_MANAGER') {
      if (actorRole !== PlatformRole.SUPER_ADMIN) {
        throw new ForbiddenException(
          'Only SUPER_ADMIN can inspect platform manager accounts',
        );
      }
      const admin = await this.prisma.platformAdmin.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          status: true,
          mustChangePassword: true,
          passwordResetAt: true,
          lastLoginAt: true,
          createdAt: true,
          updatedAt: true,
          permissionGrants: {
            select: { permissionKey: true, granted: true },
          },
          businessAssignments: {
            select: {
              organization: {
                select: { id: true, name: true, slug: true, status: true },
              },
            },
          },
        },
      });
      if (!admin || admin.role === PlatformRole.SUPER_ADMIN) {
        throw new NotFoundException('Platform manager account not found');
      }

      const [changeHistory, recentActivity] = await Promise.all([
        this.prisma.permissionChangeLog.findMany({
          where: { targetPlatformAdminId: targetId },
          orderBy: { createdAt: 'desc' },
          take: 30,
        }),
        this.prisma.auditLog.findMany({
          where: {
            OR: [{ platformAdminId: targetId }, { resourceId: targetId }],
          },
          orderBy: { createdAt: 'desc' },
          take: 25,
          select: {
            id: true,
            actorType: true,
            action: true,
            resourceType: true,
            resourceId: true,
            ipAddress: true,
            metadata: true,
            createdAt: true,
          },
        }),
      ]);

      const resolved = await this.permissionsService.resolvePlatformAccessScope(
        admin.id,
        admin.role,
      );

      return {
        accountKind: 'PLATFORM_MANAGER' as const,
        user: {
          id: admin.id,
          name: admin.name,
          email: admin.email,
          role: admin.role,
          status: admin.status,
          mustChangePassword: admin.mustChangePassword,
          passwordResetAt: admin.passwordResetAt,
          lastLoginAt: admin.lastLoginAt,
          createdAt: admin.createdAt,
          updatedAt: admin.updatedAt,
        },
        assignedBusinesses: admin.businessAssignments.map((b) => ({
          id: b.organization.id,
          name: b.organization.name,
          slug: b.organization.slug,
          status: b.organization.status,
        })),
        basePermissions: [
          ...(PLATFORM_ROLE_PRESETS[admin.role] ?? []),
        ],
        overrides: admin.permissionGrants,
        effectivePermissions: resolved.effectivePermissions,
        permissionHistory: changeHistory,
        recentActivity,
      };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        isEmailVerified: true,
        mustChangePassword: true,
        passwordResetAt: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        memberships: {
          where: { status: { not: MembershipStatus.REVOKED } },
          select: {
            id: true,
            organizationId: true,
            role: true,
            status: true,
            locationAccessMode: true,
            joinedAt: true,
            organization: {
              select: { id: true, name: true, slug: true, status: true },
            },
            locationAssignments: {
              where: { isActive: true },
              select: {
                location: {
                  select: { id: true, name: true, address: true },
                },
              },
            },
          },
        },
        permissionGrants: {
          select: {
            organizationId: true,
            permissionKey: true,
            granted: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User account not found');
    }

    const visibleMemberships =
      !actorScope.unrestrictedBusinesses &&
      actorScope.assignedBusinessIds !== null
        ? user.memberships.filter((m) =>
            actorScope.assignedBusinessIds!.includes(m.organizationId),
          )
        : user.memberships;

    if (
      !actorScope.unrestrictedBusinesses &&
      visibleMemberships.length === 0
    ) {
      throw new ForbiddenException(
        'You do not have access to inspect users outside your assigned businesses',
      );
    }

    const primaryMembership = visibleMemberships[0];
    const primaryRole = primaryMembership?.role ?? OrganizationRole.BUSINESS_VIEWER;
    const primaryOrgGrants = primaryMembership
      ? user.permissionGrants.filter(
          (g) => g.organizationId === primaryMembership.organizationId,
        )
      : [];

    const effectivePermissions = resolveEffectivePermissionSet(
      BUSINESS_ROLE_PRESETS[primaryRole] ?? [],
      primaryOrgGrants,
      PLATFORM_ONLY_PERMISSIONS,
    );

    const [changeHistory, recentActivity] = await Promise.all([
      this.prisma.permissionChangeLog.findMany({
        where: { targetUserId: targetId, ...(!actorScope.unrestrictedBusinesses ? { organizationId: { in: actorScope.assignedBusinessIds ?? [] } } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.auditLog.findMany({
        where: { OR: [{ userId: targetId }, { resourceId: targetId }], ...(!actorScope.unrestrictedBusinesses ? { organizationId: { in: actorScope.assignedBusinessIds ?? [] } } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          actorType: true,
          organizationId: true,
          action: true,
          resourceType: true,
          resourceId: true,
          ipAddress: true,
          metadata: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      accountKind: 'BUSINESS_USER' as const,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: primaryMembership ? primaryMembership.role : 'UNASSIGNED',
        status: user.status,
        mustChangePassword: user.mustChangePassword,
        passwordResetAt: user.passwordResetAt,
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
      assignedBusinesses: visibleMemberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        status: m.organization.status,
        role: m.role,
        membershipStatus: m.status,
        locationAccessMode: m.locationAccessMode,
        assignedLocationsCount:
          m.locationAccessMode === LocationAccessMode.SELECTED_LOCATIONS
            ? m.locationAssignments.length
            : undefined,
        assignedLocations: m.locationAssignments
          .filter((la) => la.location)
          .map((la) => la.location!),
      })),
      basePermissions: [...(BUSINESS_ROLE_PRESETS[primaryRole] ?? [])],
      overrides: primaryOrgGrants.map(({ permissionKey, granted }) => ({
        permissionKey,
        granted,
      })),
      effectivePermissions,
      permissionHistory: changeHistory,
      recentActivity,
    };
  }

  async updateManagedUser(
    actorAdminId: string,
    actorRole: PlatformRole,
    accountKind: ManagedAccountKind,
    targetId: string,
    dto: UpdateManagedUserDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    if (actorAdminId === targetId) {
      throw new ForbiddenException(
        'Operators cannot modify their own account, role, or permissions',
      );
    }

    if (actorRole !== PlatformRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can update team accounts, assign businesses or locations, reset passwords, or edit permissions',
      );
    }

    const actorScope = await this.permissionsService.resolvePlatformAccessScope(
      actorAdminId,
      actorRole,
    );

    if (dto.temporaryPassword && actorRole !== PlatformRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can assign or reset user passwords',
      );
    }

    const newPasswordHash = dto.temporaryPassword
      ? await hashPassword(dto.temporaryPassword)
      : null;
    const now = new Date();

    if (accountKind === 'PLATFORM_MANAGER') {
      if (actorRole !== PlatformRole.SUPER_ADMIN) {
        throw new ForbiddenException(
          'Only SUPER_ADMIN can update platform manager accounts',
        );
      }

      const existing = await this.prisma.platformAdmin.findUnique({
        where: { id: targetId },
        include: {
          permissionGrants: { select: { permissionKey: true, granted: true } },
          businessAssignments: { select: { organizationId: true } },
        },
      });
      if (!existing) {
        throw new NotFoundException('Platform manager account not found');
      }
      await this.assertProtectedSuperAdminImmutable(existing.role);
      if (dto.role && dto.role !== PlatformRole.PLATFORM_MANAGER) {
        throw new ForbiddenException(
          'Cannot promote or reassign platform user to SUPER_ADMIN or restricted system roles',
        );
      }
      if (dto.status === UserStatus.DEACTIVATED) {
        throw new BadRequestException(
          'Platform accounts support ACTIVE or SUSPENDED statuses',
        );
      }

      const nextAdminBusinessPlans =
        await this.normalizeAndValidateBusinessPlans(
          actorScope,
          dto.businessAssignments,
          dto.assignedBusinessIds,
        );
      const nextAdminBusinessIds = nextAdminBusinessPlans?.map(
        (p) => p.organizationId,
      );

      const currentEffective = resolveEffectivePermissionSet(
        PLATFORM_ROLE_PRESETS[existing.role] ?? [],
        existing.permissionGrants,
      );
      const desiredPermissions = dto.selectedPermissions
        ? normalizeSelectedPermissions(dto.selectedPermissions, true)
        : undefined;

      const accessSecurityChanged =
        Boolean(nextAdminBusinessIds) ||
        Boolean(desiredPermissions) ||
        dto.status === PlatformAdminStatus.SUSPENDED ||
        Boolean(newPasswordHash);

      await this.prisma.$transaction(async (tx) => {
        await tx.platformAdmin.update({
          where: { id: targetId },
          data: {
            ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
            ...(dto.status !== undefined
              ? { status: dto.status as PlatformAdminStatus }
              : {}),
            ...(newPasswordHash
              ? {
                  passwordHash: newPasswordHash,
                  mustChangePassword: true,
                  passwordResetAt: now,
                }
              : {}),
            ...(accessSecurityChanged
              ? { sessionVersion: { increment: 1 } }
              : {}),
          },
        });

        if (nextAdminBusinessIds !== undefined) {
          await tx.platformManagerBusinessAssignment.deleteMany({
            where: { platformAdminId: targetId },
          });
          if (nextAdminBusinessIds.length > 0) {
            await tx.platformManagerBusinessAssignment.createMany({
              data: nextAdminBusinessIds.map((orgId) => ({
                platformAdminId: targetId,
                organizationId: orgId,
                assignedByAdminId: actorAdminId,
              })),
            });
          }
        }

        if (desiredPermissions) {
          const base = PLATFORM_ROLE_PRESETS[existing.role] ?? [];
          const overrides = diffOverridesFromBase(base, desiredPermissions);
          await tx.platformPermissionGrant.deleteMany({
            where: { platformAdminId: targetId },
          });
          if (overrides.length > 0) {
            await tx.platformPermissionGrant.createMany({
              data: overrides.map((o) => ({
                platformAdminId: targetId,
                permissionKey: o.permissionKey,
                granted: o.granted,
                updatedByAdminId: actorAdminId,
              })),
            });
          }

          const prevSet = new Set(currentEffective);
          const nextSet = new Set(desiredPermissions);
          const added = desiredPermissions.filter((p) => !prevSet.has(p));
          const removed = currentEffective.filter((p) => !nextSet.has(p));
          if (added.length > 0 || removed.length > 0) {
            await tx.permissionChangeLog.create({
              data: {
                targetType: 'PLATFORM_ADMIN',
                targetPlatformAdminId: targetId,
                actorType: AuditActorType.PLATFORM_ADMIN,
                actorPlatformAdminId: actorAdminId,
                previousRole: existing.role,
                newRole: existing.role,
                addedPermissions: added,
                removedPermissions: removed,
                summary: `Updated platform permissions (+${added.length}/-${removed.length})`,
              },
            });
          }
        }

        if (accessSecurityChanged) {
          await tx.platformRefreshSession.updateMany({
            where: { platformAdminId: targetId, revokedAt: null },
            data: { revokedAt: now },
          });
        }

        await this.auditService.record(
          {
            actorType: AuditActorType.PLATFORM_ADMIN,
            platformAdminId: actorAdminId,
            action: newPasswordHash
              ? 'PLATFORM_MANAGER_PASSWORD_RESET'
              : 'PLATFORM_MANAGER_UPDATED',
            resourceType: 'PlatformAdmin',
            resourceId: targetId,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            metadata: {
              updatedFields: Object.keys(dto).filter(
                (k) => k !== 'temporaryPassword',
              ),
              passwordReset: Boolean(newPasswordHash),
              sessionInvalidated: accessSecurityChanged,
            },
          },
          tx,
        );
      });

      await invalidateAnalyticsCache(this.redisService);

      return this.getManagedUserDetails(
        actorAdminId,
        actorRole,
        'PLATFORM_MANAGER',
        targetId,
      );
    }

    // BUSINESS_USER update
    const existingUser = await this.prisma.user.findUnique({
      where: { id: targetId },
      include: {
        memberships: {
          where: { status: { not: MembershipStatus.REVOKED } },
          select: {
            id: true,
            organizationId: true,
            role: true,
            locationAccessMode: true,
            locationAssignments: {
              where: { isActive: true },
              select: { locationId: true },
            },
          },
        },
        permissionGrants: {
          select: { organizationId: true, permissionKey: true, granted: true },
        },
      },
    });
    if (!existingUser) {
      throw new NotFoundException('User account not found');
    }

    const normalizedPlans = await this.normalizeAndValidateBusinessPlans(
      actorScope,
      dto.businessAssignments,
      dto.assignedBusinessIds,
    );

    if (
      !actorScope.unrestrictedBusinesses &&
      actorScope.assignedBusinessIds !== null
    ) {
      const hasSharedOrg = existingUser.memberships.some((m) =>
        actorScope.assignedBusinessIds!.includes(m.organizationId),
      );
      if (!hasSharedOrg) {
        throw new ForbiddenException(
          'You cannot modify a user outside your assigned businesses',
        );
      }
      if (normalizedPlans) {
        const nextOrgSet = new Set(normalizedPlans.map((p) => p.organizationId));
        const unownedRemoval = existingUser.memberships.find(
          (m) =>
            !actorScope.assignedBusinessIds!.includes(m.organizationId) &&
            !nextOrgSet.has(m.organizationId),
        );
        if (unownedRemoval) {
          throw new ForbiddenException(
            'You cannot remove a user from businesses outside your own scope',
          );
        }
      }
    }

    if (dto.role && !ASSIGNABLE_BUSINESS_ROLES.has(dto.role)) {
      throw new ForbiddenException(
        `Role "${dto.role}" cannot be assigned through business user management`,
      );
    }

    const effectivePlans: NormalizedBusinessPlanItem[] =
      normalizedPlans ??
      existingUser.memberships.map((m) => ({
        organizationId: m.organizationId,
        locationAccessMode: m.locationAccessMode ?? LocationAccessMode.ALL_LOCATIONS,
        locationIds: m.locationAssignments.map((la) => la.locationId),
      }));

    const nextBusinessIds = effectivePlans.map((p) => p.organizationId);

    const currentRole =
      existingUser.memberships[0]?.role ?? OrganizationRole.BUSINESS_VIEWER;
    const nextRole = (dto.role as OrganizationRole | undefined) ?? currentRole;

    const primaryOrgId = existingUser.memberships[0]?.organizationId;
    const currentGrants = primaryOrgId
      ? existingUser.permissionGrants.filter(
          (g) => g.organizationId === primaryOrgId,
        )
      : [];
    const currentEffective = resolveEffectivePermissionSet(
      BUSINESS_ROLE_PRESETS[currentRole] ?? [],
      currentGrants,
      PLATFORM_ONLY_PERMISSIONS,
    );

    const desiredPermissions = dto.selectedPermissions
      ? normalizeSelectedPermissions(dto.selectedPermissions, false)
      : dto.role
        ? [...(BUSINESS_ROLE_PRESETS[nextRole] ?? [])]
        : undefined;

    if (desiredPermissions && actorRole !== PlatformRole.SUPER_ADMIN) {
      const actorSet = new Set<PermissionKey>(actorScope.effectivePermissions);
      const excess = desiredPermissions.filter((perm) => !actorSet.has(perm));
      if (excess.length > 0) {
        throw new ForbiddenException(
          `Cannot grant permissions outside your own authority: ${excess.join(', ')}`,
        );
      }
    }

    const effectiveForLocationFlags = desiredPermissions ?? currentEffective;
    const locationFlags = deriveLocationAssignmentFlags(
      effectiveForLocationFlags,
    );

    const accessSecurityChanged =
      Boolean(dto.role) ||
      Boolean(desiredPermissions) ||
      Boolean(normalizedPlans) ||
      dto.status === UserStatus.SUSPENDED ||
      dto.status === UserStatus.DEACTIVATED ||
      Boolean(newPasswordHash);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: targetId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.status !== undefined
            ? { status: dto.status as UserStatus }
            : {}),
          ...(newPasswordHash
            ? {
                passwordHash: newPasswordHash,
                mustChangePassword: true,
                passwordResetAt: now,
              }
            : {}),
          ...(accessSecurityChanged
            ? { sessionVersion: { increment: 1 } }
            : {}),
        },
      });

      const currentMembershipsByOrg = new Map(
        existingUser.memberships.map((m) => [m.organizationId, m]),
      );
      const nextOrgIds = new Set(nextBusinessIds);

      for (const [removedOrgId, prevMembership] of currentMembershipsByOrg) {
        if (!nextOrgIds.has(removedOrgId)) {
          await tx.locationAssignment.deleteMany({
            where: { organizationId: removedOrgId, membershipId: prevMembership.id },
          });
          await tx.organizationMembership.updateMany({
            where: { organizationId: removedOrgId, userId: targetId },
            data: { status: MembershipStatus.REVOKED },
          });
          await tx.userPermissionGrant.deleteMany({
            where: { organizationId: removedOrgId, userId: targetId },
          });
          await tx.permissionChangeLog.create({
            data: {
              targetType: 'USER',
              targetUserId: targetId,
              organizationId: removedOrgId,
              actorType: AuditActorType.PLATFORM_ADMIN,
              actorPlatformAdminId: actorAdminId,
              previousRole: prevMembership.role,
              removedPermissions: currentEffective,
              summary: 'Revoked business membership and location assignments',
            },
          });
        }
      }

      for (const plan of effectivePlans) {
        const { organizationId: orgId, locationAccessMode, locationIds } = plan;
        const membership = await tx.organizationMembership.upsert({
          where: {
            organizationId_userId: { organizationId: orgId, userId: targetId },
          },
          create: {
            organizationId: orgId,
            userId: targetId,
            role: nextRole,
            status: MembershipStatus.ACTIVE,
            locationAccessMode,
            joinedAt: now,
          },
          update: {
            role: nextRole,
            status: MembershipStatus.ACTIVE,
            ...(normalizedPlans ? { locationAccessMode } : {}),
          },
        });

        const prevMembership = currentMembershipsByOrg.get(orgId);
        const prevLocIds = new Set(
          prevMembership?.locationAssignments.map((la) => la.locationId) ?? [],
        );
        const locationPlanChanged =
          Boolean(normalizedPlans) &&
          (prevMembership?.locationAccessMode !== locationAccessMode ||
            prevLocIds.size !== locationIds.length ||
            locationIds.some((id) => !prevLocIds.has(id)));

        if (locationPlanChanged || desiredPermissions || dto.role) {
          if (
            locationPlanChanged ||
            ((desiredPermissions || dto.role) &&
              locationAccessMode === LocationAccessMode.SELECTED_LOCATIONS)
          ) {
            await tx.locationAssignment.deleteMany({
              where: { organizationId: orgId, membershipId: membership.id },
            });
            if (
              locationAccessMode === LocationAccessMode.SELECTED_LOCATIONS &&
              locationIds.length > 0
            ) {
              await tx.locationAssignment.createMany({
                data: locationIds.map((locationId) => ({
                  organizationId: orgId,
                  locationId,
                  membershipId: membership.id,
                  ...locationFlags,
                  isActive: true,
                })),
              });
            }
          }

          if (locationPlanChanged) {
            await tx.permissionChangeLog.create({
              data: {
                targetType: 'USER',
                targetUserId: targetId,
                organizationId: orgId,
                actorType: AuditActorType.PLATFORM_ADMIN,
                actorPlatformAdminId: actorAdminId,
                previousRole: prevMembership?.role ?? currentRole,
                newRole: nextRole,
                summary:
                  locationAccessMode === LocationAccessMode.SELECTED_LOCATIONS
                    ? `Updated location scope to ${locationIds.length} explicit location(s)`
                    : 'Updated location scope to ALL_LOCATIONS',
              },
            });
          }
        }

        if (desiredPermissions) {
          const base = BUSINESS_ROLE_PRESETS[nextRole] ?? [];
          const overrides = diffOverridesFromBase(base, desiredPermissions);
          await tx.userPermissionGrant.deleteMany({
            where: { userId: targetId, organizationId: orgId },
          });
          if (overrides.length > 0) {
            await tx.userPermissionGrant.createMany({
              data: overrides.map((o) => ({
                userId: targetId,
                organizationId: orgId,
                permissionKey: o.permissionKey,
                granted: o.granted,
                updatedByAdminId: actorAdminId,
              })),
            });
          }

          const prevSet = new Set(currentEffective);
          const nextSet = new Set(desiredPermissions);
          const added = desiredPermissions.filter((p) => !prevSet.has(p));
          const removed = currentEffective.filter((p) => !nextSet.has(p));

          if (added.length > 0 || removed.length > 0 || nextRole !== currentRole) {
            await tx.permissionChangeLog.create({
              data: {
                targetType: 'USER',
                targetUserId: targetId,
                organizationId: orgId,
                actorType: AuditActorType.PLATFORM_ADMIN,
                actorPlatformAdminId: actorAdminId,
                previousRole: currentRole,
                newRole: nextRole,
                addedPermissions: added,
                removedPermissions: removed,
                summary: `Updated role/permissions (${currentRole} -> ${nextRole}, +${added.length}/-${removed.length})`,
              },
            });
          }
        }
      }

      if (accessSecurityChanged) {
        await tx.refreshSession.updateMany({
          where: { userId: targetId, revokedAt: null },
          data: { revokedAt: now },
        });
      }

      await this.auditService.record(
        {
          actorType: AuditActorType.PLATFORM_ADMIN,
          platformAdminId: actorAdminId,
          organizationId: nextBusinessIds[0] ?? primaryOrgId,
          action: newPasswordHash
            ? 'MANAGED_USER_PASSWORD_RESET'
            : dto.status
              ? `MANAGED_USER_STATUS_${dto.status}`
              : 'MANAGED_USER_UPDATED',
          resourceType: 'User',
          resourceId: targetId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            updatedFields: Object.keys(dto).filter(
              (k) => k !== 'temporaryPassword',
            ),
            role: nextRole,
            assignedBusinessCount: nextBusinessIds.length,
            locationAssignmentsSummary: effectivePlans.map((p) => ({
              organizationId: p.organizationId,
              locationAccessMode: p.locationAccessMode,
              locationCount: p.locationIds.length,
            })),
            passwordReset: Boolean(newPasswordHash),
            sessionInvalidated: accessSecurityChanged,
          },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);

    return this.getManagedUserDetails(
      actorAdminId,
      actorRole,
      'BUSINESS_USER',
      targetId,
    );
  }

  async revokeManagedAccess(
    actorAdminId: string,
    actorRole: PlatformRole,
    accountKind: ManagedAccountKind,
    targetId: string,
    dto: RevokeManagedAccessDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    if (actorAdminId === targetId) {
      throw new ForbiddenException(
        'Operators cannot revoke their own access',
      );
    }

    if (actorRole !== PlatformRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can revoke team account access',
      );
    }

    const actorScope = await this.permissionsService.resolvePlatformAccessScope(
      actorAdminId,
      actorRole,
    );
    const now = new Date();

    if (accountKind === 'PLATFORM_MANAGER') {
      if (actorRole !== PlatformRole.SUPER_ADMIN) {
        throw new ForbiddenException(
          'Only SUPER_ADMIN can revoke platform manager access',
        );
      }

      const existing = await this.prisma.platformAdmin.findUnique({
        where: { id: targetId },
        select: { id: true, role: true },
      });
      if (!existing) {
        throw new NotFoundException('Platform manager account not found');
      }
      await this.assertProtectedSuperAdminImmutable(existing.role);

      await this.prisma.$transaction(async (tx) => {
        if (dto.revokeAll) {
          await tx.platformAdmin.update({
            where: { id: targetId },
            data: {
              status: PlatformAdminStatus.SUSPENDED,
              sessionVersion: { increment: 1 },
            },
          });
          await tx.platformManagerBusinessAssignment.deleteMany({
            where: { platformAdminId: targetId },
          });
        } else if (dto.organizationId) {
          await tx.platformAdmin.update({
            where: { id: targetId },
            data: { sessionVersion: { increment: 1 } },
          });
          await tx.platformManagerBusinessAssignment.deleteMany({
            where: {
              platformAdminId: targetId,
              organizationId: dto.organizationId,
            },
          });
        } else {
          throw new BadRequestException(
            'Provide organizationId or set revokeAll=true',
          );
        }

        await tx.platformRefreshSession.updateMany({
          where: { platformAdminId: targetId, revokedAt: null },
          data: { revokedAt: now },
        });

        await this.auditService.record(
          {
            actorType: AuditActorType.PLATFORM_ADMIN,
            platformAdminId: actorAdminId,
            organizationId: dto.organizationId,
            action: 'PLATFORM_MANAGER_ACCESS_REVOKED',
            resourceType: 'PlatformAdmin',
            resourceId: targetId,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            metadata: {
              revokeAll: Boolean(dto.revokeAll),
              organizationId: dto.organizationId ?? null,
              sessionInvalidated: true,
            },
          },
          tx,
        );
      });

      await invalidateAnalyticsCache(this.redisService);

      return { revoked: true };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: {
        id: true,
        memberships: {
          where: { status: { not: MembershipStatus.REVOKED } },
          select: { id: true, organizationId: true },
        },
      },
    });
    if (!user) {
      throw new NotFoundException('User account not found');
    }

    if (
      !actorScope.unrestrictedBusinesses &&
      actorScope.assignedBusinessIds !== null
    ) {
      const assignedSet = new Set(actorScope.assignedBusinessIds);
      const hasSharedOrg = user.memberships.some((m) =>
        assignedSet.has(m.organizationId),
      );
      if (!hasSharedOrg) {
        throw new ForbiddenException(
          'You cannot revoke access for a user outside your assigned businesses',
        );
      }
      if (dto.organizationId && !assignedSet.has(dto.organizationId)) {
        throw new ForbiddenException(
          'You cannot revoke user access for a business outside your own scope',
        );
      }
      if (
        dto.revokeAll &&
        user.memberships.some((m) => !assignedSet.has(m.organizationId))
      ) {
        throw new ForbiddenException(
          'Cannot revoke global account access while the user belongs to businesses outside your scope',
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      if (dto.revokeAll) {
        const memIds = user.memberships.map((m) => m.id);
        if (memIds.length > 0) {
          await tx.locationAssignment.deleteMany({
            where: { membershipId: { in: memIds } },
          });
        }
        await tx.user.update({
          where: { id: targetId },
          data: {
            status: UserStatus.DEACTIVATED,
            sessionVersion: { increment: 1 },
          },
        });
        await tx.organizationMembership.updateMany({
          where: { userId: targetId },
          data: { status: MembershipStatus.REVOKED },
        });
        await tx.userPermissionGrant.deleteMany({
          where: { userId: targetId },
        });
      } else if (dto.organizationId) {
        const memIds = user.memberships
          .filter((m) => m.organizationId === dto.organizationId)
          .map((m) => m.id);
        if (memIds.length > 0) {
          await tx.locationAssignment.deleteMany({
            where: {
              organizationId: dto.organizationId,
              membershipId: { in: memIds },
            },
          });
        }
        await tx.user.update({
          where: { id: targetId },
          data: { sessionVersion: { increment: 1 } },
        });
        await tx.organizationMembership.updateMany({
          where: { organizationId: dto.organizationId, userId: targetId },
          data: { status: MembershipStatus.REVOKED },
        });
        await tx.userPermissionGrant.deleteMany({
          where: { organizationId: dto.organizationId, userId: targetId },
        });
      } else {
        throw new BadRequestException(
          'Provide organizationId or set revokeAll=true',
        );
      }

      await tx.refreshSession.updateMany({
        where: { userId: targetId, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.permissionChangeLog.create({
        data: {
          targetType: 'USER',
          targetUserId: targetId,
          organizationId: dto.organizationId ?? null,
          actorType: AuditActorType.PLATFORM_ADMIN,
          actorPlatformAdminId: actorAdminId,
          summary: dto.revokeAll
            ? 'Revoked all user memberships, location assignments, permissions, and active sessions'
            : 'Revoked user access and location assignments for business workspace',
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.PLATFORM_ADMIN,
          platformAdminId: actorAdminId,
          organizationId: dto.organizationId,
          action: 'MANAGED_USER_ACCESS_REVOKED',
          resourceType: 'User',
          resourceId: targetId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            revokeAll: Boolean(dto.revokeAll),
            organizationId: dto.organizationId ?? null,
            sessionInvalidated: true,
          },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);

    return { revoked: true };
  }
}
