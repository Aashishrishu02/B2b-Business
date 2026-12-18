import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import {
  GoogleAuthModel,
  GoogleConnectionStatus,
  OrganizationRole,
  OrganizationStatus,
} from '../generated/prisma/enums.js';
import {
  GOOGLE_ANALYTICS_READONLY_SCOPE,
  GOOGLE_GBP_SCOPES,
  GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
  GoogleOAuthService,
} from '../google/google-oauth.service.js';
import {
  SearchConsoleConnectQueryDto,
  SearchConsoleDimensionQueryDto,
  SearchConsoleMapPropertyDto,
  SearchConsoleOverviewQueryDto,
} from './dto/search-console.dto.js';
import { SearchConsoleApiClientService } from './search-console-api-client.service.js';
import {
  SearchConsoleService,
  type SearchConsoleActor,
} from './search-console.service.js';

function createMemoryRedis() {
  const store = new Map<string, string>();
  const get = vi.fn(async (key: string) => store.get(key) ?? null);
  const set = vi.fn(async (key: string, val: string) => {
    store.set(key, val);
    return 'OK';
  });
  const incr = vi.fn(async (key: string) => {
    const next = Number(store.get(key) ?? '1') + 1;
    store.set(key, String(next));
    return next;
  });
  return {
    store,
    get,
    set,
    incr,
    redisService: {
      getClient: () => ({ status: 'ready', get, set, incr }),
    } as any,
  };
}

function makeTenantActor(
  overrides?: Partial<SearchConsoleActor & { kind: 'USER' }>,
): SearchConsoleActor {
  return {
    kind: 'USER',
    userId: overrides?.userId ?? '11111111-1111-4111-8111-111111111111',
    orgContext: overrides?.orgContext ?? {
      organizationId: '22222222-2222-4222-8222-222222222222',
      role: OrganizationRole.OWNER,
      organizationStatus: OrganizationStatus.ACTIVE,
      isRestricted: false,
    },
  };
}

describe('Phase 3C Google Search Console Module', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('Incremental Search Console OAuth Scope Handling', () => {
    it('adds webmasters.readonly cleanly while preserving GBP and previously granted GA4 scopes', async () => {
      const { set, redisService } = createMemoryRedis();
      const configService: any = {
        get: vi.fn((key: string) => {
          const map: Record<string, unknown> = {
            'google.clientId': '12345.apps.googleusercontent.com',
            'google.clientSecret': 'secret-value-12345',
            'google.redirectUri': 'http://localhost:5001/api/v1/google/callback',
            'jwt.accessSecret': 'test-signing-secret-long-enough',
            port: 5001,
          };
          return map[key];
        }),
        getOrThrow: vi.fn((key: string) => {
          const map: Record<string, unknown> = {
            'google.clientId': '12345.apps.googleusercontent.com',
            'google.clientSecret': 'secret-value-12345',
            'google.redirectUri': 'http://localhost:5001/api/v1/google/callback',
            'jwt.accessSecret': 'test-signing-secret-long-enough',
          };
          return map[key];
        }),
      };

      const prismaMock: any = {
        googleConnection: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'conn-1',
            status: GoogleConnectionStatus.ACTIVE,
            agencyClientId: null,
            authModel: GoogleAuthModel.OWNER_OAUTH,
            googleSubjectId: 'sub-123',
            googleEmail: 'owner@acme.com',
            scopes: [...GOOGLE_GBP_SCOPES, GOOGLE_ANALYTICS_READONLY_SCOPE],
          }),
        },
      };

      const oauth = new GoogleOAuthService(
        configService,
        prismaMock,
        redisService,
        {} as any,
        {} as any,
        { checkQuota: vi.fn().mockResolvedValue(undefined) } as any,
      );

      const { authorizationUrl } = await oauth.createAuthorizationUrl(
        'org-1',
        'user-1',
        '/search-console',
        {
          reconnectConnectionId: 'conn-1',
          extraScopes: [GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE],
        },
      );

      const parsed = new URL(authorizationUrl);
      const scopes = (parsed.searchParams.get('scope') ?? '').split(/\s+/);
      for (const s of GOOGLE_GBP_SCOPES) {
        expect(scopes).toContain(s);
      }
      expect(scopes).toContain(GOOGLE_ANALYTICS_READONLY_SCOPE);
      expect(scopes).toContain(GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE);
      expect(parsed.searchParams.get('include_granted_scopes')).toBe('true');

      const stored = JSON.parse(String(set.mock.calls[0]?.[1]));
      expect(stored.requestedScopes).toContain(GOOGLE_ANALYTICS_READONLY_SCOPE);
      expect(stored.requestedScopes).toContain(
        GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
      );
      expect(stored.returnPath).toBe('/search-console');
    });

    it('throws 403 GSC_SCOPE_MISSING when webmasters.readonly is missing without altering GBP connection status', async () => {
      const updateFn = vi.fn();
      const prismaMock: any = {
        organization: {
          findUnique: vi
            .fn()
            .mockResolvedValue({ status: OrganizationStatus.ACTIVE }),
        },
        googleConnection: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'conn-1',
            status: GoogleConnectionStatus.ACTIVE,
            scopes: [...GOOGLE_GBP_SCOPES, GOOGLE_ANALYTICS_READONLY_SCOPE],
            accessTokenEncrypted: 'enc-a',
            refreshTokenEncrypted: 'enc-r',
            accessTokenExpiresAt: new Date(Date.now() + 600_000),
          }),
          update: updateFn,
        },
      };

      const oauth = new GoogleOAuthService(
        { get: vi.fn(), getOrThrow: vi.fn() } as any,
        prismaMock,
        createMemoryRedis().redisService,
        {} as any,
        {} as any,
        {} as any,
      );

      let caught: any;
      try {
        await oauth.getAuthorizedClient('org-1', 'conn-1', {
          requiredScope: GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(ForbiddenException);
      expect((caught.getResponse() as { code?: string }).code).toBe(
        'GSC_SCOPE_MISSING',
      );
      expect(updateFn).not.toHaveBeenCalled();
    });
  });

  describe('SearchConsoleApiClientService Retries & Error Mapping', () => {
    it('retries transient HTTP 429 on sites.list and handles 401/403 correctly', async () => {
      const markReauthRequired = vi.fn().mockResolvedValue(undefined);
      const oauthMock: any = {
        getAuthorizedClient: vi.fn().mockResolvedValue({
          getAccessToken: vi
            .fn()
            .mockResolvedValue({ token: 'ya29.gsc-token' }),
        }),
        markReauthRequired,
      };

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '0' }),
          text: async () => '{"error":{"message":"Quota exceeded"}}',
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            siteEntry: [
              { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' },
            ],
          }),
        });

      vi.stubGlobal('fetch', fetchMock);
      const client = new SearchConsoleApiClientService(oauthMock);

      const sites = await client.listSites('org-1', 'conn-1');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(sites[0]?.siteUrl).toBe('sc-domain:example.com');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce({
          ok: false,
          status: 401,
          headers: new Headers(),
          text: async () => '{"error":{"message":"Token revoked"}}',
        }),
      );
      await expect(
        client.querySearchAnalytics('org-1', 'conn-1', 'sc-domain:example.com', {}),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(markReauthRequired).toHaveBeenCalledWith('conn-1', 'Google authorization expired. Reconnect the account.');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce({
          ok: false,
          status: 403,
          headers: new Headers(),
          text: async () =>
            '{"error":{"message":"Google Search Console API has not been used in project 123 or is disabled."}}',
        }),
      );
      await expect(
        client.querySearchAnalytics('org-1', 'conn-1', 'sc-domain:example.com', {}),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('SearchConsoleService RBAC, Isolation, Aggregate Math & Breakdown', () => {
    function buildServiceDeps(overrides?: {
      assertTenantPermissions?: any;
      resolveLocationAccessScope?: any;
      properties?: any[];
      sitesList?: any[];
      queryImpl?: any;
    }) {
      const { store, get, set, incr, redisService } = createMemoryRedis();
      const props = overrides?.properties ?? [
        {
          id: 'gsc-map-1',
          organizationId: '22222222-2222-4222-8222-222222222222',
          locationId: 'loc-1',
          googleConnectionId: 'conn-1',
          siteUrl: 'sc-domain:meridian.example',
          propertyType: 'DOMAIN',
          permissionLevel: 'siteOwner',
          displayName: 'meridian.example',
          isDefault: true,
          isActive: true,
          lastSyncedAt: new Date(),
          lastError: null,
          location: { id: 'loc-1', name: 'Main Location' },
          googleConnection: {
            id: 'conn-1',
            googleEmail: 'owner@acme.com',
            status: GoogleConnectionStatus.ACTIVE,
            scopes: [
              ...GOOGLE_GBP_SCOPES,
              GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
            ],
          },
        },
      ];

      const prismaMock: any = {
        $transaction: async (fn: any) => fn(prismaMock),
        googleConnection: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'conn-1',
              googleEmail: 'owner@acme.com',
              status: GoogleConnectionStatus.ACTIVE,
              scopes: [
                ...GOOGLE_GBP_SCOPES,
                GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
              ],
            },
          ]),
          findFirst: vi.fn().mockResolvedValue({
            id: 'conn-1',
            status: GoogleConnectionStatus.ACTIVE,
            scopes: [
              ...GOOGLE_GBP_SCOPES,
              GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
            ],
          }),
        },
        location: {
          findFirst: vi.fn().mockResolvedValue({ id: 'loc-1' }),
        },
        googleSearchConsoleProperty: {
          findMany: vi.fn(async ({ where }: any) => {
            return props.filter((p) => {
              if (
                where?.organizationId &&
                p.organizationId !== where.organizationId
              ) {
                return false;
              }
              if (where?.id && p.id !== where.id) return false;
              if (where?.locationId && typeof where.locationId === 'string') {
                return p.locationId === where.locationId;
              }
              if (where?.locationId?.in) {
                return (
                  p.locationId && where.locationId.in.includes(p.locationId)
                );
              }
              return true;
            });
          }),
          findFirst: vi.fn(async ({ where }: any) => {
            return (
              props.find(
                (p) =>
                  p.id === where?.id &&
                  (!where?.organizationId ||
                    p.organizationId === where.organizationId),
              ) ?? null
            );
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue({}),
          count: vi.fn().mockResolvedValue(props.length),
          upsert: vi.fn(async ({ create }: any) => ({
            id: 'gsc-created',
            ...create,
          })),
          delete: vi.fn().mockResolvedValue({ id: 'gsc-map-1' }),
        },
      };

      const oauthMock: any = {
        getConfigurationStatus: vi.fn().mockReturnValue({ configured: true }),
        createAuthorizationUrl: vi.fn().mockResolvedValue({
          authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?mock=1',
          expiresInSeconds: 600,
        }),
      };

      const defaultQuery = vi.fn(async (_o, _c, _s, body: any) => {
        const dims = body.dimensions ?? [];
        if (dims.length === 0) {
          // Differentiate previous vs current period by comparing startDate year/month or call count
          const isPrev = String(body.endDate) < '2026-11-25';
          if (isPrev) {
            return {
              rows: [
                { clicks: 400, impressions: 10000, ctr: 0.04, position: 9.5 },
              ],
            };
          }
          return {
            rows: [{ clicks: 600, impressions: 12000, ctr: 0.05, position: 7.2 }],
            responseAggregationType: 'byProperty',
          };
        }
        if (dims[0] === 'date') {
          return {
            rows: [
              {
                keys: ['2026-12-01'],
                clicks: 250,
                impressions: 5000,
                ctr: 0.05,
                position: 7.5,
              },
              {
                keys: ['2026-12-02'],
                clicks: 350,
                impressions: 7000,
                ctr: 0.05,
                position: 7.0,
              },
            ],
          };
        }
        if (dims[0] === 'query') {
          return {
            rows: [
              {
                keys: ['meridian coffee shop'],
                clicks: 300,
                impressions: 4000,
                ctr: 0.075,
                position: 3.2,
              },
              {
                keys: ['best espresso nearby'],
                clicks: 180,
                impressions: 5000,
                ctr: 0.036,
                position: 8.4,
              },
              {
                keys: ['cafe wifi open'],
                clicks: 120,
                impressions: 3000,
                ctr: 0.04,
                position: 11.1,
              },
            ],
          };
        }
        if (dims[0] === 'page') {
          return {
            rows: [
              {
                keys: ['https://meridian.example/menu'],
                clicks: 420,
                impressions: 8000,
                ctr: 0.0525,
                position: 5.1,
              },
            ],
          };
        }
        if (dims[0] === 'country') {
          return {
            rows: [
              {
                keys: ['usa'],
                clicks: 520,
                impressions: 10000,
                ctr: 0.052,
                position: 6.9,
              },
            ],
          };
        }
        if (dims[0] === 'device') {
          return {
            rows: [
              {
                keys: ['MOBILE'],
                clicks: 400,
                impressions: 8000,
                ctr: 0.05,
                position: 7.1,
              },
            ],
          };
        }
        return { rows: [] };
      });

      const apiClientMock: any = {
        listSites: vi.fn().mockResolvedValue(
          overrides?.sitesList ?? [
            { siteUrl: 'sc-domain:meridian.example', permissionLevel: 'siteOwner' },
            {
              siteUrl: 'https://unverified.example/',
              permissionLevel: 'siteUnverifiedUser',
            },
          ],
        ),
        querySearchAnalytics: overrides?.queryImpl ?? defaultQuery,
      };

      const permissionsServiceMock: any = {
        assertPlatformAccess: vi.fn().mockResolvedValue(undefined),
        assertTenantPermissions:
          overrides?.assertTenantPermissions ??
          vi.fn().mockResolvedValue(undefined),
      };

      const accessPolicyMock: any = {
        resolveLocationAccessScope:
          overrides?.resolveLocationAccessScope ??
          vi.fn().mockResolvedValue({
            unrestricted: true,
            allowedLocationIds: null,
          }),
        assertLocationPermission: vi.fn().mockResolvedValue(undefined),
      };

      const auditMock: any = { record: vi.fn().mockResolvedValue(undefined) };

      const service = new SearchConsoleService(
        prismaMock,
        oauthMock,
        apiClientMock,
        permissionsServiceMock,
        accessPolicyMock,
        auditMock,
        redisService,
      );

      return { service, prismaMock, apiClientMock, store };
    }

    it('enforces SEARCH_CONSOLE_VIEW and SEARCH_CONSOLE_MANAGE permissions and blocks unverified site mapping', async () => {
      const { service } = buildServiceDeps({
        assertTenantPermissions: vi
          .fn()
          .mockImplementation(async (_u, _o, _r, perms: string[]) => {
            if (
              perms.includes(PERMISSION_KEYS.SEARCH_CONSOLE_VIEW) ||
              perms.includes(PERMISSION_KEYS.SEARCH_CONSOLE_MANAGE)
            ) {
              throw new ForbiddenException('Permission denied');
            }
          }),
      });

      const actor = makeTenantActor();
      await expect(service.getStatus(actor)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(service.discoverSites(actor, {})).rejects.toBeInstanceOf(
        ForbiddenException,
      );

      // Even with permissions granted, mapping an unverified site must be denied
      const { service: permittedService } = buildServiceDeps();
      await expect(
        permittedService.mapProperty(actor, {
          connectionId: 'conn-1',
          siteUrl: 'https://unverified.example/',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('discovers and maps an authorized property and hides other location mappings', async () => {
      const actor = makeTenantActor();
      const { service, prismaMock } = buildServiceDeps();
      const entries = await service.discoverSites(actor, {connectionId: 'conn-1'});
      expect(entries.some(item => item.mappedId === 'gsc-map-1')).toBe(true);
      prismaMock.googleSearchConsoleProperty.upsert.mockResolvedValueOnce({ id: 'gsc-map-1' });
      const mapped = await service.mapProperty(actor, {
        connectionId: 'conn-1', locationId: 'loc-1', siteUrl: 'sc-domain:meridian.example', isDefault: true,
      });
      expect(mapped.id).toBe('gsc-map-1');
      expect(mapped.locationId).toBe('loc-1');
      const restricted = buildServiceDeps({
        resolveLocationAccessScope: vi.fn().mockResolvedValue({unrestricted: false, allowedLocationIds:['loc-2']}),
      });
      const other = await restricted.service.discoverSites(actor, {});
      expect(other.some(item => item.mappedId === 'gsc-map-1')).toBe(false);
      restricted.prismaMock.googleSearchConsoleProperty.findFirst.mockResolvedValueOnce({ locationId: 'loc-1' });
      await expect(restricted.service.mapProperty(actor, {
        connectionId: 'conn-1', locationId: 'loc-2', siteUrl: 'sc-domain:meridian.example',
      })).rejects.toBeInstanceOf(ForbiddenException);
      expect(restricted.prismaMock.googleSearchConsoleProperty.upsert).not.toHaveBeenCalled();
    });

    it('enforces SELECTED_LOCATIONS and cross-tenant isolation', async () => {
      const { service } = buildServiceDeps({
        resolveLocationAccessScope: vi.fn().mockResolvedValue({
          unrestricted: false,
          allowedLocationIds: ['loc-1'],
        }),
        properties: [
          {
            id: 'map-loc-1',
            organizationId: '22222222-2222-4222-8222-222222222222',
            locationId: 'loc-1',
            googleConnectionId: 'conn-1',
            siteUrl: 'https://loc1.meridian.example/',
            propertyType: 'URL_PREFIX',
            displayName: 'loc1.meridian.example',
            isDefault: false,
            isActive: true,
            location: { id: 'loc-1', name: 'Loc 1' },
            googleConnection: {
              id: 'conn-1',
              status: GoogleConnectionStatus.ACTIVE,
              scopes: [GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE],
            },
          },
          {
            id: 'map-loc-2',
            organizationId: '22222222-2222-4222-8222-222222222222',
            locationId: 'loc-2',
            googleConnectionId: 'conn-1',
            siteUrl: 'https://loc2.meridian.example/',
            propertyType: 'URL_PREFIX',
            displayName: 'loc2.meridian.example',
            isDefault: true,
            isActive: true,
            location: { id: 'loc-2', name: 'Loc 2' },
            googleConnection: {
              id: 'conn-1',
              status: GoogleConnectionStatus.ACTIVE,
              scopes: [GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE],
            },
          },
        ],
      });

      const actor = makeTenantActor();
      await expect(
        service.getOverview(actor, { propertyMappingId: 'map-loc-2' }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      const allowedOverview = await service.getOverview(actor, {
        propertyMappingId: 'map-loc-1',
      });
      expect(allowedOverview.property.id).toBe('map-loc-1');

      const otherTenant = makeTenantActor({
        orgContext: {
          organizationId: '99999999-9999-4999-8999-999999999999',
          role: OrganizationRole.OWNER,
          organizationStatus: OrganizationStatus.ACTIVE,
          isRestricted: false,
        },
      });
      await expect(
        service.getOverview(otherTenant, { propertyMappingId: 'map-loc-1' }),
      ).rejects.toThrow(/No active Search Console property mapped/);
    });

    it('calculates aggregate CTR & comparison deltas accurately, deduplicates in-flight calls, and handles pagination + unsupported Discover query breakdown', async () => {
      const { service, apiClientMock, store } = buildServiceDeps();
      const actor = makeTenantActor();

      // Deduplicate 2 identical concurrent overview calls -> 7 sub-calls total instead of 14
      const [o1, o2] = await Promise.all([
        service.getOverview(actor, { days: '28d' }),
        service.getOverview(actor, { days: '28d' }),
      ]);

      expect(apiClientMock.querySearchAnalytics).toHaveBeenCalledTimes(7);
      expect(o1.kpis.clicks).toBe(600);
      expect(o1.kpis.impressions).toBe(12000);
      expect(o1.kpis.ctr).toBe(0.05);
      expect(o1.kpis.position).toBe(7.2);
      expect(o1.comparisons.clicks.delta).toBe(200);
      expect(o1.comparisons.clicks.deltaPercent).toBe(50);
      // Position improved from 9.5 -> 7.2 => +2.3 improvement
      expect(o1.comparisons.position.delta).toBe(2.3);
      expect(o1.metadata.cached).toBe(false);
      expect(o2.kpis.clicks).toBe(600);

      // Tenant + site hash scoped Redis key
      const keys = Array.from(store.keys());
      expect(
        keys.some((k) =>
          k.startsWith(
            'gsc:v1:org:22222222-2222-4222-8222-222222222222:site:',
          ),
        ),
      ).toBe(true);

      // Subsequent call hits cache without API call
      const o3 = await service.getOverview(actor, { days: '28d' });
      expect(o3.metadata.cached).toBe(true);
      expect(apiClientMock.querySearchAnalytics).toHaveBeenCalledTimes(7);

      // Breakdown with search, sort, and pagination
      const page1 = await service.getDimensionBreakdown(actor, {
        dimension: 'query',
        search: 'e',
        sortBy: 'position',
        sortDir: 'asc',
        page: 1,
        limit: 2,
      });
      expect(page1.supported).toBe(true);
      expect(page1.pagination.totalItems).toBe(3);
      expect(page1.pagination.totalPages).toBe(2);
      expect(page1.rows).toHaveLength(2);
      expect(page1.rows[0]?.key).toBe('meridian coffee shop'); // #3.2 first ascending

      // Honest unsupported notice for Discover + query dimension without fabricating rows
      const discoverQuery = await service.getDimensionBreakdown(actor, {
        dimension: 'query',
        searchType: 'discover',
      });
      expect(discoverQuery.supported).toBe(false);
      expect(discoverQuery.rows).toEqual([]);
      expect(discoverQuery.unsupportedReason).toMatch(/Discover/i);
    });

    it('rejects invalid custom date windows cleanly', async () => {
      const { service, apiClientMock } = buildServiceDeps();
      const actor = makeTenantActor();

      await expect(
        service.getOverview(actor, {
          days: 'custom',
          from: '2026-12-10',
          to: '2026-12-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.getOverview(actor, {
          days: 'custom',
          from: '2024-01-01',
          to: '2026-12-18',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(apiClientMock.querySearchAnalytics).not.toHaveBeenCalled();
    });
  });

  describe('Strict DTO Validation (forbidNonWhitelisted)', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('rejects unknown fields and invalid parameters across Search Console DTOs', async () => {
      await expect(
        pipe.transform(
          {
            connectionId: '11111111-1111-4111-8111-111111111111',
            siteUrl: 'sc-domain:example.com',
            evilField: true,
          },
          { type: 'body', metatype: SearchConsoleMapPropertyDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          {
            connectionId: '11111111-1111-4111-8111-111111111111',
            siteUrl: 'javascript:alert(1)',
          },
          { type: 'body', metatype: SearchConsoleMapPropertyDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          { searchType: 'invalidType' },
          { type: 'query', metatype: SearchConsoleOverviewQueryDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          { dimension: 'query', limit: 999 },
          { type: 'query', metatype: SearchConsoleDimensionQueryDto },
        ),
      ).rejects.toThrow();

      const validConnect = await pipe.transform(
        {
          connectionId: '11111111-1111-4111-8111-111111111111',
          returnPath: '/search-console',
        },
        { type: 'query', metatype: SearchConsoleConnectQueryDto },
      );
      expect(validConnect.returnPath).toBe('/search-console');
    });
  });
});
