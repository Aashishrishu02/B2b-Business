import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrganizationRole,
  PlatformRole,
  ReplyMode,
} from '../generated/prisma/enums.js';
import { AutomationSettingsService } from './automation-settings.service.js';
import {
  EmergencyStopService,
  GLOBAL_EMERGENCY_STOP_KEY,
} from './emergency-stop.service.js';

describe('Module 7 Phase 1 — EmergencyStopService & AutomationSettingsService', () => {
  let orgRow: Record<string, any>;
  let locRow: Record<string, any>;
  let configStore: Map<string, { value: string; updatedAt: Date; updatedByAdminId: string | null }>;
  let historyRows: any[];
  let prismaMock: any;
  let auditMock: any;
  let permissionsMock: any;
  let accessPolicyMock: any;
  let emergencyStopService: EmergencyStopService;
  let settingsService: AutomationSettingsService;

  const superActor = {
    kind: 'PLATFORM_ADMIN' as const,
    adminId: 'admin-super-1',
    role: PlatformRole.SUPER_ADMIN,
  };

  const pmActor = {
    kind: 'PLATFORM_ADMIN' as const,
    adminId: 'admin-pm-1',
    role: PlatformRole.PLATFORM_MANAGER,
  };

  const tenantActor = {
    kind: 'USER' as const,
    userId: 'user-1',
    organizationId: 'org-1',
    orgContext: {
      organizationId: 'org-1',
      organizationType: 'BUSINESS' as any,
      membershipId: 'mem-1',
      role: OrganizationRole.BUSINESS_MANAGER,
      locationAccessMode: 'ALL_LOCATIONS' as any,
    },
  };

  beforeEach(() => {
    configStore = new Map();
    historyRows = [];
    orgRow = {
      id: 'org-1',
      name: 'Meridian Bistro',
      automationReplyMode: ReplyMode.DISABLED,
      automationAutoPilotEnabled: false,
      automationMinRating: 4,
      automationMaxRating: 5,
      automationDefaultTone: 'PROFESSIONAL',
      automationMatchLanguage: true,
      automationInstructions: null,
      automationAutoPublishConsent: false,
      automationConsentGrantedAt: null,
      automationConsentByUserId: null,
      automationConsentByAdminId: null,
      automationPolicyVersion: 1,
      automationPolicyUpdatedAt: null,
    };

    locRow = {
      id: 'loc-1',
      name: 'Downtown Branch',
      organizationId: 'org-1',
      useOrganizationDefaults: true,
      replyMode: ReplyMode.DISABLED,
      autoPilotEnabled: false,
      minAutoPublishRating: 4,
      maxAutoPublishRating: 5,
      defaultTone: 'PROFESSIONAL',
      matchReviewerLanguage: true,
      customInstructions: null,
      autoPublishConsent: false,
      autoPublishConsentAt: null,
      autoPublishConsentByUserId: null,
      autoPublishConsentByAdminId: null,
      automationPolicyVersion: 1,
      automationPolicyUpdatedAt: null,
    };

    prismaMock = {
      platformAdmin: {
        findUnique: vi.fn(async ({ where }: any) =>
          where.id === 'admin-super-1'
            ? { id: 'admin-super-1', email: 'boss@company.internal', name: 'Super Admin' }
            : null,
        ),
      },
      platformConfig: {
        findUnique: vi.fn(async ({ where }: any) => configStore.get(where.key) ?? null),
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const existing = configStore.get(where.key);
          const next = existing
            ? { ...existing, value: update.value, updatedAt: new Date() }
            : { value: create.value, updatedAt: new Date(), updatedByAdminId: 'admin-super-1' };
          configStore.set(where.key, next);
          return next;
        }),
      },
      organization: {
        findUnique: vi.fn(async ({ where }: any) => (where.id === orgRow.id ? { ...orgRow } : null)),
        updateMany: vi.fn(async ({ where, data }: any) => {
          if (
            where.id !== orgRow.id ||
            where.automationPolicyVersion !== orgRow.automationPolicyVersion
          ) {
            return { count: 0 };
          }
          Object.assign(orgRow, data);
          return { count: 1 };
        }),
      },
      location: {
        findFirst: vi.fn(async ({ where }: any) =>
          where.id === locRow.id && where.organizationId === locRow.organizationId
            ? { ...locRow }
            : null,
        ),
        updateMany: vi.fn(async ({ where, data }: any) => {
          if (
            where.id !== locRow.id ||
            where.organizationId !== locRow.organizationId ||
            where.automationPolicyVersion !== locRow.automationPolicyVersion
          ) {
            return { count: 0 };
          }
          Object.assign(locRow, data);
          return { count: 1 };
        }),
      },
      automationPolicyHistory: {
        create: vi.fn(async ({ data }: any) => {
          const row = { id: `hist-${historyRows.length + 1}`, createdAt: new Date(), ...data };
          historyRows.push(row);
          return row;
        }),
        findMany: vi.fn(async () => historyRows),
      },
      $transaction: vi.fn(async (fn: any) => fn(prismaMock)),
    };

    auditMock = { record: vi.fn(async () => ({})) };
    permissionsMock = {
      resolvePlatformAccessScope: vi.fn(async (_id: string, role: PlatformRole) =>
        role === PlatformRole.SUPER_ADMIN
          ? { unrestrictedBusinesses: true, assignedBusinessIds: null, effectivePermissions: [], overrides: [] }
          : { unrestrictedBusinesses: false, assignedBusinessIds: ['org-1'], effectivePermissions: ['automation.view', 'automation.manage'], overrides: [] },
      ),
    };
    accessPolicyMock = {
      assertLocationPermission: vi.fn(async () => ({ canView: true, canManageSettings: true })),
    };

    emergencyStopService = new EmergencyStopService(prismaMock, auditMock);
    settingsService = new AutomationSettingsService(
      prismaMock,
      auditMock,
      permissionsMock,
      accessPolicyMock,
      emergencyStopService,
    );
  });

  it('defaults automation to DISABLED and fails closed when emergency stop cannot be verified', async () => {
    const org = await settingsService.getOrganizationSettings(superActor, 'org-1');
    expect(org.policy.replyMode).toBe(ReplyMode.DISABLED);
    expect(org.policy.autoPilotEnabled).toBe(false);
    expect(org.policy.autoPublishConsent).toBe(false);

    const eff = await settingsService.resolveEffectiveLocationPolicy('org-1', 'loc-1');
    expect(eff.effective.autoPublishEligible).toBe(false);

    prismaMock.platformConfig.findUnique.mockRejectedValueOnce(new Error('DB unreachable'));
    const failedStop = await emergencyStopService.getStatus();
    expect(failedStop.active).toBe(true);
    expect(failedStop.verified).toBe(false);

    prismaMock.platformConfig.findUnique.mockRejectedValueOnce(new Error('DB unreachable'));
    await expect(emergencyStopService.assertNotStopped()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('restricts emergency stop strictly to SUPER_ADMIN and persists state in PlatformConfig', async () => {
    await expect(
      emergencyStopService.setEmergencyStop(
        pmActor.adminId,
        PlatformRole.PLATFORM_MANAGER,
        true,
        'Should fail',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const active = await emergencyStopService.setEmergencyStop(
      superActor.adminId,
      PlatformRole.SUPER_ADMIN,
      true,
      'Incident check',
    );
    expect(active.active).toBe(true);
    expect(configStore.has(GLOBAL_EMERGENCY_STOP_KEY)).toBe(true);

    await expect(emergencyStopService.assertNotStopped()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('enforces rating >= 4, SUPER_ADMIN-only consent, and consent invalidation on policy changes', async () => {
    await expect(
      settingsService.updateOrganizationSettings(superActor, 'org-1', {
        replyMode: ReplyMode.AUTO_PILOT,
        autoPilotEnabled: true,
        minAutoPublishRating: 3,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await settingsService.updateOrganizationSettings(superActor, 'org-1', {
      replyMode: ReplyMode.AUTO_PILOT,
      autoPilotEnabled: true,
      minAutoPublishRating: 4,
      maxAutoPublishRating: 5,
    });

    // Non-SUPER_ADMIN cannot grant consent
    await expect(
      settingsService.setOrganizationConsent(pmActor, 'org-1', true, {
        confirmed: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      settingsService.setOrganizationConsent(tenantActor, 'org-1', true, {
        confirmed: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // SUPER_ADMIN grants consent
    const consented = await settingsService.setOrganizationConsent(
      superActor,
      'org-1',
      true,
      { confirmed: true, reason: 'Approved for 4-5 star' },
    );
    expect(consented.policy.autoPublishConsent).toBe(true);

    const effEligible = await settingsService.resolveEffectiveLocationPolicy(
      'org-1',
      'loc-1',
    );
    expect(effEligible.effective.autoPublishEligible).toBe(true);

    // Changing instructions invalidates previously granted consent
    const updated = await settingsService.updateOrganizationSettings(
      superActor,
      'org-1',
      {
        customInstructions: 'Always sign off as Meridian Team.',
        expectedPolicyVersion: consented.policy.policyVersion,
      },
    );
    expect(updated.policy.autoPublishConsent).toBe(false);
    expect(historyRows.some((h) => h.action === 'POLICY_UPDATED_CONSENT_INVALIDATED')).toBe(
      true,
    );
  });

  it('rejects concurrent policy updates and cross-organization access', async () => {
    await expect(
      settingsService.updateOrganizationSettings(superActor, 'org-1', {
        replyMode: ReplyMode.MANUAL,
        expectedPolicyVersion: 99,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      settingsService.getOrganizationSettings(tenantActor, 'org-other'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      settingsService.getOrganizationSettings(pmActor, 'org-other'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
