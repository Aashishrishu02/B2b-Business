import { TenantAccessPolicyService } from './tenant-access-policy.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LocationAccessMode, OrganizationRole, OrganizationType } from '../generated/prisma/enums.js';

describe('Phase 1B explicit location isolation', () => {
  it.each([OrganizationRole.ADMIN, OrganizationRole.BUSINESS_MANAGER, OrganizationRole.BUSINESS_VIEWER])('denies every location for %s with zero explicit assignments', async (role) => {
    const prisma = {
      locationAssignment: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
      clientMembership: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const policy = new TenantAccessPolicyService(prisma as unknown as PrismaService);
    const org = { organizationId: 'org', membershipId: 'member', organizationType: OrganizationType.BUSINESS, role, locationAccessMode: LocationAccessMode.SELECTED_LOCATIONS };
    expect(await policy.resolveLocationAccessScope(org, 'user')).toMatchObject({ unrestricted: false, allowedLocationIds: [] });
    await expect(policy.assertLocationPermission(org, 'user', 'newly-synced-location', 'canView')).rejects.toThrow('Missing location assignment permission');
  });
});
