import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { PERMISSION_KEYS } from '../src/common/constants/permissions.constants.js';
import { hashPassword } from '../src/common/utils/crypto.util.js';
import {
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PlatformAdminStatus,
  PlatformRole,
  ReviewStatus,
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

const { AppModule } = await import('../src/app.module.js');
const { configureApp } = await import('../src/app-setup.js');

class StubRedisService {
  async onModuleInit(): Promise<void> {}
  async onModuleDestroy(): Promise<void> {}
  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    return { status: 'up', latencyMs: 1 };
  }
}

describe('Phase 3 User Management, Custom Permissions & Boundaries (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: InMemoryPrismaService;
  let superAdminId: string;
  let superAdminToken: string;
  let orgAId: string;
  let orgBId: string;
  let locA1Id: string;
  let locA2Id: string;
  let revA1Id: string;
  let revA2Id: string;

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

    superAdminId = randomUUID();
    const superAdminPass = await hashPassword('SuperAdminPass123!');
    prisma.platformAdmins.push({
      id: superAdminId,
      email: 'super@platform.local',
      name: 'Platform Owner',
      passwordHash: superAdminPass,
      role: PlatformRole.SUPER_ADMIN,
      status: PlatformAdminStatus.ACTIVE,
      mustChangePassword: false,
      passwordResetAt: null,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    orgAId = randomUUID();
    orgBId = randomUUID();
    const now = new Date();
    prisma.organizations.push(
      {
        id: orgAId,
        name: 'ABC Restaurant',
        slug: 'abc-restaurant',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
        category: 'Restaurant',
        contactName: 'Owner A',
        contactEmail: 'owner@abcrestaurant.com',
        contactPhone: null,
        websiteUrl: null,
        city: 'Mumbai',
        country: 'IN',
        notes: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: orgBId,
        name: 'XYZ Hospital',
        slug: 'xyz-hospital',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
        category: 'Healthcare',
        contactName: 'Owner B',
        contactEmail: 'owner@xyzhospital.com',
        contactPhone: null,
        websiteUrl: null,
        city: 'Pune',
        country: 'IN',
        notes: null,
        createdAt: now,
        updatedAt: now,
      },
    );

    locA1Id = randomUUID();
    locA2Id = randomUUID();
    prisma.locations.push(
      {
        id: locA1Id,
        organizationId: orgAId,
        googleAccountId: 'ga-1',
        googleLocationId: 'locations/a1',
        title: 'ABC Bandra',
        city: 'Mumbai',
        isActive: true,
        isVerified: true,
      },
      {
        id: locA2Id,
        organizationId: orgAId,
        googleAccountId: 'ga-1',
        googleLocationId: 'locations/a2',
        title: 'ABC Andheri',
        city: 'Mumbai',
        isActive: true,
        isVerified: true,
      },
    );

    revA1Id = randomUUID();
    revA2Id = randomUUID();
    prisma.reviews.push(
      {
        id: revA1Id,
        organizationId: orgAId,
        locationId: locA1Id,
        googleReviewId: 'grev-a1',
        reviewerName: 'Guest 1',
        starRating: 4,
        comment: 'Great service',
        status: ReviewStatus.NEW,
        createTime: now,
        updateTime: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: revA2Id,
        organizationId: orgAId,
        locationId: locA2Id,
        googleReviewId: 'grev-a2',
        reviewerName: 'Guest 2',
        starRating: 2,
        comment: 'Slow billing',
        status: ReviewStatus.NEW,
        createTime: now,
        updateTime: now,
        createdAt: now,
        updatedAt: now,
      },
    );

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/login')
      .send({ email: 'super@platform.local', password: 'SuperAdminPass123!' })
      .expect(200);
    superAdminToken = loginRes.body.data.tokens.accessToken;
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates business users with Argon2id hashed temp passwords, forces first-login change, and blocks duplicates & secret leaks', async () => {
    const tempPass = 'TempWelcome123!';
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/platform/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Priya Staff',
        email: 'priya@abcrestaurant.com',
        temporaryPassword: tempPass,
        accountKind: 'BUSINESS_USER',
        role: OrganizationRole.BUSINESS_VIEWER,
        assignedBusinessIds: [orgAId],
      })
      .expect(201);

    const created = createRes.body.data.user;
    expect(created.email).toBe('priya@abcrestaurant.com');
    expect(created.mustChangePassword).toBe(true);
    expect(JSON.stringify(createRes.body)).not.toContain(tempPass);
    expect(JSON.stringify(createRes.body)).not.toContain('passwordHash');

    const storedUser = prisma.users.find(
      (u) => u.email === 'priya@abcrestaurant.com',
    );
    expect(storedUser).toBeDefined();
    expect(storedUser?.passwordHash).not.toBe(tempPass);
    expect(storedUser?.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(storedUser?.mustChangePassword).toBe(true);

    // Duplicate email rejected with 409
    await request(app.getHttpServer())
      .post('/api/v1/platform/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Priya Duplicate',
        email: 'priya@abcrestaurant.com',
        temporaryPassword: 'AnotherTemp123!',
        accountKind: 'BUSINESS_USER',
        role: OrganizationRole.BUSINESS_VIEWER,
        assignedBusinessIds: [orgAId],
      })
      .expect(409);

    // Cannot create SUPER_ADMIN via User Management API
    await request(app.getHttpServer())
      .post('/api/v1/platform/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Escalated Admin',
        email: 'badsuper@platform.local',
        temporaryPassword: 'TempSuper123!',
        accountKind: 'PLATFORM_MANAGER',
        role: PlatformRole.SUPER_ADMIN,
        assignedBusinessIds: [],
      })
      .expect(403);

    // Business user logs in with temporary password -> restricted session until password change
    const userLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'priya@abcrestaurant.com', password: tempPass })
      .expect(200);
    const restrictedTenantToken = userLogin.body.data.tokens.accessToken;
    expect(userLogin.body.data.user.mustChangePassword).toBe(true);

    // JWT isolation: tenant token rejected on platform routes
    await request(app.getHttpServer())
      .get('/api/v1/platform/users')
      .set('Authorization', `Bearer ${restrictedTenantToken}`)
      .expect(401);

    // Platform JWT rejected on tenant routes
    await request(app.getHttpServer())
      .get('/api/v1/organizations')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(401);

    // Restricted session can read /users/me and change password, but is blocked (403) from workspace endpoints
    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${restrictedTenantToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/organizations')
      .set('Authorization', `Bearer ${restrictedTenantToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/users/me/change-password')
      .set('Authorization', `Bearer ${restrictedTenantToken}`)
      .send({
        currentPassword: tempPass,
        newPassword: 'PermanentPassword123!',
      })
      .expect(200);

    // Old restricted JWT is revoked immediately after password change
    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${restrictedTenantToken}`)
      .expect(401);

    const activeLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        email: 'priya@abcrestaurant.com',
        password: 'PermanentPassword123!',
      })
      .expect(200);
    expect(activeLogin.body.data.user.mustChangePassword).toBe(false);
    const activeToken = activeLogin.body.data.tokens.accessToken;

    await request(app.getHttpServer())
      .get('/api/v1/google/reviews')
      .set('Authorization', `Bearer ${activeToken}`)
      .set('x-organization-id', orgAId)
      .expect(200);

    // VIEWER cannot reply to reviews or manage billing (403)
    await request(app.getHttpServer())
      .post(`/api/v1/google/locations/${locA1Id}/reviews/${revA1Id}/reply`)
      .set('Authorization', `Bearer ${activeToken}`)
      .set('x-organization-id', orgAId)
      .send({ comment: 'Thanks!' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/billing/checkout')
      .set('Authorization', `Bearer ${activeToken}`)
      .set('x-organization-id', orgAId)
      .send({ planId: randomUUID() })
      .expect(403);

    // Cannot access unassigned Business B (403)
    await request(app.getHttpServer())
      .get('/api/v1/google/reviews')
      .set('Authorization', `Bearer ${activeToken}`)
      .set('x-organization-id', orgBId)
      .expect(403);
  });

  it('enforces custom permissions, location isolation, immediate suspension, and access revocation', async () => {
    // Create Business B staff user with custom permission override granting reviews.reply but denying reviews.view
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/platform/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Vikram Custom',
        email: 'vikram@abcrestaurant.com',
        temporaryPassword: 'TempVikram123!',
        accountKind: 'BUSINESS_USER',
        role: OrganizationRole.BUSINESS_VIEWER,
        assignedBusinessIds: [orgAId],
        selectedPermissions: [
          PERMISSION_KEYS.DASHBOARD_VIEW,
          PERMISSION_KEYS.LOCATIONS_VIEW,
          PERMISSION_KEYS.REVIEWS_REPLY,
        ],
      })
      .expect(201);
    const vikramId = createRes.body.data.user.id;

    // Complete mandatory password change
    await prisma.user.update({
      where: { id: vikramId },
      data: { mustChangePassword: false },
    });

    // Restrict Vikram to Location A1 only via LocationAssignment
    const vikramMembership = prisma.memberships.find(
      (m) => m.userId === vikramId && m.organizationId === orgAId,
    );
    expect(vikramMembership).toBeDefined();
    prisma.locationAssignments.push({
      id: randomUUID(),
      organizationId: orgAId,
      locationId: locA1Id,
      membershipId: vikramMembership!.id,
      canView: true,
      canPublishReplies: true,
      canDraftReplies: true,
      canSync: false,
      canEditProfile: false,
      isActive: true,
    });

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'vikram@abcrestaurant.com', password: 'TempVikram123!' })
      .expect(200);
    let vikramToken = loginRes.body.data.tokens.accessToken;

    // Denied reviews.view returns 403 on GET /google/reviews
    await request(app.getHttpServer())
      .get('/api/v1/google/reviews')
      .set('Authorization', `Bearer ${vikramToken}`)
      .set('x-organization-id', orgAId)
      .expect(403);

    // Assigned location A1 passes location read; unassigned location A2 fails with 403
    await request(app.getHttpServer())
      .get(`/api/v1/google/locations/${locA1Id}`)
      .set('Authorization', `Bearer ${vikramToken}`)
      .set('x-organization-id', orgAId)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/google/locations/${locA2Id}`)
      .set('Authorization', `Bearer ${vikramToken}`)
      .set('x-organization-id', orgAId)
      .expect(403);

    // Location A2 review reply is blocked by location isolation even though reviews.reply is granted
    await request(app.getHttpServer())
      .post(`/api/v1/google/locations/${locA2Id}/reviews/${revA2Id}/reply`)
      .set('Authorization', `Bearer ${vikramToken}`)
      .set('x-organization-id', orgAId)
      .send({ comment: 'Sorry!' })
      .expect(403);

    // Grant reviews.view via Edit User Access -> immediately works and records PermissionChangeLog
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/users/BUSINESS_USER/${vikramId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        selectedPermissions: [
          PERMISSION_KEYS.DASHBOARD_VIEW,
          PERMISSION_KEYS.LOCATIONS_VIEW,
          PERMISSION_KEYS.REVIEWS_VIEW,
        ],
      })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/google/reviews')
      .set('Authorization', `Bearer ${vikramToken}`)
      .set('x-organization-id', orgAId)
      .expect(401);
    const refreshedLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'vikram@abcrestaurant.com', password: 'TempVikram123!' })
      .expect(200);
    vikramToken = refreshedLogin.body.data.tokens.accessToken;

    const revList = await request(app.getHttpServer())
      .get('/api/v1/google/reviews')
      .set('Authorization', `Bearer ${vikramToken}`)
      .set('x-organization-id', orgAId)
      .expect(200);
    // Location-restricted user only sees Location A1 reviews!
    const reviewItems = Array.isArray(revList.body.data)
      ? revList.body.data
      : (revList.body.data?.items ?? []);
    expect(reviewItems.map((r: { id: string }) => r.id)).toEqual([revA1Id]);

    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/platform/users/BUSINESS_USER/${vikramId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(detailRes.body.data.permissionHistory.length).toBeGreaterThanOrEqual(
      2,
    );

    // Suspend user -> existing JWT immediately returns 401/403
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/users/BUSINESS_USER/${vikramId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: UserStatus.SUSPENDED })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/google/reviews')
      .set('Authorization', `Bearer ${vikramToken}`)
      .set('x-organization-id', orgAId)
      .expect((res) => {
        expect([401, 403]).toContain(res.status);
      });

    // Reactivate, then revoke orgA access -> immediately 403 on orgA
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/users/BUSINESS_USER/${vikramId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: UserStatus.ACTIVE })
      .expect(200);

    const reactivatedLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'vikram@abcrestaurant.com', password: 'TempVikram123!' })
      .expect(200);
    const activeToken2 = reactivatedLogin.body.data.tokens.accessToken;

    await request(app.getHttpServer())
      .post(`/api/v1/platform/users/BUSINESS_USER/${vikramId}/revoke-access`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ organizationId: orgAId })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/google/reviews')
      .set('Authorization', `Bearer ${activeToken2}`)
      .set('x-organization-id', orgAId)
      .expect(401);
  });

  it('prevents PLATFORM_MANAGER self-escalation, unassigned business access, and SUPER_ADMIN modification', async () => {
    // SUPER_ADMIN creates a scoped PLATFORM_MANAGER assigned ONLY to orgA with team.create & team.view
    const pmCreate = await request(app.getHttpServer())
      .post('/api/v1/platform/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Scoped PM',
        email: 'pm@platform.local',
        temporaryPassword: 'TempPmPass123!',
        accountKind: 'PLATFORM_MANAGER',
        role: PlatformRole.PLATFORM_MANAGER,
        assignedBusinessIds: [orgAId],
        selectedPermissions: [
          PERMISSION_KEYS.DASHBOARD_VIEW,
          PERMISSION_KEYS.BUSINESSES_VIEW,
          PERMISSION_KEYS.TEAM_VIEW,
          PERMISSION_KEYS.TEAM_CREATE,
          PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS,
        ],
      })
      .expect(201);
    const pmId = pmCreate.body.data.user.id;

    // Scoped PM signs in with temporary password -> restricted session until password change
    const pmFirstLogin = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/login')
      .send({ email: 'pm@platform.local', password: 'TempPmPass123!' })
      .expect(200);
    expect(pmFirstLogin.body.data.admin.mustChangePassword).toBe(true);
    const restrictedPmToken = pmFirstLogin.body.data.tokens.accessToken;

    await request(app.getHttpServer())
      .get('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${restrictedPmToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/platform/me/change-password')
      .set('Authorization', `Bearer ${restrictedPmToken}`)
      .send({
        currentPassword: 'TempPmPass123!',
        newPassword: 'PmStrongPassword123!',
      })
      .expect(200);

    // Old restricted token revoked immediately after password change
    await request(app.getHttpServer())
      .get('/api/v1/platform/me')
      .set('Authorization', `Bearer ${restrictedPmToken}`)
      .expect(401);

    const pmActiveLogin = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/login')
      .send({ email: 'pm@platform.local', password: 'PmStrongPassword123!' })
      .expect(200);
    expect(pmActiveLogin.body.data.admin.mustChangePassword).toBe(false);
    const pmToken = pmActiveLogin.body.data.tokens.accessToken;

    // Scoped PM sees only orgA in /platform/organizations and gets 403 on orgB
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${pmToken}`)
      .expect(200);
    const orgItems = Array.isArray(listRes.body.data)
      ? listRes.body.data
      : (listRes.body.data?.items ?? []);
    expect(orgItems.map((o: { id: string }) => o.id)).toEqual([orgAId]);

    await request(app.getHttpServer())
      .get(`/api/v1/platform/organizations/${orgBId}`)
      .set('Authorization', `Bearer ${pmToken}`)
      .expect(403);

    // PM cannot modify SUPER_ADMIN
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/users/PLATFORM_MANAGER/${superAdminId}`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ status: PlatformAdminStatus.SUSPENDED })
      .expect((res) => {
        expect([403, 404]).toContain(res.status);
      });

    // PM cannot modify self to add permissions or businesses
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/users/PLATFORM_MANAGER/${pmId}`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({
        assignedBusinessIds: [orgAId, orgBId],
        selectedPermissions: [PERMISSION_KEYS.BUSINESSES_CREATE],
      })
      .expect(403);

    // PM cannot create a user with permissions PM doesn't hold (e.g. billing.manage_subscription)
    await request(app.getHttpServer())
      .post('/api/v1/platform/users')
      .set('Authorization', `Bearer ${pmToken}`)
      .send({
        name: 'Overprivileged',
        email: 'over@abcrestaurant.com',
        temporaryPassword: 'TempOver123!',
        accountKind: 'BUSINESS_USER',
        role: OrganizationRole.BUSINESS_VIEWER,
        assignedBusinessIds: [orgAId],
        selectedPermissions: [PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION],
      })
      .expect(403);

    // PM cannot assign unassigned orgB to a new user
    await request(app.getHttpServer())
      .post('/api/v1/platform/users')
      .set('Authorization', `Bearer ${pmToken}`)
      .send({
        name: 'Wrong Business',
        email: 'wrongbiz@xyzhospital.com',
        temporaryPassword: 'TempWrong123!',
        accountKind: 'BUSINESS_USER',
        role: OrganizationRole.BUSINESS_VIEWER,
        assignedBusinessIds: [orgBId],
      })
      .expect(403);

    // Phase 5: Non-SUPER_ADMIN (even PLATFORM_MANAGER with team.create) cannot create internal team accounts
    await request(app.getHttpServer())
      .post('/api/v1/platform/users')
      .set('Authorization', `Bearer ${pmToken}`)
      .send({
        name: 'Valid Subuser',
        email: 'validsub@abcrestaurant.com',
        temporaryPassword: 'TempSub123!',
        accountKind: 'BUSINESS_USER',
        role: OrganizationRole.BUSINESS_VIEWER,
        assignedBusinessIds: [orgAId],
        selectedPermissions: [PERMISSION_KEYS.DASHBOARD_VIEW],
      })
      .expect(403);
  });
});
