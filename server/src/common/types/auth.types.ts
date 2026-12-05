import type { Request } from 'express';
import type {
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PlatformAdminStatus,
  PlatformRole,
  UserStatus,
} from '../../generated/prisma/enums.js';

export interface UserAccessTokenPayload {
  sub: string;
  email: string;
  tokenType: 'access';
  scope: 'user';
  jti: string;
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
}

export interface AuthenticatedPlatformAdmin {
  id: string;
  email: string;
  name: string;
  role: PlatformRole;
  status: PlatformAdminStatus;
}

export interface OrganizationContext {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  organizationStatus: OrganizationStatus;
  organizationType?: OrganizationType;
  membershipId: string;
  role: OrganizationRole;
}

export interface RequestWithContext extends Request {
  requestId?: string;
  user?: AuthenticatedUser;
  platformAdmin?: AuthenticatedPlatformAdmin;
  organizationContext?: OrganizationContext;
}
