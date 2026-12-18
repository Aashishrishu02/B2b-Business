import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  Optional,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { AgencyModule } from '../agency/agency.module.js';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AiModule } from '../ai/ai.module.js';
import { GeminiService } from '../ai/gemini.service.js';
import type { PermissionKey } from '../common/constants/permissions.constants.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import type { RequestWithContext } from '../common/types/auth.types.js';
import {
  OrganizationStatus,
  PerformanceMetricType,
} from '../generated/prisma/enums.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import {
  getAnalyticsCacheVersion,
  getAnalyticsRedisClient,
} from './analytics-cache.util.js';
import {
  AnalyticsInsightsDto,
  AnalyticsQueryDto,
} from './dto/analytics.dto.js';

type D = Record<string, any>;

const countBy = (rows: D[], key: (r: D) => string) =>
  Object.entries(
    rows.reduce((a: Record<string, number>, r) => {
      const k = key(r) || 'Unknown';
      a[k] = (a[k] || 0) + 1;
      return a;
    }, {}),
  ).map(([name, value]) => ({ name, value }));

const countBySortedDate = (rows: D[], key: (r: D) => string) =>
  countBy(rows, key).sort((a, b) => a.name.localeCompare(b.name));

const ALL_PERF_METRICS = Object.values(PerformanceMetricType);
const IMPRESSION_METRICS = new Set<string>([
  PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_MAPS,
  PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH,
  PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_MAPS,
  PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_SEARCH,
]);
const SEARCH_IMPRESSION_METRICS = new Set<string>([
  PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH,
  PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_SEARCH,
]);
const MAPS_IMPRESSION_METRICS = new Set<string>([
  PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_MAPS,
  PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_MAPS,
]);
const INTERACTION_METRICS = new Set<string>([
  PerformanceMetricType.WEBSITE_CLICKS,
  PerformanceMetricType.CALL_CLICKS,
  PerformanceMetricType.BUSINESS_DIRECTION_REQUESTS,
  PerformanceMetricType.BUSINESS_BOOKINGS,
]);

const ORG_STATUS_RANK: Record<string, number> = {
  ACTIVE: 0,
  SUSPENDED: 1,
  ARCHIVED: 2,
};

function compareNum(now: number | null, before: number | null) {
  if (now === null) {
    return { value: null, previous: before, change: null };
  }
  return {
    value: now,
    previous: before,
    change:
      before !== null && before > 0
        ? Math.round(((now - before) / before) * 100)
        : null,
  };
}

function validMediaDate(googleCreatedAt: Date | null, createdAt: Date): Date {
  if (googleCreatedAt && googleCreatedAt.getUTCFullYear() >= 2000) {
    return googleCreatedAt;
  }
  return createdAt;
}

@Injectable()
export class AnalyticsService {
  constructor(
    readonly db: PrismaService,
    readonly permissions: PermissionsService,
    readonly policy: TenantAccessPolicyService,
    readonly ai: GeminiService,
    @Optional() readonly redis?: RedisService,
  ) {}

  async scope(r: RequestWithContext, q: D, permission = 'analytics.view') {
    let orgs: string[] | undefined;
    let locs: string[] | undefined;
    let keys: string[];

    if (r.platformAdmin) {
      const a = r.platformAdmin;
      const s = await this.permissions.assertPlatformAccess(
        a.id,
        a.role,
        [permission as PermissionKey],
        q.organizationId,
      );
      orgs = s.unrestrictedBusinesses ? undefined : s.assignedBusinessIds || [];
      keys = s.effectivePermissions;
    } else {
      const c = r.organizationContext;
      const u = r.user;
      if (!c || !u || (q.organizationId && q.organizationId !== c.organizationId)) {
        throw new ForbiddenException();
      }
      orgs = [c.organizationId];
      keys = await this.permissions.assertTenantPermissions(
        u.id,
        c.organizationId,
        c.role,
        [permission as PermissionKey],
      );
      const scope = await this.policy.resolveLocationAccessScope(c, u.id);
      if (!scope.unrestricted) {
        locs = scope.allowedLocationIds || [];
      }
    }

    if (q.organizationId) {
      orgs = [q.organizationId];
    }

    const locations = await this.db.location.findMany({
      where: {
        organization: {
          status: { not: OrganizationStatus.ARCHIVED },
        },
        ...(orgs ? { organizationId: { in: orgs } } : {}),
        ...(locs ? { id: { in: locs } } : {}),
        ...(q.locationId
          ? { id: { equals: q.locationId, ...(locs ? { in: locs } : {}) } }
          : {}),
      },
      select: {
        id: true,
        name: true,
        organizationId: true,
        googleLocationId: true,
        googleResourceName: true,
        organization: { select: { name: true, status: true } },
      },
      orderBy: [{ name: 'asc' }],
    });

    if (q.locationId && !locations.length) {
      throw new ForbiddenException('Location access denied');
    }

    return { locations, keys, orgs };
  }

  private resolvePeriod(q: D) {
    const now = new Date();
    const todayEnd = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        23,
        59,
        59,
        999,
      ),
    );

    if (q.days === 'all' && !q.from && !q.to) {
      return {
        from: new Date('2000-01-01T00:00:00.000Z'),
        to: todayEnd,
        previous: null as Date | null,
        isAllTime: true,
      };
    }

    const to = q.to ? new Date(`${q.to}T23:59:59.999Z`) : todayEnd;
    let from: Date;
    if (q.from) {
      from = new Date(`${q.from}T00:00:00.000Z`);
    } else {
      const daysCount = Math.max(1, Number(q.days) || 30);
      from = new Date(
        Date.UTC(
          to.getUTCFullYear(),
          to.getUTCMonth(),
          to.getUTCDate() - (daysCount - 1),
          0,
          0,
          0,
          0,
        ),
      );
    }

    const maxSpanDays = 1826;
    if (
      !Number.isFinite(+from) ||
      !Number.isFinite(+to) ||
      from > to ||
      +to - +from > maxSpanDays * 86400000
    ) {
      throw new BadRequestException(
        'Choose a valid date range up to 5 years (1826 days)',
      );
    }

    const spanMs = +to - +from + 1;
    const previous = new Date(+from - spanMs);
    return { from, to, previous, isAllTime: false };
  }

  async dashboard(r: RequestWithContext, q: D) {
    const scope = await this.scope(r, q);
    const { from, to, previous, isAllTime } = this.resolvePeriod(q);
    const ids = scope.locations.map((l) => l.id);

    const bypassCache = q.refresh === 'true' || q.refresh === '1';
    const redisClient = getAnalyticsRedisClient(this.redis);
    let cacheKey: string | null = null;
    if (redisClient && !bypassCache) {
      const version = await getAnalyticsCacheVersion(this.redis);
      const actorId = r.platformAdmin
        ? `platform:${r.platformAdmin.id}:${r.platformAdmin.role}`
        : `user:${r.user?.id}:${r.organizationContext?.organizationId}:${r.organizationContext?.role}`;
      const digest = createHash('sha256')
        .update(
          JSON.stringify({
            version,
            actorId,
            keys: [...scope.keys].sort(),
            ids: [...ids].sort(),
            organizationId: q.organizationId || null,
            locationId: q.locationId || null,
            days: q.days || null,
            from: from.toISOString(),
            to: to.toISOString(),
          }),
        )
        .digest('hex');
      cacheKey = `analytics:v2:${version}:${digest}`;
      try {
        const cached = await redisClient.get(cacheKey);
        if (cached) {
          return JSON.parse(cached);
        }
      } catch {
        // fail open to live DB query
      }
    }

    const visibleOrgIds = [
      ...new Set(scope.locations.map((l) => l.organizationId)),
    ];

    // Canonical Google-resource mapping so shared locations across multiple orgs
    // are never double-counted in aggregated views.
    const locMeta = new Map<
      string,
      { googleKey: string; rank: number; business: string; name: string }
    >();
    const canonicalByGoogleKey = new Map<string, string>();
    const sortedLocs = [...scope.locations].sort((a, b) => {
      const ra = ORG_STATUS_RANK[a.organization?.status ?? 'ACTIVE'] ?? 9;
      const rb = ORG_STATUS_RANK[b.organization?.status ?? 'ACTIVE'] ?? 9;
      if (ra !== rb) return ra - rb;
      return a.id.localeCompare(b.id);
    });
    for (const loc of sortedLocs) {
      const googleKey =
        loc.googleLocationId || loc.googleResourceName || loc.id;
      const rank = ORG_STATUS_RANK[loc.organization?.status ?? 'ACTIVE'] ?? 9;
      locMeta.set(loc.id, {
        googleKey,
        rank,
        business: loc.organization?.name ?? '',
        name: loc.name,
      });
      if (!canonicalByGoogleKey.has(googleKey)) {
        canonicalByGoogleKey.set(googleKey, loc.id);
      }
    }
    const uniqueLocationIds = Array.from(canonicalByGoogleKey.values());
    const deduplicatedSharedResources = uniqueLocationIds.length < ids.length;
    const locRank = (locationId: string) =>
      locMeta.get(locationId)?.rank ?? 9;
    const locGoogleKey = (locationId: string) =>
      locMeta.get(locationId)?.googleKey ?? locationId;

    const where = { locationId: { in: ids } };
    const perfRangeStart = previous ?? from;

    const [
      reviews,
      posts,
      media,
      googleMedia,
      performanceRows,
      latestPerfRow,
      attemptGroups,
      audits,
      autos,
      usage,
      latestSyncJob,
    ] =
      ids.length === 0
        ? [[], [], [], [], [], null, [], [], [], [], null]
        : await Promise.all([
            this.db.review.findMany({
              where: { ...where, remoteDeletedAt: null },
              select: {
                id: true,
                locationId: true,
                googleReviewId: true,
                googleCreatedAt: true,
                createdAt: true,
                publishedReply: true,
                publishedAt: true,
                starRating: true,
                status: true,
                sentiment: true,
                aiDraft: true,
                approvalSource: true,
                approvedAt: true,
                comment: true,
                rejectedAt: true,
              },
            }),
            this.db.businessPost.findMany({
              where: {
                AND: [
                  where,
                  {
                    OR: [
                      { state: null },
                      { state: { not: 'REMOTE_DELETED' } },
                    ],
                  },
                ],
              },
              select: {
                id: true,
                locationId: true,
                googlePostName: true,
                topicType: true,
                state: true,
                demoPublished: true,
                createdAt: true,
                googleCreatedAt: true,
                studioData: true,
              },
            }),
            this.db.mediaAsset.findMany({
              where,
              select: {
                id: true,
                locationId: true,
                mimeType: true,
                size: true,
                metadata: true,
                createdAt: true,
              },
            }),
            this.db.businessMedia.findMany({
              where,
              select: {
                id: true,
                locationId: true,
                googleMediaName: true,
                mediaFormat: true,
                category: true,
                googleCreatedAt: true,
                createdAt: true,
              },
            }),
            scope.keys.includes('analytics.google')
              ? this.db.locationPerformance.findMany({
                  where: {
                    ...where,
                    metricDate: { gte: perfRangeStart, lte: to },
                  },
                  select: {
                    locationId: true,
                    metricType: true,
                    metricDate: true,
                    value: true,
                    contentCachedAt: true,
                  },
                })
              : Promise.resolve([]),
            scope.keys.includes('analytics.google')
              ? this.db.locationPerformance.findFirst({
                  where,
                  orderBy: { contentCachedAt: 'desc' },
                  select: { contentCachedAt: true },
                })
              : Promise.resolve(null),
            this.db.replyPublishAttempt.groupBy({
              by: ['status'],
              where: { ...where, createdAt: { gte: from, lte: to } },
              _count: { _all: true },
            }),
            this.db.reviewAudit.findMany({
              where: {
                review: { locationId: { in: ids } },
                createdAt: { gte: from, lte: to },
              },
              select: {
                action: true,
                actorUserId: true,
                actorPlatformAdminId: true,
                details: true,
                createdAt: true,
              },
              orderBy: { createdAt: 'desc' },
              take: 500,
            }),
            this.db.postAutoSettings.findMany({
              where,
              select: { locationId: true, data: true },
            }),
            scope.keys.includes('analytics.ai_usage') && visibleOrgIds.length
              ? this.db.usageRecord.findMany({
                  where: {
                    organizationId: { in: visibleOrgIds },
                    createdAt: { gte: from, lte: to },
                  },
                })
              : Promise.resolve([]),
            scope.keys.includes('analytics.google') && visibleOrgIds.length
              ? this.db.syncJob.findFirst({
                  where: {
                    organizationId: { in: visibleOrgIds },
                    jobType: { in: ['PERFORMANCE_SYNC', 'FULL_SYNC'] },
                    status: { in: ['COMPLETED', 'PARTIAL'] },
                    completedAt: { not: null },
                  },
                  orderBy: { completedAt: 'desc' },
                  select: { completedAt: true, jobType: true, status: true },
                })
              : Promise.resolve(null),
          ]);

    const dedupeRows = <T extends { id: string; locationId: string }>(
      rows: T[],
      keyFn: (row: T) => string | null | undefined,
    ): T[] => {
      const map = new Map<string, T>();
      const sorted = [...rows].sort(
        (a, b) => locRank(a.locationId) - locRank(b.locationId),
      );
      for (const row of sorted) {
        const resourceId = keyFn(row);
        const dedupeKey = resourceId
          ? `${locGoogleKey(row.locationId)}::${resourceId}`
          : row.id;
        if (!map.has(dedupeKey)) {
          map.set(dedupeKey, row);
        }
      }
      return Array.from(map.values());
    };

    const dedupedReviews = dedupeRows(reviews, (v) => v.googleReviewId);
    const dedupedPosts = dedupeRows(posts, (v) => v.googlePostName);
    const dedupedGoogleMedia = dedupeRows(
      googleMedia,
      (v) => v.googleMediaName,
    );

    const dedupedPerfMap = new Map<
      string,
      (typeof performanceRows)[number]
    >();
    const sortedPerf = [...performanceRows].sort(
      (a, b) => locRank(a.locationId) - locRank(b.locationId),
    );
    for (const row of sortedPerf) {
      const dayKey = row.metricDate.toISOString().slice(0, 10);
      const key = `${locGoogleKey(row.locationId)}::${row.metricType}::${dayKey}`;
      if (!dedupedPerfMap.has(key)) {
        dedupedPerfMap.set(key, row);
      }
    }
    const dedupedPerf = Array.from(dedupedPerfMap.values());

    const inRange = (v: Date, a = from, b = to) => v >= a && v <= b;
    const reviewDate = (v: D) => new Date(v.googleCreatedAt || v.createdAt);
    const postDate = (v: D) => new Date(v.googleCreatedAt || v.createdAt);
    const mean = (v: D[]) =>
      v.length
        ? Number(
            (v.reduce((n, r) => n + r.starRating, 0) / v.length).toFixed(2),
          )
        : null;

    const currentReviews = dedupedReviews.filter((v) =>
      inRange(reviewDate(v)),
    );
    const priorEnd = new Date(+from - 1);
    const priorReviews = previous
      ? dedupedReviews.filter((v) =>
          inRange(reviewDate(v), previous, priorEnd),
        )
      : [];

    const answeredCurrent = currentReviews.filter(
      (v) => v.publishedReply && v.publishedAt,
    );
    const answeredPrior = priorReviews.filter(
      (v) => v.publishedReply && v.publishedAt,
    );

    const avgHours = answeredCurrent
      .map((v) => (+v.publishedAt! - +reviewDate(v)) / 3600000)
      .filter((v) => v >= 0);

    const currentResponseRate = currentReviews.length
      ? Number(
          ((answeredCurrent.length / currentReviews.length) * 100).toFixed(1),
        )
      : null;
    const priorResponseRate = priorReviews.length
      ? Number(((answeredPrior.length / priorReviews.length) * 100).toFixed(1))
      : null;

    const ratingDistributionFor = (rows: typeof dedupedReviews) =>
      rows.length
        ? [5, 4, 3, 2, 1].map((star) => ({
            name: String(star),
            value: rows.filter((v) => v.starRating === star).length,
          }))
        : [];

    const reviewTrends = countBySortedDate(currentReviews, (v) =>
      reviewDate(v).toISOString().slice(0, 10),
    );
    const reviewMonthlyTrends = countBySortedDate(currentReviews, (v) =>
      reviewDate(v).toISOString().slice(0, 7),
    );

    const topicRows = audits.flatMap((a) => {
      const d = (a.details || {}) as D;
      return Array.isArray(d.topics)
        ? d.topics.map((name: string) => ({ name }))
        : [];
    });

    const allStoredAnswered = dedupedReviews.filter(
      (v) => v.publishedReply && v.publishedAt,
    );
    const storedDates = dedupedReviews
      .map((v) => reviewDate(v).getTime())
      .filter((t) => Number.isFinite(t));

    const storedSummary = {
      totalStored: dedupedReviews.length,
      rawTotalStored: reviews.length,
      averageRating: mean(dedupedReviews),
      responseRate: dedupedReviews.length
        ? Number(
            ((allStoredAnswered.length / dedupedReviews.length) * 100).toFixed(
              1,
            ),
          )
        : null,
      publishedReplies: allStoredAnswered.length,
      unanswered: dedupedReviews.length - allStoredAnswered.length,
      pendingApprovals: dedupedReviews.filter(
        (v) => v.status === 'PENDING_APPROVAL',
      ).length,
      positiveCount: dedupedReviews.filter((v) => v.sentiment === 'POSITIVE')
        .length,
      neutralCount: dedupedReviews.filter((v) => v.sentiment === 'NEUTRAL')
        .length,
      negativeCount: dedupedReviews.filter((v) => v.sentiment === 'NEGATIVE')
        .length,
      ratingDistribution: ratingDistributionFor(dedupedReviews),
      sentiment: countBy(dedupedReviews, (v) => v.sentiment),
      oldestReviewAt: storedDates.length
        ? new Date(Math.min(...storedDates)).toISOString()
        : null,
      newestReviewAt: storedDates.length
        ? new Date(Math.max(...storedDates)).toISOString()
        : null,
    };

    const cp = dedupedPosts.filter((v) => inRange(postDate(v)));
    const cm = media.filter((v) => inRange(v.createdAt));
    const cg = dedupedGoogleMedia.filter((v) =>
      inRange(validMediaDate(v.googleCreatedAt, v.createdAt)),
    );

    const failedAttempts =
      attemptGroups.find((g) => g.status === 'FAILED')?._count._all ?? 0;

    // Performance aggregation (deduplicated across shared Google resources)
    let performancePayload: D | null = null;
    if (scope.keys.includes('analytics.google')) {
      const currentPerfRows = dedupedPerf.filter((v) =>
        inRange(v.metricDate),
      );
      const priorPerfRows = previous
        ? dedupedPerf.filter((v) => inRange(v.metricDate, previous, priorEnd))
        : [];

      const metricAcc: Record<
        string,
        { value: number; previous: number; hasCurrent: boolean; hasPrior: boolean }
      > = {};
      for (const row of currentPerfRows) {
        const entry = metricAcc[row.metricType] || {
          value: 0,
          previous: 0,
          hasCurrent: false,
          hasPrior: false,
        };
        entry.value += row.value;
        entry.hasCurrent = true;
        metricAcc[row.metricType] = entry;
      }
      for (const row of priorPerfRows) {
        const entry = metricAcc[row.metricType] || {
          value: 0,
          previous: 0,
          hasCurrent: false,
          hasPrior: false,
        };
        entry.previous += row.value;
        entry.hasPrior = true;
        metricAcc[row.metricType] = entry;
      }

      const metrics = Object.entries(metricAcc).map(([name, m]) => ({
        name,
        value: m.value,
        previous: previous ? (m.hasPrior ? m.previous : 0) : null,
        change:
          previous && m.previous > 0
            ? Math.round(((m.value - m.previous) / m.previous) * 100)
            : null,
      }));

      const sumCategory = (predicate: (metricType: string) => boolean) => {
        let cur = 0;
        let prev = 0;
        let hasCur = false;
        let hasPrev = false;
        for (const [name, entry] of Object.entries(metricAcc)) {
          if (!predicate(name)) continue;
          if (entry.hasCurrent) {
            cur += entry.value;
            hasCur = true;
          }
          if (entry.hasPrior) {
            prev += entry.previous;
            hasPrev = true;
          }
        }
        return compareNum(
          hasCur ? cur : null,
          previous && hasPrev ? prev : null,
        );
      };

      const dailyMap = new Map<
        string,
        {
          date: string;
          totalImpressions: number;
          searchImpressions: number;
          mapsImpressions: number;
          desktopSearch: number;
          mobileSearch: number;
          desktopMaps: number;
          mobileMaps: number;
          websiteClicks: number;
          callClicks: number;
          directionRequests: number;
          bookings: number | null;
        }
      >();
      const perfTrendAgg = new Map<string, number>();

      for (const row of currentPerfRows) {
        const date = row.metricDate.toISOString().slice(0, 10);
        const aggKey = `${date}::${row.metricType}`;
        perfTrendAgg.set(aggKey, (perfTrendAgg.get(aggKey) ?? 0) + row.value);

        let bucket = dailyMap.get(date);
        if (!bucket) {
          bucket = {
            date,
            totalImpressions: 0,
            searchImpressions: 0,
            mapsImpressions: 0,
            desktopSearch: 0,
            mobileSearch: 0,
            desktopMaps: 0,
            mobileMaps: 0,
            websiteClicks: 0,
            callClicks: 0,
            directionRequests: 0,
            bookings: null,
          };
          dailyMap.set(date, bucket);
        }

        switch (row.metricType) {
          case PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH:
            bucket.desktopSearch += row.value;
            bucket.searchImpressions += row.value;
            bucket.totalImpressions += row.value;
            break;
          case PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_SEARCH:
            bucket.mobileSearch += row.value;
            bucket.searchImpressions += row.value;
            bucket.totalImpressions += row.value;
            break;
          case PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_MAPS:
            bucket.desktopMaps += row.value;
            bucket.mapsImpressions += row.value;
            bucket.totalImpressions += row.value;
            break;
          case PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_MAPS:
            bucket.mobileMaps += row.value;
            bucket.mapsImpressions += row.value;
            bucket.totalImpressions += row.value;
            break;
          case PerformanceMetricType.WEBSITE_CLICKS:
            bucket.websiteClicks += row.value;
            break;
          case PerformanceMetricType.CALL_CLICKS:
            bucket.callClicks += row.value;
            break;
          case PerformanceMetricType.BUSINESS_DIRECTION_REQUESTS:
            bucket.directionRequests += row.value;
            break;
          case PerformanceMetricType.BUSINESS_BOOKINGS:
            bucket.bookings = (bucket.bookings ?? 0) + row.value;
            break;
          default:
            break;
        }
      }

      const dailyTrends = Array.from(dailyMap.values()).sort((a, b) =>
        a.date.localeCompare(b.date),
      );

      const monthlyMap = new Map<string, (typeof dailyTrends)[number] & { month: string }>();
      for (const day of dailyTrends) {
        const month = day.date.slice(0, 7);
        let m = monthlyMap.get(month);
        if (!m) {
          m = { ...day, date: month, month };
          monthlyMap.set(month, m);
        } else {
          m.totalImpressions += day.totalImpressions;
          m.searchImpressions += day.searchImpressions;
          m.mapsImpressions += day.mapsImpressions;
          m.desktopSearch += day.desktopSearch;
          m.mobileSearch += day.mobileSearch;
          m.desktopMaps += day.desktopMaps;
          m.mobileMaps += day.mobileMaps;
          m.websiteClicks += day.websiteClicks;
          m.callClicks += day.callClicks;
          m.directionRequests += day.directionRequests;
          if (day.bookings !== null) {
            m.bookings = (m.bookings ?? 0) + day.bookings;
          }
        }
      }
      const monthlyTrends = Array.from(monthlyMap.values()).sort((a, b) =>
        a.month.localeCompare(b.month),
      );

      const trends = Array.from(perfTrendAgg.entries())
        .map(([k, value]) => {
          const [date, metric] = k.split('::');
          return { date, metric, value };
        })
        .sort((a, b) =>
          a.date === b.date
            ? a.metric.localeCompare(b.metric)
            : a.date.localeCompare(b.date),
        );

      const cachedCandidates = [
        ...dedupedPerf.map((v) => v.contentCachedAt).filter(Boolean),
        latestPerfRow?.contentCachedAt ?? null,
      ].filter((d): d is Date => Boolean(d));
      const lastCachedAt =
        cachedCandidates.sort((a, b) => +b - +a)[0] ?? null;

      const syncCandidates = [
        lastCachedAt,
        latestSyncJob?.completedAt ?? null,
      ].filter((d): d is Date => Boolean(d));
      const lastSyncedAt = syncCandidates.sort((a, b) => +b - +a)[0] ?? null;

      const presentMetrics = new Set(Object.keys(metricAcc));
      const unsupportedMetrics = ALL_PERF_METRICS.filter(
        (m) => !presentMetrics.has(m),
      );

      performancePayload = {
        available: currentPerfRows.length > 0,
        hasAnyStored: Boolean(latestPerfRow) || dedupedPerf.length > 0,
        summary: {
          totalImpressions: sumCategory((m) => IMPRESSION_METRICS.has(m)),
          searchImpressions: sumCategory((m) => SEARCH_IMPRESSION_METRICS.has(m)),
          mapsImpressions: sumCategory((m) => MAPS_IMPRESSION_METRICS.has(m)),
          desktopSearch: sumCategory(
            (m) => m === PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH,
          ),
          mobileSearch: sumCategory(
            (m) => m === PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_SEARCH,
          ),
          desktopMaps: sumCategory(
            (m) => m === PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_MAPS,
          ),
          mobileMaps: sumCategory(
            (m) => m === PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_MAPS,
          ),
          websiteClicks: sumCategory(
            (m) => m === PerformanceMetricType.WEBSITE_CLICKS,
          ),
          callClicks: sumCategory(
            (m) => m === PerformanceMetricType.CALL_CLICKS,
          ),
          directionRequests: sumCategory(
            (m) => m === PerformanceMetricType.BUSINESS_DIRECTION_REQUESTS,
          ),
          bookings: sumCategory(
            (m) => m === PerformanceMetricType.BUSINESS_BOOKINGS,
          ),
          totalInteractions: sumCategory((m) => INTERACTION_METRICS.has(m)),
        },
        metrics,
        dailyTrends,
        monthlyTrends,
        trends,
        unsupportedMetrics,
        lastCachedAt,
        lastSyncedAt,
      };
    }

    // Combined Media analytics (local uploads/AI + Google-imported BusinessMedia)
    const mediaCombinedRows = [
      ...cm.map((v) => ({
        date: v.createdAt,
        source: String((v.metadata as D)?.source || 'UPLOAD'),
        category: String((v.metadata as D)?.category || 'Other'),
        kind: v.mimeType.startsWith('video/') ? 'VIDEO' : 'IMAGE',
      })),
      ...cg.map((v) => ({
        date: validMediaDate(v.googleCreatedAt, v.createdAt),
        source: 'GOOGLE_GBP',
        category: v.category || 'Other',
        kind: v.mediaFormat === 'VIDEO' ? 'VIDEO' : 'IMAGE',
      })),
    ];

    const comparisonRows = scope.keys.includes('analytics.compare')
      ? scope.locations.map((l) => {
          const rr = reviews.filter(
            (v) => v.locationId === l.id && inRange(reviewDate(v)),
          );
          const aa = rr.filter((v) => v.publishedAt && v.publishedReply);
          const locPosts = posts.filter(
            (v) => v.locationId === l.id && inRange(postDate(v)),
          );
          const locPerf = performanceRows.filter(
            (v) => v.locationId === l.id && inRange(v.metricDate),
          );
          const locImpressionsRows = locPerf.filter((v) =>
            IMPRESSION_METRICS.has(v.metricType),
          );
          const locClicksRows = locPerf.filter(
            (v) =>
              v.metricType === PerformanceMetricType.WEBSITE_CLICKS ||
              v.metricType === PerformanceMetricType.CALL_CLICKS,
          );
          const locDirectionsRows = locPerf.filter(
            (v) =>
              v.metricType ===
              PerformanceMetricType.BUSINESS_DIRECTION_REQUESTS,
          );
          return {
            business: l.organization.name,
            businessId: l.organizationId,
            organizationStatus: l.organization.status,
            location: l.name,
            locationId: l.id,
            googleLocationId: l.googleLocationId,
            reviews: rr.length,
            averageRating: mean(rr),
            responseRate: rr.length
              ? Number(((aa.length / rr.length) * 100).toFixed(1))
              : null,
            posts: locPosts.length,
            impressions: locImpressionsRows.length
              ? locImpressionsRows.reduce((n, v) => n + v.value, 0)
              : null,
            clicks: locClicksRows.length
              ? locClicksRows.reduce((n, v) => n + v.value, 0)
              : null,
            directionRequests: locDirectionsRows.length
              ? locDirectionsRows.reduce((n, v) => n + v.value, 0)
              : null,
          };
        })
      : null;

    const result = {
      period: {
        from: from.toISOString(),
        to: to.toISOString(),
        isAllTime,
        generatedAt: new Date().toISOString(),
      },
      permissions: scope.keys,
      locations: scope.locations,
      deduplicationInfo: {
        rawLocationsCount: scope.locations.length,
        uniqueLocationsCount: uniqueLocationIds.length,
        deduplicatedSharedResources,
      },
      notes: [
        'Metrics are calculated from stored records; synthetic fixtures, if present, remain synthetic.',
        'No live Google API requested. Missing external metrics are unavailable, not zero.',
        'Review, post, and Google media metrics use Google creation date when valid; local uploads use workspace creation date.',
        ...(deduplicatedSharedResources
          ? [
              `Shared Google Business Profile resources across ${scope.locations.length} workspace locations were deduplicated to ${uniqueLocationIds.length} unique Google location(s) in aggregated views.`,
            ]
          : []),
        'AI usage has organization scope; token usage, provider costs and real/mock attribution are unavailable unless explicitly recorded.',
      ],
      kpis: {
        reviews: compareNum(
          currentReviews.length,
          previous ? priorReviews.length : null,
        ),
        averageRating: compareNum(
          mean(currentReviews),
          previous ? mean(priorReviews) : null,
        ),
        responseRate: compareNum(
          currentResponseRate,
          previous ? priorResponseRate : null,
        ),
        publishedReplies: compareNum(
          answeredCurrent.length,
          previous ? answeredPrior.length : null,
        ),
        unanswered: {
          value: currentReviews.length - answeredCurrent.length,
        },
        pendingApprovals: {
          value: currentReviews.filter((v) => v.status === 'PENDING_APPROVAL')
            .length,
        },
        averageResponseHours: {
          value: avgHours.length
            ? Number(
                (
                  avgHours.reduce((a, b) => a + b, 0) / avgHours.length
                ).toFixed(1),
              )
            : null,
        },
      },
      reviews: {
        totalStored: dedupedReviews.length,
        newReviews: currentReviews.length,
        positiveCount: currentReviews.filter((v) => v.sentiment === 'POSITIVE')
          .length,
        neutralCount: currentReviews.filter((v) => v.sentiment === 'NEUTRAL')
          .length,
        negativeCount: currentReviews.filter((v) => v.sentiment === 'NEGATIVE')
          .length,
        ratingDistribution: ratingDistributionFor(currentReviews),
        sentiment: countBy(currentReviews, (v) => v.sentiment),
        unanalyzed: currentReviews.filter((v) => v.sentiment === 'UNKNOWN')
          .length,
        topics: countBy(topicRows, (v) => v.name),
        complaints: currentReviews
          .filter((v) => v.sentiment === 'NEGATIVE')
          .map((v) => ({
            locationId: v.locationId,
            comment: v.comment,
            starRating: v.starRating,
            date: reviewDate(v).toISOString().slice(0, 10),
          })),
        escalated: currentReviews.filter((v) => v.status === 'ESCALATED')
          .length,
        trends: reviewTrends,
        monthlyTrends: reviewMonthlyTrends,
        storedSummary,
      },
      responses: {
        published: answeredCurrent.length,
        generated: currentReviews.filter((v) => v.aiDraft).length,
        approved: currentReviews.filter((v) => v.approvedAt).length,
        rejected: currentReviews.filter((v) => v.rejectedAt).length,
        pendingApprovals: currentReviews.filter(
          (v) => v.status === 'PENDING_APPROVAL',
        ).length,
        autoPilot: answeredCurrent.filter(
          (v) => v.approvalSource === 'AUTOMATION',
        ).length,
        manual: answeredCurrent.filter((v) => !v.aiDraft).length,
        failed: failedAttempts,
        publicationNote:
          'Reply records do not reliably label historical simulation; no live-publication claim inferred.',
      },
      performance: performancePayload,
      comparison: comparisonRows,
      posts: {
        total: cp.length,
        allTimeTotal: dedupedPosts.length,
        status: countBy(cp, (v) =>
          v.demoPublished ? 'DEMO_PUBLISHED' : v.state || 'Unknown',
        ),
        demoPublished: cp.filter((v) => v.demoPublished).length,
        live: cp.filter((v) => v.state === 'LIVE' && !v.demoPublished).length,
        published: cp.filter(
          (v) => v.state === 'PUBLISHED' && !v.demoPublished,
        ).length,
        draft: cp.filter((v) => v.state === 'DRAFT').length,
        scheduled: cp.filter((v) => v.state === 'SCHEDULED').length,
        pendingApproval: cp.filter((v) => v.state === 'PENDING_APPROVAL')
          .length,
        ai: cp.filter((v) => Boolean((v.studioData as D)?.ai)).length,
        manual: cp.filter((v) => !(v.studioData as D)?.ai).length,
        types: countBy(cp, (v) => v.topicType || 'Unknown'),
        trends: countBySortedDate(cp, (v) =>
          postDate(v).toISOString().slice(0, 10),
        ),
        monthlyTrends: countBySortedDate(cp, (v) =>
          postDate(v).toISOString().slice(0, 7),
        ),
        autoHistory: autos.flatMap((v) =>
          ((v.data as D)?.history || []).filter((h: D) =>
            inRange(new Date(h.at)),
          ),
        ),
        engagement: null,
      },
      media: {
        total: cm.length + cg.length,
        allTimeTotal: media.length + dedupedGoogleMedia.length,
        uploaded: cm.length,
        googleImported: cg.length,
        images: mediaCombinedRows.filter((v) => v.kind === 'IMAGE').length,
        videos: mediaCombinedRows.filter((v) => v.kind === 'VIDEO').length,
        published:
          cm.filter((v) => (v.metadata as D)?.publishStatus === 'PUBLISHED')
            .length + cg.length,
        unpublished: cm.filter(
          (v) => (v.metadata as D)?.publishStatus !== 'PUBLISHED',
        ).length,
        sources: countBy(mediaCombinedRows, (v) => v.source),
        categories: countBy(mediaCombinedRows, (v) => v.category),
        storageBytes: cm.reduce((n, v) => n + v.size, 0),
        reused: cm.filter((v) =>
          dedupedPosts.some((p) => (p.studioData as D)?.assetId === v.id),
        ).length,
        trends: countBySortedDate(mediaCombinedRows, (v) =>
          v.date.toISOString().slice(0, 10),
        ),
        monthlyTrends: countBySortedDate(mediaCombinedRows, (v) =>
          v.date.toISOString().slice(0, 7),
        ),
      },
      ai: scope.keys.includes('analytics.ai_usage')
        ? {
            usage,
            postGenerations: cp.filter((v) => Boolean((v.studioData as D)?.ai))
              .length,
            imageGenerations: cm.filter(
              (v) => (v.metadata as D)?.source === 'AI',
            ).length,
            replyGenerations: currentReviews.filter((v) => v.aiDraft).length,
            autoPilotReplies: answeredCurrent.filter(
              (v) => v.approvalSource === 'AUTOMATION',
            ).length,
            failedPublishAttempts: failedAttempts,
            history: autos.flatMap((v) => (v.data as D)?.history || []),
            limits:
              'Existing subscription usage limits apply; provider costs and tokens unavailable.',
          }
        : null,
      team: scope.keys.includes('analytics.team')
        ? {
            activity: audits.map((v) => ({
              at: v.createdAt,
              actor: v.actorUserId || v.actorPlatformAdminId || 'System',
              action: v.action,
            })),
            byActor: countBy(
              audits,
              (v) => v.actorUserId || v.actorPlatformAdminId || 'System',
            ),
          }
        : null,
    };

    if (redisClient && cacheKey) {
      const ttl = Math.max(
        10,
        Math.min(300, Number(process.env.READ_CACHE_TTL_SECONDS) || 120),
      );
      await redisClient
        .set(cacheKey, JSON.stringify(result), 'EX', ttl)
        .catch(() => undefined);
    }

    return result;
  }
}

class AnalyticsControllerBase {
  constructor(protected s: AnalyticsService) {}

  @Get()
  get(@Req() r: RequestWithContext, @Query() q: AnalyticsQueryDto) {
    return this.s.dashboard(r, q);
  }

  @Post('insights')
  async insights(@Req() r: RequestWithContext, @Body() q: AnalyticsInsightsDto) {
    await this.s.scope(r, q, 'analytics.insights');
    if (!q.organizationId) {
      throw new BadRequestException('Choose a business');
    }
    return {
      kind: 'AI_RECOMMENDATIONS',
      verifiedMetrics: false,
      result: await this.s.ai.generatePostContent({
        action:
          'Provide actionable business insights. Recommendations only, do not invent facts.',
        analytics: await this.s.dashboard(r, q),
      }),
    };
  }

  @Get('export')
  async export(
    @Req() r: RequestWithContext,
    @Query() q: AnalyticsQueryDto,
    @Res() res: Response,
  ) {
    await this.s.scope(r, q, 'analytics.export');
    const d = await this.s.dashboard(r, q);
    const rows = reportRows(d, q);
    if (q.format === 'pdf') {
      const pdf = reportPdf(rows);
      res
        .attachment('business-report.pdf')
        .type('application/pdf')
        .send(Buffer.from(pdf));
    } else {
      res
        .attachment('business-report.csv')
        .type('text/csv')
        .send(
          rows
            .map((v) =>
              v
                .map(
                  (x) =>
                    `"${String(x)
                      .replace(/^[=+@-]/, ' $&')
                      .replace(/"/g, '""')}"`,
                )
                .join(','),
            )
            .join('\n'),
        );
    }
  }
}

@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/advanced-analytics')
export class PlatformAnalyticsController extends AnalyticsControllerBase {
  constructor(s: AnalyticsService) {
    super(s);
  }
}

@UseGuards(OrganizationMemberGuard)
@Controller('advanced-analytics')
export class TenantAnalyticsController extends AnalyticsControllerBase {
  constructor(s: AnalyticsService) {
    super(s);
  }
}

@Module({
  imports: [AgencyModule, AiModule],
  controllers: [PlatformAnalyticsController, TenantAnalyticsController],
  providers: [AnalyticsService],
})
export class AdvancedAnalyticsModule {}

export function reportRows(d: D, q: D): string[][] {
  const types: Record<string, string[]> = {
    'Business performance': ['comparison', 'responses'],
    'Review and reputation': ['reviews', 'responses'],
    'Google profile performance': ['performance'],
    'Posts activity': ['posts'],
    'Google Posts': ['posts'],
    'Media activity': ['media'],
    'AI usage': ['ai'],
    'Combined business': [
      'reviews',
      'responses',
      'performance',
      'comparison',
      'posts',
      'media',
      'ai',
    ],
  };
  const name = q.report || 'Combined business';
  if (!types[name]) throw new BadRequestException('Unknown report type');
  if (q.format && !['pdf', 'csv'].includes(q.format)) {
    throw new BadRequestException('Unknown report format');
  }

  const rows: string[][] = [
    ['Report', name],
    [
      'Business',
      [...new Set(d.locations.map((l: D) => l.organization.name))].join(', ') ||
        'No authorized business records',
    ],
    [
      'Locations',
      d.locations.map((l: D) => l.name).join(', ') ||
        'No authorized locations',
    ],
    ['Period', `${d.period.from} to ${d.period.to}`],
    ['Generated', d.period.generatedAt],
    [
      'Data provenance',
      'Stored records; synthetic demo fixtures and demo publications are not verified live Google activity.',
    ],
    ...Object.entries(d.kpis).map(([k, v]) => [
      'KPI',
      k,
      String((v as D).value ?? 'Unavailable'),
    ]),
  ];

  const flatten = (path: string, v: any) => {
    if (v === null || v === undefined) {
      rows.push([path, 'Unavailable']);
      return;
    }
    if (Array.isArray(v)) {
      if (!v.length) rows.push([path, 'No records available']);
      v.forEach((x, i) => flatten(`${path} / ${i + 1}`, x));
    } else if (typeof v === 'object') {
      Object.entries(v).forEach(([k, x]) => {
        if (k === 'trends' && Array.isArray(x) && x.length > 60) {
          rows.push([
            `${path} / ${k}`,
            `${x.length} daily records (see dailyTrends/monthlyTrends summary)`,
          ]);
          return;
        }
        flatten(`${path} / ${k}`, x);
      });
    } else {
      rows.push([path, String(v)]);
    }
  };

  types[name].forEach((k) => flatten(k, d[k]));
  d.notes.forEach((n: string) => rows.push(['Data availability', n]));
  return rows;
}

export function reportPdf(rows: string[][]): string {
  const lines = rows.flatMap((r) => {
    const t = r.join(': ').replace(/[^\x20-\x7e]/g, ' ');
    return t.match(/.{1,90}/g) || [''];
  });
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += 46) {
    pages.push(lines.slice(i, i + 46));
  }
  const objects: string[] = [
    '',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const kids: number[] = [];
  pages.forEach((page, i) => {
    const id = objects.length + 1;
    kids.push(id);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`,
    );
    const content = [...page, `Page ${i + 1} of ${pages.length}`]
      .map(
        (l, j) =>
          `BT /F1 10 Tf 35 ${805 - j * 16} Td (${l.replace(/[()\\]/g, ' ')}) Tj ET`,
      )
      .join('\n');
    objects.push(
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    );
  });
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${kids.map((n) => `${n} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = Buffer.byteLength(pdf);
  return (
    pdf +
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((n) => `${String(n).padStart(10, '0')} 00000 n \n`)
      .join('') +
    `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`
  );
}
