import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/utils/crypto.util.js';
import {
  AuditActorType,
  GoogleAuthModel,
  GoogleConnectionStatus,
  OrganizationStatus,
  OrganizationType,
  PerformanceMetricType,
  PlatformAdminStatus,
  PlatformRole,
  ReviewStatus,
  Sentiment,
} from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { RedisService } from '../src/queue/redis.service.js';
import { InMemoryPrismaService } from './helpers/in-memory-prisma.js';

process.env.NODE_ENV ??= 'test';
process.env.PORT ??= '3000';
process.env.FRONTEND_URL ??= 'http://localhost:3001';
process.env.DATABASE_URL ??=
  'postgresql://postgres:postgres@localhost:5432/b2b_test';
process.env.JWT_ACCESS_SECRET ??=
  'e2e-test-access-secret-at-least-32-characters!';
process.env.JWT_REFRESH_SECRET ??=
  'e2e-test-refresh-secret-at-least-32-characters!';
process.env.REDIS_HOST ??= '127.0.0.1';
process.env.REDIS_PORT ??= '6379';

const { AppModule } = await import('../src/app.module.js');
const { configureApp } = await import('../src/app-setup.js');

class StubRedisService {
  async onModuleInit(): Promise<void> {}
  async onModuleDestroy(): Promise<void> {}
  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    return { status: 'up', latencyMs: 1 };
  }
}

describe('Phase 1A Multi-Business Command Center & Security (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: InMemoryPrismaService;

  let superAdminToken: string;
  let managerAdminId: string;
  let managerToken: string;
  let unassignedManagerToken: string;
  let platformAdminUnassignedToken: string;
  let supportUnassignedToken: string;

  let orgAId: string;
  let orgBId: string;
  let orgEmptyId: string;
  let locA1Id: string;
  let locA2Id: string;
  let locB1Id: string;

  async function loginPlatformAdmin(
    email: string,
    password: string,
  ): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/login')
      .send({ email, password });
    expect(res.status).toBe(200);
    return (res.body as { data: { tokens: { accessToken: string } } }).data.tokens
      .accessToken;
  }

  beforeEach(async () => {
    prisma = new InMemoryPrismaService();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(new StubRedisService())
      .compile();

    app = moduleFixture.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();

    const now = new Date();
    const daysAgo = (days: number) =>
      new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const sharedPassHash = await hashPassword('AdminPass123!');

    const superId = randomUUID();
    managerAdminId = randomUUID();
    const unassignedMgrId = randomUUID();
    const unassignedAdmId = randomUUID();
    const supportId = randomUUID();

    prisma.platformAdmins.push(
      {
        id: superId,
        email: 'owner@command.local',
        name: 'Super Owner',
        passwordHash: sharedPassHash,
        role: PlatformRole.SUPER_ADMIN,
        status: PlatformAdminStatus.ACTIVE,
        mustChangePassword: false,
        passwordResetAt: null,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: managerAdminId,
        email: 'manager@command.local',
        name: 'Scoped Manager',
        passwordHash: sharedPassHash,
        role: PlatformRole.PLATFORM_MANAGER,
        status: PlatformAdminStatus.ACTIVE,
        mustChangePassword: false,
        passwordResetAt: null,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: unassignedMgrId,
        email: 'unassigned-mgr@command.local',
        name: 'Unassigned Manager',
        passwordHash: sharedPassHash,
        role: PlatformRole.PLATFORM_MANAGER,
        status: PlatformAdminStatus.ACTIVE,
        mustChangePassword: false,
        passwordResetAt: null,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: unassignedAdmId,
        email: 'unassigned-adm@command.local',
        name: 'Unassigned Admin',
        passwordHash: sharedPassHash,
        role: PlatformRole.PLATFORM_ADMIN,
        status: PlatformAdminStatus.ACTIVE,
        mustChangePassword: false,
        passwordResetAt: null,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: supportId,
        email: 'support@command.local',
        name: 'Unassigned Support',
        passwordHash: sharedPassHash,
        role: PlatformRole.SUPPORT,
        status: PlatformAdminStatus.ACTIVE,
        mustChangePassword: false,
        passwordResetAt: null,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      },
    );

    orgAId = randomUUID();
    orgBId = randomUUID();
    orgEmptyId = randomUUID();
    prisma.organizations.push(
      {
        id: orgAId,
        name: 'ABC Restaurant',
        slug: 'abc-restaurant',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
        category: 'Restaurant',
        contactName: 'Rohan',
        contactEmail: 'abc@restaurant.local',
        contactPhone: null,
        websiteUrl: null,
        city: 'Mumbai',
        country: 'IN',
        notes: null,
        createdAt: daysAgo(60),
        updatedAt: now,
      },
      {
        id: orgBId,
        name: 'XYZ Hospital',
        slug: 'xyz-hospital',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.SUSPENDED,
        category: 'Healthcare',
        contactName: 'Meera',
        contactEmail: 'xyz@hospital.local',
        contactPhone: null,
        websiteUrl: null,
        city: 'Pune',
        country: 'IN',
        notes: null,
        createdAt: daysAgo(50),
        updatedAt: now,
      },
      {
        id: orgEmptyId,
        name: 'Empty Bistro',
        slug: 'empty-bistro',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
        category: 'Cafe',
        contactName: null,
        contactEmail: null,
        contactPhone: null,
        websiteUrl: null,
        city: 'Delhi',
        country: 'IN',
        notes: null,
        createdAt: daysAgo(10),
        updatedAt: now,
      },
    );

    // Assign ONLY Org A to managerAdminId
    prisma.platformManagerBusinessAssignments.push({
      id: randomUUID(),
      platformAdminId: managerAdminId,
      organizationId: orgAId,
      assignedByAdminId: superId,
      createdAt: now,
    });

    // GoogleConnections & GoogleAccounts
    const connAId = randomUUID();
    const connBId = randomUUID();
    prisma.googleConnections.push(
      {
        id: connAId,
        organizationId: orgAId,
        googleSubjectId: 'sub-a',
        googleEmail: 'abc.gbp@gmail.com',
        authModel: GoogleAuthModel.CENTRAL_PLATFORM_MANAGED,
        status: GoogleConnectionStatus.ACTIVE,
        lastError: null,
        lastSyncedAt: daysAgo(1),
        connectedAt: daysAgo(20),
      },
      {
        id: connBId,
        organizationId: orgBId,
        googleSubjectId: 'sub-b',
        googleEmail: 'xyz.gbp@gmail.com',
        authModel: GoogleAuthModel.CENTRAL_PLATFORM_MANAGED,
        status: GoogleConnectionStatus.REAUTH_REQUIRED,
        lastError: 'OAuth refresh token revoked by Google account owner',
        lastSyncedAt: daysAgo(12),
        connectedAt: daysAgo(30),
      },
    );

    const accAId = randomUUID();
    const accBId = randomUUID();
    prisma.googleAccounts.push(
      {
        id: accAId,
        organizationId: orgAId,
        googleConnectionId: connAId,
        accountResourceName: 'accounts/101',
        accountName: 'ABC Food Group',
        googleEmail: 'abc.gbp@gmail.com',
        verificationState: 'VERIFIED',
        status: GoogleConnectionStatus.ACTIVE,
        lastSyncedAt: daysAgo(1),
        lastSyncError: null,
      },
      {
        id: accBId,
        organizationId: orgBId,
        googleConnectionId: connBId,
        accountResourceName: 'accounts/202',
        accountName: 'XYZ Medical Trust',
        googleEmail: 'xyz.gbp@gmail.com',
        verificationState: 'UNVERIFIED',
        status: GoogleConnectionStatus.REAUTH_REQUIRED,
        lastSyncedAt: daysAgo(12),
        lastSyncError: 'GBP API permission denied',
      },
    );

    locA1Id = randomUUID();
    locA2Id = randomUUID();
    locB1Id = randomUUID();
    prisma.locations.push(
      {
        id: locA1Id,
        organizationId: orgAId,
        googleAccountId: accAId,
        agencyClientId: null,
        googleLocationId: 'loc-a1',
        googleResourceName: 'locations/loc-a1',
        name: 'ABC Bandra Flagship',
        address: 'Hill Road, Bandra, Mumbai',
        primaryCategory: 'Restaurant',
        phoneNumber: '+91-22-11112222',
        websiteUri: 'https://abc.example.com',
        isActive: true,
        metadata: { hasVoiceOfMerchant: true },
        averageRating: 4.5,
        totalReviewCount: 2,
        lastProfileSyncAt: daysAgo(1),
        lastReviewSyncAt: daysAgo(1),
        lastSyncError: null,
        createdAt: daysAgo(20),
      },
      {
        id: locA2Id,
        organizationId: orgAId,
        googleAccountId: accAId,
        agencyClientId: null,
        googleLocationId: 'loc-a2',
        googleResourceName: 'locations/loc-a2',
        name: 'ABC Andheri Kitchen',
        address: 'Link Road, Andheri, Mumbai',
        primaryCategory: 'Takeout',
        phoneNumber: null,
        websiteUri: null,
        isActive: true,
        metadata: { hasPendingVerification: true },
        averageRating: 3.0,
        totalReviewCount: 1,
        lastProfileSyncAt: daysAgo(2),
        lastReviewSyncAt: daysAgo(2),
        lastSyncError: null,
        createdAt: daysAgo(18),
      },
      {
        id: locB1Id,
        organizationId: orgBId,
        googleAccountId: accBId,
        agencyClientId: null,
        googleLocationId: 'loc-b1',
        googleResourceName: 'locations/loc-b1',
        name: 'XYZ Pune Main Wing',
        address: 'FC Road, Pune',
        primaryCategory: 'Hospital',
        phoneNumber: null,
        websiteUri: null,
        isActive: true,
        metadata: {},
        averageRating: 5.0,
        totalReviewCount: 1,
        lastProfileSyncAt: daysAgo(12),
        lastReviewSyncAt: daysAgo(12),
        lastSyncError: 'GBP sync blocked by missing OAuth token',
        createdAt: daysAgo(30),
      },
    );

    // Reviews:
    // - locA1: 5-star recent (2d ago, pending), 4-star older (45d ago, replied)
    // - locA2: 3-star recent (5d ago, pending)
    // - locB1: 5-star recent (3d ago, replied)
    prisma.reviews.push(
      {
        id: randomUUID(),
        organizationId: orgAId,
        locationId: locA1Id,
        reviewerName: 'Aarav',
        starRating: 5,
        comment: 'Great biryani!',
        sentiment: Sentiment.POSITIVE,
        status: ReviewStatus.NEW,
        publishedReply: null,
        googleCreatedAt: daysAgo(2),
        createdAt: daysAgo(2),
      },
      {
        id: randomUUID(),
        organizationId: orgAId,
        locationId: locA1Id,
        reviewerName: 'Neha',
        starRating: 4,
        comment: 'Nice ambiance.',
        sentiment: Sentiment.POSITIVE,
        status: ReviewStatus.PUBLISHED,
        publishedReply: 'Thank you Neha!',
        googleCreatedAt: daysAgo(45),
        createdAt: daysAgo(45),
      },
      {
        id: randomUUID(),
        organizationId: orgAId,
        locationId: locA2Id,
        reviewerName: 'Karan',
        starRating: 3,
        comment: 'Delivery took 40 min.',
        sentiment: Sentiment.NEUTRAL,
        status: ReviewStatus.NEW,
        publishedReply: null,
        googleCreatedAt: daysAgo(5),
        createdAt: daysAgo(5),
      },
      {
        id: randomUUID(),
        organizationId: orgBId,
        locationId: locB1Id,
        reviewerName: 'Dr. Rao',
        starRating: 5,
        comment: 'Helpful emergency staff.',
        sentiment: Sentiment.POSITIVE,
        status: ReviewStatus.PUBLISHED,
        publishedReply: 'Thank you.',
        googleCreatedAt: daysAgo(3),
        createdAt: daysAgo(3),
      },
    );

    // Performance metrics:
    // - locA1 has clicks=120, calls=35, directions=80, bookings=14 inside last 7d
    // - locA2 has clicks=30 inside last 7d (no bookings!)
    // - orgB has NO LocationPerformance rows -> metricsAvailable must be false
    prisma.locationPerformances.push(
      {
        id: randomUUID(),
        organizationId: orgAId,
        locationId: locA1Id,
        metricType: PerformanceMetricType.WEBSITE_CLICKS,
        metricDate: daysAgo(2),
        value: 120,
      },
      {
        id: randomUUID(),
        organizationId: orgAId,
        locationId: locA1Id,
        metricType: PerformanceMetricType.CALL_CLICKS,
        metricDate: daysAgo(2),
        value: 35,
      },
      {
        id: randomUUID(),
        organizationId: orgAId,
        locationId: locA1Id,
        metricType: PerformanceMetricType.BUSINESS_DIRECTION_REQUESTS,
        metricDate: daysAgo(3),
        value: 80,
      },
      {
        id: randomUUID(),
        organizationId: orgAId,
        locationId: locA1Id,
        metricType: PerformanceMetricType.BUSINESS_BOOKINGS,
        metricDate: daysAgo(1),
        value: 14,
      },
      {
        id: randomUUID(),
        organizationId: orgAId,
        locationId: locA2Id,
        metricType: PerformanceMetricType.WEBSITE_CLICKS,
        metricDate: daysAgo(4),
        value: 30,
      },
    );

    prisma.auditLogs.push(
      {
        id: randomUUID(),
        actorType: AuditActorType.PLATFORM_ADMIN,
        userId: null,
        platformAdminId: superId,
        organizationId: orgAId,
        action: 'ORG_A_EVENT',
        resourceType: 'Organization',
        resourceId: orgAId,
        ipAddress: null,
        userAgent: null,
        metadata: null,
        createdAt: daysAgo(1),
      },
      {
        id: randomUUID(),
        actorType: AuditActorType.PLATFORM_ADMIN,
        userId: null,
        platformAdminId: superId,
        organizationId: orgBId,
        action: 'ORG_B_SECRET_EVENT',
        resourceType: 'Organization',
        resourceId: orgBId,
        ipAddress: null,
        userAgent: null,
        metadata: null,
        createdAt: daysAgo(1),
      },
    );

    superAdminToken = await loginPlatformAdmin(
      'owner@command.local',
      'AdminPass123!',
    );
    managerToken = await loginPlatformAdmin(
      'manager@command.local',
      'AdminPass123!',
    );
    unassignedManagerToken = await loginPlatformAdmin(
      'unassigned-mgr@command.local',
      'AdminPass123!',
    );
    platformAdminUnassignedToken = await loginPlatformAdmin(
      'unassigned-adm@command.local',
      'AdminPass123!',
    );
    supportUnassignedToken = await loginPlatformAdmin(
      'support@command.local',
      'AdminPass123!',
    );
  });

  afterEach(async () => {
    await app.close();
  });

  it('enforces deny-by-default across unassigned PLATFORM_MANAGER, PLATFORM_ADMIN, and SUPPORT without cross-tenant leakage', async () => {
    for (const token of [
      unassignedManagerToken,
      platformAdminUnassignedToken,
      supportUnassignedToken,
    ]) {
      const overview = await request(app.getHttpServer())
        .get('/api/v1/platform/overview')
        .set('Authorization', `Bearer ${token}`);
      expect(overview.status).toBe(200);
      const d = (overview.body as { data: any }).data;
      expect(d.businesses.total).toBe(0);
      expect(d.locations.total).toBe(0);
      expect(d.reviews.total).toBe(0);
      expect(d.recentActivity).toHaveLength(0);
      expect(d.performance.metricsAvailable).toBe(false);
      expect(d.performance.websiteClicks).toBeNull();
      expect(d.performance.bookings).toBeNull();

      const orgs = await request(app.getHttpServer())
        .get('/api/v1/platform/organizations')
        .set('Authorization', `Bearer ${token}`);
      expect(orgs.status).toBe(200);
      expect((orgs.body as { data: unknown[] }).data).toHaveLength(0);

      const locs = await request(app.getHttpServer())
        .get('/api/v1/platform/locations')
        .set('Authorization', `Bearer ${token}`);
      expect(locs.status).toBe(200);
      expect((locs.body as { data: unknown[] }).data).toHaveLength(0);

      const logs = await request(app.getHttpServer())
        .get('/api/v1/platform/audit-logs')
        .set('Authorization', `Bearer ${token}`);
      expect(logs.status).toBe(200);
      expect((logs.body as { data: unknown[] }).data).toHaveLength(0);

      const deniedOrgFilter = await request(app.getHttpServer())
        .get(`/api/v1/platform/overview?organizationId=${orgAId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(deniedOrgFilter.status).toBe(403);

      const deniedLocFilter = await request(app.getHttpServer())
        .get(`/api/v1/platform/overview?locationId=${locA1Id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(deniedLocFilter.status).toBe(403);

      const deniedOrgDetail = await request(app.getHttpServer())
        .get(`/api/v1/platform/organizations/${orgAId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(deniedOrgDetail.status).toBe(403);
    }
  });

  it('scopes PLATFORM_MANAGER strictly to assigned businesses and blocks revoked/unassigned access', async () => {
    const overview = await request(app.getHttpServer())
      .get('/api/v1/platform/overview?datePreset=7d')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(overview.status).toBe(200);
    const data = (overview.body as { data: any }).data;
    expect(data.businesses.total).toBe(1);
    expect(data.locations.total).toBe(2);
    // All-time reviews in Org A = 3 (5, 4, 3); 7d reviews in Org A = 2 (5, 3)
    expect(data.reviews.total).toBe(3);
    expect(data.dateFilteredReviews.total).toBe(2);
    expect(data.reviews.pendingReplies).toBe(2);
    expect(data.performance.metricsAvailable).toBe(true);
    expect(data.performance.websiteClicks).toBe(150);
    expect(data.performance.bookingsAvailable).toBe(true);
    expect(data.performance.bookings).toBe(14);
    expect(data.recentActivity.map((a: any) => a.action)).toEqual(['ORG_A_EVENT']);

    const logsRes = await request(app.getHttpServer())
      .get('/api/v1/platform/audit-logs')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(logsRes.status).toBe(200);
    const actions = (logsRes.body as { data: any[] }).data.map(
      (i: any) => i.action,
    );
    expect(actions).toContain('ORG_A_EVENT');
    expect(actions).not.toContain('ORG_B_SECRET_EVENT');

    // Cross-tenant queries must return 403
    const deniedOrgB = await request(app.getHttpServer())
      .get(`/api/v1/platform/overview?organizationId=${orgBId}`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(deniedOrgB.status).toBe(403);

    const deniedLocB = await request(app.getHttpServer())
      .get(`/api/v1/platform/overview?locationId=${locB1Id}`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(deniedLocB.status).toBe(403);

    // Revoke assignment -> manager immediately loses access
    prisma.platformManagerBusinessAssignments.splice(0, 1);

    const postRevokeDetail = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${orgAId}`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(postRevokeDetail.status).toBe(403);

    const postRevokeOverview = await request(app.getHttpServer())
      .get('/api/v1/platform/overview')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(postRevokeOverview.status).toBe(200);
    expect((postRevokeOverview.body as { data: any }).data.businesses.total).toBe(0);
  });

  it('supports SUPER_ADMIN multi-business filters, portfolio summaries, honest metrics unavailability, and date bounds validation', async () => {
    // 1. Global overview across all 3 businesses
    const globalOverview = await request(app.getHttpServer())
      .get('/api/v1/platform/overview?datePreset=30d')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(globalOverview.status).toBe(200);
    const gData = (globalOverview.body as { data: any }).data;
    expect(gData.businesses.total).toBe(3);
    expect(gData.businesses.active).toBe(2);
    expect(gData.businesses.suspended).toBe(1);
    expect(gData.locations.total).toBe(3);
    expect(gData.locations.verified).toBe(1);
    expect(gData.locations.unverified).toBe(2);
    expect(gData.googleAccounts.connectionsActive).toBe(1);
    expect(gData.googleAccounts.connectionsReauthRequired).toBe(1);
    expect(gData.performance.websiteClicks).toBe(150);
    expect(gData.performance.phoneCalls).toBe(35);
    expect(gData.performance.directionRequests).toBe(80);
    expect(gData.performance.bookings).toBe(14);

    // 2. Honest unavailability when business has NO LocationPerformance rows
    const orgBOverview = await request(app.getHttpServer())
      .get(`/api/v1/platform/overview?organizationId=${orgBId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(orgBOverview.status).toBe(200);
    const bPerf = (orgBOverview.body as { data: any }).data.performance;
    expect(bPerf.metricsAvailable).toBe(false);
    expect(bPerf.bookingsAvailable).toBe(false);
    expect(bPerf.websiteClicks).toBeNull();
    expect(bPerf.phoneCalls).toBeNull();
    expect(bPerf.directionRequests).toBeNull();
    expect(bPerf.bookings).toBeNull();

    // 3. Honest partial availability: locA2 has WEBSITE_CLICKS=30 but NO bookings
    const locA2Overview = await request(app.getHttpServer())
      .get(
        `/api/v1/platform/overview?organizationId=${orgAId}&locationId=${locA2Id}`,
      )
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(locA2Overview.status).toBe(200);
    const a2Perf = (locA2Overview.body as { data: any }).data.performance;
    expect(a2Perf.metricsAvailable).toBe(true);
    expect(a2Perf.websiteClicks).toBe(30);
    expect(a2Perf.bookingsAvailable).toBe(false);
    expect(a2Perf.bookings).toBeNull();

    // 4. Portfolio summary & REAUTH_REQUIRED / sync error surfacing on /platform/organizations
    const orgPortfolio = await request(app.getHttpServer())
      .get('/api/v1/platform/organizations?limit=10')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(orgPortfolio.status).toBe(200);
    const orgItems = (orgPortfolio.body as { data: any[] }).data;
    const xyzItem = orgItems.find((i) => i.id === orgBId);
    const emptyItem = orgItems.find((i) => i.id === orgEmptyId);
    expect(xyzItem.portfolioSummary.googleConnectionSummary.reauthRequired).toBe(1);
    expect(xyzItem.portfolioSummary.syncError).toContain('revoked');
    expect(emptyItem.portfolioSummary.locationsCount).toBe(0);
    expect(emptyItem.portfolioSummary.averageRating).toBeNull();

    // 5. Location portfolio search & pagination
    const locSearch = await request(app.getHttpServer())
      .get('/api/v1/platform/locations?search=Bandra&page=1&limit=1')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(locSearch.status).toBe(200);
    const locData = locSearch.body as { data: any[]; meta: any };
    expect(locData.meta.total).toBe(1);
    expect(locData.data[0].id).toBe(locA1Id);
    expect(locData.data[0].verificationStatus).toBe('VERIFIED');
    expect(locData.data[0].pendingReplies).toBe(1);

    // 6. Business detail overview location filter + cross-business location rejection
    const bizLocOverview = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${orgAId}?locationId=${locA1Id}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(bizLocOverview.status).toBe(200);
    expect((bizLocOverview.body as { data: any }).data.kpis.totalReviews).toBe(2);

    const mismatchedLoc = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${orgAId}?locationId=${locB1Id}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(mismatchedLoc.status).toBe(404);

    // 7. Custom date validation errors
    const invalidDateBounds = await request(app.getHttpServer())
      .get(
        '/api/v1/platform/overview?datePreset=custom&startDate=2026-12-10&endDate=2026-12-01',
      )
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(invalidDateBounds.status).toBe(400);

    const oversizedDateRange = await request(app.getHttpServer())
      .get(
        '/api/v1/platform/overview?datePreset=custom&startDate=2024-01-01&endDate=2026-12-10',
      )
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(oversizedDateRange.status).toBe(400);
  });
});
