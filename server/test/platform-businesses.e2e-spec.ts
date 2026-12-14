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
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PlatformAdminStatus,
  PlatformRole,
  ReviewStatus,
  Sentiment,
  UserStatus,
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

const { NotificationProjector } = await import('../src/notifications/notification-projector.js');
const { AppModule } = await import('../src/app.module.js');
const { configureApp } = await import('../src/app-setup.js');

class StubRedisService {
  getClient() {
    return null;
  }

  async onModuleInit(): Promise<void> {}
  async onModuleDestroy(): Promise<void> {}
  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    return { status: 'up', latencyMs: 1 };
  }
}

describe('Platform Business Management & Switcher Isolation (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: InMemoryPrismaService;
  let superAdminToken: string;
  let supportAdminToken: string;
  let tenantUserToken: string;

  beforeEach(async () => {
    prisma = new InMemoryPrismaService();

    Object.assign(prisma, {
      postAutoSettings: {
        findMany: async () => [],
      },
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(new StubRedisService())
      .overrideProvider(NotificationProjector)
      .useValue({
        onModuleInit: async () => {},
        onModuleDestroy: async () => {},
      })
      .compile();

    app = moduleFixture.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();

    const adminPassHash = await hashPassword('SuperAdminPass123!');
    const supportPassHash = await hashPassword('SupportAdminPass123!');
    const userPassHash = await hashPassword('TenantUserPass123!');

    prisma.platformAdmins.push(
      {
        id: randomUUID(),
        email: 'owner@platform.local',
        name: 'Platform Owner',
        passwordHash: adminPassHash,
        role: PlatformRole.SUPER_ADMIN,
        status: PlatformAdminStatus.ACTIVE,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: randomUUID(),
        email: 'support@platform.local',
        name: 'Platform Support',
        passwordHash: supportPassHash,
        role: PlatformRole.SUPPORT,
        status: PlatformAdminStatus.ACTIVE,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    );

    prisma.users.push({
      id: randomUUID(),
      email: 'tenant@business.local',
      name: 'Tenant Owner',
      passwordHash: userPassHash,
      isEmailVerified: true,
      emailVerifiedAt: new Date(),
      status: UserStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const superLogin = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/login')
      .send({ email: 'owner@platform.local', password: 'SuperAdminPass123!' })
      .expect(200);
    superAdminToken = superLogin.body.data.tokens.accessToken;

    const supportLogin = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/login')
      .send({
        email: 'support@platform.local',
        password: 'SupportAdminPass123!',
      })
      .expect(200);
    supportAdminToken = supportLogin.body.data.tokens.accessToken;

    const tenantLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'tenant@business.local', password: 'TenantUserPass123!' })
      .expect(200);
    tenantUserToken = tenantLogin.body.data.tokens.accessToken;
  });

  afterEach(async () => {
    await app.close();
  });

  it('archives only the selected business and prevents unauthorized deletion', async () => {
    const createBusiness = async (name: string) => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/platform/organizations')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ name, type: OrganizationType.BUSINESS })
        .expect(201);

      return response.body.data.id;
    };

    const targetId = await createBusiness('Archive QA Business');
    const protectedId = await createBusiness('Protected QA Business');

    await request(app.getHttpServer())
      .patch(`/api/v1/platform/organizations/${targetId}/status`)
      .set('Authorization', `Bearer ${supportAdminToken}`)
      .send({ status: OrganizationStatus.ARCHIVED })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/platform/organizations/${targetId}/status`)
      .set('Authorization', `Bearer ${tenantUserToken}`)
      .send({ status: OrganizationStatus.ARCHIVED })
      .expect(401);

    await request(app.getHttpServer())
      .patch(`/api/v1/platform/organizations/${targetId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: OrganizationStatus.ARCHIVED })
      .expect(200);

    expect(
      prisma.organizations.find(o => o.id === targetId)?.status
    ).toBe(OrganizationStatus.ARCHIVED);

    expect(
      prisma.organizations.find(o => o.id === protectedId)?.status
    ).toBe(OrganizationStatus.ACTIVE);

    const list = await request(app.getHttpServer())
      .get('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);

    const serialized = JSON.stringify(list.body.data);
    expect(serialized).not.toContain(targetId);
    expect(serialized).toContain(protectedId);
  });

  it('strictly separates platform auth and tenant auth across endpoints', async () => {
    // Tenant token cannot access platform overview or businesses
    await request(app.getHttpServer())
      .get('/api/v1/platform/overview')
      .set('Authorization', `Bearer ${tenantUserToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${tenantUserToken}`)
      .send({ name: 'Unauthorized Biz' })
      .expect(401);

    // Platform token cannot access tenant routes
    await request(app.getHttpServer())
      .get('/api/v1/organizations')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(401);

    // SUPPORT role can read overview/businesses, but cannot create/edit/suspend businesses
    await request(app.getHttpServer())
      .get('/api/v1/platform/overview')
      .set('Authorization', `Bearer ${supportAdminToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${supportAdminToken}`)
      .send({ name: 'Blocked Support Biz' })
      .expect(403);
  });

  it('supports creating, searching, filtering, editing, and suspending businesses with audit logs', async () => {
    const res1 = await request(app.getHttpServer())
      .post('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'ABC Restaurant',
        slug: 'abc-restaurant',
        type: OrganizationType.BUSINESS,
        category: 'Restaurant',
        contactName: 'Aarav',
        contactEmail: 'aarav@abcrestaurant.com',
        city: 'Bengaluru',
        country: 'India',
      })
      .expect(201);

    const abcId = res1.body.data.id;
    expect(res1.body.data.slug).toBe('abc-restaurant');
    expect(res1.body.data.category).toBe('Restaurant');
    expect(res1.body.data.tokens).toBeUndefined();

    // Duplicate explicit slug is rejected cleanly
    await request(app.getHttpServer())
      .post('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Another Restaurant',
        slug: 'abc-restaurant',
      })
      .expect(409);

    const res2 = await request(app.getHttpServer())
      .post('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'XYZ Hospital',
        type: OrganizationType.AGENCY,
        category: 'Healthcare',
        city: 'Mumbai',
      })
      .expect(201);

    // Edit ABC Restaurant metadata
    const editRes = await request(app.getHttpServer())
      .patch(`/api/v1/platform/organizations/${abcId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'ABC Restaurant & Grill',
        city: 'Delhi',
      })
      .expect(200);
    expect(editRes.body.data.name).toBe('ABC Restaurant & Grill');
    expect(editRes.body.data.city).toBe('Delhi');

    // Suspend XYZ Hospital
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/organizations/${res2.body.data.id}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: OrganizationStatus.SUSPENDED })
      .expect(200);

    // Search filter
    const searchRes = await request(app.getHttpServer())
      .get('/api/v1/platform/organizations')
      .query({ search: 'Hospital', status: OrganizationStatus.SUSPENDED })
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);

    expect(searchRes.body.data).toHaveLength(1);
    expect(searchRes.body.data[0].name).toBe('XYZ Hospital');

    // Overview reflects exact DB counts
    const overviewRes = await request(app.getHttpServer())
      .get('/api/v1/platform/overview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);

    expect(overviewRes.body.data.businesses.total).toBe(2);
    expect(overviewRes.body.data.businesses.active).toBe(1);
    expect(overviewRes.body.data.businesses.suspended).toBe(1);
    expect(overviewRes.body.data.recentActivity.length).toBeGreaterThanOrEqual(
      3,
    );
  });

  it('enforces strict business isolation across all 9 Business Details tabs and never leaks tokens or password hashes', async () => {
    const bizARes = await request(app.getHttpServer())
      .post('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ name: 'ABC Restaurant', category: 'Restaurant' })
      .expect(201);
    const bizBRes = await request(app.getHttpServer())
      .post('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ name: 'XYZ Hospital', category: 'Hospital' })
      .expect(201);

    const bizAId: string = bizARes.body.data.id;
    const bizBId: string = bizBRes.body.data.id;

    // Seed isolated data for Biz A vs Biz B
    const connAId = randomUUID();
    const connBId = randomUUID();
    prisma.googleConnections.push(
      {
        id: connAId,
        organizationId: bizAId,
        googleSubjectId: 'sub-a',
        googleEmail: 'owner@abcrestaurant.com',
        authModel: GoogleAuthModel.OWNER_OAUTH,
        accessTokenEncrypted: 'SECRET_ENCRYPTED_ACCESS_A',
        refreshTokenEncrypted: 'SECRET_ENCRYPTED_REFRESH_A',
        scopes: ['business.manage'],
        status: GoogleConnectionStatus.ACTIVE,
        lastError: null,
        connectedAt: new Date(),
        lastRefreshedAt: null,
        lastSyncedAt: new Date(),
        disconnectedAt: null,
        agencyClientId: null,
      },
      {
        id: connBId,
        organizationId: bizBId,
        googleSubjectId: 'sub-b',
        googleEmail: 'admin@xyzhospital.com',
        authModel: GoogleAuthModel.OWNER_OAUTH,
        accessTokenEncrypted: 'SECRET_ENCRYPTED_ACCESS_B',
        refreshTokenEncrypted: 'SECRET_ENCRYPTED_REFRESH_B',
        scopes: ['business.manage'],
        status: GoogleConnectionStatus.ACTIVE,
        lastError: null,
        connectedAt: new Date(),
        lastRefreshedAt: null,
        lastSyncedAt: new Date(),
        disconnectedAt: null,
        agencyClientId: null,
      },
    );

    const acctAId = randomUUID();
    const acctBId = randomUUID();
    prisma.googleAccounts.push(
      {
        id: acctAId,
        organizationId: bizAId,
        googleConnectionId: connAId,
        accountResourceName: 'accounts/111',
        accountName: 'ABC GBP Account',
        status: GoogleConnectionStatus.ACTIVE,
        connectedAt: new Date(),
      },
      {
        id: acctBId,
        organizationId: bizBId,
        googleConnectionId: connBId,
        accountResourceName: 'accounts/222',
        accountName: 'XYZ GBP Account',
        status: GoogleConnectionStatus.ACTIVE,
        connectedAt: new Date(),
      },
    );

    const locAId = randomUUID();
    const locBId = randomUUID();
    prisma.locations.push(
      {
        id: locAId,
        organizationId: bizAId,
        googleAccountId: acctAId,
        googleLocationId: 'loc-a',
        googleResourceName: 'locations/a',
        name: 'ABC Indiranagar Flagship',
        primaryCategory: 'Restaurant',
        averageRating: 4.5,
        totalReviewCount: 1,
        isActive: true,
        replyMode: 'MANUAL',
        autoPilotEnabled: false,
      },
      {
        id: locBId,
        organizationId: bizBId,
        googleAccountId: acctBId,
        googleLocationId: 'loc-b',
        googleResourceName: 'locations/b',
        name: 'XYZ Cardiac Wing',
        primaryCategory: 'Hospital',
        averageRating: 5.0,
        totalReviewCount: 1,
        isActive: true,
        replyMode: 'MANUAL',
        autoPilotEnabled: false,
      },
    );

    prisma.reviews.push(
      {
        id: randomUUID(),
        organizationId: bizAId,
        locationId: locAId,
        googleReviewId: 'rev-a',
        reviewerName: 'Diner A',
        starRating: 4,
        comment: 'Great dosa!',
        sentiment: Sentiment.POSITIVE,
        status: ReviewStatus.NEW,
        publishedReply: null,
        aiDraft: null,
      },
      {
        id: randomUUID(),
        organizationId: bizBId,
        locationId: locBId,
        googleReviewId: 'rev-b',
        reviewerName: 'Patient B',
        starRating: 5,
        comment: 'Excellent doctor care',
        sentiment: Sentiment.POSITIVE,
        status: ReviewStatus.PUBLISHED,
        publishedReply: 'Thank you!',
        aiDraft: null,
      },
    );

    prisma.businessPosts.push(
      {
        id: randomUUID(),
        organizationId: bizAId,
        locationId: locAId,
        googlePostName: 'posts/a',
        summary: 'Weekend Brunch Offer',
        state: 'LIVE',
      },
      {
        id: randomUUID(),
        organizationId: bizBId,
        locationId: locBId,
        googlePostName: 'posts/b',
        summary: 'Health Checkup Camp',
        state: 'LIVE',
      },
    );

    prisma.businessMediaItems.push(
      {
        id: randomUUID(),
        organizationId: bizAId,
        locationId: locAId,
        googleMediaName: 'media/a',
        mediaFormat: 'PHOTO',
        description: 'Dining Hall',
      },
      {
        id: randomUUID(),
        organizationId: bizBId,
        locationId: locBId,
        googleMediaName: 'media/b',
        mediaFormat: 'PHOTO',
        description: 'Hospital Reception',
      },
    );

    const tenantUser = prisma.users[0]!;
    prisma.memberships.push({
      id: randomUUID(),
      organizationId: bizAId,
      userId: tenantUser.id,
      role: OrganizationRole.OWNER,
      status: MembershipStatus.ACTIVE,
      invitedByUserId: null,
      invitedAt: null,
      joinedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    prisma.auditLogs.push({
      id: randomUUID(),
      actorType: AuditActorType.SYSTEM,
      userId: null,
      platformAdminId: null,
      organizationId: bizBId,
      action: 'XYZ_ONLY_EVENT',
      resourceType: 'Location',
      resourceId: locBId,
      ipAddress: null,
      userAgent: null,
      metadata: null,
      createdAt: new Date(),
    });

    // Overview tab check + no token leak
    const ovA = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizAId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(ovA.body.data.kpis.totalLocations).toBe(1);
    expect(ovA.body.data.kpis.totalReviews).toBe(1);
    expect(ovA.body.data.kpis.pendingReplies).toBe(1);
    expect(JSON.stringify(ovA.body)).not.toContain('SECRET_ENCRYPTED');
    expect(JSON.stringify(ovA.body)).not.toContain('XYZ');

    // Locations tab isolation
    const locA = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizAId}/locations`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(locA.body.data).toHaveLength(1);
    expect(locA.body.data[0].name).toBe('ABC Indiranagar Flagship');

    // Reviews tab isolation
    const revA = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizAId}/reviews`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(revA.body.data).toHaveLength(1);
    expect(revA.body.data[0].reviewerName).toBe('Diner A');

    // Posts tab isolation
    const postsA = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizAId}/posts`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(postsA.body.data).toHaveLength(1);
    expect(postsA.body.data[0].summary).toBe('Weekend Brunch Offer');

    // Media tab isolation
    const mediaA = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizAId}/media`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(mediaA.body.data).toHaveLength(1);
    expect(mediaA.body.data[0].description).toBe('Dining Hall');

    // Analytics tab isolation
    const analyticsA = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizAId}/analytics`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(analyticsA.body.data.dashboard.totalLocations).toBe(1);

    // Team tab isolation & no passwordHash exposure
    const teamA = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizAId}/members`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(teamA.body.data.memberships).toHaveLength(1);
    expect(teamA.body.data.memberships[0].user.passwordHash).toBeUndefined();

    const teamB = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizBId}/members`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(teamB.body.data.memberships).toHaveLength(0);

    // Subscription tab check
    const subA = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizAId}/subscription`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(subA.body.data.currentSubscription).toBeNull();

    // Activity tab isolation
    const actA = await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${bizAId}/audit-logs`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(
      actA.body.data.some((entry: { action: string }) => entry.action === 'XYZ_ONLY_EVENT'),
    ).toBe(false);

    // Unknown business UUID returns 404 cleanly
    await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${randomUUID()}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(404);
  });
});
