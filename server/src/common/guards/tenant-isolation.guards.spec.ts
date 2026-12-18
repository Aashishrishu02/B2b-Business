import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InMemoryPrismaService } from '../../../test/helpers/in-memory-prisma.js';
import {
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  PlatformAdminStatus,
  PlatformRole,
  UserStatus,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  JWT_ISSUER,
  JWT_PLATFORM_AUDIENCE,
  JWT_USER_AUDIENCE,
} from '../constants/api.constants.js';
import {
  ORG_ROLES_KEY,
  PLATFORM_ROLES_KEY,
} from '../constants/roles.constants.js';
import { TenantAccessDeniedException } from '../exceptions/app.exceptions.js';
import type { RequestWithContext } from '../types/auth.types.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { OrganizationMemberGuard } from './organization-member.guard.js';
import { OrganizationRolesGuard } from './organization-roles.guard.js';
import { PlatformAdminAuthGuard } from './platform-admin-auth.guard.js';

function createHttpExecutionContext(
  req: Partial<RequestWithContext>,
): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => (() => undefined) as never,
    getClass: () => class TestController {},
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
  } as unknown as ExecutionContext;
}

describe('Tenant Isolation & Auth Guards', () => {
  let prisma: InMemoryPrismaService;
  let jwtService: JwtService;
  let configService: ConfigService;

  beforeEach(() => {
    prisma = new InMemoryPrismaService();
    jwtService = new JwtService({});
    configService = new ConfigService({
      jwt: {
        accessSecret: 'test-access-secret-must-be-32-chars-minimum!',
      },
    });
  });

  it('prevents cross-tenant access when a user of Org A requests Org B resources', async () => {
    const userA = await prisma.user.create({
      data: { email: 'a@test.com', name: 'A', passwordHash: 'h' },
    });
    const orgA = await prisma.organization.create({
      data: { name: 'Org A', slug: 'org-a', status: OrganizationStatus.ACTIVE },
    });
    const orgB = await prisma.organization.create({
      data: { name: 'Org B', slug: 'org-b', status: OrganizationStatus.ACTIVE },
    });
    await prisma.organizationMembership.create({
      data: {
        organizationId: orgA.id,
        userId: userA.id as string,
        role: OrganizationRole.OWNER,
        status: MembershipStatus.ACTIVE,
      },
    });

    const guard = new OrganizationMemberGuard(
      prisma as unknown as PrismaService,
    );

    // Allowed for Org A
    const reqOrgA: Partial<RequestWithContext> = {
      user: {
        id: userA.id as string,
        email: 'a@test.com',
        name: 'A',
        isEmailVerified: false,
        status: UserStatus.ACTIVE,
      },
      params: { organizationId: orgA.id },
      headers: {},
    };
    await expect(
      guard.canActivate(createHttpExecutionContext(reqOrgA)),
    ).resolves.toBe(true);
    expect(reqOrgA.organizationContext?.organizationId).toBe(orgA.id);

    // Denied for Org B
    const reqOrgB: Partial<RequestWithContext> = {
      user: reqOrgA.user,
      params: { organizationId: orgB.id },
      headers: {},
    };
    await expect(
      guard.canActivate(createHttpExecutionContext(reqOrgB)),
    ).rejects.toBeInstanceOf(TenantAccessDeniedException);

    // Denied when membership is SUSPENDED
    prisma.memberships[0].status = MembershipStatus.SUSPENDED;
    await expect(
      guard.canActivate(createHttpExecutionContext(reqOrgA)),
    ).rejects.toBeInstanceOf(TenantAccessDeniedException);

    // Denied when organization is SUSPENDED even if membership is ACTIVE
    prisma.memberships[0].status = MembershipStatus.ACTIVE;
    prisma.organizations[0].status = OrganizationStatus.SUSPENDED;
    await expect(
      guard.canActivate(createHttpExecutionContext(reqOrgA)),
    ).rejects.toBeInstanceOf(TenantAccessDeniedException);
  });

  it('rejects conflicting organizationId between path param and x-organization-id header', async () => {
    const guard = new OrganizationMemberGuard(
      prisma as unknown as PrismaService,
    );
    const req: Partial<RequestWithContext> = {
      user: {
        id: '00000000-0000-4000-8000-000000000001',
        email: 'a@test.com',
        name: 'A',
        isEmailVerified: false,
        status: UserStatus.ACTIVE,
      },
      params: { organizationId: '00000000-0000-4000-8000-000000000010' },
      headers: {
        'x-organization-id': '00000000-0000-4000-8000-000000000020',
      },
    };

    await expect(
      guard.canActivate(createHttpExecutionContext(req)),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('enforces organization role permissions strictly', () => {
    const reflector = new Reflector();
    vi.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => {
      if (key === ORG_ROLES_KEY) {
        return [OrganizationRole.OWNER, OrganizationRole.ADMIN];
      }
      return undefined;
    });

    const rolesGuard = new OrganizationRolesGuard(reflector);

    const viewerReq: Partial<RequestWithContext> = {
      organizationContext: {
        organizationId: 'org-1',
        organizationName: 'Org 1',
        organizationSlug: 'org-1',
        organizationStatus: OrganizationStatus.ACTIVE,
        membershipId: 'mem-1',
        role: OrganizationRole.VIEWER,
      },
    };

    expect(() =>
      rolesGuard.canActivate(createHttpExecutionContext(viewerReq)),
    ).toThrow(ForbiddenException);

    const adminReq: Partial<RequestWithContext> = {
      organizationContext: {
        ...viewerReq.organizationContext!,
        role: OrganizationRole.ADMIN,
      },
    };

    expect(rolesGuard.canActivate(createHttpExecutionContext(adminReq))).toBe(
      true,
    );
  });

  it('strictly isolates User JWTs from Platform Admin JWTs', async () => {
    const adminId = '00000000-0000-4000-8000-000000000099';
    prisma.platformAdmins.push({
      id: adminId,
      email: 'super@platform.local',
      name: 'Super Admin',
      passwordHash: 'h',
      role: PlatformRole.SUPER_ADMIN,
      status: PlatformAdminStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const userRecord = await prisma.user.create({
      data: {
        id: '00000000-0000-4000-8000-000000000088',
        email: 'user@tenant.com',
        name: 'Tenant User',
        passwordHash: 'h',
      },
    });

    const secret = configService.getOrThrow<string>('jwt.accessSecret');

    const userJwt = await jwtService.signAsync(
      {
        sub: userRecord.id,
        email: 'user@tenant.com',
        tokenType: 'access',
        scope: 'user',
        jti: '1',
      },
      { secret, issuer: JWT_ISSUER, audience: JWT_USER_AUDIENCE },
    );

    const platformJwt = await jwtService.signAsync(
      {
        sub: adminId,
        email: 'super@platform.local',
        role: PlatformRole.SUPER_ADMIN,
        tokenType: 'access',
        scope: 'platform',
        jti: '2',
      },
      { secret, issuer: JWT_ISSUER, audience: JWT_PLATFORM_AUDIENCE },
    );

    const reflector = new Reflector();
    vi.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => {
      if (key === PLATFORM_ROLES_KEY) return undefined;
      return false;
    });

    const userGuard = new JwtAuthGuard(
      reflector,
      jwtService,
      configService,
      prisma as unknown as PrismaService,
    );
    const platformGuard = new PlatformAdminAuthGuard(
      jwtService,
      configService,
      prisma as unknown as PrismaService,
    );

    // User JWT cannot access Platform Admin routes
    await expect(
      platformGuard.canActivate(
        createHttpExecutionContext({
          headers: { authorization: `Bearer ${userJwt}` },
        }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // Platform Admin JWT cannot access Tenant User routes
    await expect(
      userGuard.canActivate(
        createHttpExecutionContext({
          headers: { authorization: `Bearer ${platformJwt}` },
        }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('enforces mustChangePassword restricted sessions on both tenant and platform guards', async () => {
    const adminId = '00000000-0000-4000-8000-000000000199';
    prisma.platformAdmins.push({
      id: adminId,
      email: 'pm-temp@platform.local',
      name: 'Temp PM',
      passwordHash: 'h',
      role: PlatformRole.PLATFORM_MANAGER,
      status: PlatformAdminStatus.ACTIVE,
      mustChangePassword: true,
      sessionVersion: 1,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const userRecord = await prisma.user.create({
      data: {
        id: '00000000-0000-4000-8000-000000000188',
        email: 'user-temp@tenant.com',
        name: 'Temp User',
        passwordHash: 'h',
        mustChangePassword: true,
      },
    });

    const secret = configService.getOrThrow<string>('jwt.accessSecret');
    const userJwt = await jwtService.signAsync(
      {
        sub: userRecord.id,
        email: userRecord.email,
        tokenType: 'access',
        scope: 'user',
        jti: '10',
      },
      { secret, issuer: JWT_ISSUER, audience: JWT_USER_AUDIENCE },
    );
    const platformJwt = await jwtService.signAsync(
      {
        sub: adminId,
        email: 'pm-temp@platform.local',
        role: PlatformRole.PLATFORM_MANAGER,
        tokenType: 'access',
        scope: 'platform',
        jti: '20',
      },
      { secret, issuer: JWT_ISSUER, audience: JWT_PLATFORM_AUDIENCE },
    );

    let allowPwChange = false;
    const reflector = new Reflector();
    vi.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => {
      if (String(key) === 'allowPasswordChange') {
        return allowPwChange;
      }
      if (String(key) === 'platformRoles') return undefined;
      return false;
    });

    const userGuard = new JwtAuthGuard(
      reflector,
      jwtService,
      configService,
      prisma as unknown as PrismaService,
    );
    const platformGuard = new PlatformAdminAuthGuard(
      jwtService,
      configService,
      prisma as unknown as PrismaService,
      reflector,
    );

    await expect(
      userGuard.canActivate(
        createHttpExecutionContext({
          headers: { authorization: `Bearer ${userJwt}` },
        }),
      ),
    ).rejects.toThrow(/password change/i);

    await expect(
      platformGuard.canActivate(
        createHttpExecutionContext({
          headers: { authorization: `Bearer ${platformJwt}` },
        }),
      ),
    ).rejects.toThrow(/password change/i);

    allowPwChange = true;
    const reqUser: any = { headers: { authorization: `Bearer ${userJwt}` } };
    expect(await userGuard.canActivate(createHttpExecutionContext(reqUser))).toBe(true);
    expect(reqUser.user.mustChangePassword).toBe(true);

    const reqAdmin: any = { headers: { authorization: `Bearer ${platformJwt}` } };
    expect(await platformGuard.canActivate(createHttpExecutionContext(reqAdmin))).toBe(true);
    expect(reqAdmin.platformAdmin.mustChangePassword).toBe(true);
  });
});
