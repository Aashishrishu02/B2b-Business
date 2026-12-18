import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { parseReviewAiAnalysisFromAudit } from '../ai/ai-review.service.js';
import {
  GeminiService,
  validateReplyDraftSafety,
} from '../ai/gemini.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  ApprovalSource,
  AuditActorType,
  MembershipStatus,
  PlatformAdminStatus,
  PlatformRole,
  ReviewAuditAction,
  ReviewStatus,
  UsageMetricType,
  UserStatus,
} from '../generated/prisma/enums.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import {
  AutomationSettingsService,
  type AutomationActor,
} from './automation-settings.service.js';
import type {
  ApproveReplyDto,
  AssignReviewerDto,
  BulkApproveDto,
  EditAndApproveReplyDto,
  ListApprovalQueueDto,
  RegenerateQueueDraftDto,
  RejectReplyDto,
} from './dto/approval-queue.dto.js';
import { isAnalysisUnsafeOrUncertain } from './review-processing.service.js';

const QUEUE_STATUSES: ReviewStatus[] = [
  ReviewStatus.PENDING_APPROVAL,
  ReviewStatus.ESCALATED,
  ReviewStatus.APPROVED,
  ReviewStatus.REJECTED,
  ReviewStatus.FAILED,
  ReviewStatus.AI_PROCESSING,
];

const USER_SUMMARY_SELECT = { id: true, name: true, email: true } as const;
const ADMIN_SUMMARY_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
} as const;

@Injectable()
export class ApprovalQueueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly permissionsService: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly settingsService: AutomationSettingsService,
    private readonly geminiService: GeminiService,
    private readonly usageService: UsageService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  async getSummary(
    actor: AutomationActor,
    filters?: { organizationId?: string; locationId?: string },
  ) {
    const scopeWhere = {
      ...(await this.buildScopedWhere(actor, filters ?? {})),
      remoteDeletedAt: null,
    };

    const [grouped, autoPilotEligible] = await Promise.all([
      this.prisma.review.groupBy({
        by: ['status'],
        where: scopeWhere,
        _count: { _all: true },
      }),
      this.prisma.review.count({
        where: {
          ...scopeWhere,
          autoPublishEligible: true,
          status: ReviewStatus.PENDING_APPROVAL,
        },
      }),
    ]);

    const counts = new Map<ReviewStatus, number>();
    for (const row of grouped) {
      counts.set(row.status, row._count._all);
    }

    return {
      pendingApproval: counts.get(ReviewStatus.PENDING_APPROVAL) ?? 0,
      escalated: counts.get(ReviewStatus.ESCALATED) ?? 0,
      approved: counts.get(ReviewStatus.APPROVED) ?? 0,
      rejected: counts.get(ReviewStatus.REJECTED) ?? 0,
      failed: counts.get(ReviewStatus.FAILED) ?? 0,
      aiProcessing: counts.get(ReviewStatus.AI_PROCESSING) ?? 0,
      autoPilotEligible,
    };
  }

  async listQueue(actor: AutomationActor, query: ListApprovalQueueDto) {
    const scopeWhere = {
      ...(await this.buildScopedWhere(actor, {
        organizationId: query.organizationId,
        locationId: query.locationId,
      })),
      remoteDeletedAt: null,
    };

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ReviewWhereInput = {
      ...scopeWhere,
      status: query.status ? query.status : { in: QUEUE_STATUSES },
      ...(query.starRating !== undefined ? { starRating: query.starRating } : {}),
      ...(query.riskLevel ? { latestRiskLevel: query.riskLevel } : {}),
      ...(query.sentiment ? { sentiment: query.sentiment } : {}),
      ...(query.autoPublishEligible !== undefined
        ? { autoPublishEligible: query.autoPublishEligible }
        : {}),
      ...(query.assignedReviewerId
        ? {
            OR: [
              { assignedReviewerUserId: query.assignedReviewerId },
              { assignedReviewerAdminId: query.assignedReviewerId },
            ],
          }
        : {}),
      ...(query.dateFrom || query.dateTo
        ? {
            createdAt: {
              ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
              ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
            },
          }
        : {}),
      ...(query.search?.trim()
        ? {
            OR: [
              {
                reviewerName: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                comment: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                aiDraft: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: limit,
        include: {
          organization: { select: { id: true, name: true } },
          location: {
            select: {
              id: true,
              name: true,
              primaryCategory: true,
            },
          },
          assignedReviewerUser: { select: USER_SUMMARY_SELECT },
          assignedReviewerAdmin: { select: ADMIN_SUMMARY_SELECT },
          approvedByUser: { select: USER_SUMMARY_SELECT },
          approvedByAdmin: { select: ADMIN_SUMMARY_SELECT },
          rejectedByUser: { select: USER_SUMMARY_SELECT },
          rejectedByAdmin: { select: ADMIN_SUMMARY_SELECT },
        },
      }),
    ]);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getReviewDetail(actor: AutomationActor, reviewId: string) {
    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'VIEW');
    const audits = await this.prisma.reviewAudit.findMany({
      where: { reviewId: review.id },
      orderBy: { createdAt: 'desc' },
      take: 40,
      include: {
        actor: { select: USER_SUMMARY_SELECT },
        actorPlatformAdmin: { select: ADMIN_SUMMARY_SELECT },
      },
    });

    const latestAnalysisAudit = audits.find(
      (a) => parseReviewAiAnalysisFromAudit(a.details) !== null,
    );

    return {
      ...review,
      aiAnalysis: latestAnalysisAudit
        ? parseReviewAiAnalysisFromAudit(latestAnalysisAudit.details)
        : null,
      audits,
    };
  }

  async getHistory(actor: AutomationActor, reviewId: string) {
    await this.loadAndAuthorizeReview(actor, reviewId, 'VIEW');
    return this.prisma.reviewAudit.findMany({
      where: { reviewId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        actor: { select: USER_SUMMARY_SELECT },
        actorPlatformAdmin: { select: ADMIN_SUMMARY_SELECT },
      },
    });
  }

  async approveReview(
    actor: AutomationActor,
    reviewId: string,
    dto: ApproveReplyDto,
  ) {
    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'APPROVE');
    this.assertOptimisticVersions(review, dto);

    if (
      review.publishedReply !== null ||
      review.status === ReviewStatus.PUBLISHED
    ) {
      throw new ConflictException(
        'This review already has a published reply on Google',
      );
    }

    if (review.status === ReviewStatus.APPROVED) {
      throw new ConflictException('This review reply is already approved');
    }

    const candidateDraft = (review.finalReply ?? review.aiDraft ?? '').trim();
    if (!candidateDraft) {
      throw new BadRequestException(
        'A valid non-empty reply draft is required before approval',
      );
    }

    const allowedPhones = review.location.phoneNumber
      ? [review.location.phoneNumber]
      : [];
    const { cleanDraft } = validateReplyDraftSafety(
      candidateDraft,
      allowedPhones,
    );

    const now = new Date();
    const notes = dto.approvalNotes?.trim() || null;

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.review.updateMany({
        where: {
          id: review.id,
          reviewRevision: dto.expectedReviewRevision,
          automationVersion: dto.expectedAutomationVersion,
          publishedReply: null,
          status: {
            in: [
              ReviewStatus.PENDING_APPROVAL,
              ReviewStatus.ESCALATED,
              ReviewStatus.FAILED,
              ReviewStatus.NEW,
            ],
          },
        },
        data: {
          finalReply: cleanDraft,
          status: ReviewStatus.APPROVED,
          approvalNotes: notes,
          approvedByUserId: actor.kind === 'USER' ? actor.userId : null,
          approvedByAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          approvedAt: now,
          approvedReviewRevision: review.reviewRevision,
          approvedDraftVersion: review.draftVersion,
          approvalSource: ApprovalSource.HUMAN,
          rejectedByUserId: null,
          rejectedByAdminId: null,
          rejectedAt: null,
          rejectionReason: null,
          automationVersion: { increment: 1 },
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Review state changed concurrently. Refresh and try again.',
        );
      }

      await tx.reviewAudit.create({
        data: {
          reviewId: review.id,
          actorUserId: actor.kind === 'USER' ? actor.userId : null,
          actorPlatformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          action: ReviewAuditAction.APPROVED,
          fromStatus: review.status,
          toStatus: ReviewStatus.APPROVED,
          details: {
            reviewRevision: review.reviewRevision,
            draftVersion: review.draftVersion,
            approvalSource: ApprovalSource.HUMAN,
            approvalNotes: notes,
          },
        },
      });

      await this.auditService.record(
        {
          actorType: this.toAuditActorType(actor),
          userId: actor.kind === 'USER' ? actor.userId : undefined,
          platformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
          organizationId: review.organizationId ?? undefined,
          action: 'REVIEW_REPLY_APPROVED',
          resourceType: 'Review',
          resourceId: review.id,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            locationId: review.locationId,
            reviewRevision: review.reviewRevision,
            draftVersion: review.draftVersion,
          },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);

    return this.getReviewDetail(actor, review.id);
  }

  async editAndApproveReview(
    actor: AutomationActor,
    reviewId: string,
    dto: EditAndApproveReplyDto,
  ) {
    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'APPROVE');
    this.assertOptimisticVersions(review, dto);

    if (
      review.publishedReply !== null ||
      review.status === ReviewStatus.PUBLISHED
    ) {
      throw new ConflictException(
        'Cannot edit or approve a review that already has a published reply',
      );
    }

    const allowedPhones = review.location.phoneNumber
      ? [review.location.phoneNumber]
      : [];
    const { cleanDraft } = validateReplyDraftSafety(
      dto.replyText,
      allowedPhones,
    );

    const now = new Date();
    const notes = dto.approvalNotes?.trim() || null;
    const nextDraftVersion = review.draftVersion + 1;

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.review.updateMany({
        where: {
          id: review.id,
          reviewRevision: dto.expectedReviewRevision,
          automationVersion: dto.expectedAutomationVersion,
          publishedReply: null,
          status: {
            notIn: [ReviewStatus.PUBLISHED, ReviewStatus.AI_PROCESSING],
          },
        },
        data: {
          finalReply: cleanDraft,
          draftVersion: nextDraftVersion,
          status: ReviewStatus.APPROVED,
          approvalNotes: notes,
          approvedByUserId: actor.kind === 'USER' ? actor.userId : null,
          approvedByAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          approvedAt: now,
          approvedReviewRevision: review.reviewRevision,
          approvedDraftVersion: nextDraftVersion,
          approvalSource: ApprovalSource.HUMAN,
          rejectedByUserId: null,
          rejectedByAdminId: null,
          rejectedAt: null,
          rejectionReason: null,
          automationVersion: { increment: 1 },
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Review state changed concurrently. Refresh and try again.',
        );
      }

      await tx.reviewAudit.create({
        data: {
          reviewId: review.id,
          actorUserId: actor.kind === 'USER' ? actor.userId : null,
          actorPlatformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          action: ReviewAuditAction.APPROVED,
          fromStatus: review.status,
          toStatus: ReviewStatus.APPROVED,
          details: {
            edited: true,
            reviewRevision: review.reviewRevision,
            draftVersion: nextDraftVersion,
            approvalSource: ApprovalSource.HUMAN,
            approvalNotes: notes,
          },
        },
      });

      await this.auditService.record(
        {
          actorType: this.toAuditActorType(actor),
          userId: actor.kind === 'USER' ? actor.userId : undefined,
          platformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
          organizationId: review.organizationId ?? undefined,
          action: 'REVIEW_REPLY_EDITED_AND_APPROVED',
          resourceType: 'Review',
          resourceId: review.id,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            locationId: review.locationId,
            draftVersion: nextDraftVersion,
          },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);

    return this.getReviewDetail(actor, review.id);
  }

  async rejectReview(
    actor: AutomationActor,
    reviewId: string,
    dto: RejectReplyDto,
  ) {
    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'APPROVE');
    this.assertOptimisticVersions(review, dto);

    if (
      review.publishedReply !== null ||
      review.status === ReviewStatus.PUBLISHED
    ) {
      throw new ConflictException(
        'Cannot reject a review that is already published on Google',
      );
    }

    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException('A rejection reason is required');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.review.updateMany({
        where: {
          id: review.id,
          reviewRevision: dto.expectedReviewRevision,
          automationVersion: dto.expectedAutomationVersion,
          publishedReply: null,
          status: { not: ReviewStatus.PUBLISHED },
        },
        data: {
          status: ReviewStatus.REJECTED,
          autoPublishEligible: false,
          approvedByUserId: null,
          approvedByAdminId: null,
          approvedAt: null,
          approvedReviewRevision: null,
          approvedDraftVersion: null,
          approvalSource: null,
          rejectedByUserId: actor.kind === 'USER' ? actor.userId : null,
          rejectedByAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          rejectedAt: now,
          rejectionReason: reason,
          automationVersion: { increment: 1 },
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Review state changed concurrently. Refresh and try again.',
        );
      }

      await tx.reviewAudit.create({
        data: {
          reviewId: review.id,
          actorUserId: actor.kind === 'USER' ? actor.userId : null,
          actorPlatformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          action: ReviewAuditAction.REJECTED,
          fromStatus: review.status,
          toStatus: ReviewStatus.REJECTED,
          details: {
            reason,
            reviewRevision: review.reviewRevision,
            draftVersion: review.draftVersion,
          },
        },
      });

      await this.auditService.record(
        {
          actorType: this.toAuditActorType(actor),
          userId: actor.kind === 'USER' ? actor.userId : undefined,
          platformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
          organizationId: review.organizationId ?? undefined,
          action: 'REVIEW_REPLY_REJECTED',
          resourceType: 'Review',
          resourceId: review.id,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: { locationId: review.locationId, reason },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);

    return this.getReviewDetail(actor, review.id);
  }

  async regenerateDraft(
    actor: AutomationActor,
    reviewId: string,
    dto: RegenerateQueueDraftDto,
  ) {
    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'DRAFT');
    this.assertOptimisticVersions(review, dto);
    if (
      review.publishedReply !== null ||
      review.status === ReviewStatus.PUBLISHED
    ) {
      throw new ConflictException(
        'Cannot regenerate a draft for an already published review',
      );
    }

    if (!review.organizationId) {
      throw new BadRequestException('Review has no organization scope');
    }

    const policy = await this.settingsService.resolveEffectiveLocationPolicy(
      review.organizationId,
      review.locationId,
    );

    const reservationId = dto.idempotencyKey ?? randomUUID();
    const reservation = await this.usageService.reserveQuota({
      reservationId,
      organizationId: review.organizationId,
      metricType: UsageMetricType.AI_RESPONSES_GENERATED,
      amount: 1,
      reviewId: review.id,
      mode: 'QUEUE_REGENERATE_DRAFT',
    });

    if (reservation.deduplicated) {
      return this.getReviewDetail(actor, review.id);
    }

    let aiOutput;
    try {
      aiOutput = await this.geminiService.generateReplyDraft({
        starRating: review.starRating,
        comment: review.comment,
        reviewerName: review.reviewerName,
        locationName: review.location.name,
        primaryCategory: review.location.primaryCategory,
        businessPhone: review.location.phoneNumber,
        businessWebsite: review.location.websiteUri,
        tone: dto.tone ?? policy.effective.defaultTone,
        customInstructions: policy.effective.customInstructions,
        matchReviewerLanguage: policy.effective.matchReviewerLanguage,
        regenerateReason: dto.regenerateReason?.trim() || undefined,
      });
    } catch (err) {
      await this.usageService.releaseQuotaReservation(
        reservationId,
        err instanceof Error ? err.message : 'Regeneration failed',
        {
          expectedOrganizationId: review.organizationId,
          expectedReviewId: review.id,
        },
      );
      throw err;
    }

    const unsafe = isAnalysisUnsafeOrUncertain(aiOutput);
    const nextStatus = unsafe
      ? ReviewStatus.ESCALATED
      : ReviewStatus.PENDING_APPROVAL;
    const nextDraftVersion = review.draftVersion + 1;
    const previousDraft = review.finalReply ?? review.aiDraft ?? null;

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.review.updateMany({
        where: {
          id: review.id,
          reviewRevision: review.reviewRevision,
          automationVersion: review.automationVersion,
          publishedReply: null,
          status: { not: ReviewStatus.PUBLISHED },
        },
        data: {
          sentiment: aiOutput.sentiment,
          aiDraft: aiOutput.replyDraft,
          finalReply: null,
          draftVersion: nextDraftVersion,
          latestRiskLevel: aiOutput.riskLevel,
          status: nextStatus,
          autoPublishEligible: false,
          approvedByUserId: null,
          approvedByAdminId: null,
          approvedAt: null,
          approvedReviewRevision: null,
          approvedDraftVersion: null,
          approvalSource: null,
          rejectedByUserId: null,
          rejectedByAdminId: null,
          rejectedAt: null,
          rejectionReason: null,
          processingReason: unsafe
            ? 'Regenerated draft flagged for escalated human review'
            : 'Draft regenerated; pending human approval',
          automationVersion: { increment: 1 },
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Review state changed concurrently during regeneration. Please refresh.',
        );
      }

      await this.usageService.settleOrChargeReservation(
        {
          reservationId,
          organizationId: review.organizationId!,
          metricType: UsageMetricType.AI_RESPONSES_GENERATED,
          amount: 1,
          reviewId: review.id,
        },
        tx,
      );

      await tx.reviewAudit.create({
        data: {
          reviewId: review.id,
          actorUserId: actor.kind === 'USER' ? actor.userId : null,
          actorPlatformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          action: ReviewAuditAction.AI_DRAFT_CREATED,
          fromStatus: review.status,
          toStatus: nextStatus,
          details: {
            regenerated: true,
            previousDraft,
            draftVersion: nextDraftVersion,
            riskLevel: aiOutput.riskLevel,
            sentiment: aiOutput.sentiment,
            approvalInvalidated: review.status === ReviewStatus.APPROVED,
          },
        },
      });

      await this.auditService.record(
        {
          actorType: this.toAuditActorType(actor),
          userId: actor.kind === 'USER' ? actor.userId : undefined,
          platformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
          organizationId: review.organizationId ?? undefined,
          action: 'REVIEW_DRAFT_REGENERATED',
          resourceType: 'Review',
          resourceId: review.id,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            locationId: review.locationId,
            draftVersion: nextDraftVersion,
            hadPreviousApproval: review.status === ReviewStatus.APPROVED,
          },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);

    return this.getReviewDetail(actor, review.id);
  }

  async listAssignableReviewers(actor: AutomationActor, reviewId: string) {
    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'VIEW');
    if (!review.organizationId) {
      return [];
    }

    const [admins, memberships] = await Promise.all([
      this.prisma.platformAdmin.findMany({
        where: {
          status: PlatformAdminStatus.ACTIVE,
          OR: [
            { role: PlatformRole.SUPER_ADMIN },
            {
              businessAssignments: {
                some: { organizationId: review.organizationId },
              },
            },
          ],
        },
        select: { id: true, name: true, email: true, role: true },
      }),
      this.prisma.organizationMembership.findMany({
        where: {
          organizationId: review.organizationId,
          status: MembershipStatus.ACTIVE,
          user: { status: UserStatus.ACTIVE },
        },
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);

    const result: Array<{
      kind: 'PLATFORM_ADMIN' | 'USER';
      id: string;
      name: string;
      email: string;
      role: string;
    }> = [];

    for (const admin of admins) {
      const adminScope = await this.permissionsService.resolvePlatformAccessScope(
        admin.id,
        admin.role,
      );
      const hasApprove =
        admin.role === PlatformRole.SUPER_ADMIN ||
        adminScope.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_APPROVE);
      const hasView =
        admin.role === PlatformRole.SUPER_ADMIN ||
        adminScope.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_VIEW);
      if (hasApprove && hasView) {
        result.push({
          kind: 'PLATFORM_ADMIN',
          id: admin.id,
          name: admin.name,
          email: admin.email,
          role: admin.role,
        });
      }
    }

    for (const m of memberships) {
      const perms = await this.permissionsService.resolveTenantPermissions(
        m.user.id,
        review.organizationId,
        m.role,
      );
      if (
        !perms.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_VIEW) ||
        !perms.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_APPROVE)
      ) {
        continue;
      }
      const locScope = await this.accessPolicy.resolveLocationAccessScope(
        {
          organizationId: review.organizationId,
          organizationType: review.organization!.type,
          membershipId: m.id,
          role: m.role,
          locationAccessMode: m.locationAccessMode,
        },
        m.user.id,
      );
      if (
        locScope.unrestricted ||
        (locScope.allowedLocationIds ?? []).includes(review.locationId)
      ) {
        result.push({
          kind: 'USER',
          id: m.user.id,
          name: m.user.name,
          email: m.user.email,
          role: m.role,
        });
      }
    }

    return result;
  }

  async assignReviewer(
    actor: AutomationActor,
    reviewId: string,
    dto: AssignReviewerDto,
  ) {
    const review = await this.loadAndAuthorizeReview(actor, reviewId, 'APPROVE');

    if (
      dto.expectedAutomationVersion !== undefined &&
      dto.expectedAutomationVersion !== review.automationVersion
    ) {
      throw new ConflictException(
        'Review state changed concurrently. Refresh and try again.',
      );
    }

    const isUnassign = !dto.assigneeId || !dto.assigneeKind;
    let targetUserId: string | null = null;
    let targetAdminId: string | null = null;

    if (!isUnassign) {
      if (!review.organizationId || !review.organization) {
        throw new BadRequestException('Review has no organization scope');
      }
      if (dto.assigneeKind === 'PLATFORM_ADMIN') {
        const admin = await this.prisma.platformAdmin.findUnique({
          where: { id: dto.assigneeId! },
          select: { id: true, status: true, role: true },
        });
        if (!admin || admin.status !== PlatformAdminStatus.ACTIVE) {
          throw new BadRequestException('Target reviewer account is not active');
        }
        const scope = await this.permissionsService.resolvePlatformAccessScope(
          admin.id,
          admin.role,
        );
        if (
          !scope.unrestrictedBusinesses &&
          !(scope.assignedBusinessIds ?? []).includes(review.organizationId)
        ) {
          throw new ForbiddenException(
            'Target reviewer is not assigned to this business',
          );
        }
        const canApprove =
          admin.role === PlatformRole.SUPER_ADMIN ||
          (scope.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_APPROVE) &&
            scope.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_VIEW));
        if (!canApprove) {
          throw new ForbiddenException(
            'Target reviewer does not hold review approval permissions',
          );
        }
        targetAdminId = admin.id;
      } else {
        const membership = await this.prisma.organizationMembership.findFirst({
          where: {
            organizationId: review.organizationId,
            userId: dto.assigneeId!,
            status: MembershipStatus.ACTIVE,
            user: { status: UserStatus.ACTIVE },
          },
          include: { user: { select: { id: true, status: true } } },
        });
        if (!membership) {
          throw new ForbiddenException(
            'Target user is not an active member of this business',
          );
        }
        const perms = await this.permissionsService.resolveTenantPermissions(
          membership.userId,
          review.organizationId,
          membership.role,
        );
        if (
          !perms.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_VIEW) ||
          !perms.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_APPROVE)
        ) {
          throw new ForbiddenException(
            'Target user does not hold review viewing and approval permissions',
          );
        }
        const locScope = await this.accessPolicy.resolveLocationAccessScope(
          {
            organizationId: review.organizationId,
            organizationType: review.organization.type,
            membershipId: membership.id,
            role: membership.role,
            locationAccessMode: membership.locationAccessMode,
          },
          membership.userId,
        );
        if (
          !locScope.unrestricted &&
          !(locScope.allowedLocationIds ?? []).includes(review.locationId)
        ) {
          throw new ForbiddenException(
            'Target user does not have access to this location',
          );
        }
        targetUserId = membership.userId;
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.review.updateMany({
        where: {
          id: review.id,
          ...(dto.expectedAutomationVersion !== undefined
            ? { automationVersion: dto.expectedAutomationVersion }
            : {}),
        },
        data: {
          assignedReviewerUserId: targetUserId,
          assignedReviewerAdminId: targetAdminId,
          automationVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Review state changed concurrently. Refresh and try again.',
        );
      }

      await tx.reviewAudit.create({
        data: {
          reviewId: review.id,
          actorUserId: actor.kind === 'USER' ? actor.userId : null,
          actorPlatformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          action: ReviewAuditAction.POLICY_UPDATED,
          fromStatus: review.status,
          toStatus: review.status,
          details: {
            assignmentAction: isUnassign ? 'UNASSIGNED' : 'ASSIGNED',
            assigneeKind: dto.assigneeKind ?? null,
            assigneeId: dto.assigneeId ?? null,
          },
        },
      });

      await this.auditService.record(
        {
          actorType: this.toAuditActorType(actor),
          userId: actor.kind === 'USER' ? actor.userId : undefined,
          platformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
          organizationId: review.organizationId ?? undefined,
          action: isUnassign
            ? 'REVIEW_REVIEWER_UNASSIGNED'
            : 'REVIEW_REVIEWER_ASSIGNED',
          resourceType: 'Review',
          resourceId: review.id,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            assigneeKind: dto.assigneeKind ?? null,
            assigneeId: dto.assigneeId ?? null,
          },
        },
        tx,
      );
    });

    return this.getReviewDetail(actor, review.id);
  }

  async bulkApprove(actor: AutomationActor, dto: BulkApproveDto) {
    if (!dto.confirmed) {
      throw new BadRequestException(
        'Explicit confirmation is required before bulk approving replies',
      );
    }

    const results: Array<{
      reviewId: string;
      success: boolean;
      status?: ReviewStatus;
      error?: string;
    }> = [];

    for (const item of dto.items) {
      try {
        const review = await this.loadAndAuthorizeReview(
          actor,
          item.reviewId,
          'APPROVE',
        );

        if (
          review.status === ReviewStatus.ESCALATED ||
          review.latestRiskLevel !== 'LOW'
        ) {
          throw new ForbiddenException(
            'High-risk, medium-risk, or escalated reviews require individual human approval',
          );
        }

        const detail = await this.getReviewDetail(actor, review.id);
        if (isAnalysisUnsafeOrUncertain(detail.aiAnalysis)) {
          throw new ForbiddenException('Missing, uncertain or safety-flagged analysis requires individual human approval');
        }
        if (review.status !== ReviewStatus.PENDING_APPROVAL) {
          throw new ConflictException(
            `Review status ${review.status} is not eligible for bulk approval`,
          );
        }

        await this.approveReview(actor, item.reviewId, {
          expectedDraftVersion: item.expectedDraftVersion,
          expectedReviewRevision: item.expectedReviewRevision,
          expectedAutomationVersion: item.expectedAutomationVersion,
          approvalNotes: dto.approvalNotes,
        });
        results.push({
          reviewId: item.reviewId,
          success: true,
          status: ReviewStatus.APPROVED,
        });
      } catch (err) {
        results.push({
          reviewId: item.reviewId,
          success: false,
          error: err instanceof Error ? err.message : 'Bulk approval failed',
        });
      }
    }

    const approvedCount = results.filter((r) => r.success).length;
    const failedCount = results.length - approvedCount;

    await this.auditService.record({
      actorType: this.toAuditActorType(actor),
      userId: actor.kind === 'USER' ? actor.userId : undefined,
      platformAdminId:
        actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
      organizationId:
        actor.kind === 'USER' ? actor.organizationId : undefined,
      action: 'REVIEW_BULK_APPROVED',
      resourceType: 'ReviewBatch',
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        requestedCount: dto.items.length,
        approvedCount,
        failedCount,
      },
    });

    return {
      approvedCount,
      failedCount,
      results,
    };
  }

  private assertOptimisticVersions(
    review: { reviewRevision: number; automationVersion: number; draftVersion: number },
    dto: {
      expectedReviewRevision: number;
      expectedAutomationVersion: number;
      expectedDraftVersion: number;
    },
  ): void {
    if (review.reviewRevision !== dto.expectedReviewRevision) {
      throw new ConflictException(
        'Review content was updated since you loaded it. Refresh and try again.',
      );
    }
    if (review.automationVersion !== dto.expectedAutomationVersion) {
      throw new ConflictException(
        'Review approval state was modified concurrently. Refresh and try again.',
      );
    }
    if (
      review.draftVersion !== dto.expectedDraftVersion
    ) {
      throw new ConflictException(
        'Draft version changed concurrently. Refresh and try again.',
      );
    }
  }

  private async loadAndAuthorizeReview(
    actor: AutomationActor,
    reviewId: string,
    mode: 'VIEW' | 'DRAFT' | 'APPROVE',
  ) {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: {
        organization: { select: { id: true, name: true, type: true } },
        location: {
          select: {
            id: true,
            name: true,
            primaryCategory: true,
            phoneNumber: true,
            websiteUri: true,
          },
        },
        assignedReviewerUser: { select: USER_SUMMARY_SELECT },
        assignedReviewerAdmin: { select: ADMIN_SUMMARY_SELECT },
        approvedByUser: { select: USER_SUMMARY_SELECT },
        approvedByAdmin: { select: ADMIN_SUMMARY_SELECT },
        rejectedByUser: { select: USER_SUMMARY_SELECT },
        rejectedByAdmin: { select: ADMIN_SUMMARY_SELECT },
      },
    });

    if (!review || !review.organizationId) {
      throw new NotFoundException('Review not found');
    }
    if (mode !== 'VIEW' && review.remoteDeletedAt) {
      throw new ConflictException(
        'This review was deleted on Google and cannot be updated',
      );
    }

    if (actor.kind === 'USER') {
      if (review.organizationId !== actor.organizationId) {
        throw new ForbiddenException(
          'Cross-organization review access is denied',
        );
      }
      await this.accessPolicy.assertLocationPermission(
        actor.orgContext,
        actor.userId,
        review.locationId,
        mode === 'VIEW' ? 'canView' : 'canDraftReply',
      );
      if (mode === 'APPROVE') {
        const perms = await this.permissionsService.resolveTenantPermissions(
          actor.userId,
          actor.organizationId,
          actor.orgContext.role,
        );
        if (!perms.effectivePermissions.includes(PERMISSION_KEYS.REVIEWS_APPROVE)) {
          throw new ForbiddenException(
            'You do not hold reviews.approve permission',
          );
        }
      }
    } else {
      const scope = await this.permissionsService.resolvePlatformAccessScope(
        actor.adminId,
        actor.role,
      );
      if (
        !scope.unrestrictedBusinesses &&
        !(scope.assignedBusinessIds ?? []).includes(review.organizationId)
      ) {
        throw new ForbiddenException(
          'You do not have access to this business review',
        );
      }
      const required = mode === 'APPROVE' ? PERMISSION_KEYS.REVIEWS_APPROVE : null;
      if (required && !scope.effectivePermissions.includes(required)) {
        throw new ForbiddenException(`Missing ${required} permission`);
      }
    }

    return review;
  }

  private async buildScopedWhere(
    actor: AutomationActor,
    filters: { organizationId?: string; locationId?: string },
  ): Promise<Prisma.ReviewWhereInput> {
    if (actor.kind === 'USER') {
      if (
        filters.organizationId &&
        filters.organizationId !== actor.organizationId
      ) {
        throw new ForbiddenException(
          'Cross-organization approval queue access is denied',
        );
      }

      const locScope = await this.accessPolicy.resolveLocationAccessScope(
        actor.orgContext,
        actor.userId,
      );
      if (!locScope.unrestricted) {
        const allowedLocations = locScope.allowedLocationIds ?? [];
        if (
          filters.locationId &&
          !allowedLocations.includes(filters.locationId)
        ) {
          throw new ForbiddenException(
            'You do not have access to this location',
          );
        }
        return {
          organizationId: actor.organizationId,
          locationId: filters.locationId
            ? filters.locationId
            : { in: allowedLocations },
        };
      }

      return {
        organizationId: actor.organizationId,
        ...(filters.locationId ? { locationId: filters.locationId } : {}),
      };
    }

    const scope = await this.permissionsService.resolvePlatformAccessScope(
      actor.adminId,
      actor.role,
    );
    if (!scope.unrestrictedBusinesses) {
      const allowed = scope.assignedBusinessIds ?? [];
      if (filters.organizationId && !allowed.includes(filters.organizationId)) {
        throw new ForbiddenException(
          'You do not have access to this business',
        );
      }
      return {
        organizationId: filters.organizationId
          ? filters.organizationId
          : { in: allowed },
        ...(filters.locationId ? { locationId: filters.locationId } : {}),
      };
    }

    return {
      ...(filters.organizationId
        ? { organizationId: filters.organizationId }
        : {}),
      ...(filters.locationId ? { locationId: filters.locationId } : {}),
    };
  }

  private toAuditActorType(actor: AutomationActor): AuditActorType {
    return actor.kind === 'PLATFORM_ADMIN'
      ? AuditActorType.PLATFORM_ADMIN
      : AuditActorType.USER;
  }
}
