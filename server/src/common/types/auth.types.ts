import type { Request } from 'express';
import type {
  LocationAccessMode,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PlatformAdminStatus,
  PlatformRole,
  UserStatus,
} from '../../generated/prisma/enums.js';
import type { PermissionKey } from '../constants/permissions.constants.js';

export interface UserAccessTokenPayload {
  sub: string;
  email: string;
  tokenType: 'access';
  scope: 'user';
  jti: string;
  sv?: number;
}

export interface UserRefreshTokenPayload {
  sub: string;
  sessionId: string;
  familyId: string;
  tokenType: 'refresh';
  scope: 'user';
  jti: string;
}

export interface PlatformAccessTokenPayload {
  sub: string;
  email: string;
  role: PlatformRole;
  tokenType: 'access';
  scope: 'platform';
  jti: string;
  sv?: number;
}

export interface PlatformRefreshTokenPayload {
  sub: string;
  sessionId: string;
  familyId: string;
  tokenType: 'refresh';
  scope: 'platform';
  jti: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  isEmailVerified: boolean;
  status: UserStatus;
  mustChangePassword?: boolean;
}

export interface AuthenticatedPlatformAdmin {
  id: string;
  email: string;
  name: string;
  role: PlatformRole;
  status: PlatformAdminStatus;
  mustChangePassword?: boolean;
}

export interface OrganizationContext {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  organizationStatus: OrganizationStatus;
  organizationType?: OrganizationType;
  membershipId: string;
  role: OrganizationRole;
  locationAccessMode?: LocationAccessMode;
  effectivePermissions?: PermissionKey[];
}

export interface RequestWithContext extends Request {
  requestId?: string;
  user?: AuthenticatedUser;
  platformAdmin?: AuthenticatedPlatformAdmin;
  organizationContext?: OrganizationContext;
}
