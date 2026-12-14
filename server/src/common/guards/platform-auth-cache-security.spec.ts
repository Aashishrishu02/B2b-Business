import { ExecutionContext, UnauthorizedException, type CallHandler } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { firstValueFrom, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  JWT_ISSUER,
  JWT_PLATFORM_AUDIENCE,
} from '../constants/api.constants.js';
import { PlatformAdminStatus, PlatformRole } from '../../generated/prisma/enums.js';
import { ReadCacheInterceptor } from '../interceptors/read-cache.interceptor.js';
import { PlatformAdminAuthGuard } from './platform-admin-auth.guard.js';

function createMockRedis() {
  const store = new Map<string, string>();
  let failReads = false;
  let status = 'ready';

  const client = {
    get status() {
      return status;
    },
    get: vi.fn(async (key: string) => {
      if (failReads) throw new Error('Redis read fault');
      return store.get(key) ?? null;
    }),
    set: vi.fn(async (key: string, value: string) => {
      if (failReads) throw new Error('Redis write fault');
      store.set(key, value);
      return 'OK';
    }),
    incr: vi.fn(async (key: string) => {
      if (failReads) throw new Error('Redis incr fault');
      const next = Number(store.get(key) ?? '0') + 1;
      store.set(key, String(next));
      return next;
    }),
  };

  return {
    store,
    client,
    setFailReads: (v: boolean) => {
      failReads = v;
    },
    setStatus: (s: string) => {
      status = s;
    },
    getClient: () => client,
  };
}

function makeHttpContext(req: Record<string, any>, headers: Record<string, string> = {}) {
  const resHeaders: Record<string, string> = {};
  return {
    resHeaders,
    context: {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => ({
          setHeader: (k: string, v: string) => {
            resHeaders[k] = v;
          },
        }),
      }),
    } as unknown as ExecutionContext,
  };
}

describe('Redis Auth & Cache Security Regression Suite', () => {
  const secret = 'test-platform-jwt-secret-32-chars-min';
  let jwtService: JwtService;
  let configService: ConfigService;
  let redis: ReturnType<typeof createMockRedis>;
  let adminRow: {
    id: string;
    email: string;
    name: string;
    role: PlatformRole;
    status: PlatformAdminStatus;
    mustChangePassword: boolean;
    sessionVersion: number;
  };
  let scopeState: {
    unrestrictedBusinesses: boolean;
    assignedBusinessIds: string[];
    effectivePermissions: string[];
  };
  let prismaMock: any;
  let permissionsMock: any;
  let guard: PlatformAdminAuthGuard;
  let interceptor: ReadCacheInterceptor;

  beforeEach(() => {
    process.env.READ_CACHE_ENABLED = 'true';
    process.env.READ_CACHE_NAMESPACE = 'test:sec:v1';
    jwtService = new JwtService({ secret });
    configService = new ConfigService({ 'jwt.accessSecret': secret });
    redis = createMockRedis();

    adminRow = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'ops@example.com',
      name: 'Ops Member',
      role: PlatformRole.OPERATIONS_MANAGER,
      status: PlatformAdminStatus.ACTIVE,
      mustChangePassword: false,
      sessionVersion: 1,
    };

    scopeState = {
      unrestrictedBusinesses: false,
      assignedBusinessIds: ['org-1'],
      effectivePermissions: ['dashboard.view', 'posts.view'],
    };

    prismaMock = {
      platformAdmin: {
        findUnique: vi.fn(async ({ where }: any) =>
          where.id === adminRow.id ? { ...adminRow } : null,
        ),
      },
    };

    permissionsMock = {
      resolvePlatformAccessScope: vi.fn(async () => ({ ...scopeState })),
    };

    guard = new PlatformAdminAuthGuard(
      jwtService,
      configService,
      prismaMock,
      undefined,
      redis as any,
    );
    interceptor = new ReadCacheInterceptor(redis as any, permissionsMock);
  });

  function signToken(sv = 1, sub = adminRow.id) {
    return jwtService.sign(
      {
        sub,
        email: adminRow.email,
        role: adminRow.role,
        scope: 'platform',
        tokenType: 'access',
        sv,
      },
      {
        secret,
        issuer: JWT_ISSUER,
        audience: JWT_PLATFORM_AUDIENCE,
      },
    );
  }

  it('1. deactivated users immediately lose access after epoch invalidation', async () => {
    const token = signToken(1);
    const req1: any = { headers: { authorization: `Bearer ${token}` } };
    expect(await guard.canActivate(makeHttpContext(req1).context)).toBe(true);
    expect(prismaMock.platformAdmin.findUnique).toHaveBeenCalledTimes(1);

    // Warm cache hit works while active
    const req2: any = { headers: { authorization: `Bearer ${token}` } };
    expect(await guard.canActivate(makeHttpContext(req2).context)).toBe(true);
    expect(prismaMock.platformAdmin.findUnique).toHaveBeenCalledTimes(1);

    // Deactivate user & run a non-GET mutation through interceptor (increments epoch)
    adminRow.status = PlatformAdminStatus.SUSPENDED;
    const mutCtx = makeHttpContext({
      method: 'PATCH',
      originalUrl: '/api/v1/platform/users/11111111-1111-4111-8111-111111111111',
    }).context;
    await firstValueFrom(interceptor.intercept(mutCtx, { handle: () => of({ ok: true }) }));

    const req3: any = { headers: { authorization: `Bearer ${token}` } };
    await expect(guard.canActivate(makeHttpContext(req3).context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('2. password change / sessionVersion bump invalidates existing JWT immediately', async () => {
    const oldToken = signToken(1);
    const req1: any = { headers: { authorization: `Bearer ${oldToken}` } };
    expect(await guard.canActivate(makeHttpContext(req1).context)).toBe(true);

    // Password change increments sessionVersion and triggers epoch bump
    adminRow.sessionVersion = 2;
    const mutCtx = makeHttpContext({
      method: 'POST',
      originalUrl: '/api/v1/platform/users/reset-password',
    }).context;
    await firstValueFrom(interceptor.intercept(mutCtx, { handle: () => of({ ok: true }) }));

    const req2: any = { headers: { authorization: `Bearer ${oldToken}` } };
    await expect(guard.canActivate(makeHttpContext(req2).context)).rejects.toThrow(
      UnauthorizedException,
    );

    // New sessionVersion token succeeds
    const newToken = signToken(2);
    const req3: any = { headers: { authorization: `Bearer ${newToken}` } };
    expect(await guard.canActivate(makeHttpContext(req3).context)).toBe(true);
  });

  it('3. revoked permissions, role changes, and business/location assignment changes invalidate cached responses', async () => {
    const handlerCalls = { count: 0 };
    const handler: CallHandler = {
      handle: () => {
        handlerCalls.count += 1;
        return of({ data: scopeState.assignedBusinessIds, perms: scopeState.effectivePermissions });
      },
    };

    const makeGetCtx = () =>
      makeHttpContext({
        method: 'GET',
        originalUrl: '/api/v1/platform/overview',
        platformAdmin: {
          id: adminRow.id,
          role: adminRow.role,
          email: adminRow.email,
        },
      });

    // First GET -> MISS
    const ctx1 = makeGetCtx();
    const res1 = await firstValueFrom(interceptor.intercept(ctx1.context, handler));
    expect(ctx1.resHeaders['X-Read-Cache']).toBe('MISS');
    expect(res1.data).toEqual(['org-1']);
    expect(handlerCalls.count).toBe(1);

    // Second GET -> HIT
    const ctx2 = makeGetCtx();
    await firstValueFrom(interceptor.intercept(ctx2.context, handler));
    expect(ctx2.resHeaders['X-Read-Cache']).toBe('HIT');
    expect(handlerCalls.count).toBe(1);

    // Mutation revokes org-1 / changes role / updates permissions -> increments epoch
    scopeState = {
      unrestrictedBusinesses: false,
      assignedBusinessIds: ['org-2'],
      effectivePermissions: ['dashboard.view'],
    };
    adminRow.role = PlatformRole.VIEWER;
    const mutCtx = makeHttpContext({
      method: 'PATCH',
      originalUrl: '/api/v1/platform/users/access',
    }).context;
    await firstValueFrom(interceptor.intercept(mutCtx, { handle: () => of({ ok: true }) }));

    // Next GET -> MISS and returns updated scope, never stale org-1
    const ctx3 = makeGetCtx();
    const res3 = await firstValueFrom(interceptor.intercept(ctx3.context, handler));
    expect(ctx3.resHeaders['X-Read-Cache']).toBe('MISS');
    expect(res3.data).toEqual(['org-2']);
    expect(res3.perms).toEqual(['dashboard.view']);
    expect(handlerCalls.count).toBe(2);
  });

  it('4. failed non-GET mutations still increment epoch to prevent stale cache', async () => {
    const mutCtx = makeHttpContext({
      method: 'POST',
      originalUrl: '/api/v1/platform/users/revoke',
    }).context;
    await expect(
      firstValueFrom(
        interceptor.intercept(mutCtx, {
          handle: () => throwError(() => new Error('Downstream error')),
        }),
      ),
    ).rejects.toThrow('Downstream error');
    expect(Number(redis.store.get('test:sec:v1:epoch'))).toBeGreaterThanOrEqual(2);
  });

  it('5. Redis failure or disconnect falls back to Prisma and never grants unauthorized access', async () => {
    const token = signToken(1);
    adminRow.status = PlatformAdminStatus.SUSPENDED;
    redis.setFailReads(true);

    const req: any = { headers: { authorization: `Bearer ${token}` } };
    await expect(guard.canActivate(makeHttpContext(req).context)).rejects.toThrow(
      UnauthorizedException,
    );

    redis.setStatus('reconnecting');
    const getCtx = makeHttpContext({
      method: 'GET',
      originalUrl: '/api/v1/platform/overview',
      platformAdmin: { id: adminRow.id, role: adminRow.role },
    });
    const handler: CallHandler = { handle: () => of({ fresh: true }) };
    const result = await firstValueFrom(interceptor.intercept(getCtx.context, handler));
    expect(result).toEqual({ fresh: true });
    expect(getCtx.resHeaders['X-Read-Cache']).toBeUndefined();
  });

  it('6. cache entries never leak across different users or scopes', async () => {
    const ctxA = makeHttpContext({
      method: 'GET',
      originalUrl: '/api/v1/platform/overview',
      platformAdmin: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: PlatformRole.SUPER_ADMIN },
    });
    const ctxB = makeHttpContext({
      method: 'GET',
      originalUrl: '/api/v1/platform/overview',
      platformAdmin: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', role: PlatformRole.OPERATIONS_MANAGER },
    });

    await firstValueFrom(
      interceptor.intercept(ctxA.context, { handle: () => of({ user: 'A' }) }),
    );
    const resB = await firstValueFrom(
      interceptor.intercept(ctxB.context, { handle: () => of({ user: 'B' }) }),
    );
    expect(ctxB.resHeaders['X-Read-Cache']).toBe('MISS');
    expect(resB).toEqual({ user: 'B' });
  });
});
