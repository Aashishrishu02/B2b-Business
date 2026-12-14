import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { vi } from 'vitest';
import {
  AnalyticsService,
  reportPdf,
  reportRows,
} from './analytics.module.js';
import { invalidateAnalyticsCache } from './analytics-cache.util.js';
import type { RedisService } from '../queue/redis.service.js';

function createMockAnalyticsDeps(overrides?: {
  effectivePermissions?: string[];
  unrestrictedBusinesses?: boolean;
  assignedBusinessIds?: string[];
  allowedLocationIds?: string[] | null;
}) {
  const effectivePermissions = overrides?.effectivePermissions ?? [
    'analytics.view',
    'analytics.google',
    'analytics.compare',
    'analytics.ai_usage',
    'analytics.team',
    'analytics.insights',
    'analytics.export',
  ];

  const locA = {
    id: 'loc-a1',
    name: 'Main Branch',
    organizationId: 'org-a',
    googleLocationId: 'g-loc-1',
    googleResourceName: 'locations/g-loc-1',
    organization: { name: 'Acme Active', status: 'ACTIVE' },
  };
  const locB = {
    id: 'loc-b1',
    name: 'Main Branch (Copy)',
    organizationId: 'org-b',
    googleLocationId: 'g-loc-1',
    googleResourceName: 'locations/g-loc-1',
    organization: { name: 'Acme Suspended', status: 'SUSPENDED' },
  };

  const now = new Date();
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const oldReviewDate = new Date('2025-09-05T10:00:00.000Z');

  const redisStore = new Map<string, string>();
  const redisClient = {
    status: 'ready',
    get: vi.fn(async (k: string) => redisStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      redisStore.set(k, v);
      return 'OK';
    }),
    incr: vi.fn(async (k: string) => {
      const next = String(Number(redisStore.get(k) ?? '1') + 1);
      redisStore.set(k, next);
      return Number(next);
    }),
  };
  const redis = { getClient: () => redisClient } as unknown as RedisService;

  const db: Record<string, any> = {
    location: {
      findMany: vi.fn(async ({ where }: any) => {
        let rows = [locA, locB];
        if (where?.organizationId?.in) {
          rows = rows.filter((r) =>
            where.organizationId.in.includes(r.organizationId),
          );
        }
        if (where?.id?.in) {
          rows = rows.filter((r) => where.id.in.includes(r.id));
        }
        if (where?.id?.equals) {
          rows = rows.filter((r) => r.id === where.id.equals);
        }
        return rows;
      }),
    },
    review: {
      findMany: vi.fn(async () => [
        {
          id: 'rev-1',
          locationId: locA.id,
          googleReviewId: 'g-rev-1',
          googleCreatedAt: oldReviewDate,
          createdAt: now,
          publishedReply: 'Thanks!',
          publishedAt: new Date(oldReviewDate.getTime() + 7200_000),
          starRating: 5,
          status: 'PUBLISHED',
          sentiment: 'POSITIVE',
          aiDraft: 'Draft',
          approvalSource: 'HUMAN',
          approvedAt: oldReviewDate,
          comment: 'Great service',
          rejectedAt: null,
        },
        {
          id: 'rev-2',
          locationId: locB.id,
          googleReviewId: 'g-rev-1',
          googleCreatedAt: oldReviewDate,
          createdAt: now,
          publishedReply: 'Thanks!',
          publishedAt: new Date(oldReviewDate.getTime() + 7200_000),
          starRating: 5,
          status: 'PUBLISHED',
          sentiment: 'POSITIVE',
          aiDraft: null,
          approvalSource: null,
          approvedAt: null,
          comment: 'Great service',
          rejectedAt: null,
        },
      ]),
    },
    businessPost: {
      findMany: vi.fn(async () => [
        {
          id: 'post-live-a',
          locationId: locA.id,
          googlePostName: 'accounts/1/locations/g-loc-1/localPosts/p1',
          topicType: 'STANDARD',
          state: 'LIVE',
          demoPublished: false,
          createdAt: now,
          googleCreatedAt: todayUtc,
          studioData: null,
        },
        {
          id: 'post-live-b',
          locationId: locB.id,
          googlePostName: 'accounts/1/locations/g-loc-1/localPosts/p1',
          topicType: 'STANDARD',
          state: 'LIVE',
          demoPublished: false,
          createdAt: now,
          googleCreatedAt: todayUtc,
          studioData: null,
        },
        {
          id: 'post-pub-a',
          locationId: locA.id,
          googlePostName: 'local-pub-1',
          topicType: 'OFFER',
          state: 'PUBLISHED',
          demoPublished: false,
          createdAt: now,
          googleCreatedAt: null,
          studioData: { ai: true },
        },
        {
          id: 'post-demo-a',
          locationId: locA.id,
          googlePostName: 'local-demo-1',
          topicType: 'EVENT',
          state: 'PUBLISHED',
          demoPublished: true,
          createdAt: now,
          googleCreatedAt: null,
          studioData: null,
        },
      ]),
    },
    mediaAsset: {
      findMany: vi.fn(async () => [
        {
          id: 'asset-1',
          locationId: locA.id,
          mimeType: 'image/png',
          size: 1024,
          metadata: { source: 'UPLOAD', category: 'Logo' },
          createdAt: now,
        },
      ]),
    },
    businessMedia: {
      findMany: vi.fn(async () => [
        {
          id: 'bm-a',
          locationId: locA.id,
          googleMediaName: 'accounts/1/locations/g-loc-1/media/m1',
          mediaFormat: 'PHOTO',
          category: 'PROFILE',
          googleCreatedAt: todayUtc,
          createdAt: now,
        },
        {
          id: 'bm-b',
          locationId: locB.id,
          googleMediaName: 'accounts/1/locations/g-loc-1/media/m1',
          mediaFormat: 'PHOTO',
          category: 'PROFILE',
          googleCreatedAt: todayUtc,
          createdAt: now,
        },
      ]),
    },
    locationPerformance: {
      findMany: vi.fn(async () => [
        {
          locationId: locA.id,
          metricType: 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
          metricDate: todayUtc,
          value: 40,
          contentCachedAt: now,
        },
        {
          locationId: locB.id,
          metricType: 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
          metricDate: todayUtc,
          value: 40,
          contentCachedAt: now,
        },
        {
          locationId: locA.id,
          metricType: 'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
          metricDate: todayUtc,
          value: 25,
          contentCachedAt: now,
        },
        {
          locationId: locA.id,
          metricType: 'WEBSITE_CLICKS',
          metricDate: todayUtc,
          value: 7,
          contentCachedAt: now,
        },
      ]),
      findFirst: vi.fn(async () => ({ contentCachedAt: now })),
    },
    replyPublishAttempt: {
      groupBy: vi.fn(async () => [{ status: 'FAILED', _count: { _all: 2 } }]),
    },
    reviewAudit: {
      findMany: vi.fn(async () => []),
    },
    postAutoSettings: {
      findMany: vi.fn(async () => []),
    },
    usageRecord: {
      findMany: vi.fn(async () => [
        { organizationId: 'org-a', metricType: 'AI_RESPONSES_GENERATED', quantity: 5 },
      ]),
    },
    syncJob: {
      findFirst: vi.fn(async () => ({
        completedAt: now,
        jobType: 'FULL_SYNC',
        status: 'COMPLETED',
      })),
    },
  };

  const permissions = {
    assertPlatformAccess: vi.fn(async () => ({
      unrestrictedBusinesses: overrides?.unrestrictedBusinesses ?? true,
      assignedBusinessIds: overrides?.assignedBusinessIds ?? null,
      effectivePermissions,
    })),
    assertTenantPermissions: vi.fn(async () => effectivePermissions),
  };

  const policy = {
    resolveLocationAccessScope: vi.fn(async () => ({
      unrestricted: overrides?.allowedLocationIds === undefined,
      allowedLocationIds: overrides?.allowedLocationIds ?? null,
    })),
  };

  const service = new AnalyticsService(
    db as any,
    permissions as any,
    policy as any,
    {} as any,
    redis,
  );

  return { service, db, redis, redisClient };
}

describe('AnalyticsService', () => {
  it('deduplicates shared Google resources across businesses and separates LIVE, PUBLISHED, and demo posts', async () => {
    const { service } = createMockAnalyticsDeps();
    const res = await service.dashboard(
      { platformAdmin: { id: 'admin-1', role: 'SUPER_ADMIN' } } as any,
      { days: '30' },
    );

    expect(res.deduplicationInfo).toEqual({
      rawLocationsCount: 2,
      uniqueLocationsCount: 1,
      deduplicatedSharedResources: true,
    });
    expect(res.reviews.totalStored).toBe(1);
    expect(res.reviews.newReviews).toBe(0);
    expect(res.reviews.storedSummary.totalStored).toBe(1);
    expect(res.reviews.storedSummary.averageRating).toBe(5);

    expect(res.posts.total).toBe(3);
    expect(res.posts.live).toBe(1);
    expect(res.posts.published).toBe(1);
    expect(res.posts.demoPublished).toBe(1);

    expect(res.media.total).toBe(2);
    expect(res.media.uploaded).toBe(1);
    expect(res.media.googleImported).toBe(1);
    expect(res.media.sources).toEqual(
      expect.arrayContaining([
        { name: 'UPLOAD', value: 1 },
        { name: 'GOOGLE_GBP', value: 1 },
      ]),
    );

    expect(res.performance?.available).toBe(true);
    expect(res.performance?.summary.searchImpressions.value).toBe(40);
    expect(res.performance?.summary.mapsImpressions.value).toBe(25);
    expect(res.performance?.summary.totalImpressions.value).toBe(65);
    expect(res.performance?.summary.websiteClicks.value).toBe(7);
    expect(res.performance?.summary.bookings.value).toBeNull();
    expect(res.responses.failed).toBe(2);
  });

  it('supports all-time queries, caches in Redis, and invalidates on version bump', async () => {
    const { service, db, redis, redisClient } = createMockAnalyticsDeps();
    const req = { platformAdmin: { id: 'admin-1', role: 'SUPER_ADMIN' } } as any;

    const first = await service.dashboard(req, { days: 'all' });
    expect(first.period.isAllTime).toBe(true);
    expect(first.kpis.reviews.value).toBe(1);
    expect(first.kpis.averageRating.value).toBe(5);
    expect(db.review.findMany).toHaveBeenCalledTimes(1);

    const cached = await service.dashboard(req, { days: 'all' });
    expect(cached.kpis.reviews.value).toBe(1);
    expect(db.review.findMany).toHaveBeenCalledTimes(1);
    expect(redisClient.get).toHaveBeenCalled();

    await invalidateAnalyticsCache(redis);
    await service.dashboard(req, { days: 'all' });
    expect(db.review.findMany).toHaveBeenCalledTimes(2);
  });

  it('enforces permission gating, rejects unauthorized location/date ranges, and generates PDF/CSV rows', async () => {
    const { service } = createMockAnalyticsDeps({
      effectivePermissions: ['analytics.view'],
    });
    const req = { platformAdmin: { id: 'mgr-1', role: 'PLATFORM_MANAGER' } } as any;

    const restricted = await service.dashboard(req, { days: '30' });
    expect(restricted.performance).toBeNull();
    expect(restricted.comparison).toBeNull();
    expect(restricted.ai).toBeNull();
    expect(restricted.team).toBeNull();

    await expect(
      service.dashboard(req, { from: '2026-12-10', to: '2026-12-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.dashboard(req, { locationId: 'non-existent-loc' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const rows = reportRows(restricted, { report: 'Combined business' });
    expect(rows.some((r) => r[0] === 'Report' && r[1] === 'Combined business')).toBe(
      true,
    );
    expect(reportPdf(rows)).toContain('%PDF-1.4');
  });
});
