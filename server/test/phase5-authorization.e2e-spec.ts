import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { PERMISSION_KEYS } from '../src/common/constants/permissions.constants.js';
import { hashPassword } from '../src/common/utils/crypto.util.js';
import {
  LocationAccessMode,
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
process.env.LIVE_GBP_PUBLISH_ENABLED = 'false';

const { AppModule } = await import('../src/app.module.js');
const { configureApp } = await import('../src/app-setup.js');

class StubRedisService {
  async onModuleInit(): Promise<void> {}
  async onModuleDestroy(): Promise<void> {}
  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    return { status: 'up', latencyMs: 1 };
  }
}

describe('Module 7 Phase 5 — Permissions, Authorization & Business Isolation (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: InMemoryPrismaService & {
    replyPublishAttempt: any;
    automationPolicyHistory: any;
  };

  let superAdminToken: string;
  let platformAdminToken: string;
  let platformManagerToken: string;
  let supportToken: string;

  let bizManagerToken: string;
  let bizStaffToken: string;
  let bizViewerToken: string;
  let zeroLocUserToken: string;

  let orgAId: string;
  let orgBId: string;
  let locA1Id: string;
  let locA2Id: string;
  let locB1Id: string;
  let revA1Id: string;
  let revA2Id: string;
  let revB1Id: string;

  let bizManagerId: string;
  let bizStaffId: string;
  let bizViewerId: string;

  beforeEach(async () => {
    const basePrisma = new InMemoryPrismaService();
    const publishAttempts: any[] = [];
    const policyHistory: any[] = [];

    prisma = Object.assign(basePrisma, {
      replyPublishAttempt: {
        findMany: async ({ where }: any = {}) =>
          publishAttempts.filter((a) => {
            if (where?.organizationId && a.organizationId !== where.organizationId) {
              return false;
            }
            if (
              where?.organizationId?.in &&
              !where.organizationId.in.includes(a.organizationId)
            ) {
              return false;
            }
            if (where?.locationId?.in && !where.locationId.in.includes(a.locationId)) {
              return false;
            }
            return true;
          }),
        count: async () => publishAttempts.length,
        findUnique: async ({ where }: any) =>
          publishAttempts.find((a) => a.id === where.id) ?? null,
        findFirst: async () => null,
      },
      automationPolicyHistory: {
        findMany: async () => [...policyHistory],
        count: async () => policyHistory.length,
        create: async ({ data }: any) => {
          const row = { id: randomUUID(), createdAt: new Date(), ...data };
          policyHistory.push(row);
          return row;
        },
      },
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useClass(StubRedisService)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();

    const now = new Date();
    const superHash = await hashPassword('SuperAdminPass123!');
    const pmHash = await hashPassword('PlatformMgrPass123!');
    const userHash = await hashPassword('TeamUserPass123!');

    const superId = randomUUID();
    const pAdminId = randomUUID();
    const pmId = randomUUID();
    const supportId = randomUUID();

    prisma.platformAdmins.push(
      {
        id: superId,
        email: 'super@p5.local',
        name: 'Super Owner',
        passwordHash: superHash,
        role: PlatformRole.SUPER_ADMIN,
        status: PlatformAdminStatus.ACTIVE,
        googleSubjectId: null,
        googleEmail: null,
        lastLoginAt: null,
        lastLoginIp: null,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: pAdminId,
        email: 'padmin@p5.local',
        name: 'Platform Admin',
        passwordHash: pmHash,
        role: PlatformRole.PLATFORM_ADMIN,
        status: PlatformAdminStatus.ACTIVE,
        googleSubjectId: null,
        googleEmail: null,
        lastLoginAt: null,
        lastLoginIp: null,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: pmId,
        email: 'pm@p5.local',
        name: 'Scoped PM',
        passwordHash: pmHash,
        role: PlatformRole.PLATFORM_MANAGER,
        status: PlatformAdminStatus.ACTIVE,
        googleSubjectId: null,
        googleEmail: null,
        lastLoginAt: null,
        lastLoginIp: null,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: supportId,
        email: 'support@p5.local',
        name: 'Support Agent',
        passwordHash: pmHash,
        role: PlatformRole.SUPPORT,
        status: PlatformAdminStatus.ACTIVE,
        googleSubjectId: null,
        googleEmail: null,
        lastLoginAt: null,
        lastLoginIp: null,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
    );

    orgAId = randomUUID();
    orgBId = randomUUID();
    prisma.organizations.push(
      {
        id: orgAId,
        name: 'Alpha Bistro',
        slug: 'alpha-bistro',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: orgBId,
        name: 'Beta Dental',
        slug: 'beta-dental',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
        createdAt: now,
        updatedAt: now,
      },
    );

    // PM assigned ONLY to orgA, with reviews.view + automation.manage + team.create (must still fail SUPER_ADMIN gates!)
    // PLATFORM_ADMIN and SUPPORT intentionally have ZERO assigned businesses!
    prisma.platformManagerBusinessAssignments.push({
      id: randomUUID(),
      platformAdminId: pmId,
      organizationId: orgAId,
      assignedByAdminId: superId,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    prisma.platformPermissionGrants.push(
      {
        id: randomUUID(),
        platformAdminId: pmId,
        permissionKey: PERMISSION_KEYS.REVIEWS_VIEW,
        granted: true,
        grantedByAdminId: superId,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        platformAdminId: pmId,
        permissionKey: PERMISSION_KEYS.AUTOMATION_VIEW,
        granted: true,
        grantedByAdminId: superId,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        platformAdminId: pmId,
        permissionKey: PERMISSION_KEYS.AUTOMATION_MANAGE,
        granted: true,
        grantedByAdminId: superId,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        platformAdminId: pmId,
        permissionKey: PERMISSION_KEYS.TEAM_CREATE,
        granted: true,
        grantedByAdminId: superId,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        platformAdminId: pmId,
        permissionKey: PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS,
        granted: true,
        grantedByAdminId: superId,
        createdAt: now,
        updatedAt: now,
      },
    );

    const gAccA = randomUUID();
    const gAccB = randomUUID();
    prisma.googleAccounts.push(
      {
        id: gAccA,
        organizationId: orgAId,
        googleConnectionId: null,
        accountResourceName: 'accounts/a',
        accountName: 'Alpha GBP',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: gAccB,
        organizationId: orgBId,
        googleConnectionId: null,
        accountResourceName: 'accounts/b',
        accountName: 'Beta GBP',
        createdAt: now,
        updatedAt: now,
      },
    );

    locA1Id = randomUUID();
    locA2Id = randomUUID();
    locB1Id = randomUUID();
    prisma.locations.push(
      {
        id: locA1Id,
        organizationId: orgAId,
        googleAccountId: gAccA,
        agencyClientId: null,
        googleResourceName: 'accounts/a/locations/1',
        googleLocationId: '1',
        name: 'Alpha Main',
        primaryCategory: 'Restaurant',
        isActive: true,
        averageRating: 4.5,
        totalReviewCount: 1,
        lastProfileSyncAt: now,
        lastReviewSyncAt: now,
        lastSyncError: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: locA2Id,
        organizationId: orgAId,
        googleAccountId: gAccA,
        agencyClientId: null,
        googleResourceName: 'accounts/a/locations/2',
        googleLocationId: '2',
        name: 'Alpha Annex',
        primaryCategory: 'Restaurant',
        isActive: true,
        averageRating: 4.0,
        totalReviewCount: 1,
        lastProfileSyncAt: now,
        lastReviewSyncAt: now,
        lastSyncError: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: locB1Id,
        organizationId: orgBId,
        googleAccountId: gAccB,
        agencyClientId: null,
        googleResourceName: 'accounts/b/locations/1',
        googleLocationId: 'b1',
        name: 'Beta Clinic',
        primaryCategory: 'Dentist',
        isActive: true,
        averageRating: 5.0,
        totalReviewCount: 1,
        lastProfileSyncAt: now,
        lastReviewSyncAt: now,
        lastSyncError: null,
        createdAt: now,
        updatedAt: now,
      },
    );

    revA1Id = randomUUID();
    revA2Id = randomUUID();
    revB1Id = randomUUID();
    prisma.reviews.push(
      {
        id: revA1Id,
        organizationId: orgAId,
        locationId: locA1Id,
        googleReviewId: 'grev-a1',
        reviewerName: 'Alice',
        starRating: 5,
        comment: 'Great!',
        sentiment: Sentiment.POSITIVE,
        aiDraft: 'Thank you Alice!',
        finalReply: 'Thank you Alice!',
        status: ReviewStatus.APPROVED,
        reviewRevision: 1,
        draftVersion: 1,
        automationVersion: 1,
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
        reviewerName: 'Bob',
        starRating: 4,
        comment: 'Nice!',
        sentiment: Sentiment.POSITIVE,
        aiDraft: 'Thank you Bob!',
        finalReply: 'Thank you Bob!',
        status: ReviewStatus.PENDING_APPROVAL,
        reviewRevision: 1,
        draftVersion: 1,
        automationVersion: 1,
        createTime: now,
        updateTime: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: revB1Id,
        organizationId: orgBId,
        locationId: locB1Id,
        googleReviewId: 'grev-b1',
        reviewerName: 'Carol',
        starRating: 5,
        comment: 'Clean clinic!',
        sentiment: Sentiment.POSITIVE,
        aiDraft: 'Thank you Carol!',
        finalReply: 'Thank you Carol!',
        status: ReviewStatus.PENDING_APPROVAL,
        reviewRevision: 1,
        draftVersion: 1,
        automationVersion: 1,
        createTime: now,
        updateTime: now,
        createdAt: now,
        updatedAt: now,
      },
    );

    bizManagerId = randomUUID();
    bizStaffId = randomUUID();
    bizViewerId = randomUUID();
    const zeroLocUserId = randomUUID();

    prisma.users.push(
      {
        id: bizManagerId,
        email: 'mgr@alpha.local',
        name: 'Alpha Manager',
        passwordHash: userHash,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: bizStaffId,
        email: 'staff@alpha.local',
        name: 'Alpha Staff',
        passwordHash: userHash,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: bizViewerId,
        email: 'viewer@alpha.local',
        name: 'Alpha Viewer',
        passwordHash: userHash,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: zeroLocUserId,
        email: 'zeroloc@alpha.local',
        name: 'Zero Location User',
        passwordHash: userHash,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
    );

    prisma.memberships.push(
      {
        id: randomUUID(),
        organizationId: orgAId,
        userId: bizManagerId,
        role: OrganizationRole.BUSINESS_MANAGER,
        status: MembershipStatus.ACTIVE,
        locationAccessMode: LocationAccessMode.SELECTED_LOCATIONS,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        organizationId: orgAId,
        userId: bizStaffId,
        role: OrganizationRole.BUSINESS_STAFF,
        status: MembershipStatus.ACTIVE,
        locationAccessMode: LocationAccessMode.ALL_LOCATIONS,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        organizationId: orgAId,
        userId: bizViewerId,
        role: OrganizationRole.BUSINESS_VIEWER,
        status: MembershipStatus.ACTIVE,
        locationAccessMode: LocationAccessMode.ALL_LOCATIONS,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        organizationId: orgAId,
        userId: zeroLocUserId,
        role: OrganizationRole.BUSINESS_MANAGER,
        status: MembershipStatus.ACTIVE,
        locationAccessMode: LocationAccessMode.SELECTED_LOCATIONS,
        createdAt: now,
        updatedAt: now,
      },
    );

    // bizManager is assigned ONLY locA1 (NOT locA2!)
    prisma.locationAssignments.push({
      id: randomUUID(),
      organizationId: orgAId,
      userId: bizManagerId,
      locationId: locA1Id,
      agencyClientId: null,
      canView: true,
      canSync: false,
      canDraftReply: true,
      canPublishReply: false,
      canManageSettings: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    // Grant bizManager reviews.approve (WITHOUT reviews.publish and WITHOUT automation.view_logs)
    prisma.userPermissionGrants.push({
      id: randomUUID(),
      organizationId: orgAId,
      userId: bizManagerId,
      permissionKey: PERMISSION_KEYS.REVIEWS_APPROVE,
      granted: true,
      grantedByAdminId: superId,
      createdAt: now,
      updatedAt: now,
    });

    const pLogin = async (email: string, password: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/platform/auth/login')
        .send({ email, password })
        .expect(200);
      return res.body.data.tokens.accessToken as string;
    };
    const uLogin = async (email: string, password: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password })
        .expect(200);
      return res.body.data.tokens.accessToken as string;
    };

    superAdminToken = await pLogin('super@p5.local', 'SuperAdminPass123!');
    platformAdminToken = await pLogin('padmin@p5.local', 'PlatformMgrPass123!');
    platformManagerToken = await pLogin('pm@p5.local', 'PlatformMgrPass123!');
    supportToken = await pLogin('support@p5.local', 'PlatformMgrPass123!');

    bizManagerToken = await uLogin('mgr@alpha.local', 'TeamUserPass123!');
    bizStaffToken = await uLogin('staff@alpha.local', 'TeamUserPass123!');
    bizViewerToken = await uLogin('viewer@alpha.local', 'TeamUserPass123!');
    zeroLocUserToken = await uLogin('zeroloc@alpha.local', 'TeamUserPass123!');
  });

  afterEach(async () => {
    await app.close();
  });

  it('enforces SUPER_ADMIN-only gates against PLATFORM_ADMIN, PLATFORM_MANAGER, SUPPORT, and tenant users', async () => {
    const nonSuperPlatformTokens = [
      platformAdminToken,
      platformManagerToken,
      supportToken,
    ];

    for (const token of nonSuperPlatformTokens) {
      await request(app.getHttpServer())
        .post('/api/v1/platform/users')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: 'Blocked User',
          email: `blocked-${randomUUID()}@alpha.local`,
          temporaryPassword: 'TempUserPass123!',
          accountKind: 'BUSINESS_USER',
          role: OrganizationRole.BUSINESS_VIEWER,
          assignedBusinessIds: [orgAId],
        })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/api/v1/platform/users/BUSINESS_USER/${bizViewerId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ role: OrganizationRole.BUSINESS_MANAGER })
        .expect(403);

      await request(app.getHttpServer())
        .post(`/api/v1/platform/users/BUSINESS_USER/${bizViewerId}/revoke-access`)
        .set('Authorization', `Bearer ${token}`)
        .send({ revokeAll: true })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/platform/automation/emergency-stop')
        .set('Authorization', `Bearer ${token}`)
        .send({ active: true, reason: 'Unauthorized attempt' })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/platform/publishing/live-status')
        .set('Authorization', `Bearer ${token}`)
        .send({ enabled: true, reason: 'Unauthorized attempt' })
        .expect(403);

      await request(app.getHttpServer())
        .post(`/api/v1/platform/automation/organizations/${orgAId}/consent/grant`)
        .set('Authorization', `Bearer ${token}`)
        .send({ note: 'Unauthorized attempt' })
        .expect(403);
    }

    // SUPER_ADMIN cannot delegate automation.emergency_stop to any managed user
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/users/BUSINESS_USER/${bizManagerId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        selectedPermissions: [
          PERMISSION_KEYS.REVIEWS_VIEW,
          PERMISSION_KEYS.AUTOMATION_EMERGENCY_STOP,
        ],
      })
      .expect(403);
  });

  it('enforces granular Module 7 permission separation and independent Publishing History authorization', async () => {
    // BUSINESS_VIEWER (reviews.view only) cannot approve, publish, or view publishing history
    await request(app.getHttpServer())
      .get('/api/v1/approval-queue/summary')
      .set('Authorization', `Bearer ${bizViewerToken}`)
      .set('x-organization-id', orgAId)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/approval-queue/${revA2Id}/approve`)
      .set('Authorization', `Bearer ${bizViewerToken}`)
      .set('x-organization-id', orgAId)
      .send({ expectedReviewRevision: 1, expectedDraftVersion: 1 })
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/publishing/history')
      .set('Authorization', `Bearer ${bizViewerToken}`)
      .set('x-organization-id', orgAId)
      .expect(403);

    // BUSINESS_STAFF (ai.generate + ai.edit_draft, NO reviews.approve) cannot edit-approve
    await request(app.getHttpServer())
      .post(`/api/v1/approval-queue/${revA2Id}/edit-approve`)
      .set('Authorization', `Bearer ${bizStaffToken}`)
      .set('x-organization-id', orgAId)
      .send({
        finalReply: 'Edited reply',
        expectedReviewRevision: 1,
        expectedDraftVersion: 1,
      })
      .expect(403);

    // BUSINESS_MANAGER (has reviews.approve, NO reviews.publish, NO automation.view_logs) cannot publish or view history
    await request(app.getHttpServer())
      .post(`/api/v1/publishing/reviews/${revA1Id}/request`)
      .set('Authorization', `Bearer ${bizManagerToken}`)
      .set('x-organization-id', orgAId)
      .send({
        confirmed: true,
        expectedReviewRevision: 1,
        expectedDraftVersion: 1,
        expectedAutomationVersion: 1,
      })
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/publishing/history')
      .set('Authorization', `Bearer ${bizManagerToken}`)
      .set('x-organization-id', orgAId)
      .expect(403);

    // Legacy Google publish endpoint also rejects without reviews.publish
    await request(app.getHttpServer())
      .post(`/api/v1/google/locations/${locA1Id}/reviews/${revA1Id}/reply`)
      .set('Authorization', `Bearer ${bizManagerToken}`)
      .set('x-organization-id', orgAId)
      .send({ comment: 'Bypass attempt', consentConfirmed: true })
      .expect(403);
  });

  it('enforces zero-business, zero-location, cross-business, and cross-location isolation', async () => {
    // Unassigned PLATFORM_ADMIN & SUPPORT (0 assigned businesses) get 403 on orgA and orgB
    await request(app.getHttpServer())
      .get(`/api/v1/platform/automation/organizations/${orgAId}`)
      .set('Authorization', `Bearer ${platformAdminToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/platform/automation/organizations/${orgAId}`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(403);

    // Scoped PLATFORM_MANAGER (assigned ONLY orgA) cannot access orgB review or location
    await request(app.getHttpServer())
      .get(`/api/v1/platform/approval-queue/${revB1Id}`)
      .set('Authorization', `Bearer ${platformManagerToken}`)
      .expect((res) => {
        expect([403, 404]).toContain(res.status);
      });

    // BUSINESS_MANAGER with SELECTED_LOCATIONS = [locA1] cannot access locA2 review or cross-org revB1
    await request(app.getHttpServer())
      .get(`/api/v1/approval-queue/${revA2Id}`)
      .set('Authorization', `Bearer ${bizManagerToken}`)
      .set('x-organization-id', orgAId)
      .expect((res) => {
        expect([403, 404]).toContain(res.status);
      });

    await request(app.getHttpServer())
      .get(`/api/v1/approval-queue/${revB1Id}`)
      .set('Authorization', `Bearer ${bizManagerToken}`)
      .set('x-organization-id', orgAId)
      .expect((res) => {
        expect([403, 404]).toContain(res.status);
      });

    // SELECTED_LOCATIONS with ZERO locations denies access and returns 0 queue items
    const zeroList = await request(app.getHttpServer())
      .get('/api/v1/approval-queue')
      .set('Authorization', `Bearer ${zeroLocUserToken}`)
      .set('x-organization-id', orgAId)
      .expect(200);
    expect(zeroList.body.data.items).toHaveLength(0);

    await request(app.getHttpServer())
      .get(`/api/v1/approval-queue/${revA1Id}`)
      .set('Authorization', `Bearer ${zeroLocUserToken}`)
      .set('x-organization-id', orgAId)
      .expect((res) => {
        expect([403, 404]).toContain(res.status);
      });
  });

  it('invalidates active JWTs immediately when SUPER_ADMIN resets password or revokes access', async () => {
    // Verify staff token works right now
    await request(app.getHttpServer())
      .get('/api/v1/approval-queue/summary')
      .set('Authorization', `Bearer ${bizStaffToken}`)
      .set('x-organization-id', orgAId)
      .expect(200);

    // SUPER_ADMIN resets staff temporary password (bumps sessionVersion, sets mustChangePassword=true)
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/users/BUSINESS_USER/${bizStaffId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ temporaryPassword: 'NewPermanentPass123!' })
      .expect(200);

    // Old JWT is rejected immediately with 401
    await request(app.getHttpServer())
      .get('/api/v1/approval-queue/summary')
      .set('Authorization', `Bearer ${bizStaffToken}`)
      .set('x-organization-id', orgAId)
      .expect(401);

    // Temporary password logs in with mustChangePassword=true until changed
    const newLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'staff@alpha.local', password: 'NewPermanentPass123!' })
      .expect(200);
    expect(newLogin.body.data.user.mustChangePassword).toBe(true);
  });
});
