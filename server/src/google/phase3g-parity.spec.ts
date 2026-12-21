import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { LocationGroupsController } from './location-groups.controller.js';
import {
  computeLocationProfileStrength,
  resolveLocationVerificationStatus,
} from './profile-strength.util.js';

describe('Phase 3G — Profile Strength, Verification & Location Groups', () => {
  it('computes honest weighted profile strength and verification status', () => {
    expect(resolveLocationVerificationStatus({ hasVoiceOfMerchant: true })).toBe('VERIFIED');
    expect(resolveLocationVerificationStatus({ hasPendingVerification: true })).toBe('UNVERIFIED');
    expect(resolveLocationVerificationStatus({}, 'VERIFIED')).toBe('VERIFIED');
    expect(resolveLocationVerificationStatus(null, null)).toBe('UNKNOWN');

    const strong = computeLocationProfileStrength(
      {
        name: 'Meridian HQ',
        primaryCategory: 'Software Company',
        description: 'Cloud engineering and local business automation platform.',
        address: '123 Main St',
        phoneNumber: '+1-555-0100',
        websiteUri: 'https://meridian.example',
        regularHours: { periods: [{ openDay: 'MONDAY' }] },
        metadata: { hasVoiceOfMerchant: true },
      },
      5,
    );
    expect(strong.score).toBe(100);
    expect(strong.label).toBe('Strong');
    expect(strong.missingItems).toEqual([]);

    const partial = computeLocationProfileStrength(
      {
        name: 'New Branch',
        primaryCategory: null,
        description: 'Short',
        address: '456 Oak Ave',
        phoneNumber: null,
        websiteUri: null,
        regularHours: null,
        metadata: null,
      },
      0,
    );
    expect(partial.score).toBe(15);
    expect(partial.label).toBe('Needs Attention');
    expect(partial.missingItems).toContain('Primary category');
    expect(partial.missingItems).toContain('GBP verification');
    expect(partial.missingItems).toContain('Photos / media');
  });

  it('enforces org/location isolation when assigning Location Group members', async () => {
    const prismaMock: any = {
      locationGroup: {
        findFirst: vi.fn(async ({ where }: any) =>
          where.id === 'grp-1' && where.organizationId === 'org-1'
            ? { id: 'grp-1', organizationId: 'org-1' }
            : null,
        ),
      },
      location: {
        findMany: vi.fn(async ({ where }: any) =>
          where.id.in.filter((id: string) => id === 'loc-1').map((id: string) => ({ id })),
        ),
      },
      locationGroupAssignment: {
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany: vi.fn(async () => ({ count: 1 })),
      },
      $transaction: vi.fn(async (ops: Promise<any>[]) => Promise.all(ops)),
    };
    const permsMock: any = {
      assertTenantPermissions: vi.fn(async () => undefined),
    };
    const policyMock: any = {
      resolveLocationAccessScope: vi.fn(async () => ({
        unrestricted: false,
        allowedLocationIds: ['loc-1'],
      })),
    };

    const controller = new LocationGroupsController(prismaMock, permsMock, policyMock);
    const user: any = { id: 'u-1' };
    const org: any = { organizationId: 'org-1', role: 'MANAGER' };

    await expect(
      controller.setMembers(user, org, 'grp-1', { locationIds: ['loc-unassigned'] }),
    ).rejects.toThrow(ForbiddenException);

    policyMock.resolveLocationAccessScope.mockResolvedValueOnce({
      unrestricted: true,
      allowedLocationIds: null,
    });
    await expect(
      controller.setMembers(user, org, 'grp-1', { locationIds: ['loc-other-org'] }),
    ).rejects.toThrow(BadRequestException);

    policyMock.resolveLocationAccessScope.mockResolvedValueOnce({
      unrestricted: true,
      allowedLocationIds: null,
    });
    const ok = await controller.setMembers(user, org, 'grp-1', { locationIds: ['loc-1'] });
    expect(ok).toEqual({ groupId: 'grp-1', locationIds: ['loc-1'], locationCount: 1 });
  });
});
