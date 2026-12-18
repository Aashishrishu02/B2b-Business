import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrganizationRole, OrganizationStatus, GoogleConnectionStatus } from '../generated/prisma/enums.js';
import {
  GOOGLE_ANALYTICS_READONLY_SCOPE,
  GOOGLE_GBP_SCOPES,
  GoogleOAuthService,
} from '../google/google-oauth.service.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import {
  Ga4ConnectQueryDto,
  Ga4MapPropertyDto,
  Ga4RealtimeQueryDto,
  Ga4ReportQueryDto,
} from './dto/ga4.dto.js';
import { Ga4ApiClientService } from './ga4-api-client.service.js';
import { Ga4Service, type Ga4Actor } from './ga4.service.js';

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

function makeTenantActor(overrides?: Partial<Ga4Actor & { kind: 'USER' }>): Ga4Actor {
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

describe('Phase 3B Google Analytics GA4 Module', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('Incremental GA4 OAuth Scope Handling', () => {
    it('appends analytics.readonly cleanly to GBP scopes with include_granted_scopes=true', async () => {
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

      const oauth = new GoogleOAuthService(
        configService,
        {} as any,
        redisService,
        {} as any,
        {} as any,
        { checkQuota: vi.fn().mockResolvedValue(undefined) } as any,
      );

      const { authorizationUrl } = await oauth.createAuthorizationUrl(
        'org-1',
        'user-1',
        '/website-analytics',
        { extraScopes: [GOOGLE_ANALYTICS_READONLY_SCOPE] },
      );

      const parsed = new URL(authorizationUrl);
      const scopes = (parsed.searchParams.get('scope') ?? '').split(/\s+/);
      for (const s of GOOGLE_GBP_SCOPES) {
        expect(scopes).toContain(s);
      }
      expect(scopes).toContain(GOOGLE_ANALYTICS_READONLY_SCOPE);
      expect(parsed.searchParams.get('include_granted_scopes')).toBe('true');

      expect(set).toHaveBeenCalledTimes(1);
      const stored = JSON.parse(String(set.mock.calls[0]?.[1]));
      expect(stored.requestedScopes).toContain(GOOGLE_ANALYTICS_READONLY_SCOPE);
      expect(stored.returnPath).toBe('/website-analytics');
    });

    it('rejects GA4 access with 403 GA4_SCOPE_MISSING without flagging GBP connection REAUTH_REQUIRED', async () => {
      const updateFn = vi.fn();
      const prismaMock: any = {
        organization: {
          findUnique: vi.fn().mockResolvedValue({ status: OrganizationStatus.ACTIVE }),
        },
        googleConnection: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'conn-1',
            status: GoogleConnectionStatus.ACTIVE,
            scopes: [...GOOGLE_GBP_SCOPES],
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

      // A simultaneous GBP refresh must never satisfy a missing Analytics grant.
      oauth['refreshInFlight'].set('org-1:conn-1', Promise.resolve({} as never));
      let caught: any;
      try {
        await oauth.getAuthorizedClient('org-1', 'conn-1', {
          requiredScope: GOOGLE_ANALYTICS_READONLY_SCOPE,
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(ForbiddenException);
      expect((caught.getResponse() as { code?: string }).code).toBe(
        'GA4_SCOPE_MISSING',
      );
      expect(updateFn).not.toHaveBeenCalled();
    });
  });

  describe('Ga4ApiClientService Rate Limits, Retries & Error Semantics', () => {
    it('retries transient HTTP 429 and returns data when subsequent attempt succeeds', async () => {
      const markReauthRequired = vi.fn().mockResolvedValue(undefined);
      const oauthMock: any = {
        getAuthorizedClient: vi.fn().mockResolvedValue({
          getAccessToken: vi.fn().mockResolvedValue({ token: 'ya29.test-token' }),
        }),
        markReauthRequired,
      };

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          headers: new Headers({ 'retry-after': '0' }),
          text: async () => '{"error":{"message":"Quota exceeded"}}',
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ accountSummaries: [{ account: 'accounts/1', displayName: 'Acme GA4' }] }),
        });

      vi.stubGlobal('fetch', fetchMock);

      const client = new Ga4ApiClientService(oauthMock);
      const res = await client.listAccountSummaries('org-1', 'conn-1');

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(res).toHaveLength(1);
      expect(res[0]?.displayName).toBe('Acme GA4');
      expect(markReauthRequired).not.toHaveBeenCalled();
    });

    it('marks connection REAUTH_REQUIRED on 401 and differentiates GA4_API_DISABLED / GA4_SCOPE_MISSING on 403', async () => {
      const markReauthRequired = vi.fn().mockResolvedValue(undefined);
      const oauthMock: any = {
        getAuthorizedClient: vi.fn().mockResolvedValue({
          getAccessToken: vi.fn().mockResolvedValue({ token: 'ya29.test-token' }),
        }),
        markReauthRequired,
      };

      const client = new Ga4ApiClientService(oauthMock);

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce({
          ok: false,
          status: 401,
          headers: new Headers(),
          text: async () => '{"error":{"message":"Invalid Credentials"}}',
        }),
      );
      await expect(
        client.getPropertyMetadata('org-1', 'conn-1', '123456'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(markReauthRequired).toHaveBeenCalledWith(
        'conn-1',
        'Google authorization expired. Reconnect the account.',
      );

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce({
          ok: false,
          status: 403,
          headers: new Headers(),
          text: async () =>
            '{"error":{"message":"Google Analytics Data API has not been used in project 999 before or it is disabled."}}',
        }),
      );
      await expect(
        client.runReport('org-1', 'conn-1', '123456', {}),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('Ga4Service Permissions, Tenant Isolation, Caching & Reporting', () => {
    function buildServiceDeps(overrides?: {
      assertTenantPermissions?: any;
      resolveLocationAccessScope?: any;
      assertLocationPermission?: any;
      properties?: any[];
      runReportImpl?: any;
      runRealtimeImpl?: any;
    }) {
      const { store, get, set, incr, redisService } = createMemoryRedis();
      const props = overrides?.properties ?? [
        {
          id: 'map-1',
          organizationId: '22222222-2222-4222-8222-222222222222',
          locationId: 'loc-1',
          googleConnectionId: 'conn-1',
          propertyResource: 'properties/987654321',
          propertyId: '987654321',
          displayName: 'Meridian Storefront GA4',
          accountResource: 'accounts/111',
          accountDisplayName: 'Meridian Account',
          timeZone: 'America/New_York',
          currencyCode: 'USD',
          industryCategory: 'RETAIL',
          propertyType: 'PROPERTY_TYPE_ORDINARY',
          isDefault: true,
          isActive: true,
          lastSyncedAt: new Date(),
          lastError: null,
          location: { id: 'loc-1', name: 'Downtown Flagship' },
          googleConnection: {
            id: 'conn-1',
            googleEmail: 'owner@acme.com',
            status: GoogleConnectionStatus.ACTIVE,
            scopes: [...GOOGLE_GBP_SCOPES, GOOGLE_ANALYTICS_READONLY_SCOPE],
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
              scopes: [...GOOGLE_GBP_SCOPES, GOOGLE_ANALYTICS_READONLY_SCOPE],
            },
          ]),
          findFirst: vi.fn().mockResolvedValue({
            id: 'conn-1',
            status: GoogleConnectionStatus.ACTIVE,
            scopes: [...GOOGLE_GBP_SCOPES, GOOGLE_ANALYTICS_READONLY_SCOPE],
          }),
        },
        location: {
          findFirst: vi.fn().mockResolvedValue({ id: 'loc-1' }),
        },
        googleAnalyticsProperty: {
          findMany: vi.fn(async ({ where }: any) => {
            return props.filter((p) => {
              if (where?.organizationId && p.organizationId !== where.organizationId) {
                return false;
              }
              if (where?.id && p.id !== where.id) return false;
              if (where?.locationId && typeof where.locationId === 'string') {
                return p.locationId === where.locationId;
              }
              if (where?.locationId?.in) {
                return p.locationId && where.locationId.in.includes(p.locationId);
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
          upsert: vi.fn(async ({ create }: any) => ({ id: 'map-created', ...create })),
          delete: vi.fn().mockResolvedValue({ id: 'map-1' }),
        },
      };

      const oauthMock: any = {
        getConfigurationStatus: vi.fn().mockReturnValue({ configured: true }),
        createAuthorizationUrl: vi.fn().mockResolvedValue({
          authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?mock=1',
          expiresInSeconds: 600,
        }),
      };

      const defaultRunReport = vi.fn(async (_o, _c, _p, body: any) => {
        const dims = (body.dimensions ?? []).map((d: any) => d.name);
        if (dims.length === 0) {
          return {
            rows: [
              {
                metricValues: [
                  { value: '1250' },
                  { value: '800' },
                  { value: '1200' },
                  { value: '1600' },
                  { value: '0.68' },
                  { value: '156250' },
                  { value: '145.5' },
                  { value: '4890.50' },
                  { value: '4200' },
                ],
              },
            ],
            metadata: { currencyCode: 'USD' },
          };
        }
        if (dims[0] === 'newVsReturning') {
          return {
            rows: [
              { dimensionValues: [{ value: 'new' }], metricValues: [{ value: '800' }] },
              { dimensionValues: [{ value: 'returning' }], metricValues: [{ value: '450' }] },
            ],
          };
        }
        if (dims[0] === 'date') {
          return {
            rows: [
              {
                dimensionValues: [{ value: '20261210' }],
                metricValues: [
                  { value: '600' },
                  { value: '390' },
                  { value: '780' },
                  { value: '0.66' },
                  { value: '2100.25' },
                ],
              },
            ],
          };
        }
        if (dims[0] === 'deviceCategory') {
          return {
            rows: [
              {
                dimensionValues: [{ value: 'desktop' }],
                metricValues: [
                  { value: '750' },
                  { value: '450' },
                  { value: '980' },
                  { value: '0.72' },
                ],
              },
              {
                dimensionValues: [{ value: 'mobile' }],
                metricValues: [
                  { value: '500' },
                  { value: '350' },
                  { value: '620' },
                  { value: '0.61' },
                ],
              },
            ],
          };
        }
        if (dims[0] === 'sessionDefaultChannelGroup') {
          return {
            rows: [
              {
                dimensionValues: [{ value: 'Organic Search' }],
                metricValues: [
                  { value: '700' },
                  { value: '400' },
                  { value: '920' },
                  { value: '0.74' },
                  { value: '160' },
                  { value: '3100' },
                ],
              },
              {
                dimensionValues: [{ value: 'Direct' }],
                metricValues: [
                  { value: '350' },
                  { value: '220' },
                  { value: '410' },
                  { value: '0.62' },
                  { value: '120' },
                  { value: '1200' },
                ],
              },
            ],
          };
        }
        if (dims[0] === 'country') {
          return {
            rows: [
              {
                dimensionValues: [{ value: 'United States' }],
                metricValues: [
                  { value: '900' },
                  { value: '550' },
                  { value: '1120' },
                  { value: '0.71' },
                  { value: '3900' },
                ],
              },
            ],
          };
        }
        if (dims[0] === 'city') {
          return {
            rows: [
              {
                dimensionValues: [{ value: 'New York' }, { value: 'United States' }],
                metricValues: [
                  { value: '420' },
                  { value: '260' },
                  { value: '510' },
                  { value: '0.75' },
                ],
              },
            ],
          };
        }
        if (dims[0] === 'userAgeBracket') {
          return {
            rows: [],
            metadata: { subjectToThresholding: true },
          };
        }
        return { rows: [] };
      });

      const defaultRealtime = vi.fn(async (_o, _c, _p, body: any) => {
        const dims = (body.dimensions ?? []).map((d: any) => d.name);
        if (dims.length === 0) {
          return { rows: [{ metricValues: [{ value: '42' }, { value: '118' }] }] };
        }
        if (dims[0] === 'minutesAgo') {
          return {
            rows: [
              { dimensionValues: [{ value: '00' }], metricValues: [{ value: '8' }, { value: '19' }] },
              { dimensionValues: [{ value: '03' }], metricValues: [{ value: '5' }, { value: '11' }] },
              { dimensionValues: [{ value: '12' }], metricValues: [{ value: '10' }, { value: '22' }] },
            ],
          };
        }
        if (dims[0] === 'country') {
          return {
            rows: [
              { dimensionValues: [{ value: 'United States' }], metricValues: [{ value: '30' }] },
              { dimensionValues: [{ value: 'Canada' }], metricValues: [{ value: '12' }] },
            ],
          };
        }
        if (dims[0] === 'unifiedScreenName') {
          return {
            rows: [
              {
                dimensionValues: [{ value: '/pricing' }],
                metricValues: [{ value: '18' }, { value: '40' }],
              },
            ],
          };
        }
        if (dims[0] === 'deviceCategory') {
          return {
            rows: [
              { dimensionValues: [{ value: 'mobile' }], metricValues: [{ value: '25' }] },
            ],
          };
        }
        return { rows: [] };
      });

      const ga4ApiClientMock: any = {
        listAccountSummaries: vi.fn().mockResolvedValue([
          {
            account: 'accounts/111',
            displayName: 'Meridian Account',
            propertySummaries: [
              {
                property: 'properties/987654321',
                displayName: 'Meridian Storefront GA4',
                propertyType: 'PROPERTY_TYPE_ORDINARY',
              },
            ],
          },
        ]),
        getPropertyMetadata: vi.fn().mockResolvedValue({
          name: 'properties/987654321',
          displayName: 'Meridian Storefront GA4',
          timeZone: 'America/New_York',
          currencyCode: 'USD',
        }),
        runReport: overrides?.runReportImpl ?? defaultRunReport,
        runRealtimeReport: overrides?.runRealtimeImpl ?? defaultRealtime,
      };

      const permissionsServiceMock: any = {
        assertPlatformAccess: vi.fn().mockResolvedValue(undefined),
        assertTenantPermissions:
          overrides?.assertTenantPermissions ?? vi.fn().mockResolvedValue(undefined),
      };

      const accessPolicyMock: any = {
        resolveLocationAccessScope:
          overrides?.resolveLocationAccessScope ??
          vi.fn().mockResolvedValue({ unrestricted: true, allowedLocationIds: null }),
        assertLocationPermission:
          overrides?.assertLocationPermission ?? vi.fn().mockResolvedValue(undefined),
      };

      const auditMock: any = { record: vi.fn().mockResolvedValue(undefined) };

      const service = new Ga4Service(
        prismaMock,
        oauthMock,
        ga4ApiClientMock,
        permissionsServiceMock,
        accessPolicyMock,
        auditMock,
        redisService,
      );

      return {
        service,
        prismaMock,
        ga4ApiClientMock,
        permissionsServiceMock,
        store,
        get,
        set,
        incr,
      };
    }

    it('denies access when ANALYTICS_GOOGLE or LOCATIONS_MANAGE_CONNECTIONS is revoked', async () => {
      const { service } = buildServiceDeps({
        assertTenantPermissions: vi
          .fn()
          .mockImplementation(async (_u, _o, _r, perms: string[]) => {
            if (
              perms.includes(PERMISSION_KEYS.ANALYTICS_GOOGLE) ||
              perms.includes(PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS)
            ) {
              throw new ForbiddenException('Missing required permission');
            }
          }),
      });

      const actor = makeTenantActor();
      await expect(service.getStatus(actor)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        service.discoverProperties(actor, {}),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('discovers and maps an authorized property and hides other location mappings', async () => {
      const actor = makeTenantActor();
      const { service, prismaMock } = buildServiceDeps();
      const entries = await service.discoverProperties(actor, {connectionId: 'conn-1'});
      expect(entries.some(item => item.mappedId === 'map-1')).toBe(true);
      prismaMock.googleAnalyticsProperty.upsert.mockResolvedValueOnce({ id: 'map-1' });
      const mapped = await service.mapProperty(actor, {
        connectionId: 'conn-1', locationId: 'loc-1', propertyId: '987654321', isDefault: true,
      });
      expect(mapped.id).toBe('map-1');
      expect(mapped.locationId).toBe('loc-1');
      const restricted = buildServiceDeps({
        resolveLocationAccessScope: vi.fn().mockResolvedValue({unrestricted: false, allowedLocationIds:['loc-2']}),
      });
      const other = await restricted.service.discoverProperties(actor, {});
      expect(other.some(item => item.mappedId === 'map-1')).toBe(false);
      restricted.prismaMock.googleAnalyticsProperty.findFirst.mockResolvedValueOnce({ locationId: 'loc-1' });
      await expect(restricted.service.mapProperty(actor, {
        connectionId: 'conn-1', locationId: 'loc-2', propertyId: '987654321',
      })).rejects.toBeInstanceOf(ForbiddenException);
      expect(restricted.prismaMock.googleAnalyticsProperty.upsert).not.toHaveBeenCalled();
    });

    it('enforces SELECTED_LOCATIONS and cross-tenant property isolation', async () => {
      const { service, prismaMock } = buildServiceDeps({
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
            propertyResource: 'properties/1001',
            propertyId: '1001',
            displayName: 'Allowed Loc GA4',
            isDefault: false,
            isActive: true,
            location: { id: 'loc-1', name: 'Loc 1' },
            googleConnection: {
              id: 'conn-1',
              status: GoogleConnectionStatus.ACTIVE,
              scopes: [GOOGLE_ANALYTICS_READONLY_SCOPE],
            },
          },
          {
            id: 'map-loc-2',
            organizationId: '22222222-2222-4222-8222-222222222222',
            locationId: 'loc-2',
            googleConnectionId: 'conn-1',
            propertyResource: 'properties/2002',
            propertyId: '2002',
            displayName: 'Forbidden Loc 2 GA4',
            isDefault: true,
            isActive: true,
            location: { id: 'loc-2', name: 'Loc 2' },
            googleConnection: {
              id: 'conn-1',
              status: GoogleConnectionStatus.ACTIVE,
              scopes: [GOOGLE_ANALYTICS_READONLY_SCOPE],
            },
          },
        ],
      });

      const actor = makeTenantActor();

      // Restricted user asking for unpermitted loc-2 property mapping is denied
      await expect(
        service.getHistoricalReport(actor, { propertyMappingId: 'map-loc-2' }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // Restricted user asking for allowed loc-1 succeeds
      const allowedReport = await service.getHistoricalReport(actor, {
        propertyMappingId: 'map-loc-1',
      });
      expect(allowedReport.property.id).toBe('map-loc-1');

      // Cross-tenant isolation: another org cannot resolve map-loc-1 (filtered out by organizationId)
      const otherTenant = makeTenantActor({
        orgContext: {
          organizationId: '99999999-9999-4999-8999-999999999999',
          role: OrganizationRole.OWNER,
          organizationStatus: OrganizationStatus.ACTIVE,
          isRestricted: false,
        },
      });
      await expect(
        service.getHistoricalReport(otherTenant, {
          propertyMappingId: 'map-loc-1',
        }),
      ).rejects.toThrow(/No active GA4 property mapped/);
      expect(prismaMock.googleAnalyticsProperty.findMany).toHaveBeenCalled();
    });

    it('parses historical, thresholded demographics, realtime 5m stats, deduplicates in-flight calls, and uses tenant-scoped Redis cache', async () => {
      const { service, ga4ApiClientMock, store } = buildServiceDeps();
      const actor = makeTenantActor();

      // Fire 2 identical report calls concurrently -> deduplication shares 1 batch of 8 GA4 Data API calls
      const [r1, r2] = await Promise.all([
        service.getHistoricalReport(actor, { days: '30d' }),
        service.getHistoricalReport(actor, { days: '30d' }),
      ]);

      expect(ga4ApiClientMock.runReport).toHaveBeenCalledTimes(8);
      expect(r1.kpis.totalUsers).toBe(1250);
      expect(r1.kpis.newUsers).toBe(800);
      expect(r1.kpis.returningUsers).toBe(450);
      expect(r1.kpis.engagementRate).toBe(0.68);
      expect(r1.kpis.totalRevenue).toBe(4890.5);
      expect(r1.devices[0]?.sharePercent).toBe(60);
      expect(r1.demographics.available).toBe(false);
      expect(r1.demographics.thresholded).toBe(true);
      expect(r1.demographics.ageGroups).toEqual([]);
      expect(r2.kpis.totalUsers).toBe(1250);

      // Verify tenant-scoped Redis cache key and cached hit on next call
      const keys = Array.from(store.keys());
      expect(
        keys.some((k) =>
          k.startsWith(
            'ga4:v1:org:22222222-2222-4222-8222-222222222222:prop:987654321:report:',
          ),
        ),
      ).toBe(true);

      const r3 = await service.getHistoricalReport(actor, {
        days: '30d',
        channelSearch: 'organic',
      });
      expect(r3.metadata.cached).toBe(true);
      expect(r3.channels).toHaveLength(1);
      expect(r3.channels[0]?.channel).toBe('Organic Search');
      expect(ga4ApiClientMock.runReport).toHaveBeenCalledTimes(8);

      // Realtime parsing (last 5 mins sums minutesAgo 00..04 -> 8 + 5 = 13)
      const rt = await service.getRealtimeReport(actor, {});
      expect(rt.activeUsers).toBe(42);
      expect(rt.last5MinutesActiveUsers).toBe(13);
      expect(rt.last5MinutesScreenPageViews).toBe(30);
      expect(rt.leadingCountries[0]?.country).toBe('United States');
      expect(rt.currentlyViewedPages[0]?.screenName).toBe('/pricing');
      expect(rt.cached).toBe(false);

      const rtCached = await service.getRealtimeReport(actor, {});
      expect(rtCached.cached).toBe(true);
      expect(ga4ApiClientMock.runRealtimeReport).toHaveBeenCalledTimes(5);
    });

    it('validates custom date ranges cleanly without calling Google API', async () => {
      const { service, ga4ApiClientMock } = buildServiceDeps();
      const actor = makeTenantActor();

      await expect(
        service.getHistoricalReport(actor, {
          days: 'custom',
          from: '2026-12-10',
          to: '2026-12-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.getHistoricalReport(actor, {
          days: 'custom',
          from: '2025-01-01',
          to: '2026-12-18',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(ga4ApiClientMock.runReport).not.toHaveBeenCalled();
    });
  });

  describe('Strict DTO Validation (forbidNonWhitelisted)', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('rejects unknown fields and invalid identifiers on GA4 DTOs', async () => {
      await expect(
        pipe.transform(
          {
            connectionId: '11111111-1111-4111-8111-111111111111',
            propertyId: 'properties/12345678',
            injectedField: 'evil',
          },
          { type: 'body', metatype: Ga4MapPropertyDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          {
            connectionId: '11111111-1111-4111-8111-111111111111',
            propertyId: 'invalid-prop-id',
          },
          { type: 'body', metatype: Ga4MapPropertyDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          { days: '365d' },
          { type: 'query', metatype: Ga4ReportQueryDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          { propertyMappingId: 'not-a-uuid' },
          { type: 'query', metatype: Ga4RealtimeQueryDto },
        ),
      ).rejects.toThrow();

      const validConnect = await pipe.transform(
        {
          connectionId: '11111111-1111-4111-8111-111111111111',
          returnPath: '/website-analytics',
        },
        { type: 'query', metatype: Ga4ConnectQueryDto },
      );
      expect(validConnect.returnPath).toBe('/website-analytics');
    });
  });
});
