import { OrganizationRole, PlatformRole } from '../../generated/prisma/enums.js';

export const IS_PUBLIC_KEY = 'isPublic';
export const IS_PLATFORM_ROUTE_KEY = 'isPlatformRoute';
export const ORG_ROLES_KEY = 'orgRoles';
export const PLATFORM_ROLES_KEY = 'platformRoles';
export const REQUIRED_PERMISSIONS_KEY = 'requiredPermissions';
export const ALLOW_PASSWORD_CHANGE_KEY = 'allowPasswordChange';
export const SKIP_RESPONSE_ENVELOPE_KEY = 'skipResponseEnvelope';

export const ORGANIZATION_ROLE_RANK: Record<OrganizationRole, number> = {
  [OrganizationRole.VIEWER]: 1,
  [OrganizationRole.BUSINESS_VIEWER]: 1,
  [OrganizationRole.STAFF]: 2,
  [OrganizationRole.BUSINESS_STAFF]: 2,
  [OrganizationRole.MANAGER]: 3,
  [OrganizationRole.BUSINESS_MANAGER]: 3,
  [OrganizationRole.ADMIN]: 4,
  [OrganizationRole.OWNER]: 5,
};

export const EQUIVALENT_ORGANIZATION_ROLES: Record<
  OrganizationRole,
  OrganizationRole[]
> = {
  [OrganizationRole.VIEWER]: [
    OrganizationRole.VIEWER,
    OrganizationRole.BUSINESS_VIEWER,
  ],
  [OrganizationRole.BUSINESS_VIEWER]: [
    OrganizationRole.VIEWER,
    OrganizationRole.BUSINESS_VIEWER,
  ],
  [OrganizationRole.STAFF]: [
    OrganizationRole.STAFF,
    OrganizationRole.BUSINESS_STAFF,
  ],
  [OrganizationRole.BUSINESS_STAFF]: [
    OrganizationRole.STAFF,
    OrganizationRole.BUSINESS_STAFF,
  ],
  [OrganizationRole.MANAGER]: [
    OrganizationRole.MANAGER,
    OrganizationRole.BUSINESS_MANAGER,
  ],
  [OrganizationRole.BUSINESS_MANAGER]: [
    OrganizationRole.MANAGER,
    OrganizationRole.BUSINESS_MANAGER,
  ],
  [OrganizationRole.ADMIN]: [OrganizationRole.ADMIN],
  [OrganizationRole.OWNER]: [OrganizationRole.OWNER],
};

export const PLATFORM_ROLE_RANK: Record<PlatformRole, number> = {
  [PlatformRole.SUPPORT]: 1,
  [PlatformRole.PLATFORM_MANAGER]: 2,
  [PlatformRole.PLATFORM_ADMIN]: 3,
  [PlatformRole.SUPER_ADMIN]: 4,
};

export function hasOrganizationRole(
  actualRole: OrganizationRole,
  allowedRoles: OrganizationRole[],
): boolean {
  if (allowedRoles.length === 0) {
    return true;
  }
  const equivalents = EQUIVALENT_ORGANIZATION_ROLES[actualRole] ?? [actualRole];
  return allowedRoles.some((allowed) => equivalents.includes(allowed));
}

export function hasMinimumOrganizationRole(
  actualRole: OrganizationRole,
  minimumRole: OrganizationRole,
): boolean {
  return ORGANIZATION_ROLE_RANK[actualRole] >= ORGANIZATION_ROLE_RANK[minimumRole];
}
