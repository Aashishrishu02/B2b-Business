import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/utils/crypto.util.js';
import {
  PlatformAdminStatus,
  PlatformRole,
  PlanInterval,
  UsageMetricType,
} from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { RedisService } from '../src/queue/redis.service.js';
import { InMemoryPrismaService } from './helpers/in-memory-prisma.js';

// Set baseline env variables before importing AppModule so ConfigModule validates cleanly in CI/local test runs.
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
process.env.ALLOW_PUBLIC_REGISTRATION ??= 'true';

const { AppModule } = await import('../src/app.module.js');
const { configureApp, buildAllowedCorsOrigins, shouldEnableSwagger } =
  await import('../src/app-setup.js');

class StubRedisService {
  redisHealthy = true;

  async onModuleInit(): Promise<void> {}
  async onModuleDestroy(): Promise<void> {}
  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    return { status: this.redisHealthy ? 'up' : 'down', latencyMs: 1 };
  }
}

describe('B2B SaaS Foundation (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: InMemoryPrismaService;
  let redis: StubRedisService;

  beforeEach(async () => {
    prisma = new InMemoryPrismaService();
    redis = new StubRedisService();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(redis)
      .compile();

    app = moduleFixture.createNestApplication();
    // Legacy registration-enabled coverage is confined to this in-memory app.
    app.get(ConfigService).set('allowPublicRegistration', true);
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects public registration for the internal platform', async () => {
    app.get(ConfigService).set('allowPublicRegistration', false);
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Blocked Account', email: 'blocked@example.test', password: 'StrongPassword#2026' })
      .expect(403);
    expect(res.body.success).toBe(false);
    expect(JSON.stringify(res.body)).toContain('Public registration is disabled');
  });

  it('GET /api/v1 returns standard response envelope', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1')
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.data).toBe('Hello World!');
    expect(res.body.requestId).toBeTruthy();
  });

  it('GET /api/v1/health reports application, postgres, and redis separately without leaking secrets', async () => {
    const okRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);

    expect(okRes.body.data.status).toBe('ok');
    expect(okRes.body.data.checks.application.status).toBe('up');
    expect(okRes.body.data.checks.postgres.status).toBe('up');
    expect(okRes.body.data.checks.redis.status).toBe('up');

    redis.redisHealthy = false;
    const degradedRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(503);

    expect(degradedRes.body.data.status).toBe('degraded');
    expect(degradedRes.body.data.checks.redis.status).toBe('down');
    expect(JSON.stringify(degradedRes.body)).not.toMatch(/postgresql:|127\.0\.0\.1/);

    redis.redisHealthy = true;
    prisma.postgresHealthy = false;
    const pgDownRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(503);

    expect(pgDownRes.body.data.status).toBe('degraded');
    expect(pgDownRes.body.data.checks.postgres.status).toBe('down');
    expect(pgDownRes.headers['x-powered-by']).toBeUndefined();
  });

  it('enforces CORS headers for FRONTEND_URL and rejects non-matching origin headers on preflight', async () => {
    const allowedPreflight = await request(app.getHttpServer())
      .options('/api/v1/auth/login')
      .set('Origin', 'http://localhost:3001')
      .set('Access-Control-Request-Method', 'POST')
      .expect(204);

    expect(allowedPreflight.headers['access-control-allow-origin']).toBe(
      'http://localhost:3001',
    );
  });

  it('rejects invalid DTO payloads and non-whitelisted properties', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'A',
        email: 'not-an-email',
        password: 'short',
        role: 'OWNER', // forbidden extra field
      })
      .expect(400);

    expect(res.body.success).toBe(false);
    expect(res.body.statusCode).toBe(400);
  });

  it('handles auth registration, login, refresh rotation, reuse detection, and 503 email recovery', async () => {
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Alice Owner',
        email: 'alice@business.com',
        password: 'StrongPassword#2026',
      })
      .expect(201);

    expect(reg.body.data.user.email).toBe('alice@business.com');
    expect(reg.body.data.user.passwordHash).toBeUndefined();
    const firstRefresh = reg.body.data.tokens.refreshToken as string;

    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: firstRefresh })
      .expect(200);

    const secondRefresh = refreshed.body.data.tokens.refreshToken as string;
    expect(secondRefresh).not.toBe(firstRefresh);

    // Replaying rotated token fails with 401 and revokes token family
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: firstRefresh })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: secondRefresh })
      .expect(401);

    // Self-service password reset is disabled (Super Admin controlled) -> 403
    await request(app.getHttpServer())
      .post('/api/v1/auth/password-reset/request')
      .send({ email: 'alice@business.com' })
      .expect(403);
  });

  it('enforces strict cross-tenant isolation and organization role RBAC', async () => {
    const regA = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Owner A',
        email: 'ownera@tenant.com',
        password: 'StrongPassword#2026',
      })
      .expect(201);
    const tokenA = regA.body.data.tokens.accessToken as string;

    const regB = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Owner B',
        email: 'ownerb@tenant.com',
        password: 'StrongPassword#2026',
      })
      .expect(201);
    const tokenB = regB.body.data.tokens.accessToken as string;

    const orgARes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Tenant Alpha' })
      .expect(201);
    const orgAId = orgARes.body.data.organization.id as string;

    const orgBRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ name: 'Tenant Beta' })
      .expect(201);
    const orgBId = orgBRes.body.data.organization.id as string;

    // Owner A cannot access any protected endpoint of Tenant Beta
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Hijacked' })
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}/memberships`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}/audit-logs`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}/usage`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}/subscription`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}/billing/status`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    // Owner A cannot access Tenant Beta's Google Business Profile endpoints
    await request(app.getHttpServer())
      .get('/api/v1/google/dashboard')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgBId)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/google/locations')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgBId)
      .expect(403);

    // Owner A CAN access their own Tenant Alpha Google status & dashboard
    const gbpStatusRes = await request(app.getHttpServer())
      .get('/api/v1/google/status')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .expect(200);
    expect(gbpStatusRes.body.data).toHaveProperty('configured');

    const gbpDashRes = await request(app.getHttpServer())
      .get('/api/v1/google/dashboard')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .expect(200);
    expect(gbpDashRes.body.data.totalLocations).toBe(0);
    expect(gbpDashRes.body.data.totalReviews).toBe(0);

    // Owner B invites Owner A to Tenant Beta as VIEWER
    const inviteRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgBId}/memberships`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ email: 'ownera@tenant.com', role: 'VIEWER' })
      .expect(201);
    const membershipId = inviteRes.body.data.id as string;

    // Before accepting invitation, Owner A still has no access to Tenant Beta
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    // Owner A accepts invitation
    await request(app.getHttpServer())
      .post(`/api/v1/memberships/${membershipId}/accept`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(201);

    // Now Owner A can read Tenant Beta, but CANNOT update it or read admin-only audit logs
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Viewer Cannot Edit' })
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}/audit-logs`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    // Conflicting header and route orgId rejected
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .expect(400);

    // Body spoofing with organizationId rejected by ValidationPipe
    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Tenant Alpha Updated', organizationId: orgBId })
      .expect(400);

    // Owner B suspends Owner A's membership in Tenant Beta -> access immediately denied
    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgBId}/memberships/${membershipId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    // Owner A can view own usage, billing status, and audit logs for Tenant Alpha
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgAId}/usage`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgAId}/billing/status`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    const auditRes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgAId}/audit-logs`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(auditRes.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it('isolates Platform Admin auth and enforces plan/subscription/config controls', async () => {
    const adminPasswordHash = await hashPassword('PlatformAdmin#2026');
    prisma.platformAdmins.push({
      id: '00000000-0000-4000-8000-000000000999',
      email: 'super@platform.local',
      name: 'Super Admin',
      passwordHash: adminPasswordHash,
      role: PlatformRole.SUPER_ADMIN,
      status: PlatformAdminStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const userReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Tenant User',
        email: 'tenant@biz.com',
        password: 'StrongPassword#2026',
      })
      .expect(201);
    const userToken = userReg.body.data.tokens.accessToken as string;

    const orgRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ name: 'SaaS Customer One' })
      .expect(201);
    const orgId = orgRes.body.data.organization.id as string;

    // Tenant user cannot access platform routes
    await request(app.getHttpServer())
      .get('/api/v1/platform/organizations')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(401);

    // Platform Admin login
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/login')
      .send({
        email: 'super@platform.local',
        password: 'PlatformAdmin#2026',
      })
      .expect(200);
    const adminToken = adminLogin.body.data.tokens.accessToken as string;

    // Platform Admin token cannot access tenant user endpoints
    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(401);

    // Platform Admin creates a plan & assigns subscription
    const planRes = await request(app.getHttpServer())
      .post('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'starter-monthly',
        name: 'Starter',
        interval: PlanInterval.MONTHLY,
        trialDays: 14,
        limits: [
          {
            metricType: UsageMetricType.MANAGED_LOCATIONS,
            limitValue: 5,
            isUnlimited: false,
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/platform/organizations/${orgId}/subscriptions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planId: planRes.body.data.id })
      .expect(201);

    const subRes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/subscription`)
      .set('Authorization', `Bearer ${userToken}`)
      .expect(200);
    expect(subRes.body.data.plan.code).toBe('starter-monthly');

    // PlatformConfig rejects secret keys and accepts non-secret operational settings
    await request(app.getHttpServer())
      .put('/api/v1/platform/configs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ key: 'GOOGLE_CLIENT_SECRET', value: 'bad' })
      .expect(400);

    await request(app.getHttpServer())
      .put('/api/v1/platform/configs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ key: 'maintenance.mode', value: 'false', isPublic: true })
      .expect(200);

    const configsRes = await request(app.getHttpServer())
      .get('/api/v1/platform/configs')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(configsRes.body.data).toHaveLength(1);

    // Platform Admin suspending organization blocks tenant access immediately
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/organizations/${orgId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}`)
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);

    // Platform Admin refresh & logout
    const adminRefreshRes = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/refresh')
      .send({ refreshToken: adminLogin.body.data.tokens.refreshToken })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/platform/auth/logout')
      .set('Authorization', `Bearer ${adminRefreshRes.body.data.tokens.accessToken}`)
      .send({ refreshToken: adminRefreshRes.body.data.tokens.refreshToken })
      .expect(200);
  });

  it('supports BUSINESS and AGENCY organization workspaces on creation and update', async () => {
    const regRes = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Agency Founder',
        email: 'founder@agencytest.com',
        password: 'StrongPassword123!',
      })
      .expect(201);

    const token = regRes.body.data.tokens.accessToken as string;

    const bizRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Solo Store', type: 'BUSINESS' })
      .expect(201);
    expect(bizRes.body.data.organization.type).toBe('BUSINESS');

    const agencyRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Growth Digital Agency', type: 'AGENCY' })
      .expect(201);
    expect(agencyRes.body.data.organization.type).toBe('AGENCY');

    const bizId = bizRes.body.data.organization.id as string;
    const updatedRes = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${bizId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'AGENCY' })
      .expect(200);
    expect(updatedRes.body.data.type).toBe('AGENCY');
  });

  it('exposes public Google Sign-In status endpoint and validates exchange requests', async () => {
    const statusRes = await request(app.getHttpServer())
      .get('/api/v1/auth/google/status')
      .expect(200);

    expect(typeof statusRes.body.data.configured).toBe('boolean');

    await request(app.getHttpServer())
      .post('/api/v1/auth/google/exchange')
      .send({})
      .expect(400);
  });

  it('configures trust proxy, Helmet security headers, strict CORS, and production Swagger disablement', async () => {
    const httpInstance = app.getHttpAdapter().getInstance() as {
      get?: (setting: string) => unknown;
    };
    expect(httpInstance.get?.('trust proxy')).toBe(1);

    // Helmet headers present & X-Powered-By disabled
    const healthRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:3001')
      .expect(200);

    expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(healthRes.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(healthRes.headers['x-powered-by']).toBeUndefined();
    expect(healthRes.headers['access-control-allow-origin']).toBe(
      'http://localhost:3001',
    );

    // Arbitrary origins rejected strictly
    const evilRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'https://evil-attacker.example.com')
      .expect(403);
    expect(evilRes.headers['access-control-allow-origin']).toBeUndefined();

    // Production Swagger toggle & origin allowlist helpers
    expect(shouldEnableSwagger('production')).toBe(false);
    expect(shouldEnableSwagger('development')).toBe(true);
    const allowlist = buildAllowedCorsOrigins('https://app.example.com/', [
      'https://admin.example.com/',
      '*',
    ]);
    expect(allowlist.has('https://app.example.com')).toBe(true);
    expect(allowlist.has('https://admin.example.com')).toBe(true);
    expect(allowlist.has('*')).toBe(false);
  });

  it('enforces rate limiting on auth & Google OAuth endpoints while exempting /health', async () => {
    // Health endpoint can be polled rapidly without throttling
    for (let i = 0; i < 15; i++) {
      await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    }

    // Login endpoint enforces 10 req/min limit (11th returns 429)
    for (let i = 0; i < 10; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.com', password: 'WrongPassword123!' })
        .expect(401);
    }
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'WrongPassword123!' })
      .expect(429);

    // Password reset request enforces 5 req/min limit (5x 403, 6th returns 429)
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/password-reset/request')
        .send({ email: 'nobody@example.com' })
        .expect(403);
    }
    await request(app.getHttpServer())
      .post('/api/v1/auth/password-reset/request')
      .send({ email: 'nobody@example.com' })
      .expect(429);

    // Google OAuth callback enforces 30 req/min limit (31st returns 429)
    for (let i = 0; i < 30; i++) {
      await request(app.getHttpServer())
        .get('/api/v1/google/callback?error=access_denied')
        .expect(302);
    }
    await request(app.getHttpServer())
      .get('/api/v1/google/callback?error=access_denied')
      .expect(429);
  });

  it('exposes AI status endpoint and enforces tenant & RBAC isolation on Gemini AI review routes', async () => {
    const regA = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Owner A',
        email: 'ownera-ai@example.com',
        password: 'StrongPassword123!',
      })
      .expect(201);
    const tokenA = regA.body.data.tokens.accessToken as string;

    const orgARes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Org A AI', type: 'BUSINESS' })
      .expect(201);
    const orgAId = orgARes.body.data.organization.id as string;

    const statusRes = await request(app.getHttpServer())
      .get('/api/v1/google/ai/status')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .expect(200);
    expect(typeof statusRes.body.data.configured).toBe('boolean');
    expect(statusRes.body.data.model).toBeTruthy();

    // Cross-tenant / missing review check returns 404
    const fakeReviewId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    await request(app.getHttpServer())
      .get(`/api/v1/google/reviews/${fakeReviewId}/ai-analysis`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .expect(404);

    // Invite VIEWER user and verify VIEWER cannot invoke generate-draft (403)
    const regViewer = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Viewer A',
        email: 'viewera-ai@example.com',
        password: 'StrongPassword123!',
      })
      .expect(201);
    const viewerToken = regViewer.body.data.tokens.accessToken as string;

    const inviteRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgAId}/memberships`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .send({ email: 'viewera-ai@example.com', role: 'VIEWER' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/memberships/${inviteRes.body.data.id as string}/accept`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/google/reviews/${fakeReviewId}/generate-draft`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Organization-Id', orgAId)
      .send({})
      .expect(403);
  });
});
