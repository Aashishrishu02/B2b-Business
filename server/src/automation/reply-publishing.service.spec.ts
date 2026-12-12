import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApprovalSource,
  OutboxStatus,
  PlatformAdminStatus,
  PlatformRole,
  PublishAttemptStatus,
  ReplyMode,
  ReviewStatus,
  UserStatus,
} from '../generated/prisma/enums.js';
import { GbpSyncService } from '../google/gbp-sync.service.js';
import { ReplyPublishingService } from './reply-publishing.service.js';

describe('Module 7 Phase 4 — ReplyPublishingService & Legacy Guard', () => {
  let configs: Map<string, any>;
  let reviews: Map<string, any>;
  let attempts: Map<string, any>;
  let outbox: Map<string, any>;
  let replies: any[];
  let audits: any[];

  let prismaMock: any;
  let auditMock: any;
  let permissionsMock: any;
  let accessPolicyMock: any;
  let settingsMock: any;
  let emergencyStopMock: any;
  let apiClientMock: any;
  let oauthMock: any;
  let configMock: any;
  let queueMock: any;
  let service: ReplyPublishingService;

  const superActor = {
    kind: 'PLATFORM_ADMIN' as const,
    adminId: 'admin-super-1',
    role: PlatformRole.SUPER_ADMIN,
  };

  const userActor = {
    kind: 'USER' as const,
    userId: 'user-1',
    organizationId: 'org-1',
    orgContext: {
      organizationId: 'org-1',
      organizationType: 'BUSINESS' as any,
      membershipId: 'mem-1',
      role: 'BUSINESS_MANAGER' as any,
      allowedClientIds: null,
      effectivePermissions: ['reviews.view', 'reviews.publish'],
    },
  };

  function seedBaseReview(overrides: Partial<any> = {}) {
    const rev = {
      automationPolicyVersion: 1,
      id: 'rev-1',
      organizationId: 'org-1',
      locationId: 'loc-1',
      googleReviewId: 'grev-1',
      reviewerName: 'Alice',
      starRating: 5,
      comment: 'Great service!',
      status: ReviewStatus.APPROVED,
      aiDraft: 'Thank you Alice!',
      finalReply: 'Thank you Alice!',
      publishedReply: null,
      publishedAt: null,
      reviewRevision: 1,
      draftVersion: 1,
      automationVersion: 1,
      autoPublishEligible: false,
      approvalSource: ApprovalSource.HUMAN,
      approvedByUserId: 'user-1',
      approvedByAdminId: null,
      approvedReviewRevision: 1,
      approvedDraftVersion: 1,
      approvedReplySnapshot: 'Thank you Alice!',
      organization: {
        id: 'org-1',
        name: 'Cafe Group',
        type: 'BUSINESS',
      },
      location: {
        id: 'loc-1',
        name: 'Downtown Cafe',
        organizationId: 'org-1',
        googleLocationId: 'gloc-1',
        googleAccount: {
          id: 'gacc-1',
          googleConnectionId: 'gconn-1',
          accountResourceName: 'accounts/123',
          googleConnection: {
            id: 'gconn-1',
            organizationId: 'org-1',
            status: 'ACTIVE',
          },
        },
        organization: {
          id: 'org-1',
          name: 'Cafe Group',
        },
      },
      ...overrides,
    };
    reviews.set(rev.id, rev);
    return rev;
  }

  beforeEach(() => {
    configs = new Map();
    reviews = new Map();
    attempts = new Map();
    outbox = new Map();
    replies = [];
    audits = [];

    prismaMock = {
      $transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => fn(prismaMock)),
      platformConfig: {
        findUnique: vi.fn(async ({ where }: any) => configs.get(where.key) ?? null),
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const existing = configs.get(where.key);
          const next = existing
            ? { ...existing, ...update }
            : { id: `cfg-${where.key}`, ...create };
          configs.set(where.key, next);
          return next;
        }),
      },
      review: {
        findUnique: vi.fn(async ({ where }: any) => reviews.get(where.id) ?? null),
        findFirst: vi.fn(async ({ where }: any) => {
          const r = reviews.get(where.id);
          if (!r) return null;
          if (where.organizationId && r.organizationId !== where.organizationId) {
            return null;
          }
          return r;
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          const r = reviews.get(where.id);
          if (!r) return { count: 0 };
          if (where.status && r.status !== where.status) return { count: 0 };
          if (where.reviewRevision && r.reviewRevision !== where.reviewRevision) {
            return { count: 0 };
          }
          if (where.draftVersion !== undefined && r.draftVersion !== where.draftVersion) {
            return { count: 0 };
          }
          if (where.publishedReply === null && r.publishedReply !== null) {
            return { count: 0 };
          }
          Object.assign(r, {
            ...data,
            automationVersion:
              data.automationVersion?.increment !== undefined
                ? (r.automationVersion ?? 0) + data.automationVersion.increment
                : r.automationVersion,
          });
          return { count: 1 };
        }),
        update: vi.fn(async ({ where, data }: any) => {
          const r = reviews.get(where.id);
          if (!r) throw new Error('Review not found');
          Object.assign(r, {
            ...data,
            automationVersion:
              data.automationVersion?.increment !== undefined
                ? (r.automationVersion ?? 0) + data.automationVersion.increment
                : r.automationVersion,
          });
          return r;
        }),
      },
      replyPublishAttempt: {
        findFirst: vi.fn(async ({ where }: any) => {
          for (const a of attempts.values()) {
            if (where.reviewId && a.reviewId !== where.reviewId) continue;
            if (where.status?.in && !where.status.in.includes(a.status)) continue;
            return a;
          }
          return null;
        }),
        findUnique: vi.fn(async ({ where }: any) => {
          const a = attempts.get(where.id);
          if (!a) return null;
          return {
            ...a,
            review: reviews.get(a.reviewId) ?? null,
          };
        }),
        create: vi.fn(async ({ data }: any) => {
          const created = {
            id: `att-${attempts.size + 1}`,
            attemptCount: 0,
            maxAttempts: 5,
            createdAt: new Date(),
            updatedAt: new Date(),
            queuedAt: new Date(),
            lastAttemptAt: null,
            nextRetryAt: null,
            publishedAt: null,
            cancelledAt: null,
            lastErrorCategory: null,
            lastErrorCode: null,
            lastErrorMessage: null,
            googleReplyId: null,
            googleUpdateTime: null,
            ...data,
          };
          attempts.set(created.id, created);
          return created;
        }),
        update: vi.fn(async ({ where, data }: any) => {
          const a = attempts.get(where.id);
          if (!a) throw new Error('Attempt not found');
          const attemptCount = data.attemptCount?.increment !== undefined
            ? (a.attemptCount ?? 0) + data.attemptCount.increment
            : data.attemptCount ?? a.attemptCount;
          Object.assign(a, data, { attemptCount, updatedAt: new Date() });
          return a;
        }),
        findMany: vi.fn(async () => Array.from(attempts.values())),
        count: vi.fn(async () => attempts.size),
      },
      outboxEvent: {
        create: vi.fn(async ({ data }: any) => {
          const ev = {
            id: `outbox-${outbox.size + 1}`,
            status: OutboxStatus.PENDING,
            createdAt: new Date(),
            ...data,
          };
          outbox.set(ev.id, ev);
          return ev;
        }),
        findMany: vi.fn(async () =>
          Array.from(outbox.values()).filter(
            (e) => e.status === OutboxStatus.PENDING,
          ),
        ),
        updateMany: vi.fn(async ({ where, data }: any) => {
          const ev = outbox.get(where.id);
          if (!ev) return { count: 0 };
          Object.assign(ev, data);
          return { count: 1 };
        }),
        update: vi.fn(async ({ where, data }: any) => {
          const ev = outbox.get(where.id);
          if (!ev) throw new Error('Outbox event not found');
          Object.assign(ev, data);
          return ev;
        }),
      },
      reviewReply: {
        create: vi.fn(async ({ data }: any) => {
          replies.push(data);
          return data;
        }),
      },
      reviewAudit: {
        create: vi.fn(async ({ data }: any) => {
          audits.push(data);
          return data;
        }),
      },
      user: {
        findUnique: vi.fn(async () => ({
          id: 'user-1',
          status: UserStatus.ACTIVE,
        })),
      },
      platformAdmin: {
        findUnique: vi.fn(async () => ({
          id: 'admin-super-1',
          status: PlatformAdminStatus.ACTIVE,
          role: PlatformRole.SUPER_ADMIN,
        })),
      },
      organizationMembership: {
        findFirst: vi.fn(async () => ({
          id: 'mem-1',
          organizationId: 'org-1',
          userId: 'user-1',
          role: 'BUSINESS_MANAGER',
          status: 'ACTIVE',
          locationAccessMode: 'ALL',
        })),
      },
    };

    auditMock = { record: vi.fn(async () => undefined) };
    permissionsMock = {
      resolvePlatformAccessScope: vi.fn(async () => ({
        unrestrictedBusinesses: true,
        assignedBusinessIds: ['org-1'],
        effectivePermissions: ['reviews.view', 'reviews.approve', 'reviews.publish'],
      })),
      getEffectivePlatformPermissions: vi.fn(
        async () => new Set(['reviews.view', 'reviews.publish']),
      ),
      resolveTenantPermissions: vi.fn(async () => ({
        effectivePermissions: [
          'reviews.view',
          'reviews.approve',
          'reviews.publish',
        ],
      })),
      getEffectiveTenantPermissions: vi.fn(
        async () => new Set(['reviews.view', 'reviews.publish']),
      ),
    };
    accessPolicyMock = {
      assertLocationPermission: vi.fn(async () => undefined),
      resolveLocationAccessScope: vi.fn(async () => ({
        unrestricted: true,
        allowedLocationIds: null,
      })),
    };
    settingsMock = {
      resolveEffectiveLocationPolicy: vi.fn(async () => ({
        effective: {
          mode: ReplyMode.AUTO_PILOT,
          autoPilotEnabled: true,
          autoPublishConsent: true,
          minAutoPublishRating: 4,
          maxAutoPublishRating: 5,
          autoPublishEligible: true,
        },
        locationPolicy: {
          policyVersion: 1,
        },
      })),
    };
    emergencyStopMock = {
      getStatus: vi.fn(async () => ({
        active: false,
        verified: true,
        reason: null,
      })),
      getState: vi.fn(async () => ({ active: false, reason: null })),
      assertNotStopped: vi.fn(async () => undefined),
    };
    apiClientMock = {
      getReview: vi.fn(async () => ({ reviewReply: null })),
      replyToReview: vi.fn(async () => ({
        comment: 'Thank you Alice!',
        updateTime: '2026-12-11T12:00:00Z',
      })),
    };
    oauthMock = {
      getAuthorizedClient: vi.fn(async () => ({ mockAuth: true })),
    };
    configMock = {
      get: vi.fn((key: string) => {
        if (key === 'LIVE_GBP_PUBLISH_ENABLED') return 'true';
        return undefined;
      }),
    };
    queueMock = {
      add: vi.fn(async () => ({ id: 'job-1' })),
    };

    service = new ReplyPublishingService(
      prismaMock,
      auditMock,
      permissionsMock,
      accessPolicyMock,
      settingsMock,
      emergencyStopMock,
      apiClientMock,
      oauthMock,
      configMock,
      { getClient: () => {
        let token: string;
        return {set: vi.fn(async (_key: string, value: string) => {token=value;return 'OK';}),get:vi.fn(async()=>token),eval:vi.fn(async()=>1)};
      } } as any,
      queueMock,
    );
  });

  it('fails closed by default when env or platform config is disabled', async () => {
    const status = await service.getLivePublishingStatus();
    expect(status.envEnabled).toBe(true);
    expect(status.configEnabled).toBe(false);
    expect(status.effectiveEnabled).toBe(false);

    // Non-SUPER_ADMIN cannot toggle live publishing
    await expect(
      service.setLivePublishingEnabled('admin-mgr', PlatformRole.PLATFORM_MANAGER, true),
    ).rejects.toThrow(ForbiddenException);

    const enabled = await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
      'QA verified',
    );
    expect(enabled.effectiveEnabled).toBe(true);
  });

  it('requires explicit confirmation, APPROVED status, and matching versions for human publish', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );
    seedBaseReview();

    await expect(
      service.requestPublish(userActor, 'rev-1', {
        confirmed: false,
        expectedReviewRevision: 1,
        expectedDraftVersion: 1,
        expectedAutomationVersion: 1,
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.requestPublish(userActor, 'rev-1', {
        confirmed: true,
        expectedReviewRevision: 2,
        expectedDraftVersion: 1,
        expectedAutomationVersion: 1,
      }),
    ).rejects.toThrow(ConflictException);

    const attempt = await service.requestPublish(userActor, 'rev-1', {
      confirmed: true,
      expectedReviewRevision: 1,
      expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
    });

    expect(attempt.status).toBe(PublishAttemptStatus.QUEUED);
    expect(attempt.approvalSource).toBe(ApprovalSource.HUMAN);
    expect(reviews.get('rev-1').status).toBe(ReviewStatus.PUBLISH_QUEUED);
    expect(outbox.size).toBe(1);
    expect(queueMock.add).toHaveBeenCalledTimes(1);
  });

  it('enqueues Auto-Pilot publish and executes end-to-end when live gate is enabled', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );
    seedBaseReview({
      status: ReviewStatus.PENDING_APPROVAL,
      autoPublishEligible: true,
      approvalSource: null,
      approvedReplySnapshot: null,
      approvedReviewRevision: null,
      approvedDraftVersion: null,
    });

    const enqueueResult = await service.enqueueAutoPilotPublish({
      reviewId: 'rev-1',
      organizationId: 'org-1',
      locationId: 'loc-1',
      reviewRevision: 1,
      draftVersion: 1,
      automationVersion: 1,
      replyText: 'Thank you Alice!',
    });

    expect(enqueueResult.enqueued).toBe(true);
    expect(enqueueResult.attemptId).toBeTruthy();
    const attempt = attempts.get(enqueueResult.attemptId!);
    expect(attempt.approvalSource).toBe(ApprovalSource.AUTOMATION);
    expect(reviews.get('rev-1').status).toBe(ReviewStatus.PUBLISH_QUEUED);

    const exec = await service.executePublishJob(attempt.id, {
      attemptsMade: 0,
      maxAttempts: 5,
    });
    expect(exec.outcome).toBe('PUBLISHED');
    expect(apiClientMock.getReview).toHaveBeenCalledTimes(1);
    expect(apiClientMock.replyToReview).toHaveBeenCalledTimes(1);
    expect(reviews.get('rev-1').status).toBe(ReviewStatus.PUBLISHED);
    expect(reviews.get('rev-1').publishedReply).toBe('Thank you Alice!');
    expect(replies).toHaveLength(1);
  });

  it('reconciles already-published remote Google reply without calling replyToReview', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );
    seedBaseReview({ status: ReviewStatus.APPROVED });
    const attempt = await service.requestPublish(userActor, 'rev-1', {
      confirmed: true,
      expectedReviewRevision: 1,
      expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
    });

    apiClientMock.getReview.mockResolvedValueOnce({
      reviewReply: {
        comment: 'Thank you Alice!',
        updateTime: '2026-12-11T12:05:00Z',
      },
    });

    const exec = await service.executePublishJob(attempt.id, {
      attemptsMade: 0,
      maxAttempts: 5,
    });
    expect(exec.outcome).toBe('RECONCILED');
    expect(apiClientMock.replyToReview).not.toHaveBeenCalled();
    expect(reviews.get('rev-1').status).toBe(ReviewStatus.PUBLISHED);
  });

  it('blocks when Google already has a different external reply', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );
    seedBaseReview({ status: ReviewStatus.APPROVED });
    const attempt = await service.requestPublish(userActor, 'rev-1', {
      confirmed: true,
      expectedReviewRevision: 1,
      expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
    });

    apiClientMock.getReview.mockResolvedValueOnce({
      reviewReply: {
        comment: 'Manual reply posted directly in Google Maps',
        updateTime: '2026-12-11T12:05:00Z',
      },
    });

    const exec = await service.executePublishJob(attempt.id, {
      attemptsMade: 0,
      maxAttempts: 5,
    });
    expect(exec.outcome).toBe('BLOCKED');
    expect(apiClientMock.replyToReview).not.toHaveBeenCalled();
    expect(attempts.get(attempt.id).status).toBe(PublishAttemptStatus.BLOCKED);
    expect(reviews.get('rev-1').status).toBe(ReviewStatus.PUBLISHED);
    expect(reviews.get('rev-1').publishedReply).toBe(
      'Manual reply posted directly in Google Maps',
    );
  });

  it('marks API_DISABLED as permanent BLOCKED, 429 as RETRY_DELAYED, and transient 504 at maxAttempts as RECONCILIATION_REQUIRED', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );
    seedBaseReview({ status: ReviewStatus.APPROVED });
    const attempt = await service.requestPublish(userActor, 'rev-1', {
      confirmed: true,
      expectedReviewRevision: 1,
      expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
    });

    apiClientMock.replyToReview.mockRejectedValueOnce({
      response: {
        status: 403,
        data: {
          error: {
            message: 'Google My Business API has not been used in project or it is disabled.',
          },
        },
      },
    });

    const disabledRes = await service.executePublishJob(attempt.id, {
      attemptsMade: 0,
      maxAttempts: 5,
    });
    expect(disabledRes.outcome).toBe('BLOCKED');
    expect(attempts.get(attempt.id).status).toBe(PublishAttemptStatus.BLOCKED);

    // Retry and simulate transient 429 rate limit
    await service.retryAttempt(superActor, attempt.id);
    apiClientMock.replyToReview.mockRejectedValueOnce({
      response: { status: 429, data: { error: { message: 'Rate limit exceeded' } } },
    });
    const retryRes = await service.executePublishJob(attempt.id, {
      attemptsMade: 0,
      maxAttempts: 5,
    });
    expect(retryRes.outcome).toBe('RETRY_DELAYED');
    expect(attempts.get(attempt.id).status).toBe(PublishAttemptStatus.RETRYING);

    // Simulate final transient 504 timeout at maxAttempts
    apiClientMock.replyToReview.mockRejectedValueOnce({
      response: { status: 504, data: { error: { message: 'Gateway Timeout' } } },
    });
    const res = await service.executePublishJob(attempt.id, {
      attemptsMade: 4,
      maxAttempts: 5,
    });
    expect(res.outcome).toBe('PERMANENT_FAILURE');
    expect(attempts.get(attempt.id).status).toBe(
      PublishAttemptStatus.RECONCILIATION_REQUIRED,
    );
  });

  it('blocks legacy GbpSyncService.publishReviewReply when live gate is disabled or Emergency Stop is active', async () => {
    const syncService = new GbpSyncService(
      prismaMock,
      {} as any,
      oauthMock,
      apiClientMock,
      auditMock,
      {} as any,
      undefined,
      accessPolicyMock,
      undefined,
      emergencyStopMock,
      service,
    );

    await expect(
      syncService.publishReviewReply(
        'org-1',
        'loc-1',
        'rev-1',
        'Direct reply',
        'user-1',
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      syncService.publishReviewReply(
        'org-1',
        'loc-1',
        'rev-1',
        'Direct reply',
        'user-1',
        { consentConfirmed: true },
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(apiClientMock.replyToReview).not.toHaveBeenCalled();

    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );
    emergencyStopMock.assertNotStopped.mockRejectedValueOnce(
      new ForbiddenException('Emergency stop active'),
    );
    await expect(
      syncService.publishReviewReply(
        'org-1',
        'loc-1',
        'rev-1',
        'Direct reply',
        'user-1',
        { consentConfirmed: true },
      ),
    ).rejects.toThrow(ForbiddenException);

    // Even when live gate is enabled & emergency stop is off, unqueued direct reply is disabled
    seedBaseReview({ status: ReviewStatus.PENDING_APPROVAL });
    await expect(
      syncService.publishReviewReply(
        'org-1',
        'loc-1',
        'rev-1',
        'Direct reply',
        'user-1',
        { consentConfirmed: true },
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(apiClientMock.replyToReview).not.toHaveBeenCalled();
  });
});
