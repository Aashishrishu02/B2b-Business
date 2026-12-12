import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import {
  MembershipStatus,
  OrganizationRole,
  PlatformAdminStatus,
  PlatformRole,
  ReviewStatus,
  Sentiment,
  UserStatus,
} from '../generated/prisma/enums.js';
import { ApprovalQueueService } from './approval-queue.service.js';

describe('Module 7 Phase 3 — ApprovalQueueService', () => {
  let reviews: Map<string, any>;
  let audits: any[];
  let prismaMock: any;
  let auditMock: any;
  let permissionsMock: any;
  let accessPolicyMock: any;
  let settingsMock: any;
  let geminiMock: any;
  let usageMock: any;
  let service: ApprovalQueueService;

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
      role: OrganizationRole.BUSINESS_MANAGER,
      locationAccessMode: 'ALL_LOCATIONS' as any,
    },
  };

  beforeEach(() => {
    audits = [{id:'analysis-low',reviewId:'rev-low',createdAt:new Date(),details:{sentiment:'POSITIVE',language:'English',riskLevel:'LOW',urgency:'LOW',topics:[],escalationIndicators:[],safetyWarnings:[]}}];
    reviews = new Map([
      [
        'rev-low',
        {
          id: 'rev-low',
          organizationId: 'org-1',
          locationId: 'loc-1',
          starRating: 5,
          comment: 'Great service!',
          reviewerName: 'Alice',
          sentiment: Sentiment.POSITIVE,
          aiDraft: 'Thank you for visiting us, Alice!',
          finalReply: null,
          publishedReply: null,
          status: ReviewStatus.PENDING_APPROVAL,
          latestRiskLevel: 'LOW',
          autoPublishEligible: true,
          reviewRevision: 1,
          draftVersion: 1,
          automationVersion: 1,
          organization: { id: 'org-1', name: 'Meridian Bistro', type: 'BUSINESS' },
          location: {
            id: 'loc-1',
            name: 'Downtown',
            primaryCategory: 'Restaurant',
            phoneNumber: null,
            websiteUri: null,
          },
        },
      ],
      [
        'rev-high',
        {
          id: 'rev-high',
          organizationId: 'org-1',
          locationId: 'loc-1',
          starRating: 1,
          comment: 'My lawyer will contact you.',
          reviewerName: 'Bob',
          sentiment: Sentiment.NEGATIVE,
          aiDraft: 'We take your concern seriously.',
          finalReply: null,
          publishedReply: null,
          status: ReviewStatus.ESCALATED,
          latestRiskLevel: 'HIGH',
          autoPublishEligible: false,
          reviewRevision: 1,
          draftVersion: 1,
          automationVersion: 1,
          organization: { id: 'org-1', name: 'Meridian Bistro', type: 'BUSINESS' },
          location: {
            id: 'loc-1',
            name: 'Downtown',
            primaryCategory: 'Restaurant',
            phoneNumber: null,
            websiteUri: null,
          },
        },
      ],
    ]);

    prismaMock = {
      review: {
        findUnique: vi.fn(async ({ where }: any) => {
          const r = reviews.get(where.id);
          return r ? { ...r } : null;
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          const r = reviews.get(where.id);
          if (!r) return { count: 0 };
          if (
            where.reviewRevision !== undefined &&
            where.reviewRevision !== r.reviewRevision
          ) {
            return { count: 0 };
          }
          if (
            where.automationVersion !== undefined &&
            where.automationVersion !== r.automationVersion
          ) {
            return { count: 0 };
          }
          if (where.publishedReply === null && r.publishedReply !== null) {
            return { count: 0 };
          }
          const prevAutoVer = typeof r.automationVersion === 'number' ? r.automationVersion : 0;
          Object.assign(r, data);
          if (data.automationVersion?.increment) {
            r.automationVersion = prevAutoVer + data.automationVersion.increment;
          }
          return { count: 1 };
        }),
      },
      reviewAudit: {
        create: vi.fn(async ({ data }: any) => {
          const row = { id: `audit-${audits.length + 1}`, createdAt: new Date(), ...data };
          audits.push(row);
          return row;
        }),
        findMany: vi.fn(async ({ where }: any) =>
          audits.filter((a) => a.reviewId === where.reviewId),
        ),
      },
      platformAdmin: {
        findUnique: vi.fn(async ({ where }: any) =>
          where.id === 'inactive-admin'
            ? { id: 'inactive-admin', status: PlatformAdminStatus.SUSPENDED, role: PlatformRole.PLATFORM_MANAGER }
            : null,
        ),
        findMany: vi.fn(async () => []),
      },
      organizationMembership: {
        findFirst: vi.fn(async ({ where }: any) =>
          where.userId === 'user-no-approve'
            ? {
                id: 'mem-2',
                userId: 'user-no-approve',
                role: OrganizationRole.BUSINESS_VIEWER,
                status: MembershipStatus.ACTIVE,
                locationAccessMode: 'ALL_LOCATIONS',
                user: { id: 'user-no-approve', status: UserStatus.ACTIVE },
              }
            : null,
        ),
        findMany: vi.fn(async () => []),
      },
      $transaction: vi.fn(async (fn: any) => fn(prismaMock)),
    };

    auditMock = { record: vi.fn(async () => ({})) };
    permissionsMock = {
      resolvePlatformAccessScope: vi.fn(async (_id: string, role: PlatformRole) =>
        role === PlatformRole.SUPER_ADMIN
          ? { unrestrictedBusinesses: true, assignedBusinessIds: null, effectivePermissions: [PERMISSION_KEYS.REVIEWS_VIEW, PERMISSION_KEYS.REVIEWS_APPROVE], overrides: [] }
          : { unrestrictedBusinesses: false, assignedBusinessIds: ['org-1'], effectivePermissions: [PERMISSION_KEYS.REVIEWS_VIEW], overrides: [] },
      ),
      resolveTenantPermissions: vi.fn(async (userId: string) => ({
        effectivePermissions:
          userId === 'user-no-approve'
            ? [PERMISSION_KEYS.REVIEWS_VIEW]
            : [
                PERMISSION_KEYS.REVIEWS_VIEW,
                PERMISSION_KEYS.REVIEWS_APPROVE,
                PERMISSION_KEYS.AI_EDIT_DRAFT,
                PERMISSION_KEYS.AI_GENERATE,
              ],
      })),
    };
    accessPolicyMock = {
      assertLocationPermission: vi.fn(async () => ({ canView: true, canDraftReply: true })),
      resolveLocationAccessScope: vi.fn(async () => ({ unrestricted: true, allowedLocationIds: null })),
    };
    settingsMock = {
      resolveEffectiveLocationPolicy: vi.fn(async () => ({
        effective: {
          defaultTone: 'PROFESSIONAL',
          customInstructions: null,
          matchReviewerLanguage: true,
        },
      })),
    };
    geminiMock = {
      generateReplyDraft: vi.fn(async () => ({
        sentiment: Sentiment.POSITIVE,
        topics: ['service'],
        language: 'English',
        customerIntent: 'Praise',
        urgency: 'LOW',
        escalationIndicators: [],
        riskLevel: 'LOW',
        safetyWarnings: [],
        model: 'gemini-2.5-flash',
        analyzedAt: new Date().toISOString(),
        replyDraft: 'Regenerated safe reply for Alice!',
      })),
    };
    usageMock = {
      reserveQuota: vi.fn(async () => ({ reserved: true, deduplicated: false })),
      settleOrChargeReservation: vi.fn(async () => ({ settled: true, alreadySettled: false })),
      releaseQuotaReservation: vi.fn(async () => ({ released: true, refundedQuantity: 1 })),
    };

    service = new ApprovalQueueService(
      prismaMock,
      auditMock,
      permissionsMock,
      accessPolicyMock,
      settingsMock,
      geminiMock,
      usageMock,
    );
  });

  it('approves review atomically without publishing and rejects stale versions with 409', async () => {
    const approved = await service.approveReview(superActor, 'rev-low', {
      expectedReviewRevision: 1, expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
      approvalNotes: 'Looks good',
    });
    expect(approved.status).toBe(ReviewStatus.APPROVED);
    expect(approved.publishedReply).toBeNull();
    expect(approved.automationVersion).toBe(2);

    // Concurrent/stale version -> 409 Conflict
    await expect(
      service.approveReview(superActor, 'rev-low', {
        expectedReviewRevision: 1, expectedDraftVersion: 1,
        expectedAutomationVersion: 1,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('validates safety on edit-and-approve, supports rejection with reason, and invalidates approval on regenerate', async () => {
    await expect(
      service.editAndApproveReview(superActor, 'rev-low', {
        replyText: 'Here is a 50% discount code for your next visit!',
        expectedReviewRevision: 1, expectedDraftVersion: 1,
        expectedAutomationVersion: 1,
      }),
    ).rejects.toThrow(/unverified promises/i);

    const edited = await service.editAndApproveReview(superActor, 'rev-low', {
      replyText: 'Thank you so much for dining with us, Alice!',
      expectedReviewRevision: 1, expectedDraftVersion: 1,
      expectedAutomationVersion: 1,
    });
    expect(edited.status).toBe(ReviewStatus.APPROVED);
    expect(edited.draftVersion).toBe(2);

    // Regenerating invalidates prior approval and returns to PENDING_APPROVAL
    const regen = await service.regenerateDraft(superActor, 'rev-low', {
      expectedReviewRevision: 1, expectedDraftVersion: edited.draftVersion,
      expectedAutomationVersion: edited.automationVersion,
    });
    expect(regen.status).toBe(ReviewStatus.PENDING_APPROVAL);
    expect(regen.approvedAt).toBeNull();
    expect(usageMock.settleOrChargeReservation).toHaveBeenCalledTimes(1);

    // Reject with reason
    const rejected = await service.rejectReview(superActor, 'rev-low', {
      reason: 'Tone needs manual rewrite',
      expectedReviewRevision: 1,
      expectedAutomationVersion: regen.automationVersion, expectedDraftVersion: regen.draftVersion,
    });
    expect(rejected.status).toBe(ReviewStatus.REJECTED);
    expect(rejected.autoPublishEligible).toBe(false);
  });

  it('rejects bulk approval without confirmation and excludes high-risk/escalated reviews while approving eligible ones', async () => {
    await expect(
      service.bulkApprove(superActor, {
        confirmed: false,
        items: [{ reviewId: 'rev-low', expectedReviewRevision: 1, expectedDraftVersion: 1, expectedAutomationVersion: 1 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const res = await service.bulkApprove(superActor, {
      confirmed: true,
      items: [
        { reviewId: 'rev-low', expectedReviewRevision: 1, expectedDraftVersion: 1, expectedAutomationVersion: 1 },
        { reviewId: 'rev-high', expectedReviewRevision: 1, expectedDraftVersion: 1, expectedAutomationVersion: 1 },
      ],
    });
    expect(res.approvedCount).toBe(1);
    expect(res.failedCount).toBe(1);
    expect(res.results.find((r) => r.reviewId === 'rev-high')?.success).toBe(false);
    expect(res.results.find((r) => r.reviewId === 'rev-high')?.error).toMatch(/escalated/i);
  });

  it('enforces reviewer assignment permissions, active status, and cross-organization isolation', async () => {
    await expect(
      service.assignReviewer(superActor, 'rev-low', {
        assigneeKind: 'PLATFORM_ADMIN',
        assigneeId: 'inactive-admin',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.assignReviewer(superActor, 'rev-low', {
        assigneeKind: 'USER',
        assigneeId: 'user-no-approve',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Cross-org user rejected
    const otherOrgUser = {
      ...userActor,
      organizationId: 'org-other',
      orgContext: { ...userActor.orgContext, organizationId: 'org-other' },
    };
    await expect(
      service.approveReview(otherOrgUser, 'rev-low', {
        expectedReviewRevision: 1, expectedDraftVersion: 1,
        expectedAutomationVersion: 1,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
