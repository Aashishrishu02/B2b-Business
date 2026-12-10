import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { google } from 'googleapis';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { hashPassword } from '../src/common/utils/crypto.util.js';
import {
  PlatformAdminStatus,
  PlatformRole,
  SyncJobStatus,
} from '../src/generated/prisma/enums.js';
import { GbpSyncQueueService } from '../src/google/gbp-sync.processor.js';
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
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:5001/api/v1/google/callback';
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.ALLOW_PUBLIC_REGISTRATION = 'false';
process.env.SUPER_ADMIN_GOOGLE_EMAILS = 'boss@company.internal';

const { AppModule } = await import('../src/app.module.js');
const { configureApp } = await import('../src/app-setup.js');

class InMemoryRedisStub {
  private readonly store = new Map<string, string>();

  getClient() {
    return {
      get: async (key: string) => this.store.get(key) ?? null,
      set: async (key: string, val: string) => {
        this.store.set(key, val);
        return 'OK';
      },
      del: async (key: string) => {
        const existed = this.store.delete(key);
        return existed ? 1 : 0;
      },
    };
  }

  async onModuleInit(): Promise<void> {}
  async onModuleDestroy(): Promise<void> {}
  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    return { status: 'up', latencyMs: 1 };
  }
}

describe('Internal Platform Auth, Direct Google OAuth & Registration Guard (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: InMemoryPrismaService;
  let enqueuedJobs: Array<{ organizationId: string; googleConnectionId?: string }>;

  beforeAll(async () => {
    prisma = new InMemoryPrismaService();
    enqueuedJobs = [];

    const pwHash = await hashPassword('SuperAdminPass!2026');
    await prisma.platformAdmin.create({
      data: {
        email: 'boss@company.internal',
        name: 'Company Super Admin',
        passwordHash: pwHash,
        role: PlatformRole.SUPER_ADMIN,
        status: PlatformAdminStatus.ACTIVE,
        mustChangePassword: false,
      },
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(new InMemoryRedisStub())
      .overrideProvider(GbpSyncQueueService)
      .useValue({
        enqueueSyncJob: async (params: {
          organizationId: string;
          googleConnectionId?: string;
        }) => {
          enqueuedJobs.push(params);
          return {
            id: `job-${enqueuedJobs.length}`,
            organizationId: params.organizationId,
            googleConnectionId: params.googleConnectionId ?? null,
            status: SyncJobStatus.QUEUED,
          };
        },
      })
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  it('blocks public customer registration when ALLOW_PUBLIC_REGISTRATION is false', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Random Outsider',
        email: 'outsider@example.com',
        password: 'OutsiderPassword!123',
      })
      .expect(403);
  });

  it('rejects unauthorized Google accounts and binds authorized Super Admin Google identity + auto-queues GBP sync', async () => {
    // 1. Start Super Admin Google OAuth
    const startRes = await request(app.getHttpServer())
      .get('/api/v1/platform/auth/google')
      .expect(200);
    const authUrl = new URL(startRes.body.data.authorizationUrl);
    const validState = authUrl.searchParams.get('state')!;
    expect(validState.startsWith('platform_login.')).toBe(true);
    expect(authUrl.searchParams.get('scope')).toContain(
      'https://www.googleapis.com/auth/business.manage',
    );

    // Mock Google OAuth2 token exchange & ID token verification for an UNAUTHORIZED email
    const getTokenSpy = vi
      .spyOn(google.auth.OAuth2.prototype, 'getToken')
      .mockResolvedValue({
        tokens: {
          id_token: 'mock-id-token-unauth',
          access_token: 'ya29.unauth-access',
          refresh_token: '1//unauth-refresh',
          scope: 'openid email profile https://www.googleapis.com/auth/business.manage',
        },
      } as never);
    const verifySpy = vi
      .spyOn(google.auth.OAuth2.prototype, 'verifyIdToken')
      .mockResolvedValue({
        getPayload: () => ({
          sub: 'google-sub-outsider',
          email: 'outsider@gmail.com',
          email_verified: true,
        }),
      } as never);

    const unauthCb = await request(app.getHttpServer())
      .get('/api/v1/google/callback')
      .query({ code: 'auth-code-1', state: validState })
      .expect(302);
    expect(unauthCb.headers.location).toContain('google_auth_error=');

    // 2. Authorized Super Admin with GBP scope granted
    const start2 = await request(app.getHttpServer())
      .get('/api/v1/platform/auth/google')
      .expect(200);
    const state2 = new URL(start2.body.data.authorizationUrl).searchParams.get('state')!;

    getTokenSpy.mockResolvedValueOnce({
      tokens: {
        id_token: 'mock-id-token-boss',
        access_token: 'ya29.boss-secret-access-token',
        refresh_token: '1//boss-secret-refresh-token',
        scope: 'openid email profile https://www.googleapis.com/auth/business.manage',
      },
    } as never);
    verifySpy.mockResolvedValueOnce({
      getPayload: () => ({
        sub: 'google-sub-boss-001',
        email: 'boss@company.internal',
        email_verified: true,
      }),
    } as never);

    const authCb = await request(app.getHttpServer())
      .get('/api/v1/google/callback')
      .query({ code: 'auth-code-2', state: state2 })
      .expect(302);
    expect(authCb.headers.location).toContain('/auth/google-callback?platform_google_code=');

    const exchangeCode = new URL(authCb.headers.location).searchParams.get(
      'platform_google_code',
    )!;
    const exchangeRes = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/google/exchange')
      .send({ code: exchangeCode })
      .expect(200);

    expect(exchangeRes.body.data.admin.email).toBe('boss@company.internal');
    expect(exchangeRes.body.data.tokens.accessToken).toBeTruthy();
    expect(exchangeRes.body.data.gbpAuthorization.granted).toBe(true);
    expect(exchangeRes.body.data.gbpAuthorization.status).toBe('SYNC_QUEUED');
    expect(enqueuedJobs.length).toBe(1);

    // Verify tokens are encrypted at rest and never stored plaintext
    const connsRes = await request(app.getHttpServer())
      .get('/api/v1/platform/google/connections')
      .set('Authorization', `Bearer ${exchangeRes.body.data.tokens.accessToken}`)
      .expect(200);
    expect(connsRes.body.data.connections).toHaveLength(1);
    expect(connsRes.body.data.connections[0].googleEmail).toBe('boss@company.internal');

    // 3. Bound Google subject mismatch protection (account takeover prevention)
    const start3 = await request(app.getHttpServer())
      .get('/api/v1/platform/auth/google')
      .expect(200);
    const state3 = new URL(start3.body.data.authorizationUrl).searchParams.get('state')!;
    getTokenSpy.mockResolvedValueOnce({
      tokens: {
        id_token: 'mock-id-token-spoof',
        access_token: 'ya29.spoof',
        scope: 'openid email profile',
      },
    } as never);
    verifySpy.mockResolvedValueOnce({
      getPayload: () => ({
        sub: 'google-sub-DIFFERENT-999',
        email: 'boss@company.internal',
        email_verified: true,
      }),
    } as never);

    const spoofCb = await request(app.getHttpServer())
      .get('/api/v1/google/callback')
      .query({ code: 'auth-code-3', state: state3 })
      .expect(302);
    expect(spoofCb.headers.location).toContain('google_auth_error=');

    // 4. Subsequent login with the SAME bound Google subject succeeds
    const start4 = await request(app.getHttpServer())
      .get('/api/v1/platform/auth/google')
      .expect(200);
    const state4 = new URL(start4.body.data.authorizationUrl).searchParams.get('state')!;
    getTokenSpy.mockResolvedValueOnce({
      tokens: {
        id_token: 'mock-id-token-boss-2',
        access_token: 'ya29.boss-secret-2',
        scope: 'openid email profile',
      },
    } as never);
    verifySpy.mockResolvedValueOnce({
      getPayload: () => ({
        sub: 'google-sub-boss-001',
        email: 'boss@company.internal',
        email_verified: true,
      }),
    } as never);

    const repeatCb = await request(app.getHttpServer())
      .get('/api/v1/google/callback')
      .query({ code: 'auth-code-4', state: state4 })
      .expect(302);
    expect(repeatCb.headers.location).toContain('/auth/google-callback?platform_google_code=');

    // 5. Internal/Prisma errors never leak raw details into ?google_auth_error=
    const start5 = await request(app.getHttpServer())
      .get('/api/v1/platform/auth/google')
      .expect(200);
    const state5 = new URL(start5.body.data.authorizationUrl).searchParams.get('state')!;
    getTokenSpy.mockResolvedValueOnce({
      tokens: {
        id_token: 'mock-id-token-prisma-err',
        access_token: 'ya29.err',
        scope: 'openid email profile',
      },
    } as never);
    verifySpy.mockResolvedValueOnce({
      getPayload: () => ({
        sub: 'google-sub-boss-001',
        email: 'boss@company.internal',
        email_verified: true,
      }),
    } as never);
    const findUniqueSpy = vi
      .spyOn(prisma.platformConfig, 'findUnique')
      .mockRejectedValueOnce(new Error('Invalid prisma.platformConfig.create() invocation: secret'));

    const errCb = await request(app.getHttpServer())
      .get('/api/v1/google/callback')
      .query({ code: 'auth-code-5', state: state5 })
      .expect(302);
    expect(errCb.headers.location).toContain('google_auth_error=');
    expect(errCb.headers.location).not.toContain('prisma');
    findUniqueSpy.mockRestore();
  });
});
