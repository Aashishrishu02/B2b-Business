import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_CATALOG,
  PERMISSION_KEYS,
  PLATFORM_ONLY_PERMISSIONS,
} from '../common/constants/permissions.constants.js';
import {
  OrganizationRole,
  PlatformAdminStatus,
  PlatformRole,
} from '../generated/prisma/enums.js';
import { InMemoryPrismaService } from '../../test/helpers/in-memory-prisma.js';
import { PlatformPermissionsGuard, TenantPermissionsGuard } from './permissions.guard.js';
import { PermissionsService } from './permissions.service.js';

describe('PermissionsService & Permission Guards (Phase 3)', () => {
  let prisma: InMemoryPrismaService;
  let permissionsService: PermissionsService;

  beforeEach(() => {
    prisma = new InMemoryPrismaService();
    permissionsService = new PermissionsService(prisma as never);
  });

  it('exposes all 17 modules and blocks platform-only permissions from business assignment', () => {
    const catalog = permissionsService.getCatalogAndPresets();
    expect(catalog.modules).toHaveLength(17);
    const totalKeys = catalog.modules.reduce(
      (sum, mod) => sum + mod.actions.length,
      0,
    );
    expect(totalKeys).toBe(ALL_PERMISSION_KEYS.length);
    expect(PERMISSION_CATALOG.length).toBe(17);
    expect(catalog.platformOnlyKeys).toEqual(
      expect.arrayContaining([
        PERMISSION_KEYS.BUSINESSES_CREATE,
        PERMISSION_KEYS.BUSINESSES_DEACTIVATE,
        PERMISSION_KEYS.AUTOMATION_EMERGENCY_STOP,
      ]),
    );
    expect(catalog.businessAssignableKeys).not.toContain(
      PERMISSION_KEYS.AUTOMATION_EMERGENCY_STOP,
    );
    expect(catalog.businessAssignableKeys).not.toContain(
      PERMISSION_KEYS.BUSINESSES_CREATE,
    );
    expect(catalog.businessAssignableKeys).not.toContain(
      PERMISSION_KEYS.BUSINESSES_DEACTIVATE,
    );
  });

  it('resolves role presets plus allow/deny overrides and strips platform-only keys from tenant grants', async () => {
    prisma.userPermissionGrants.push(
      {
        id: 'g-1',
        userId: 'user-viewer',
        organizationId: 'org-1',
        permissionKey: PERMISSION_KEYS.REVIEWS_REPLY,
        granted: true,
      },
      {
        id: 'g-2',
        userId: 'user-viewer',
        organizationId: 'org-1',
        permissionKey: PERMISSION_KEYS.REVIEWS_VIEW,
        granted: false,
      },
      {
        id: 'g-3',
        userId: 'user-viewer',
        organizationId: 'org-1',
        // Even if injected at DB layer, platform-only permission must be ignored
        permissionKey: PERMISSION_KEYS.BUSINESSES_CREATE,
        granted: true,
      },
    );

    const bundle = await permissionsService.resolveTenantPermissions(
      'user-viewer',
      'org-1',
      OrganizationRole.BUSINESS_VIEWER,
    );

    expect(bundle.effectivePermissions).toContain(PERMISSION_KEYS.REVIEWS_REPLY);
    expect(bundle.effectivePermissions).not.toContain(
      PERMISSION_KEYS.REVIEWS_VIEW,
    );
    expect(bundle.effectivePermissions).not.toContain(
      PERMISSION_KEYS.BUSINESSES_CREATE,
    );
    expect(bundle.effectivePermissions).not.toContain(
      PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION,
    );

    for (const blocked of PLATFORM_ONLY_PERMISSIONS) {
      expect(bundle.effectivePermissions).not.toContain(blocked);
    }

    await expect(
      permissionsService.assertTenantPermissions(
        'user-viewer',
        'org-1',
        OrganizationRole.BUSINESS_VIEWER,
        [PERMISSION_KEYS.REVIEWS_VIEW],
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('scopes PLATFORM_MANAGER to assigned businesses and explicit platform permission overrides', async () => {
    for (const id of ['org-a', 'org-b']) {
      const organization = await prisma.organization.create({
        data: {
          name: id,
          slug: id,
        },
      });

      const fixture = prisma.organizations.find(
        (row) => row.id === organization.id,
      );

      if (!fixture) throw new Error('Missing organization fixture');
      fixture.id = id;
    }

    prisma.platformManagerBusinessAssignments.push({
      id: 'ba-1',
      platformAdminId: 'pm-1',
      organizationId: 'org-a',
    });
    prisma.platformPermissionGrants.push({
      id: 'pg-1',
      platformAdminId: 'pm-1',
      permissionKey: PERMISSION_KEYS.REVIEWS_REPLY,
      granted: true,
    });
    prisma.platformPermissionGrants.push({
      id: 'pg-2',
      platformAdminId: 'pm-1',
      permissionKey: PERMISSION_KEYS.BUSINESSES_CREATE,
      granted: false,
    });

    const scope = await permissionsService.resolvePlatformAccessScope(
      'pm-1',
      PlatformRole.PLATFORM_MANAGER,
    );

    expect(scope.unrestrictedBusinesses).toBe(false);
    expect(scope.assignedBusinessIds).toEqual(['org-a']);
    expect(scope.effectivePermissions).toContain(PERMISSION_KEYS.REVIEWS_REPLY);
    expect(scope.effectivePermissions).not.toContain(
      PERMISSION_KEYS.BUSINESSES_CREATE,
    );

    await expect(
      permissionsService.assertPlatformAccess(
        'pm-1',
        PlatformRole.PLATFORM_MANAGER,
        [PERMISSION_KEYS.REVIEWS_REPLY],
        'org-a',
      ),
    ).resolves.toBeDefined();

    await expect(
      permissionsService.assertPlatformAccess(
        'pm-1',
        PlatformRole.PLATFORM_MANAGER,
        [PERMISSION_KEYS.BUSINESSES_VIEW],
        'org-b',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects missing platform permissions on assertPlatformAccess and lists tenant effective permissions', async () => {
    for (const id of ['org-a', 'org-b']) {
      const organization = await prisma.organization.create({
        data: {
          name: id,
          slug: id,
        },
      });

      const fixture = prisma.organizations.find(
        (row) => row.id === organization.id,
      );

      if (!fixture) throw new Error('Missing organization fixture');
      fixture.id = id;
    }

    prisma.platformManagerBusinessAssignments.push({
      id: 'ba-1',
      platformAdminId: 'pm-1',
      organizationId: 'org-a',
    });

    await expect(
      permissionsService.assertPlatformAccess(
        'pm-1',
        PlatformRole.PLATFORM_MANAGER,
        [PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS],
        'org-a',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      permissionsService.assertPlatformAccess(
        'super-1',
        PlatformRole.SUPER_ADMIN,
        ALL_PERMISSION_KEYS,
        'org-b',
      ),
    ).resolves.toBeDefined();
  });

  it('enforces deny-by-default for non-SUPER_ADMIN operators with zero business assignments', async () => {
    for (const role of [
      PlatformRole.PLATFORM_MANAGER,
      PlatformRole.PLATFORM_ADMIN,
      PlatformRole.SUPPORT,
    ]) {
      const scope = await permissionsService.resolvePlatformAccessScope(
        `op-${role}`,
        role,
      );
      expect(scope.unrestrictedBusinesses).toBe(false);
      expect(scope.assignedBusinessIds).toEqual([]);

      await expect(
        permissionsService.assertPlatformAccess(
          `op-${role}`,
          role,
          [PERMISSION_KEYS.DASHBOARD_VIEW],
          'org-unassigned',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }

    const superScope = await permissionsService.resolvePlatformAccessScope(
      'super-root',
      PlatformRole.SUPER_ADMIN,
    );
    expect(superScope.unrestrictedBusinesses).toBe(true);
    expect(superScope.assignedBusinessIds).toBeNull();
  });

  it('enforces TenantPermissionsGuard and PlatformPermissionsGuard on HTTP contexts', async () => {
    const reflector = new Reflector();
    const tenantGuard = new TenantPermissionsGuard(reflector, permissionsService);
    const platformGuard = new PlatformPermissionsGuard(
      reflector,
      permissionsService,
    );

    const handler = () => {};
    Reflect.defineMetadata(
      'requiredPermissions',
      [PERMISSION_KEYS.REVIEWS_REPLY],
      handler,
    );

    const reqTenant: Record<string, any> = {
      user: { id: 'u-staff', status: 'ACTIVE' },
      organizationContext: {
        organizationId: 'org-1',
        organizationName: 'Test Org',
        organizationSlug: 'test-org',
        organizationStatus: 'ACTIVE',
        organizationType: 'BUSINESS',
        membershipId: 'm-1',
        role: OrganizationRole.BUSINESS_STAFF,
      },
    };
    const ctxTenant = {
      getHandler: () => handler,
      getClass: () => class DummyController {},
      switchToHttp: () => ({ getRequest: () => reqTenant }),
    } as unknown as ExecutionContext;

    await expect(tenantGuard.canActivate(ctxTenant)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    prisma.userPermissionGrants.push({
      id: 'g-reply',
      userId: 'u-staff',
      organizationId: 'org-1',
      permissionKey: PERMISSION_KEYS.REVIEWS_REPLY,
      granted: true,
    });
    await expect(tenantGuard.canActivate(ctxTenant)).resolves.toBe(true);
    expect(reqTenant.organizationContext.effectivePermissions).toContain(
      PERMISSION_KEYS.REVIEWS_REPLY,
    );

    const reqPlatform: Record<string, any> = {
      platformAdmin: {
        id: 'pm-2',
        email: 'pm2@platform.local',
        name: 'PM2',
        role: PlatformRole.PLATFORM_MANAGER,
        status: PlatformAdminStatus.ACTIVE,
      },
    };
    const ctxPlatform = {
      getHandler: () => handler,
      getClass: () => class DummyPlatformController {},
      switchToHttp: () => ({ getRequest: () => reqPlatform }),
    } as unknown as ExecutionContext;

    await expect(platformGuard.canActivate(ctxPlatform)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
