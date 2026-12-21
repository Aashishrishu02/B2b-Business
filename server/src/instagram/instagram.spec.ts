import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrganizationRole, PlatformRole } from '../generated/prisma/enums.js';
import { InstagramApiClientService } from './instagram-api-client.service.js';
import { InstagramService, type InstagramActor } from './instagram.service.js';
import { parseMetaApiError } from './instagram.types.js';

describe('Phase 3F.3 — Instagram Integration', () => {
  let connections: Map<string, any>;
  let accounts: Map<string, any>;
  let snapshots: Map<string, any>;
  let redisStore: Map<string, string>;
  let audits: any[];

  let prismaMock: any;
  let redisMock: any;
  let encryptionMock: any;
  let permissionsMock: any;
  let policyMock: any;
  let configValues: Record<string, any>;
  let configMock: any;
  let apiClient: InstagramApiClientService;
  let service: InstagramService;

  const adminActor: InstagramActor = {
    kind: 'PLATFORM_ADMIN',
    adminId: 'admin-1',
    role: PlatformRole.SUPER_ADMIN,
    organizationId: 'org-1',
  };

  const restrictedUserActor: InstagramActor = {
    kind: 'USER',
    userId: 'user-1',
    orgContext: {
      organizationId: 'org-1',
      organizationType: 'BUSINESS' as any,
      membershipId: 'mem-1',
      role: OrganizationRole.STAFF,
      locationAccessMode: 'SELECTED_LOCATIONS' as any,
    },
  };

  beforeEach(() => {
    connections = new Map();
    accounts = new Map();
    snapshots = new Map();
    redisStore = new Map();
    audits = [];

    configValues = {
      'meta.appId': '1234567890',
      'meta.appSecret': 'test-meta-secret',
      'meta.redirectUri': 'https://api.meridian.example/api/v1/instagram/callback',
      'meta.graphApiVersion': 'v22.0',
      frontendUrl: 'https://app.meridian.example',
      'jwt.accessSecret': 'x'.repeat(32),
      port: 3000,
    };
    configMock = {
      get: vi.fn((k: string) => configValues[k]),
    };

    redisMock = {
      getClient: () => ({
        get: vi.fn(async (k: string) => redisStore.get(k) ?? null),
        set: vi.fn(async (k: string, v: string) => {
          redisStore.set(k, v);
          return 'OK';
        }),
        del: vi.fn(async (...keys: string[]) => {
          for (const k of keys) redisStore.delete(k);
          return keys.length;
        }),
        keys: vi.fn(async (pattern: string) => {
          const prefix = pattern.replace(/\*$/, '');
          return [...redisStore.keys()].filter((k) => k.startsWith(prefix));
        }),
      }),
    };

    encryptionMock = {
      encrypt: vi.fn((val: string) => `enc:${val}`),
      decrypt: vi.fn((val: string) => val.replace(/^enc:/, '')),
    };

    permissionsMock = {
      assertPlatformAccess: vi.fn(async () => undefined),
      assertTenantPermissions: vi.fn(async () => undefined),
    };

    policyMock = {
      resolveLocationAccessScope: vi.fn(async () => ({
        unrestricted: false,
        allowedLocationIds: ['loc-allowed'],
      })),
    };

    prismaMock = {
      $transaction: vi.fn(async (ops: Promise<any>[]) => Promise.all(ops)),
      location: {
        findFirst: vi.fn(async ({ where }: any) =>
          where.organizationId === 'org-1' && where.id === 'loc-allowed'
            ? { id: 'loc-allowed', name: 'Main Location' }
            : null,
        ),
      },
      instagramConnection: {
        findMany: vi.fn(async ({ where }: any) =>
          [...connections.values()].filter(
            (c) =>
              c.organizationId === where.organizationId &&
              (!where.status || c.status === where.status) &&
              (!where.id || c.id === where.id),
          ),
        ),
        findFirst: vi.fn(async ({ where }: any) => {
          const c = connections.get(where.id);
          return c && c.organizationId === where.organizationId ? c : null;
        }),
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const existing = [...connections.values()].find(
            (c) =>
              c.organizationId === where.organizationId_metaUserId.organizationId &&
              c.metaUserId === where.organizationId_metaUserId.metaUserId,
          );
          const row = existing
            ? { ...existing, ...update }
            : { id: 'conn-1', createdAt: new Date(), updatedAt: new Date(), ...create };
          connections.set(row.id, row);
          return row;
        }),
        update: vi.fn(async ({ where, data }: any) => {
          const next = { ...connections.get(where.id), ...data };
          connections.set(where.id, next);
          return next;
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          let count = 0;
          for (const [id, c] of connections.entries()) {
            if (c.organizationId === where.organizationId && (!where.id || c.id === where.id)) {
              connections.set(id, { ...c, ...data });
              count += 1;
            }
          }
          return { count };
        }),
      },
      instagramAccount: {
        findMany: vi.fn(async ({ where }: any) =>
          [...accounts.values()].filter((a) => a.organizationId === where.organizationId),
        ),
        findFirst: vi.fn(async ({ where }: any) => {
          for (const a of accounts.values()) {
            if (a.organizationId !== where.organizationId) continue;
            if (where.id && a.id !== where.id) continue;
            if (where.isActive !== undefined && a.isActive !== where.isActive) continue;
            return a;
          }
          return null;
        }),
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const existing = [...accounts.values()].find(
            (a) =>
              a.organizationId === where.organizationId_igUserId.organizationId &&
              a.igUserId === where.organizationId_igUserId.igUserId,
          );
          const row = existing
            ? { ...existing, ...update }
            : { id: 'ig-acc-1', createdAt: new Date(), updatedAt: new Date(), ...create };
          accounts.set(row.id, row);
          return row;
        }),
        update: vi.fn(async ({ where, data }: any) => {
          const next = { ...accounts.get(where.id), ...data };
          accounts.set(where.id, next);
          return next;
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          let count = 0;
          for (const [id, a] of accounts.entries()) {
            if (a.organizationId === where.organizationId && (!where.connectionId || a.connectionId === where.connectionId)) {
              accounts.set(id, { ...a, ...data });
              count += 1;
            }
          }
          return { count };
        }),
        delete: vi.fn(async ({ where }: any) => {
          accounts.delete(where.id);
          return { id: where.id };
        }),
      },
      instagramInsightSnapshot: {
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const k = `${where.instagramAccountId_metricDate.instagramAccountId}:${where.instagramAccountId_metricDate.metricDate}`;
          const row = snapshots.has(k) ? { ...snapshots.get(k), ...update } : create;
          snapshots.set(k, row);
          return row;
        }),
      },
    };

    const auditMock = {
      record: vi.fn(async (entry: any) => audits.push(entry)),
    };

    apiClient = new InstagramApiClientService(configMock);
    service = new InstagramService(
      prismaMock,
      apiClient,
      encryptionMock,
      permissionsMock,
      policyMock,
      configMock,
      redisMock,
      auditMock as any,
    );
  });

  it('reports missing Meta configuration honestly and fails closed with 503', async () => {
    configValues['meta.appId'] = '';
    configValues['meta.appSecret'] = '';
    const status = await service.getStatus(adminActor);
    expect(status.metaConfig.configured).toBe(false);
    expect(status.metaConfig.missingEnvVars).toEqual(['META_APP_ID', 'META_APP_SECRET']);
    await expect(service.getAuthorizationUrl(adminActor, {})).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('generates signed OAuth URL, handles single-use callback, sanitizes returnPath, and encrypts tokens', async () => {
    const { authorizationUrl } = await service.getAuthorizationUrl(adminActor, {
      returnPath: 'https://evil.example/steal',
    });
    const parsed = new URL(authorizationUrl);
    expect(parsed.origin).toBe('https://www.facebook.com');
    expect(parsed.searchParams.get('scope')).toContain('instagram_manage_insights');
    const state = parsed.searchParams.get('state')!;

    vi.spyOn(apiClient, 'exchangeCodeForShortLivedToken').mockResolvedValueOnce({
      accessToken: 'short-tok',
      expiresIn: 3600,
    });
    vi.spyOn(apiClient, 'exchangeForLongLivedToken').mockResolvedValueOnce({
      accessToken: 'long-tok-secret',
      expiresIn: 5184000,
    });
    vi.spyOn(apiClient, 'getMe').mockResolvedValueOnce({ id: 'fb-user-1', name: 'Owner' });
    vi.spyOn(apiClient, 'getGrantedPermissions').mockResolvedValueOnce([
      'instagram_basic',
      'instagram_manage_insights',
    ]);

    const cb = await service.handleOAuthCallback({ code: 'auth-code-1', state });
    expect(cb.redirectUrl).toContain('https://app.meridian.example/instagram?instagram_connected=conn-1');
    expect(connections.get('conn-1').accessTokenEncrypted).toBe('enc:long-tok-secret');

    // Replay of same state is rejected
    const replay = await service.handleOAuthCallback({ code: 'auth-code-2', state });
    expect(replay.redirectUrl).toContain('instagram_error=');
  });

  it('discovers only professional accounts, maps to allowed location, and blocks unassigned locations', async () => {
    connections.set('conn-1', {
      id: 'conn-1',
      organizationId: 'org-1',
      metaUserId: 'fb-1',
      status: 'ACTIVE',
      accessTokenEncrypted: 'enc:long-tok',
      tokenExpiresAt: new Date(Date.now() + 86_400_000),
    });
    vi.spyOn(apiClient, 'discoverProfessionalAccounts').mockResolvedValue({
      accounts: [
        {
          igUserId: 'ig-123',
          facebookPageId: 'page-1',
          facebookPageName: 'Meridian Page',
          pageAccessToken: 'page-tok',
          username: 'meridiancafe',
          name: 'Meridian Cafe',
          accountType: 'BUSINESS',
          profilePictureUrl: null,
          biography: 'Specialty coffee',
          website: 'https://meridian.example',
          followersCount: 1200,
          followsCount: 150,
          mediaCount: 45,
        },
      ],
      pagesWithoutInstagramCount: 2,
      totalPagesInspected: 3,
    });

    const disc = await service.discoverAccounts(adminActor, {});
    expect(disc.accounts).toHaveLength(1);
    expect(disc.pagesWithoutInstagramCount).toBe(2);
    expect((disc.accounts[0] as any).pageAccessToken).toBeUndefined();

    // Restricted tenant user cannot map to unassigned location
    await expect(
      service.mapAccount(restrictedUserActor, {
        connectionId: 'conn-1',
        igUserId: 'ig-123',
        locationId: 'loc-forbidden',
      }),
    ).rejects.toThrow(ForbiddenException);

    const mapped = await service.mapAccount(restrictedUserActor, {
      connectionId: 'conn-1',
      igUserId: 'ig-123',
      locationId: 'loc-allowed',
      isDefault: true,
    });
    expect(mapped.username).toBe('meridiancafe');
    expect(mapped.locationId).toBe('loc-allowed');
  });

  it('handles expired tokens, revoked auth, rate limits, and clean disconnection', async () => {
    connections.set('conn-exp', {
      id: 'conn-exp',
      organizationId: 'org-1',
      status: 'ACTIVE',
      accessTokenEncrypted: 'enc:old-tok',
      tokenExpiresAt: new Date(Date.now() - 1000),
    });

    await expect(service.refreshToken(adminActor, 'conn-exp')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(connections.get('conn-exp').status).toBe('REAUTH_REQUIRED');

    expect(
      parseMetaApiError({
        status: 400,
        response: { status: 400, data: { error: { code: 190, error_subcode: 463, message: 'Token expired' } } },
      }).category,
    ).toBe('TOKEN_EXPIRED');
    expect(
      parseMetaApiError({
        status: 400,
        response: { status: 400, data: { error: { code: 4, message: 'Application request limit reached' } } },
      }).category,
    ).toBe('RATE_LIMITED');

    connections.set('conn-rate', {
      id: 'conn-rate',
      organizationId: 'org-1',
      status: 'ACTIVE',
      accessTokenEncrypted: 'enc:tok',
      tokenExpiresAt: new Date(Date.now() + 86_400_000),
    });
    vi.spyOn(apiClient, 'exchangeForLongLivedToken').mockRejectedValueOnce(
      Object.assign(new Error('Rate limit reached'), {
        metaParsed: parseMetaApiError({
          status: 429,
          response: { status: 429, data: { error: { code: 4, message: 'Rate limit reached' } } },
        }),
      }),
    );
    await expect(service.refreshToken(adminActor, 'conn-rate')).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
    expect(HttpException).toBeDefined();

    await service.disconnect(adminActor, 'conn-rate');
    expect(connections.get('conn-rate').status).toBe('DISCONNECTED');
    expect(connections.get('conn-rate').accessTokenEncrypted).toBe('enc:DISCONNECTED');
  });

  it('fetches and caches real v22 insights without fabricating data on empty/thresholded metrics', async () => {
    connections.set('conn-1', {
      id: 'conn-1',
      organizationId: 'org-1',
      status: 'ACTIVE',
      accessTokenEncrypted: 'enc:tok',
      tokenExpiresAt: new Date(Date.now() + 86_400_000),
    });
    accounts.set('ig-acc-1', {
      id: 'ig-acc-1',
      organizationId: 'org-1',
      connectionId: 'conn-1',
      igUserId: 'ig-123',
      username: 'meridiancafe',
      isActive: true,
      isDefault: true,
      locationId: 'loc-allowed',
    });

    const profileSpy = vi.spyOn(apiClient, 'getProfile').mockResolvedValue({
      id: 'ig-123',
      username: 'meridiancafe',
      followers_count: 85,
      follows_count: 40,
      media_count: 10,
    });
    vi.spyOn(apiClient, 'getAccountInsights').mockResolvedValue({
      totals: {
        reach: 410,
        views: 920,
        accountsEngaged: 64,
        totalInteractions: 98,
        followerCountDelta: null,
      },
      series: [
        { date: '2026-12-18', reach: 410, views: null, accountsEngaged: null, totalInteractions: null, followerCountDelta: null },
      ],
      warnings: ['Meta requires 100+ followers for demographic and follower_count insights.'],
    });
    vi.spyOn(apiClient, 'getRecentMediaWithInsights').mockResolvedValue([
      {
        id: 'm-1',
        caption: 'Fresh espresso',
        mediaType: 'IMAGE',
        mediaUrl: 'https://cdn.example/1.jpg',
        thumbnailUrl: 'https://cdn.example/1.jpg',
        permalink: 'https://instagram.com/p/1',
        timestamp: '2026-12-18T10:00:00Z',
        likeCount: 25,
        commentsCount: 4,
        views: 300,
        reach: 190,
        saved: 6,
        shares: 3,
        totalInteractions: 38,
      },
    ]);

    const first = await service.getInsights(adminActor, { accountId: 'ig-acc-1', preset: '7d' });
    expect(first.cached).toBe(false);
    expect(first.totals.views).toBe(920);
    expect(first.totals.followerCountDelta).toBeNull();
    expect(first.warnings).toHaveLength(1);
    expect(snapshots.size).toBe(1);

    const second = await service.getInsights(adminActor, { accountId: 'ig-acc-1', preset: '7d' });
    expect(second.cached).toBe(true);
    expect(profileSpy).toHaveBeenCalledTimes(1);
  });
});
