import { ForbiddenException } from '@nestjs/common';
import { BUSINESS_ROLE_PRESETS, PERMISSION_KEYS as P, PLATFORM_ONLY_PERMISSIONS, resolveEffectivePermissionSet } from '../common/constants/permissions.constants.js';
import { OrganizationRole, PlatformRole } from '../generated/prisma/enums.js';
import { InMemoryPrismaService } from '../../test/helpers/in-memory-prisma.js';
import { PermissionsService } from './permissions.service.js';
import { PlatformUsersService } from '../platform-admin/platform-users.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';

const cases = [
  { name: 'view-only', base: [P.LOCATIONS_VIEW], overrides: [], allow: [P.LOCATIONS_VIEW], deny: [P.LOCATIONS_EDIT, P.REVIEWS_VIEW] },
  { name: 'manage connections grants no unrelated module', base: [P.LOCATIONS_MANAGE_CONNECTIONS], overrides: [], allow: [P.LOCATIONS_MANAGE_CONNECTIONS], deny: [P.LOCATIONS_VIEW, P.TEAM_EDIT_PERMISSIONS] },
  { name: 'explicit allow and deny override role', base: [P.REVIEWS_VIEW], overrides: [{ permissionKey: P.REVIEWS_VIEW, granted: false }, { permissionKey: P.REVIEWS_REPLY, granted: true }], allow: [P.REVIEWS_REPLY], deny: [P.REVIEWS_VIEW] },
  { name: 'ADMIN override revokes dashboard', base: BUSINESS_ROLE_PRESETS[OrganizationRole.ADMIN], overrides: [{ permissionKey: P.DASHBOARD_VIEW, granted: false }], allow: [P.LOCATIONS_VIEW], deny: [P.DASHBOARD_VIEW] },
  { name: 'tenant platform grant cannot escalate', base: [], overrides: [{ permissionKey: P.BUSINESSES_CREATE, granted: true }], allow: [], deny: [P.BUSINESSES_CREATE] },
  { name: 'unknown override ignored', base: [], overrides: [{ permissionKey: 'invented.permission', granted: true }], allow: [], deny: [P.DASHBOARD_VIEW] },
];
describe('Phase 1B supported permission boundaries', () => {
  it.each(cases)('$name', ({ base, overrides, allow, deny }) => {
    const result = resolveEffectivePermissionSet(base, overrides, PLATFORM_ONLY_PERMISSIONS);
    for (const key of allow) expect(result).toContain(key);
    for (const key of deny) expect(result).not.toContain(key);
  });
  it.each([[], ['authorized-business']])('rejects a foreign directory filter with scope %j before querying users', async (assignedBusinessIds) => {
    const prisma = { user: { findMany: vi.fn() } };
    const permissions = { resolvePlatformAccessScope: vi.fn().mockResolvedValue({ unrestrictedBusinesses: false, assignedBusinessIds, effectivePermissions: [P.TEAM_VIEW] }) };
    const service = new PlatformUsersService(prisma as unknown as PrismaService, {} as AuditService, permissions as unknown as PermissionsService);
    await expect(service.listManagedUsers('operator', PlatformRole.PLATFORM_MANAGER, { organizationId: 'foreign-business' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
  it('reloads explicit revocation without retaining a cached permission bundle', async () => {
    const prisma = new InMemoryPrismaService();
    const service = new PermissionsService(prisma as never);
    expect((await service.resolveTenantPermissions('user', 'org', OrganizationRole.BUSINESS_VIEWER)).effectivePermissions).toContain(P.LOCATIONS_VIEW);
    prisma.userPermissionGrants.push({ id: 'revoke', userId: 'user', organizationId: 'org', permissionKey: P.LOCATIONS_VIEW, granted: false });
    await expect(service.assertTenantPermissions('user', 'org', OrganizationRole.BUSINESS_VIEWER, [P.LOCATIONS_VIEW])).rejects.toBeInstanceOf(ForbiddenException);
  });
});
