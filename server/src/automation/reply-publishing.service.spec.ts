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
      autoRepublishBlocked: false,
      remoteDeletedAt: null,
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
        status: 'ACTIVE',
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
          if (
            typeof where.status === 'string' &&
            r.status !== where.status
          ) {
            return { count: 0 };
          }

          if (
            Array.isArray(where.status?.in) &&
            !where.status.in.includes(r.status)
          ) {
            return { count: 0 };
          }

          if (
            where.organizationId !== undefined &&
            r.organizationId !== where.organizationId
          ) {
            return { count: 0 };
          }

          if (
            where.locationId !== undefined &&
            r.locationId !== where.locationId
          ) {
            return { count: 0 };
          }
          if (where.reviewRevision && r.reviewRevision !== where.reviewRevision) {
            return { count: 0 };
          }
          if (where.draftVersion !== undefined && r.draftVersion !== where.draftVersion) {
            return { count: 0 };
          }
          if (where.publishedReply === null && r.publishedReply !== null) {
            return { count: 0 };
          }
          if (
            where.autoRepublishBlocked !== undefined &&
            r.autoRepublishBlocked !== where.autoRepublishBlocked
          ) {
            return { count: 0 };
          }
          if (where.remoteDeletedAt === null && r.remoteDeletedAt != null) {
            return { count: 0 };
          }

          if (
            where.finalReply !== undefined &&
            r.finalReply !== where.finalReply
          ) {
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
        updateMany: vi.fn(async ({ where, data }: any) => {
          const candidates = where.id
            ? [attempts.get(where.id)].filter(Boolean)
            : Array.from(attempts.values());
          let count = 0;
          for (const a of candidates) {
            if (where.reviewId && a.reviewId !== where.reviewId) continue;
            if (where.organizationId && a.organizationId !== where.organizationId) continue;
            if (where.locationId && a.locationId !== where.locationId) continue;
            if (where.status?.in && !where.status.in.includes(a.status)) continue;
            if (typeof where.status === 'string' && a.status !== where.status) continue;
            if (
              where.updatedAt &&
              new Date(a.updatedAt).getTime() !==
                new Date(where.updatedAt).getTime()
            ) {
              continue;
            }
            Object.assign(a, data, { updatedAt: new Date() });
            count++;
          }
          return { count };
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

  async function seedPublishAttemptForReconciliation() {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );

    seedBaseReview();

    return service.requestPublish(userActor, 'rev-1', {
      confirmed: true,
      expectedReviewRevision: 1,
      expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
    });
  }

  it('rejects reconciliation of a queued publishing attempt', async () => {
    const attempt = await seedPublishAttemptForReconciliation();

    await expect(
      service.reconcileAttempt(superActor, attempt.id),
    ).rejects.toThrow(ConflictException);

    expect(apiClientMock.getReview).not.toHaveBeenCalled();
    expect(apiClientMock.replyToReview).not.toHaveBeenCalled();
  });

  it('rejects reconciliation of an active publishing attempt', async () => {
    const attempt = await seedPublishAttemptForReconciliation();

    attempts.get(attempt.id).status =
      PublishAttemptStatus.PUBLISHING;

    await expect(
      service.reconcileAttempt(superActor, attempt.id),
    ).rejects.toThrow(ConflictException);

    expect(apiClientMock.getReview).not.toHaveBeenCalled();
  });

  it('reconciles a failed attempt when Google has no reply', async () => {
    const attempt = await seedPublishAttemptForReconciliation();

    attempts.get(attempt.id).status =
      PublishAttemptStatus.FAILED;

    reviews.get('rev-1').status = ReviewStatus.FAILED;

    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      false,
    );

    await service.reconcileAttempt(superActor, attempt.id);

    expect(attempts.get(attempt.id).status)
      .toBe(PublishAttemptStatus.FAILED);

    expect(attempts.get(attempt.id).lastErrorCategory)
      .toBe('REMOTE_NOT_PUBLISHED');

    expect(reviews.get('rev-1').status)
      .toBe(ReviewStatus.APPROVED);

    expect(apiClientMock.replyToReview).not.toHaveBeenCalled();
  });

  it('reconciles a matching remote reply without another Google PUT', async () => {
    const attempt = await seedPublishAttemptForReconciliation();

    attempts.get(attempt.id).status =
      PublishAttemptStatus.RECONCILIATION_REQUIRED;

    reviews.get('rev-1').status = ReviewStatus.FAILED;

    apiClientMock.getReview.mockResolvedValueOnce({
      reviewReply: {
        comment: 'Thank you Alice!',
        updateTime: '2026-12-11T12:05:00Z',
      },
    });

    await service.reconcileAttempt(superActor, attempt.id);

    expect(attempts.get(attempt.id).status)
      .toBe(PublishAttemptStatus.PUBLISHED);

    expect(reviews.get('rev-1').status)
      .toBe(ReviewStatus.PUBLISHED);

    expect(apiClientMock.replyToReview).not.toHaveBeenCalled();
  });

  async function seedRecoveryScenario(
    state: string,
    status: PublishAttemptStatus = PublishAttemptStatus.QUEUED,
    stale = true,
  ) {
    const attempt = await seedPublishAttemptForReconciliation();
    const row = attempts.get(attempt.id);

    row.status = status;
    row.updatedAt = new Date(
      Date.now() - (stale ? 10 * 60_000 : 1000),
    );

    const event = Array.from(outbox.values())[0];

    event.status = OutboxStatus.COMPLETED;

    prismaMock.replyPublishAttempt.findMany.mockImplementation(
      async ({ where }: any) =>
        Array.from(attempts.values())
          .filter((a) =>
            where.status.in.includes(a.status) &&
            a.updatedAt < where.updatedAt.lt,
          )
          .map((a) => ({ ...a })),
    );

    prismaMock.outboxEvent.findMany.mockImplementation(
      async ({ where }: any) =>
        Array.from(outbox.values())
          .filter((e) =>
            e.reviewId === where.reviewId &&
            e.eventType === where.eventType &&
            e.payload.attemptId === where.payload.equals,
          )
          .sort((a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime(),
          )
          .slice(0, 1),
    );

    const job = {
      id: queueMock.add.mock.calls[0][2].jobId,
      data: {
        ...event.payload,
        outboxEventId: event.id,
      },
      getState: vi.fn(async () => state),
    };

    Object.assign(queueMock, {
      getJob: vi.fn(async (id: string) =>
        id === job.id ? job : undefined,
      ),
    });

    return { attempt, row, event, job };
  }

  it.each(['failed', 'completed'])(
    'recovers a stale attempt with a %s queue job',
    async (state) => {
      const { row } = await seedRecoveryScenario(state);

      expect(await service.recoverStuckPublishAttempts())
        .toBe(1);

      expect(row.status)
        .toBe(PublishAttemptStatus.RECONCILIATION_REQUIRED);

      expect(row.lastErrorCategory)
        .toBe('INTERRUPTED_PUBLICATION');

      expect(apiClientMock.replyToReview)
        .not.toHaveBeenCalled();

      expect(apiClientMock.getReview)
        .not.toHaveBeenCalled();
    },
  );

  it.each(['active', 'waiting', 'delayed'])(
    'does not recover a %s queue job',
    async (state) => {
      const { row } = await seedRecoveryScenario(state);

      expect(await service.recoverStuckPublishAttempts())
        .toBe(0);

      expect(row.status)
        .toBe(PublishAttemptStatus.QUEUED);

      expect(apiClientMock.replyToReview)
        .not.toHaveBeenCalled();
    },
  );

  it('does not recover a missing queue job', async () => {
    const { row } = await seedRecoveryScenario('failed');

    (queueMock as any).getJob.mockResolvedValue(undefined);

    expect(await service.recoverStuckPublishAttempts())
      .toBe(0);

    expect(row.status).toBe(PublishAttemptStatus.QUEUED);
  });

  it('protects already published attempts during recovery', async () => {
    const { row } = await seedRecoveryScenario(
      'failed',
      PublishAttemptStatus.PUBLISHED,
    );

    expect(await service.recoverStuckPublishAttempts())
      .toBe(0);

    expect(row.status).toBe(PublishAttemptStatus.PUBLISHED);
  });

  it('does not recover a recent publishing attempt', async () => {
    const { row } = await seedRecoveryScenario(
      'failed',
      PublishAttemptStatus.QUEUED,
      false,
    );

    expect(await service.recoverStuckPublishAttempts())
      .toBe(0);

    expect(row.status).toBe(PublishAttemptStatus.QUEUED);
  });

  it('rejects an old queue job from another outbox event', async () => {
    const { row, job } = await seedRecoveryScenario('failed');

    job.data.outboxEventId = 'previous-outbox-event';

    (queueMock as any).getJob.mockResolvedValue(job);

    expect(await service.recoverStuckPublishAttempts())
      .toBe(0);

    expect(row.status).toBe(PublishAttemptStatus.QUEUED);

    expect(apiClientMock.replyToReview)
      .not.toHaveBeenCalled();
  });

  it('does not recover the same attempt twice', async () => {
    await seedRecoveryScenario('failed');

    expect(await service.recoverStuckPublishAttempts())
      .toBe(1);

    expect(await service.recoverStuckPublishAttempts())
      .toBe(0);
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

    apiClientMock.getReview
      .mockResolvedValueOnce({ reviewReply: null })
      .mockResolvedValueOnce({
        reviewReply: {
          comment: 'Thank you Alice!',
          updateTime: '2026-12-11T12:00:01Z',
        },
      });

    const exec = await service.executePublishJob(attempt.id, {
      attemptsMade: 0,
      maxAttempts: 5,
    });
    expect(exec.outcome).toBe('PUBLISHED');
    expect(apiClientMock.getReview).toHaveBeenCalledTimes(2);
    expect(apiClientMock.replyToReview).toHaveBeenCalledTimes(1);
    expect(reviews.get('rev-1').status).toBe(ReviewStatus.PUBLISHED);
    expect(reviews.get('rev-1').publishedReply).toBe('Thank you Alice!');
    expect(replies).toHaveLength(1);
  });

  it('requires reconciliation when post-write Google read-back does not confirm the reply yet', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );
    seedBaseReview();
    const attempt = await service.requestPublish(userActor, 'rev-1', {
      confirmed: true,
      expectedReviewRevision: 1,
      expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
    });
    const attemptId = attempt.id;

    apiClientMock.getReview.mockResolvedValue({ reviewReply: null });
    const exec = await service.executePublishJob(attemptId, {
      attemptsMade: 0,
      maxAttempts: 5,
    });
    expect(exec.outcome).toBe('PERMANENT_FAILURE');
    expect(exec.reason).toBe('POST_WRITE_REPLY_UNCONFIRMED');
    expect(attempts.get(attemptId!).status).toBe(PublishAttemptStatus.RECONCILIATION_REQUIRED);
    expect(reviews.get('rev-1').status).toBe(ReviewStatus.PUBLISH_QUEUED);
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

  it('creates a unique queue job for an explicit retry', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );

    seedBaseReview();

    const attempt = await service.requestPublish(userActor, 'rev-1', {
      confirmed: true,
      expectedReviewRevision: 1,
      expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
    });

    const firstJobId = queueMock.add.mock.calls[0][2].jobId;

    attempts.get(attempt.id).status = PublishAttemptStatus.FAILED;
    reviews.get('rev-1').status = ReviewStatus.APPROVED;

    await service.retryAttempt(superActor, attempt.id);

    expect(queueMock.add).toHaveBeenCalledTimes(2);

    const secondJobId = queueMock.add.mock.calls[1][2].jobId;

    expect(secondJobId).not.toBe(firstJobId);
    expect(secondJobId).toContain(attempt.id);
    expect(outbox.size).toBe(2);
  });

  it('allows only one concurrent retry for a failed attempt', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );

    seedBaseReview();

    const attempt = await service.requestPublish(userActor, 'rev-1', {
      confirmed: true,
      expectedReviewRevision: 1,
      expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
    });

    attempts.get(attempt.id).status = PublishAttemptStatus.FAILED;
    reviews.get('rev-1').status = ReviewStatus.APPROVED;

    const results = await Promise.allSettled([
      service.retryAttempt(superActor, attempt.id),
      service.retryAttempt(superActor, attempt.id),
    ]);

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);

    expect(queueMock.add).toHaveBeenCalledTimes(2);
    expect(outbox.size).toBe(2);
    expect(apiClientMock.replyToReview).not.toHaveBeenCalled();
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

  it('allows SUPER_ADMIN directPublish on unreplied reviews while blocking employees and duplicates', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );
    seedBaseReview({
      status: ReviewStatus.AI_DRAFT_READY,
      aiDraft: 'Old draft',
      finalReply: null,
      publishedReply: null,
    });

    await expect(
      service.directPublish(userActor, 'rev-1', {
        confirmed: true,
        replyText: 'Employee cannot bypass approval',
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.directPublish(
        {
          kind: 'PLATFORM_ADMIN',
          adminId: 'admin-non-super',
          role: PlatformRole.PLATFORM_ADMIN,
        },
        'rev-1',
        {
          confirmed: true,
          replyText: 'Non-SUPER_ADMIN admin cannot bypass approval',
        },
      ),
    ).rejects.toThrow(ForbiddenException);

    const res = await service.directPublish(superActor, 'rev-1', {
      confirmed: true,
      replyText: 'Thank you for sharing your experience with our team!',
    });

    expect(res.reviewId).toBe('rev-1');
    expect(res.id).toBeTruthy();
    expect(res.approvalSource).toBe(ApprovalSource.HUMAN);
    const updated = reviews.get('rev-1');
    expect(updated.status).toBe(ReviewStatus.PUBLISH_QUEUED);
    expect(updated.finalReply).toBe(
      'Thank you for sharing your experience with our team!',
    );
    expect(updated.approvalSource).toBe(ApprovalSource.HUMAN);
    expect(queueMock.add).toHaveBeenCalledTimes(1);

    // Already published review cannot be published a second time
    updated.publishedReply = 'Already on Google';
    updated.status = ReviewStatus.PUBLISHED;
    await expect(
      service.directPublish(superActor, 'rev-1', {
        confirmed: true,
        replyText: 'Duplicate attempt',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('blocks queued publication after Google confirms a reply was removed', async () => {
    const review = seedBaseReview({
      status: ReviewStatus.PUBLISHED,
      publishedReply: 'Thank you Alice!',
      autoPublishEligible: true,
    });
    const attempt = {
      id: 'attempt-queued',
      reviewId: review.id,
      organizationId: review.organizationId,
      locationId: review.locationId,
      status: PublishAttemptStatus.QUEUED,
      approvalSource: ApprovalSource.AUTOMATION,
      replyTextSnapshot: 'Thank you Alice!',
      reviewRevision: review.reviewRevision,
      draftVersion: review.draftVersion,
      maxAttempts: 5,
    };
    attempts.set(attempt.id, attempt);

    await expect(
      service.reconcileRemoteReviewState({
        reviewId: review.id,
        organizationId: review.organizationId,
        locationId: review.locationId,
        verifyRemote: async () => ({ exists: true, hasReply: false }),
      }),
    ).resolves.toBe('REMOTE_REPLY_REMOVED');

    expect(review.publishedReply).toBeNull();
    expect(review.autoRepublishBlocked).toBe(true);
    expect(review.status).toBe(ReviewStatus.NEW);
    expect(attempt.status).toBe(PublishAttemptStatus.BLOCKED);

    await expect(service.executePublishJob(attempt.id)).resolves.toMatchObject({
      outcome: 'SKIPPED',
    });
    expect(apiClientMock.replyToReview).not.toHaveBeenCalled();
    expect(
      audits.some((entry) => entry.details?.trigger === 'REMOTE_REPLY_REMOVED'),
    ).toBe(true);
  });

  it('prevents auto-pilot from queuing a reply after remote-removal protection is set', async () => {
    await service.setLivePublishingEnabled(
      'admin-super-1',
      PlatformRole.SUPER_ADMIN,
      true,
    );
    const review = seedBaseReview({
      status: ReviewStatus.PENDING_APPROVAL,
      autoPublishEligible: true,
      autoRepublishBlocked: true,
    });

    await expect(
      service.enqueueAutoPilotPublish({
        reviewId: review.id,
        organizationId: review.organizationId,
        locationId: review.locationId,
        reviewRevision: review.reviewRevision,
        draftVersion: review.draftVersion,
        automationVersion: review.automationVersion,
        replyText: 'Thank you Alice!',
      }),
    ).resolves.toEqual({ enqueued: false });

    expect(attempts.size).toBe(0);
    expect(queueMock.add).not.toHaveBeenCalled();
  });
});
