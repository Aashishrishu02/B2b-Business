import { ForbiddenException, Injectable } from '@nestjs/common';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  AgencyClientStatus,
  MembershipStatus,
  OrganizationRole,
  OrganizationType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type LocationPermissionAction =
  | 'canView'
  | 'canSync'
  | 'canDraftReply'
  | 'canPublishReply'
  | 'canManageSettings';

export interface LocationPermissionFlags {
  canView: boolean;
  canSync: boolean;
  canDraftReply: boolean;
  canPublishReply: boolean;
  canManageSettings: boolean;
}

export interface ResolvedLocationScope {
  unrestricted: boolean;
  allowedLocationIds: string[] | null;
  allowedClientIds: string[] | null;
  permissionsByLocationId: Map<string, LocationPermissionFlags>;
}

const FULL_PERMISSIONS: LocationPermissionFlags = {
  canView: true,
  canSync: true,
  canDraftReply: true,
  canPublishReply: true,
  canManageSettings: true,
};

function mergeFlags(
  existing: LocationPermissionFlags | undefined,
  incoming: LocationPermissionFlags,
): LocationPermissionFlags {
  if (!existing) return { ...incoming };
  return {
    canView: existing.canView || incoming.canView,
    canSync: existing.canSync || incoming.canSync,
    canDraftReply: existing.canDraftReply || incoming.canDraftReply,
    canPublishReply: existing.canPublishReply || incoming.canPublishReply,
    canManageSettings:
      existing.canManageSettings || incoming.canManageSettings,
  };
}

@Injectable()
export class TenantAccessPolicyService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveLocationAccessScope(
    org: Pick<
      OrganizationContext,
      'organizationId' | 'organizationType' | 'membershipId' | 'role'
    >,
    userId: string,
  ): Promise<ResolvedLocationScope> {
    if (
      org.role === OrganizationRole.OWNER ||
      org.role === OrganizationRole.ADMIN
    ) {
      return {
        unrestricted: true,
        allowedLocationIds: null,
        allowedClientIds: null,
        permissionsByLocationId: new Map(),
      };
    }

    const [memberAssignments, clientMemberships, orgAssignmentCount] =
      await Promise.all([
        this.prisma.locationAssignment.findMany({
          where: {
            organizationId: org.organizationId,
            membershipId: org.membershipId,
            isActive: true,
          },
        }),
        this.prisma.clientMembership.findMany({
          where: {
            organizationId: org.organizationId,
            userId,
            status: MembershipStatus.ACTIVE,
            agencyClient: {
              status: {
                in: [AgencyClientStatus.ACTIVE, AgencyClientStatus.INVITED],
              },
            },
          },
        }),
        this.prisma.locationAssignment.count({
          where: { organizationId: org.organizationId, isActive: true },
        }),
      ]);

    const permissionsByLocationId = new Map<string, LocationPermissionFlags>();

    for (const assignment of memberAssignments) {
      if (!assignment.canView) continue;
      permissionsByLocationId.set(
        assignment.locationId,
        mergeFlags(permissionsByLocationId.get(assignment.locationId), {
          canView: assignment.canView,
          canSync: assignment.canSync,
          canDraftReply: assignment.canDraftReply,
          canPublishReply: assignment.canPublishReply,
          canManageSettings: assignment.canManageSettings,
        }),
      );
    }

    const allowedClientIds = clientMemberships.map((m) => m.agencyClientId);

    if (allowedClientIds.length > 0) {
      const clientById = new Map(
        clientMemberships.map((m) => [m.agencyClientId, m]),
      );

      const [directClientLocations, clientAssignments] = await Promise.all([
        this.prisma.location.findMany({
          where: {
            organizationId: org.organizationId,
            agencyClientId: { in: allowedClientIds },
          },
          select: { id: true, agencyClientId: true },
        }),
        this.prisma.locationAssignment.findMany({
          where: {
            organizationId: org.organizationId,
            agencyClientId: { in: allowedClientIds },
            isActive: true,
          },
        }),
      ]);

      for (const loc of directClientLocations) {
        if (!loc.agencyClientId) continue;
        const membership = clientById.get(loc.agencyClientId);
        if (!membership) continue;
        permissionsByLocationId.set(
          loc.id,
          mergeFlags(permissionsByLocationId.get(loc.id), {
            canView: membership.canViewAnalytics || membership.canViewReviews,
            canSync: membership.canTriggerSync,
            canDraftReply: membership.canDraftReplies,
            canPublishReply: membership.canPublishReplies,
            canManageSettings: membership.canManageConnections,
          }),
        );
      }

      for (const assignment of clientAssignments) {
        if (!assignment.agencyClientId || !assignment.canView) continue;
        const membership = clientById.get(assignment.agencyClientId);
        if (!membership) continue;
        permissionsByLocationId.set(
          assignment.locationId,
          mergeFlags(permissionsByLocationId.get(assignment.locationId), {
            canView:
              assignment.canView &&
              (membership.canViewAnalytics || membership.canViewReviews),
            canSync: assignment.canSync || membership.canTriggerSync,
            canDraftReply:
              assignment.canDraftReply || membership.canDraftReplies,
            canPublishReply:
              assignment.canPublishReply || membership.canPublishReplies,
            canManageSettings:
              assignment.canManageSettings || membership.canManageConnections,
          }),
        );
      }
    }

    const mustRestrict =
      org.organizationType === OrganizationType.AGENCY ||
      clientMemberships.length > 0 ||
      memberAssignments.length > 0 ||
      orgAssignmentCount > 0;

    if (!mustRestrict) {
      return {
        unrestricted: true,
        allowedLocationIds: null,
        allowedClientIds: null,
        permissionsByLocationId,
      };
    }

    return {
      unrestricted: false,
      allowedLocationIds: Array.from(permissionsByLocationId.keys()),
      allowedClientIds,
      permissionsByLocationId,
    };
  }

  async assertLocationPermission(
    org: Pick<
      OrganizationContext,
      'organizationId' | 'organizationType' | 'membershipId' | 'role'
    >,
    userId: string,
    locationId: string,
    action: LocationPermissionAction,
  ): Promise<LocationPermissionFlags> {
    if (
      org.role === OrganizationRole.OWNER ||
      org.role === OrganizationRole.ADMIN
    ) {
      return FULL_PERMISSIONS;
    }

    const scope = await this.resolveLocationAccessScope(org, userId);

    if (scope.unrestricted) {
      // Fallback role permissions for unsegmented BUSINESS workspaces
      const roleFlags: LocationPermissionFlags = {
        canView: true,
        canSync: org.role === OrganizationRole.MANAGER,
        canDraftReply:
          org.role === OrganizationRole.MANAGER ||
          org.role === OrganizationRole.STAFF,
        canPublishReply: org.role === OrganizationRole.MANAGER,
        canManageSettings: false,
      };
      if (!roleFlags[action]) {
        throw new ForbiddenException(
          `Your role (${org.role}) does not permit ${action} on this location`,
        );
      }
      return roleFlags;
    }

    const flags = scope.permissionsByLocationId.get(locationId);
    if (!flags || !flags[action]) {
      throw new ForbiddenException(
        `Missing location assignment permission (${action}) for location ${locationId}`,
      );
    }

    return flags;
  }

  async canManageClientConnection(
    org: Pick<
      OrganizationContext,
      'organizationId' | 'organizationType' | 'membershipId' | 'role'
    >,
    userId: string,
    agencyClientId?: string,
  ): Promise<boolean> {
    if (
      org.role === OrganizationRole.OWNER ||
      org.role === OrganizationRole.ADMIN
    ) {
      return true;
    }

    if (!agencyClientId) {
      return false;
    }

    const membership = await this.prisma.clientMembership.findUnique({
      where: {
        agencyClientId_userId: {
          agencyClientId,
          userId,
        },
      },
      select: {
        organizationId: true,
        status: true,
        canManageConnections: true,
        agencyClient: {
          select: { status: true },
        },
      },
    });

    return Boolean(
      membership &&
        membership.organizationId === org.organizationId &&
        membership.status === MembershipStatus.ACTIVE &&
        membership.canManageConnections &&
        membership.agencyClient.status !== AgencyClientStatus.DISCONNECTED,
    );
  }

  async canSyncClient(
    org: Pick<
      OrganizationContext,
      'organizationId' | 'organizationType' | 'membershipId' | 'role'
    >,
    userId: string,
    agencyClientId?: string | null,
  ): Promise<boolean> {
    if (
      org.role === OrganizationRole.OWNER ||
      org.role === OrganizationRole.ADMIN
    ) {
      return true;
    }

    if (org.role === OrganizationRole.VIEWER || org.role === OrganizationRole.STAFF) {
      if (!agencyClientId) {
        return false;
      }
    }

    if (agencyClientId) {
      const clientMembership = await this.prisma.clientMembership.findUnique({
        where: {
          agencyClientId_userId: {
            agencyClientId,
            userId,
          },
        },
        select: {
          organizationId: true,
          status: true,
          canTriggerSync: true,
          canManageConnections: true,
          agencyClient: { select: { status: true } },
        },
      });
      if (
        clientMembership &&
        clientMembership.organizationId === org.organizationId &&
        clientMembership.status === MembershipStatus.ACTIVE &&
        (clientMembership.canTriggerSync || clientMembership.canManageConnections) &&
        clientMembership.agencyClient.status !== AgencyClientStatus.DISCONNECTED
      ) {
        return true;
      }
    }

    if (org.role === OrganizationRole.MANAGER) {
      const scope = await this.resolveLocationAccessScope(org, userId);
      if (scope.unrestricted) {
        return true;
      }
      if (
        agencyClientId &&
        scope.allowedClientIds &&
        scope.allowedClientIds.includes(agencyClientId)
      ) {
        return true;
      }
    }

    return false;
  }
}
