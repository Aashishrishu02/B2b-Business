import { OrganizationRole, PlatformRole } from '../../generated/prisma/enums.js';

export const IS_PUBLIC_KEY = 'isPublic';
export const IS_PLATFORM_ROUTE_KEY = 'isPlatformRoute';
export const ORG_ROLES_KEY = 'orgRoles';
export const PLATFORM_ROLES_KEY = 'platformRoles';
export const SKIP_RESPONSE_ENVELOPE_KEY = 'skipResponseEnvelope';

export const ORGANIZATION_ROLE_RANK: Record<OrganizationRole, number> = {
  [OrganizationRole.VIEWER]: 1,
  [OrganizationRole.STAFF]: 2,
  [OrganizationRole.MANAGER]: 3,
  [OrganizationRole.ADMIN]: 4,
  [OrganizationRole.OWNER]: 5,
};

export const PLATFORM_ROLE_RANK: Record<PlatformRole, number> = {
  [PlatformRole.SUPPORT]: 1,
  [PlatformRole.PLATFORM_ADMIN]: 2,
  [PlatformRole.SUPER_ADMIN]: 3,
};

export function hasOrganizationRole(
  actualRole: OrganizationRole,
  allowedRoles: OrganizationRole[],
): boolean {
  if (allowedRoles.length === 0) {
    return true;
  }
  return allowedRoles.includes(actualRole);
}

export function hasMinimumOrganizationRole(
  actualRole: OrganizationRole,
  minimumRole: OrganizationRole,
): boolean {
  return ORGANIZATION_ROLE_RANK[actualRole] >= ORGANIZATION_ROLE_RANK[minimumRole];
}
