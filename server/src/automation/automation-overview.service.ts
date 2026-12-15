import { InjectQueue } from '@nestjs/bullmq';
import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import {
  ApprovalSource,
  GoogleConnectionStatus,
  PublishAttemptStatus,
  ReplyMode,
  ReviewStatus,
  Sentiment,
  SyncJobStatus,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import type { AutomationActor } from './automation-settings.service.js';
import { AutomationSettingsService } from './automation-settings.service.js';
import type {
  QueryAutomationOverviewDto,
  QueryAutomationTimelineDto,
} from './dto/automation-overview.dto.js';
import { EmergencyStopService } from './emergency-stop.service.js';
import { ReplyPublishingService } from './reply-publishing.service.js';

@Injectable()
export class AutomationOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionsService: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly settingsService: AutomationSettingsService,
    private readonly emergencyStopService: EmergencyStopService,
    private readonly publishingService: ReplyPublishingService,
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.REVIEW_PROCESSING)
    private readonly reviewQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUE_NAMES.REPLY_PUBLISHING)
    private readonly publishQueue?: Queue,
  ) {}

  private resolveDateBounds(query: QueryAutomationOverviewDto): {
    startDate: Date | null;
    endDate: Date;
    dateRange: '7d' | '30d' | '90d' | 'all';
  } {
    const endDate = query.to ? new Date(query.to) : new Date();
    if (query.from) {
      return {
        startDate: new Date(query.from),
        endDate,
        dateRange: query.dateRange ?? '30d',
      };
    }
    const range = query.dateRange ?? '30d';
    if (range === 'all') {
      return { startDate: null, endDate, dateRange: 'all' };
    }
    const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
    const startDate = new Date(endDate.getTime() - days * 86_400_000);
    return { startDate, endDate, dateRange: range };
  }

  private async resolveAuthorizedScope(
    actor: AutomationActor,
    requestedOrgId?: string,
    requestedLocationId?: string,
  ): Promise<{
    organizationIds: string[] | null;
    locationIds: string[] | null;
  }> {
    let organizationIds: string[] | null = null;
    let locationIds: string[] | null = null;

    if (actor.kind === 'PLATFORM_ADMIN') {
      const scope = await this.permissionsService.resolvePlatformAccessScope(
        actor.adminId,
        actor.role,
      );
      if (!scope.unrestrictedBusinesses) {
        const assigned = scope.assignedBusinessIds ?? [];
        if (requestedOrgId && !assigned.includes(requestedOrgId)) {
          throw new ForbiddenException('Business access denied');
        }
        organizationIds = requestedOrgId ? [requestedOrgId] : assigned;
      } else if (requestedOrgId) {
        organizationIds = [requestedOrgId];
      }

      if (requestedLocationId) {
        const loc = await this.prisma.location.findUnique({
          where: { id: requestedLocationId },
          select: { id: true, organizationId: true },
        });
        if (!loc) {
          throw new ForbiddenException('Location access denied');
        }
        if (
          organizationIds !== null &&
          !organizationIds.includes(loc.organizationId)
        ) {
          throw new ForbiddenException('Location access denied');
        }
        locationIds = [loc.id];
        organizationIds = [loc.organizationId];
      }
      return { organizationIds, locationIds };
    }

    if (requestedOrgId && requestedOrgId !== actor.organizationId) {
      throw new ForbiddenException('Cross-organization access denied');
    }
    organizationIds = [actor.organizationId];

    const locScope = await this.accessPolicy.resolveLocationAccessScope(
      actor.orgContext,
      actor.userId,
    );
    if (!locScope.unrestricted) {
      const allowed = locScope.allowedLocationIds ?? [];
      if (requestedLocationId && !allowed.includes(requestedLocationId)) {
        throw new ForbiddenException('Location access denied');
      }
      locationIds = requestedLocationId ? [requestedLocationId] : allowed;
    } else if (requestedLocationId) {
      const loc = await this.prisma.location.findFirst({
        where: {
          id: requestedLocationId,
          organizationId: actor.organizationId,
        },
        select: { id: true },
      });
      if (!loc) {
        throw new ForbiddenException('Location access denied');
      }
      locationIds = [loc.id];
    }

    return { organizationIds, locationIds };
  }

  private buildReviewWhere(
    scope: { organizationIds: string[] | null; locationIds: string[] | null },
    startDate: Date | null,
    endDate: Date,
  ) {
    return {
      remoteDeletedAt: null,
      ...(scope.organizationIds !== null
        ? { organizationId: { in: scope.organizationIds } }
        : {}),
      ...(scope.locationIds !== null
        ? { locationId: { in: scope.locationIds } }
        : {}),
      ...(startDate
        ? { createdAt: { gte: startDate, lte: endDate } }
        : { createdAt: { lte: endDate } }),
    };
  }

  async getOverview(actor: AutomationActor, query: QueryAutomationOverviewDto) {
    const scope = await this.resolveAuthorizedScope(
      actor,
      query.organizationId,
      query.locationId,
    );
    const { startDate, endDate, dateRange } = this.resolveDateBounds(query);
    const reviewWhere = this.buildReviewWhere(scope, startDate, endDate);
    const attemptWhere = {
      ...(scope.organizationIds !== null
        ? { organizationId: { in: scope.organizationIds } }
        : {}),
      ...(scope.locationIds !== null
        ? { locationId: { in: scope.locationIds } }
        : {}),
      ...(startDate
        ? { createdAt: { gte: startDate, lte: endDate } }
        : { createdAt: { lte: endDate } }),
    };
    const orgFilter =
      scope.organizationIds !== null
        ? { organizationId: { in: scope.organizationIds } }
        : {};
    const locFilter = {
      ...(scope.organizationIds !== null
        ? { organizationId: { in: scope.organizationIds } }
        : {}),
      ...(scope.locationIds !== null ? { id: { in: scope.locationIds } } : {}),
    };

    const [
      emergencyStop,
      livePublishing,
      reviewStatusGroups,
      ratingGroups,
      sentimentGroups,
      approvalSourceGroups,
      autoPilotEligibleCount,
      publishedCount,
      ratingAgg,
      attemptStatusGroups,
      locations,
      connections,
      latestSyncJobs,
      usageAgg,
    ] = await Promise.all([
      this.emergencyStopService.getStatus(),
      this.publishingService.getLivePublishingStatus(),
      this.prisma.review.groupBy({
        by: ['status'],
        where: reviewWhere,
        _count: { _all: true },
      }),
      this.prisma.review.groupBy({
        by: ['starRating'],
        where: reviewWhere,
        _count: { _all: true },
      }),
      this.prisma.review.groupBy({
        by: ['sentiment'],
        where: reviewWhere,
        _count: { _all: true },
      }),
      this.prisma.review.groupBy({
        by: ['approvalSource'],
        where: {
          ...reviewWhere,
          status: {
            in: [
              ReviewStatus.APPROVED,
              ReviewStatus.PUBLISH_QUEUED,
              ReviewStatus.PUBLISHED,
            ],
          },
        },
        _count: { _all: true },
      }),
      this.prisma.review.count({
        where: {
          ...reviewWhere,
          autoPublishEligible: true,
          status: {
            in: [
              ReviewStatus.PENDING_APPROVAL,
              ReviewStatus.APPROVED,
              ReviewStatus.PUBLISH_QUEUED,
            ],
          },
        },
      }),
      this.prisma.review.count({
        where: {
          ...reviewWhere,
          status: ReviewStatus.PUBLISHED,
          publishedReply: { not: null },
        },
      }),
      this.prisma.review.aggregate({
        where: reviewWhere,
        _avg: { starRating: true },
        _count: { _all: true },
      }),
      this.prisma.replyPublishAttempt.groupBy({
        by: ['status'],
        where: attemptWhere,
        _count: { _all: true },
      }),
      this.prisma.location.findMany({
        where: locFilter,
        take: 50,
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          organizationId: true,
          useOrganizationDefaults: true,
          replyMode: true,
          autoPilotEnabled: true,
          autoPublishConsent: true,
          automationPolicyVersion: true,
          automationPolicyUpdatedAt: true,
          lastReviewSyncAt: true,
          lastSyncError: true,
          organization: {
            select: {
              id: true,
              name: true,
              automationReplyMode: true,
              automationAutoPilotEnabled: true,
              automationAutoPublishConsent: true,
              automationPolicyVersion: true,
              automationPolicyUpdatedAt: true,
            },
          },
        },
      }),
      this.prisma.googleConnection.findMany({
        where: orgFilter,
        select: {
          id: true,
          status: true,
          lastSyncedAt: true,
          lastError: true,
        },
      }),
      this.prisma.syncJob.findMany({
        where: orgFilter,
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          errorMessage: true,
          completedAt: true,
          createdAt: true,
        },
      }),
      scope.locationIds !== null
        ? Promise.resolve(null)
        : this.prisma.usageRecord.aggregate({
            where: {
              ...orgFilter,
              metricType: UsageMetricType.AI_RESPONSES_GENERATED,
              periodStart: {
                ...(startDate ? { gte: startDate } : {}),
                lte: endDate,
              },
            },
            _sum: { quantity: true },
          }),
    ]);

    const statusMap = new Map<ReviewStatus, number>();
    for (const row of reviewStatusGroups) {
      statusMap.set(row.status, row._count._all);
    }
    const attemptMap = new Map<PublishAttemptStatus, number>();
    for (const row of attemptStatusGroups) {
      attemptMap.set(row.status, row._count._all);
    }

    const totalReviews = ratingAgg._count._all;
    const queuedPublishAttempts =
      (attemptMap.get(PublishAttemptStatus.QUEUED) ?? 0) +
      (attemptMap.get(PublishAttemptStatus.PUBLISHING) ?? 0) +
      (attemptMap.get(PublishAttemptStatus.RETRYING) ?? 0);
    const failedAndBlockedAttempts =
      (attemptMap.get(PublishAttemptStatus.FAILED) ?? 0) +
      (attemptMap.get(PublishAttemptStatus.BLOCKED) ?? 0) +
      (attemptMap.get(PublishAttemptStatus.RECONCILIATION_REQUIRED) ?? 0);

    const responseRate =
      totalReviews > 0
        ? Number(((publishedCount / totalReviews) * 100).toFixed(1))
        : null;

    const ratingDistribution = [5, 4, 3, 2, 1].map((stars) => ({
      stars,
      count: ratingGroups.find((g) => g.starRating === stars)?._count._all ?? 0,
    }));

    const sentimentBreakdown = {
      POSITIVE:
        sentimentGroups.find((g) => g.sentiment === Sentiment.POSITIVE)?._count
          ._all ?? 0,
      NEUTRAL:
        sentimentGroups.find((g) => g.sentiment === Sentiment.NEUTRAL)?._count
          ._all ?? 0,
      NEGATIVE:
        sentimentGroups.find((g) => g.sentiment === Sentiment.NEGATIVE)?._count
          ._all ?? 0,
      UNKNOWN:
        sentimentGroups.find((g) => g.sentiment === Sentiment.UNKNOWN)?._count
          ._all ?? 0,
    };

    const humanApprovedCount =
      approvalSourceGroups.find(
        (g) => g.approvalSource === ApprovalSource.HUMAN,
      )?._count._all ?? 0;
    const autoApprovedCount =
      approvalSourceGroups.find(
        (g) => g.approvalSource === ApprovalSource.AUTOMATION,
      )?._count._all ?? 0;

    // Daily trend buckets from actual stored rows in range
    const [trendReviews, trendAttempts] = await Promise.all([
      this.prisma.review.findMany({
        where: reviewWhere,
        select: { createdAt: true, status: true, publishedAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.replyPublishAttempt.findMany({
        where: attemptWhere,
        select: { createdAt: true, status: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const trendMap = new Map<
      string,
      {
        date: string;
        reviews: number;
        pendingApproval: number;
        published: number;
        publishFailures: number;
      }
    >();
    const ensureBucket = (isoDay: string) => {
      let b = trendMap.get(isoDay);
      if (!b) {
        b = {
          date: isoDay,
          reviews: 0,
          pendingApproval: 0,
          published: 0,
          publishFailures: 0,
        };
        trendMap.set(isoDay, b);
      }
      return b;
    };
    for (const r of trendReviews) {
      const day = r.createdAt.toISOString().slice(0, 10);
      const b = ensureBucket(day);
      b.reviews += 1;
      if (
        r.status === ReviewStatus.PENDING_APPROVAL ||
        r.status === ReviewStatus.ESCALATED
      ) {
        b.pendingApproval += 1;
      }
      if (r.status === ReviewStatus.PUBLISHED) {
        b.published += 1;
      }
    }
    for (const a of trendAttempts) {
      if (
        a.status === PublishAttemptStatus.FAILED ||
        a.status === PublishAttemptStatus.BLOCKED ||
        a.status === PublishAttemptStatus.RECONCILIATION_REQUIRED
      ) {
        const day = a.createdAt.toISOString().slice(0, 10);
        ensureBucket(day).publishFailures += 1;
      }
    }
    const dailyTrends = Array.from(trendMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date),
    );

    const monitoring = locations.map((loc) => {
      const useOrg = loc.useOrganizationDefaults;
      const effectiveMode: ReplyMode = useOrg
        ? loc.organization.automationReplyMode
        : loc.replyMode;
      const autoPilotEnabled = useOrg
        ? loc.organization.automationAutoPilotEnabled
        : loc.autoPilotEnabled;
      const autoPublishConsent = useOrg
        ? loc.organization.automationAutoPublishConsent
        : loc.autoPublishConsent;
      const policyVersion = useOrg
        ? loc.organization.automationPolicyVersion
        : loc.automationPolicyVersion;
      const policyUpdatedAt = useOrg
        ? loc.organization.automationPolicyUpdatedAt
        : loc.automationPolicyUpdatedAt;

      return {
        locationId: loc.id,
        locationName: loc.name,
        organizationId: loc.organization.id,
        organizationName: loc.organization.name,
        useOrganizationDefaults: useOrg,
        effectiveMode,
        autoPilotEnabled,
        autoPublishConsent,
        liveAutoPublishActive:
          effectiveMode === ReplyMode.AUTO_PILOT &&
          autoPilotEnabled &&
          autoPublishConsent &&
          !emergencyStop.active &&
          livePublishing.effectiveEnabled,
        policyVersion,
        policyUpdatedAt: policyUpdatedAt?.toISOString() ?? null,
      };
    });

    const activeConns = connections.filter(
      (c) => c.status === GoogleConnectionStatus.ACTIVE,
    ).length;
    const reauthConns = connections.filter(
      (c) => c.status === GoogleConnectionStatus.REAUTH_REQUIRED,
    ).length;
    const latestSync = latestSyncJobs[0] ?? null;
    const syncErrorMsg =
      latestSync?.errorMessage ??
      connections.find((c) => Boolean(c.lastError))?.lastError ??
      null;
    const quotaExhausted = Boolean(
      syncErrorMsg &&
      /quota|limit 0|resource_exhausted|rate_limit/i.test(syncErrorMsg),
    );

    let gbpSyncState:
      | 'SYNCED'
      | 'SYNC_PENDING'
      | 'SYNC_FAILED'
      | 'QUOTA_EXHAUSTED'
      | 'REAUTH_REQUIRED'
      | 'NOT_CONNECTED'
      | 'NO_REVIEWS' = 'NOT_CONNECTED';
    if (connections.length === 0) {
      gbpSyncState = 'NOT_CONNECTED';
    } else if (reauthConns > 0 && activeConns === 0) {
      gbpSyncState = 'REAUTH_REQUIRED';
    } else if (quotaExhausted) {
      gbpSyncState = 'QUOTA_EXHAUSTED';
    } else if (latestSync?.status === SyncJobStatus.FAILED) {
      gbpSyncState = 'SYNC_FAILED';
    } else if (
      latestSync?.status === SyncJobStatus.QUEUED ||
      latestSync?.status === SyncJobStatus.RUNNING
    ) {
      gbpSyncState = 'SYNC_PENDING';
    } else if (totalReviews === 0) {
      gbpSyncState = 'NO_REVIEWS';
    } else {
      gbpSyncState = 'SYNCED';
    }

    const [reviewQueueCounts, publishQueueCounts] = await Promise.all([
      scope.organizationIds === null && scope.locationIds === null
        ? (this.reviewQueue?.getJobCounts().catch(() => null) ?? null)
        : null,
      scope.organizationIds === null && scope.locationIds === null
        ? (this.publishQueue?.getJobCounts().catch(() => null) ?? null)
        : null,
    ]);

    const geminiConfigured = Boolean(
      this.configService?.get<string>('GEMINI_API_KEY')?.trim() ||
      process.env.GEMINI_API_KEY?.trim(),
    );

    return {
      dateRange,
      startDate: startDate?.toISOString() ?? null,
      endDate: endDate.toISOString(),
      metrics: {
        totalReviews,
        newReviews: statusMap.get(ReviewStatus.NEW) ?? 0,
        aiProcessingReviews: statusMap.get(ReviewStatus.AI_PROCESSING) ?? 0,
        pendingApprovals: statusMap.get(ReviewStatus.PENDING_APPROVAL) ?? 0,
        escalatedReviews: statusMap.get(ReviewStatus.ESCALATED) ?? 0,
        approvedUnpublished: statusMap.get(ReviewStatus.APPROVED) ?? 0,
        autoPilotEligible: autoPilotEligibleCount,
        queuedPublishAttempts,
        publishedReplies: publishedCount,
        failedAndBlockedAttempts,
        aiResponsesGenerated:
          usageAgg === null ? null : (usageAgg._sum.quantity ?? 0),
        aiUsageScope:
          scope.locationIds !== null ? 'UNAVAILABLE' : 'ORGANIZATION',
        responseRate,
      },
      analytics: {
        averageRating:
          ratingAgg._avg.starRating !== null
            ? Number(ratingAgg._avg.starRating.toFixed(2))
            : null,
        ratingDistribution,
        sentimentBreakdown,
        humanApprovedCount,
        autoApprovedCount,
        dailyTrends,
      },
      monitoring,
      systemHealth: {
        googleOAuth: {
          totalConnections: connections.length,
          activeConnections: activeConns,
          reauthRequiredConnections: reauthConns,
          status:
            connections.length === 0
              ? 'NOT_CONNECTED'
              : reauthConns > 0 && activeConns === 0
                ? 'REAUTH_REQUIRED'
                : 'CONNECTED',
        },
        gbpSync: {
          state: gbpSyncState,
          lastSyncedAt:
            connections
              .map((c) => c.lastSyncedAt)
              .filter((d): d is Date => Boolean(d))
              .sort((a, b) => b.getTime() - a.getTime())[0]
              ?.toISOString() ?? null,
          lastError: syncErrorMsg ? syncErrorMsg.slice(0, 240) : null,
        },
        queues: {
          reviewProcessing: reviewQueueCounts ?? { available: false },
          replyPublishing: publishQueueCounts ?? { available: false },
        },
        gemini: { configured: geminiConfigured },
        emergencyStop,
        livePublishing,
      },
    };
  }

  async getTimeline(actor: AutomationActor, query: QueryAutomationTimelineDto) {
    const scope = await this.resolveAuthorizedScope(
      actor,
      query.organizationId,
      query.locationId,
    );
    const { startDate, endDate } = this.resolveDateBounds(query);
    const limit = query.limit ?? 25;

    const reviewAuditWhere = {
      review: {
        ...(scope.organizationIds !== null
          ? { organizationId: { in: scope.organizationIds } }
          : {}),
        ...(scope.locationIds !== null
          ? { locationId: { in: scope.locationIds } }
          : {}),
      },
      ...(startDate
        ? { createdAt: { gte: startDate, lte: endDate } }
        : { createdAt: { lte: endDate } }),
    };

    const policyHistoryWhere = {
      ...(scope.organizationIds !== null
        ? { organizationId: { in: scope.organizationIds } }
        : {}),
      ...(scope.locationIds !== null
        ? { locationId: { in: scope.locationIds } }
        : {}),
      ...(startDate
        ? { createdAt: { gte: startDate, lte: endDate } }
        : { createdAt: { lte: endDate } }),
    };

    const [reviewAudits, policyChanges] = await Promise.all([
      this.prisma.reviewAudit.findMany({
        where: reviewAuditWhere,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          actor: { select: { id: true, name: true, email: true } },
          actorPlatformAdmin: { select: { id: true, name: true, email: true } },
          review: {
            select: {
              id: true,
              reviewerName: true,
              starRating: true,
              organization: { select: { id: true, name: true } },
              location: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.automationPolicyHistory.findMany({
        where: policyHistoryWhere,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          actorUser: { select: { id: true, name: true, email: true } },
          actorAdmin: { select: { id: true, name: true, email: true } },
          organization: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
        },
      }),
    ]);

    const items = [
      ...reviewAudits.map((a) => ({
        id: `ra-${a.id}`,
        kind: 'REVIEW_AUDIT' as const,
        action: a.action,
        summary: `${a.action} · ${a.review.reviewerName || 'Reviewer'} (${a.review.starRating}★)`,
        organizationId: a.review.organization?.id ?? null,
        organizationName: a.review.organization?.name ?? null,
        locationId: a.review.location?.id ?? null,
        locationName: a.review.location?.name ?? null,
        actorName: a.actorPlatformAdmin?.name ?? a.actor?.name ?? 'Automation',
        actorEmail: a.actorPlatformAdmin?.email ?? a.actor?.email ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
      ...policyChanges.map((p) => ({
        id: `ph-${p.id}`,
        kind: 'POLICY_HISTORY' as const,
        action: p.action,
        summary: p.reason || `Policy ${p.action}`,
        organizationId: p.organization?.id ?? p.organizationId,
        organizationName: p.organization?.name ?? null,
        locationId: p.location?.id ?? p.locationId ?? null,
        locationName: p.location?.name ?? null,
        actorName: p.actorAdmin?.name ?? p.actorUser?.name ?? 'System',
        actorEmail: p.actorAdmin?.email ?? p.actorUser?.email ?? null,
        createdAt: p.createdAt.toISOString(),
      })),
    ]
      .filter((item) => {
        if (!query.actorSearch?.trim()) return true;
        const q = query.actorSearch.trim().toLowerCase();
        return (
          item.actorName.toLowerCase().includes(q) ||
          (item.actorEmail?.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);

    return { items };
  }
}
