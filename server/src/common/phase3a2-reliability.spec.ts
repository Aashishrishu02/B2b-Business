import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AutomationSettingsService } from '../automation/automation-settings.service.js';
import { EmergencyStopService } from '../automation/emergency-stop.service.js';
import { ReplyPublishingService } from '../automation/reply-publishing.service.js';
import { ReviewProcessingService } from '../automation/review-processing.service.js';
import {
  PlatformRole,
  PublishAttemptStatus,
  ReplyMode,
  ReviewStatus,
} from '../generated/prisma/enums.js';
import { PostsService } from '../posts/posts.service.js';

function createRedisSpy() {
  const store = new Map<string, string>();
  const incr = vi.fn().mockResolvedValue(2);
  const set = vi.fn(async (key: string, val: string) => {
    store.set(key, val);
    return 'OK';
  });
  const get = vi.fn(async (key: string) => store.get(key) ?? null);
  const evalFn = vi.fn().mockResolvedValue(1);
  return {
    incr,
    set,
    redisService: {
      getClient: () => ({ status: 'ready', incr, set, get, eval: evalFn }),
    } as any,
  };
}

describe('Phase 3A.2 Functional Reliability, Cache Invalidation, Job Recovery & Safeguards', () => {
  it('invalidates read-cache version on EmergencyStopService and AutomationSettingsService mutations', async () => {
    const { incr, redisService } = createRedisSpy();

    const prismaMock: any = {
      $transaction: async (fn: any) => fn(prismaMock),
      platformAdmin: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'super-1',
          email: 'super@platform.local',
          name: 'Super',
        }),
      },
      platformConfig: {
        upsert: vi.fn().mockResolvedValue({}),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      organization: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'org-1',
          name: 'Alpha',
          automationReplyMode: ReplyMode.MANUAL,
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
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      location: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'loc-1',
          name: 'Main',
          organizationId: 'org-1',
          useOrganizationDefaults: false,
          replyMode: ReplyMode.APPROVAL_QUEUE,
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
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      automationPolicyHistory: {
        create: vi.fn().mockResolvedValue({}),
      },
    };

    const auditMock: any = { record: vi.fn().mockResolvedValue(undefined) };

    const emergencyService = new EmergencyStopService(
      prismaMock,
      auditMock,
      redisService,
    );
    await emergencyService.setEmergencyStop(
      'super-1',
      PlatformRole.SUPER_ADMIN,
      true,
      'Maintenance',
    );
    expect(incr).toHaveBeenCalledWith('analytics:cache:version');

    const settingsService = new AutomationSettingsService(
      prismaMock,
      auditMock,
      {
        resolvePlatformAccessScope: vi.fn().mockResolvedValue({
          unrestrictedBusinesses: true,
          effectivePermissions: ['automation.manage', 'automation.view'],
        }),
      } as any,
      {} as any,
      emergencyService,
      redisService,
    );

    const callsBeforeOrg = incr.mock.calls.length;
    await settingsService.updateOrganizationSettings(
      {
        kind: 'PLATFORM_ADMIN',
        adminId: 'super-1',
        role: PlatformRole.SUPER_ADMIN,
      },
      'org-1',
      {
        replyMode: ReplyMode.APPROVAL_QUEUE,
        expectedPolicyVersion: 1,
      },
    );
    expect(incr.mock.calls.length).toBeGreaterThan(callsBeforeOrg);

    const callsBeforeLoc = incr.mock.calls.length;
    await settingsService.updateLocationSettings(
      {
        kind: 'PLATFORM_ADMIN',
        adminId: 'super-1',
        role: PlatformRole.SUPER_ADMIN,
      },
      'org-1',
      'loc-1',
      {
        useOrganizationDefaults: false,
        replyMode: ReplyMode.MANUAL,
        expectedPolicyVersion: 1,
      },
    );
    expect(incr.mock.calls.length).toBeGreaterThan(callsBeforeLoc);
  });

  it('recovers stalled AI_PROCESSING reviews and stale outbox events while invalidating cache', async () => {
    const { incr, redisService } = createRedisSpy();

    const prismaMock: any = {
      outboxEvent: {
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      review: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };

    const processing = new ReviewProcessingService(
      prismaMock,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      redisService,
      { add: vi.fn() } as any,
    );

    const res = await processing.reconcileStaleOutboxEvents();
    expect(res.requeued).toBe(2);
    expect(res.stalledRecovered).toBe(1);
    expect(prismaMock.review.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: ReviewStatus.AI_PROCESSING,
          publishedReply: null,
        }),
        data: expect.objectContaining({
          status: ReviewStatus.FAILED,
          autoPublishEligible: false,
        }),
      }),
    );
    expect(incr).toHaveBeenCalledWith('analytics:cache:version');
  });

  it('blocks scheduled post AI generation when global emergency stop is active', async () => {
    const geminiMock = { generatePostContent: vi.fn() };
    const auditCreates: any[] = [];
    const prismaMock: any = {
      postAutoSettings: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'auto-1',
          organizationId: 'org-1',
          locationId: 'loc-1',
          updatedAt: new Date(),
          data: { enabled: true, mode: 'APPROVAL', nextGenerationAt: '2026-12-18T12:00:00Z' },
        }),
      },
      organization: {
        findFirst: vi.fn().mockResolvedValue({ id: 'org-1' }),
      },
      auditLog: {
        create: vi.fn(async ({ data }: any) => auditCreates.push(data)),
      },
    };
    const emergencyMock = {
      getStatus: vi.fn().mockResolvedValue({
        active: true,
        verified: true,
        reason: 'Operator paused',
      }),
    };

    const postsService = new PostsService(
      {} as any,
      {} as any,
      prismaMock,
      {} as any,
      geminiMock as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      emergencyMock as any,
    );

    await postsService.generateAuto('auto-1', '2026-12-18T12:00:00Z');
    expect(geminiMock.generatePostContent).not.toHaveBeenCalled();
    expect(auditCreates[0]?.metadata?.title).toContain('Emergency Stop');
  });

  it('blocks publishing to remotely deleted reviews and invalidates cache on control/retry/cancel changes', async () => {
    const { incr, redisService } = createRedisSpy();
    let reviewRow: any = {
      id: 'rev-1',
      organizationId: 'org-1',
      locationId: 'loc-1',
      status: ReviewStatus.APPROVED,
      publishedReply: null,
      remoteDeletedAt: new Date(),
      reviewRevision: 1,
      draftVersion: 1,
      automationVersion: 1,
      approvedReviewRevision: 1,
      approvedDraftVersion: 1,
      finalReply: 'Thank you!',
      organization: { id: 'org-1', name: 'Alpha', type: 'BUSINESS' },
      location: { id: 'loc-1', name: 'Main' },
    };

    let attemptRow: any = {
      id: 'att-1',
      reviewId: 'rev-1',
      organizationId: 'org-1',
      locationId: 'loc-1',
      status: PublishAttemptStatus.FAILED,
      attemptCount: 1,
      maxAttempts: 3,
      reviewRevision: 1,
      draftVersion: 1,
      replyTextSnapshot: 'Thank you!',
      updatedAt: new Date(),
      review: { id: 'rev-1', status: ReviewStatus.FAILED, publishedReply: null },
    };

    const prismaMock: any = {
      $transaction: async (fn: any) => fn(prismaMock),
      platformConfig: {
        upsert: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([
          {
            key: 'automation.live_publishing_control.reviewReplies',
            value: JSON.stringify({ enabled: true }),
          },
          {
            key: 'automation.live_publishing_enabled',
            value: JSON.stringify({ enabled: true }),
          },
        ]),
        findUnique: vi.fn().mockResolvedValue({
          value: JSON.stringify({ enabled: true }),
          updatedAt: new Date(),
          updatedByAdminId: 'super-1',
        }),
      },
      review: {
        findUnique: vi.fn(async () => reviewRow),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      replyPublishAttempt: {
        findUnique: vi.fn(async () => attemptRow),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      outboxEvent: {
        create: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const publishing = new ReplyPublishingService(
      prismaMock,
      { record: vi.fn().mockResolvedValue(undefined) } as any,
      {
        resolvePlatformAccessScope: vi.fn().mockResolvedValue({
          unrestrictedBusinesses: true,
          effectivePermissions: ['reviews.publish', 'reviews.view'],
        }),
      } as any,
      {} as any,
      {} as any,
      {
        assertNotStopped: vi.fn().mockResolvedValue(undefined),
        getStatus: vi.fn().mockResolvedValue({ active: false, verified: true }),
      } as any,
      {} as any,
      {} as any,
      { get: (k: string) => (k === 'LIVE_GBP_PUBLISH_ENABLED' ? 'true' : undefined) } as any,
      redisService,
    );

    const actor: any = {
      kind: 'PLATFORM_ADMIN',
      adminId: 'super-1',
      role: PlatformRole.SUPER_ADMIN,
    };

    // Enabling live publishing control invalidates read cache
    await publishing.setPublishingControl(
      'super-1',
      PlatformRole.SUPER_ADMIN,
      'reviewReplies',
      true,
      'QA',
    );
    expect(incr).toHaveBeenCalledWith('analytics:cache:version');
    const callsBeforeRetry = incr.mock.calls.length;

    // Remotely deleted review rejects publishing request
    await expect(
      publishing.requestPublish(actor, 'rev-1', {
        confirmed: true,
        expectedReviewRevision: 1,
        expectedDraftVersion: 1,
        expectedAutomationVersion: 1,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    // Active review retry invalidates read cache and prevents duplicate claim
    reviewRow = { ...reviewRow, remoteDeletedAt: null };
    await publishing.retryAttempt(actor, 'att-1');
    expect(incr.mock.calls.length).toBeGreaterThan(callsBeforeRetry);

    attemptRow = { ...attemptRow, status: PublishAttemptStatus.QUEUED };
    await expect(publishing.retryAttempt(actor, 'att-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
