import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  AuditActorType,
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PlatformAdminStatus,
  PlatformRole,
  RankingCheckFrequency,
  RankingDeviceType,
  RankingProviderType,
  RankingTaskStatus,
  UserStatus,
} from '../generated/prisma/enums.js';
import {
  AddRankingKeywordsDto,
  CreateRankingProjectDto,
} from './dto/ranking.dto.js';
import { DataForSeoRankingAdapter } from './providers/dataforseo-ranking.adapter.js';
import { RankingProviderRegistry } from './providers/ranking-provider.registry.js';
import { SerpApiRankingAdapter } from './providers/serpapi-ranking.adapter.js';
import { RankingService, type RankingActor } from './ranking.service.js';

function makeActor(overrides?: Partial<RankingActor>): RankingActor {
  const orgContext: OrganizationContext = {
    organizationId: '11111111-1111-4111-8111-111111111111',
    organizationName: 'Alpha Bistro',
    organizationSlug: 'alpha-bistro',
    organizationStatus: OrganizationStatus.ACTIVE,
    organizationType: OrganizationType.BUSINESS,
    membershipId: '22222222-2222-4222-8222-222222222222',
    role: OrganizationRole.OWNER,
    locationAccessMode: 'ALL_LOCATIONS',
  };
  return {
    kind: 'USER',
    userId: '33333333-3333-4333-8333-333333333333',
    orgContext,
    ipAddress: '127.0.0.1',
    userAgent: 'vitest',
    ...overrides,
  } as RankingActor;
}

function makeConfigService(values: Record<string, string | undefined>) {
  return {
    get: vi.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('Phase 3E — Local Search Ranking', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';
    delete process.env.RANKING_PROVIDER;
    delete process.env.DATAFORSEO_LOGIN;
    delete process.env.DATAFORSEO_PASSWORD;
    delete process.env.SERPAPI_API_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('rejects unknown DTO fields and invalid website domains via strict ValidationPipe', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    await expect(
      pipe.transform(
        {
          projectName: 'Austin SEO',
          businessType: 'Restaurant',
          websiteDomain: 'alphabistro.com',
          searchLocation: 'Austin, Texas',
          unexpectedProp: 'injected',
        },
        { type: 'body', metatype: CreateRankingProjectDto },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      pipe.transform(
        {
          projectName: 'Austin SEO',
          businessType: 'Restaurant',
          websiteDomain: 'not a valid domain',
          searchLocation: 'Austin, Texas',
        },
        { type: 'body', metatype: CreateRankingProjectDto },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      pipe.transform(
        {
          keywords: ['best pizza'],
          extra: true,
        },
        { type: 'body', metatype: AddRankingKeywordsDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('creates a ranking project, enforces configurable project/keyword limits, and deduplicates keywords', async () => {
    const now = new Date('2026-12-18T10:00:00.000Z');
    const createdProject = {
      id: '44444444-4444-4444-8444-444444444444',
      organizationId: '11111111-1111-4111-8111-111111111111',
      locationId: '55555555-5555-4555-8555-555555555555',
      location: {
        id: '55555555-5555-4555-8555-555555555555',
        name: 'Downtown',
      },
      projectName: 'Downtown Austin SEO',
      businessType: 'Restaurant',
      websiteDomain: 'alphabistro.com',
      googleRegion: 'google.com',
      languageCode: 'en',
      countryCode: 'us',
      deviceType: RankingDeviceType.MOBILE,
      searchLocation: 'Austin, Texas',
      latitude: null,
      longitude: null,
      checkFrequency: RankingCheckFrequency.WEEKLY,
      timezone: 'America/Chicago',
      nextCheckAt: new Date('2026-12-25T10:00:00.000Z'),
      lastCheckedAt: null,
      lastTaskStatus: null,
      lastError: null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      keywords: [
        { isActive: true, currentPosition: null },
        { isActive: true, currentPosition: null },
      ],
    };

    const prisma = {
      location: {
        findFirst: vi.fn().mockResolvedValue({
          id: '55555555-5555-4555-8555-555555555555',
        }),
      },
      rankingProject: {
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockResolvedValue(createdProject),
        findFirst: vi.fn().mockResolvedValue(createdProject),
      },
      rankingKeyword: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'kw-1',
            projectId: createdProject.id,
            keyword: 'brunch austin',
            isActive: true,
            currentPosition: null,
            previousPosition: null,
            positionChange: null,
            bestPosition: null,
            localPackPosition: null,
            matchedUrl: null,
            providerName: null,
            lastCheckedAt: null,
            createdAt: now,
          },
          {
            id: 'kw-2',
            projectId: createdProject.id,
            keyword: 'patio dining austin',
            isActive: true,
            currentPosition: null,
            previousPosition: null,
            positionChange: null,
            bestPosition: null,
            localPackPosition: null,
            matchedUrl: null,
            providerName: null,
            lastCheckedAt: null,
            createdAt: now,
          },
        ]),
      },
      rankingCheckResult: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      rankingTask: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as any;

    const config = makeConfigService({
      RANKING_MAX_PROJECTS_PER_ORG: '1',
      RANKING_MAX_KEYWORDS_PER_PROJECT: '3',
    });
    const registry = new RankingProviderRegistry(
      config,
      new DataForSeoRankingAdapter(config),
      new SerpApiRankingAdapter(config),
    );
    const permissionsService = {
      assertTenantPermissions: vi.fn().mockResolvedValue(undefined),
    } as any;
    const accessPolicy = {
      resolveLocationAccessScope: vi
        .fn()
        .mockResolvedValue({ unrestricted: true, allowedLocationIds: null }),
      assertLocationPermission: vi.fn().mockResolvedValue(undefined),
    } as any;
    const auditService = {
      record: vi.fn().mockResolvedValue(undefined),
    } as any;

    const service = new RankingService(
      prisma,
      config,
      registry,
      permissionsService,
      accessPolicy,
      auditService,
    );

    const detail = await service.createProject(makeActor(), {
      projectName: 'Downtown Austin SEO',
      businessType: 'Restaurant',
      websiteDomain: 'https://www.AlphaBistro.com/menu',
      locationId: '55555555-5555-4555-8555-555555555555',
      searchLocation: 'Austin, Texas',
      checkFrequency: RankingCheckFrequency.WEEKLY,
      timezone: 'America/Chicago',
      keywords: ['brunch austin', 'Brunch Austin', 'patio dining austin'],
    });

    expect(detail.providerStatus.mode).toBe('UNCONFIGURED');
    expect(prisma.rankingProject.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          websiteDomain: 'alphabistro.com',
          keywords: {
            create: [
              {
                organizationId: '11111111-1111-4111-8111-111111111111',
                keyword: 'brunch austin',
                isActive: true,
              },
              {
                organizationId: '11111111-1111-4111-8111-111111111111',
                keyword: 'patio dining austin',
                isActive: true,
              },
            ],
          },
        }),
      }),
    );

    prisma.rankingProject.count.mockResolvedValue(1);
    await expect(
      service.createProject(makeActor(), {
        projectName: 'Second Project',
        businessType: 'Restaurant',
        websiteDomain: 'alphabistro.com',
        searchLocation: 'Austin, Texas',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses fake manual checks when no live provider is configured and reports unconfigured honestly', async () => {
    const project = {
      id: '44444444-4444-4444-8444-444444444444',
      organizationId: '11111111-1111-4111-8111-111111111111',
      locationId: null,
      location: null,
      checkFrequency: RankingCheckFrequency.DAILY,
    };

    const prisma = {
      rankingProject: {
        findFirst: vi.fn().mockResolvedValue(project),
        update: vi.fn().mockResolvedValue(project),
      },
      rankingTask: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'task-1',
          projectId: project.id,
          organizationId: project.organizationId,
          project: {
            ...project,
            creatorActorType: AuditActorType.PLATFORM_ADMIN,
            createdByUserId: null,
            createdByAdminId: 'admin-1',
            keywords: [{ id: 'kw-1', keyword: 'bistro austin' }],
          },
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      organization: {
        findUnique: vi.fn().mockResolvedValue({
          id: project.organizationId,
          status: OrganizationStatus.ACTIVE,
        }),
      },
      platformAdmin: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'admin-1',
          role: PlatformRole.SUPER_ADMIN,
          status: PlatformAdminStatus.ACTIVE,
        }),
      },
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as any;

    const config = makeConfigService({});
    const registry = new RankingProviderRegistry(
      config,
      new DataForSeoRankingAdapter(config),
      new SerpApiRankingAdapter(config),
    );
    const service = new RankingService(
      prisma,
      config,
      registry,
      {
        assertTenantPermissions: vi.fn().mockResolvedValue(undefined),
        assertPlatformAccess: vi.fn().mockResolvedValue(undefined),
      } as any,
      {
        resolveLocationAccessScope: vi
          .fn()
          .mockResolvedValue({ unrestricted: true, allowedLocationIds: null }),
      } as any,
      { record: vi.fn() } as any,
    );

    await expect(
      service.triggerProjectCheck(makeActor(), project.id),
    ).rejects.toThrow(ServiceUnavailableException);

    prisma.rankingProject.findMany = vi.fn();
    expect(await service.processDueScheduledChecks()).toBe(0);
    expect(prisma.rankingProject.findMany).not.toHaveBeenCalled();

    await service.executeCheckTask('task-1');

    expect(prisma.rankingTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'task-1' },
        data: expect.objectContaining({
          status: RankingTaskStatus.PROVIDER_UNCONFIGURED,
          providerName: RankingProviderType.NONE,
        }),
      }),
    );
  });

  it('prevents duplicate rank check jobs via active task guard and Redis NX lock', async () => {
    const project = {
      id: '44444444-4444-4444-8444-444444444444',
      organizationId: '11111111-1111-4111-8111-111111111111',
      locationId: null,
      keywords: [{ id: 'kw-1' }],
    };

    const prisma = {
      rankingProject: {
        findFirst: vi.fn().mockResolvedValue(project),
      },
      rankingTask: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'existing-task',
          status: RankingTaskStatus.RUNNING,
        }),
      },
    } as any;

    process.env.RANKING_PROVIDER = 'mock';
    const config = makeConfigService({ RANKING_PROVIDER: 'mock' });
    const registry = new RankingProviderRegistry(
      config,
      new DataForSeoRankingAdapter(config),
      new SerpApiRankingAdapter(config),
    );
    const redisService = {
      getClient: vi.fn().mockReturnValue({
        status: 'ready',
        set: vi.fn().mockResolvedValue(null),
      }),
    } as any;

    const service = new RankingService(
      prisma,
      config,
      registry,
      {
        assertTenantPermissions: vi.fn().mockResolvedValue(undefined),
        assertPlatformAccess: vi.fn().mockResolvedValue(undefined),
      } as any,
      {
        resolveLocationAccessScope: vi
          .fn()
          .mockResolvedValue({ unrestricted: true, allowedLocationIds: null }),
      } as any,
      { record: vi.fn() } as any,
      { add: vi.fn() } as any,
      redisService,
    );

    await expect(
      service.triggerProjectCheck(makeActor(), project.id),
    ).rejects.toThrow(ConflictException);

    // Clear active task so Redis NX lock path runs
    prisma.rankingTask.findFirst.mockResolvedValue(null);
    await expect(
      service.triggerProjectCheck(makeActor(), project.id),
    ).rejects.toThrow(ConflictException);
  });

  it('executes deterministic mock check task and records position delta, best position, and history', async () => {
    process.env.RANKING_PROVIDER = 'mock';
    const config = makeConfigService({ RANKING_PROVIDER: 'mock' });
    const registry = new RankingProviderRegistry(
      config,
      new DataForSeoRankingAdapter(config),
      new SerpApiRankingAdapter(config),
    );
    const resolved = registry.resolveProvider();
    expect(resolved.status.mode).toBe('MOCK_TEST');
    expect(resolved.adapter).not.toBeNull();

    const expected = await resolved.adapter!.checkKeywordRank({
      keyword: 'tacos austin',
      targetDomain: 'alphabistro.com',
      googleRegion: 'google.com',
      languageCode: 'en',
      countryCode: 'us',
      deviceType: RankingDeviceType.MOBILE,
      searchLocation: 'Austin, Texas',
    });

    const project = {
      id: '44444444-4444-4444-8444-444444444444',
      organizationId: '11111111-1111-4111-8111-111111111111',
      locationId: null,
      websiteDomain: 'alphabistro.com',
      googleRegion: 'google.com',
      languageCode: 'en',
      countryCode: 'us',
      deviceType: RankingDeviceType.MOBILE,
      searchLocation: 'Austin, Texas',
      latitude: null,
      longitude: null,
      checkFrequency: RankingCheckFrequency.MANUAL,
      creatorActorType: AuditActorType.PLATFORM_ADMIN,
      createdByUserId: null,
      createdByAdminId: 'admin-1',
      keywords: [
        {
          id: 'kw-1',
          keyword: 'tacos austin',
          currentPosition: 18,
          bestPosition: 12,
        },
      ],
    };

    const prisma = {
      organization: {
        findUnique: vi.fn().mockResolvedValue({
          id: project.organizationId,
          status: OrganizationStatus.ACTIVE,
        }),
      },
      platformAdmin: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'admin-1',
          role: PlatformRole.SUPER_ADMIN,
          status: PlatformAdminStatus.ACTIVE,
        }),
      },
      rankingTask: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'task-mock-1',
          projectId: project.id,
          organizationId: project.organizationId,
          project,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      rankingKeyword: {
        update: vi.fn().mockResolvedValue({}),
      },
      rankingCheckResult: {
        create: vi.fn().mockResolvedValue({}),
      },
      rankingProject: {
        update: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as any;

    const service = new RankingService(
      prisma,
      config,
      registry,
      {
        assertTenantPermissions: vi.fn(),
        assertPlatformAccess: vi.fn().mockResolvedValue(undefined),
      } as any,
      {} as any,
      { record: vi.fn() } as any,
    );

    await service.executeCheckTask('task-mock-1');

    const expectedDelta =
      expected.position !== null ? 18 - expected.position : null;
    const expectedBest =
      expected.position !== null ? Math.min(12, expected.position) : 12;

    expect(prisma.rankingKeyword.update).toHaveBeenCalledWith({
      where: { id: 'kw-1' },
      data: expect.objectContaining({
        previousPosition: 18,
        currentPosition: expected.position,
        positionChange: expectedDelta,
        bestPosition: expectedBest,
        providerName: RankingProviderType.MOCK,
      }),
    });
    expect(prisma.rankingCheckResult.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        keywordId: 'kw-1',
        isMockData: true,
        providerName: RankingProviderType.MOCK,
      }),
    });
    expect(prisma.rankingTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'task-mock-1' },
        data: expect.objectContaining({
          status: RankingTaskStatus.COMPLETED,
          keywordsChecked: 1,
          keywordsFailed: 0,
        }),
      }),
    );
  });

  it('disables scheduled project when creator ranking permissions are revoked before background run', async () => {
    const project = {
      id: 'proj-revoked',
      organizationId: '11111111-1111-4111-8111-111111111111',
      locationId: null,
      checkFrequency: RankingCheckFrequency.DAILY,
      creatorActorType: AuditActorType.USER,
      createdByUserId: '33333333-3333-4333-8333-333333333333',
      keywords: [{ id: 'kw-1', keyword: 'austin diner' }],
    };

    const prisma = {
      organization: {
        findUnique: vi.fn().mockResolvedValue({
          id: project.organizationId,
          name: 'Alpha',
          slug: 'alpha',
          status: OrganizationStatus.ACTIVE,
          type: OrganizationType.BUSINESS,
        }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: project.createdByUserId,
          status: UserStatus.ACTIVE,
        }),
      },
      organizationMembership: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'mem-1',
          role: OrganizationRole.MANAGER,
          status: MembershipStatus.ACTIVE,
          locationAccessMode: 'ALL_LOCATIONS',
        }),
      },
      rankingTask: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'task-revoked',
          projectId: project.id,
          organizationId: project.organizationId,
          project,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      rankingProject: {
        update: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as any;

    const config = makeConfigService({});
    const registry = new RankingProviderRegistry(
      config,
      new DataForSeoRankingAdapter(config),
      new SerpApiRankingAdapter(config),
    );
    const service = new RankingService(
      prisma,
      config,
      registry,
      {
        assertTenantPermissions: vi
          .fn()
          .mockRejectedValue(new ForbiddenException('Permission revoked')),
      } as any,
      {} as any,
      { record: vi.fn() } as any,
    );

    await expect(service.executeCheckTask('task-revoked')).rejects.toThrow(
      ForbiddenException,
    );

    expect(prisma.rankingProject.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'proj-revoked' },
        data: expect.objectContaining({
          isActive: false,
          nextCheckAt: null,
          lastTaskStatus: RankingTaskStatus.FAILED,
        }),
      }),
    );
  });

  it('enforces cross-tenant isolation, location access boundaries, and formula-safe CSV export permissions', async () => {
    const prisma = {
      rankingProject: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      rankingKeyword: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as any;

    const config = makeConfigService({});
    const registry = new RankingProviderRegistry(
      config,
      new DataForSeoRankingAdapter(config),
      new SerpApiRankingAdapter(config),
    );
    const permissionsService = {
      assertTenantPermissions: vi.fn().mockResolvedValue(undefined),
      assertPlatformAccess: vi.fn().mockResolvedValue(undefined),
    } as any;
    const accessPolicy = {
      resolveLocationAccessScope: vi.fn().mockResolvedValue({
        unrestricted: false,
        allowedLocationIds: ['loc-allowed'],
      }),
      assertLocationPermission: vi.fn().mockResolvedValue(undefined),
    } as any;

    const service = new RankingService(
      prisma,
      config,
      registry,
      permissionsService,
      accessPolicy,
      { record: vi.fn() } as any,
    );

    // Cross-tenant lookup returns 404
    await expect(
      service.getProjectDetail(makeActor(), 'other-org-project', {}),
    ).rejects.toThrow(NotFoundException);

    // Assigned to a disallowed location returns 403
    prisma.rankingProject.findFirst.mockResolvedValue({
      id: 'proj-loc-2',
      organizationId: '11111111-1111-4111-8111-111111111111',
      locationId: 'loc-forbidden',
      location: { id: 'loc-forbidden', name: 'Forbidden Branch' },
      projectName: 'Secret Branch SEO',
      businessType: 'Clinic',
      websiteDomain: 'clinic.com',
      googleRegion: 'google.com',
      languageCode: 'en',
      countryCode: 'us',
      deviceType: RankingDeviceType.DESKTOP,
      searchLocation: 'Dallas, TX',
      checkFrequency: RankingCheckFrequency.MANUAL,
      timezone: 'UTC',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    accessPolicy.assertLocationPermission.mockRejectedValueOnce(
      new ForbiddenException('Location access denied'),
    );

    await expect(
      service.getProjectDetail(makeActor(), 'proj-loc-2', {}),
    ).rejects.toThrow(ForbiddenException);

    // CSV Export checks RANKING_EXPORT permission and neutralizes CSV injection
    permissionsService.assertTenantPermissions.mockRejectedValueOnce(
      new ForbiddenException('Missing ranking.export'),
    );
    await expect(
      service.exportProjectCsv(makeActor(), 'proj-loc-2'),
    ).rejects.toThrow(ForbiddenException);

    // Allowed platform admin exports sanitized CSV
    permissionsService.assertPlatformAccess.mockResolvedValueOnce(undefined);
    prisma.rankingProject.findFirst.mockResolvedValue({
      id: 'proj-loc-1',
      organizationId: '11111111-1111-4111-8111-111111111111',
      locationId: 'loc-allowed',
      projectName: '=HYPERLINK("http://evil")',
      websiteDomain: 'alphabistro.com',
      deviceType: RankingDeviceType.MOBILE,
      searchLocation: 'Austin, TX',
    });
    prisma.rankingKeyword.findMany.mockResolvedValue([
      {
        keyword: '+cmd|calc',
        currentPosition: 3,
        previousPosition: 5,
        positionChange: 2,
        localPackPosition: 1,
        matchedUrl: 'https://alphabistro.com/',
        providerName: RankingProviderType.MOCK,
        lastCheckedAt: new Date('2026-12-18T12:00:00.000Z'),
      },
    ]);

    const csv = await service.exportProjectCsv(
      {
        kind: 'PLATFORM_ADMIN',
        adminId: 'admin-1',
        role: PlatformRole.SUPER_ADMIN,
        organizationId: '11111111-1111-4111-8111-111111111111',
      },
      'proj-loc-1',
    );
    const csvText = csv.buffer.toString('utf8');
    expect(csvText).toContain('"\'=HYPERLINK(""http://evil"")"');
    expect(csvText).toContain('"\'+cmd|calc"');
    expect(permissionsService.assertPlatformAccess).toHaveBeenCalledWith(
      'admin-1',
      PlatformRole.SUPER_ADMIN,
      [PERMISSION_KEYS.RANKING_VIEW, PERMISSION_KEYS.RANKING_EXPORT],
      '11111111-1111-4111-8111-111111111111',
    );
  });
});

describe('Provider errors without live traffic', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    ['dataforseo', 200, { tasks: [{ status_code: 40200 }] }, 'QUOTA_EXCEEDED'],
    ['dataforseo', 401, {}, 'INVALID_CREDENTIALS'],
    ['serpapi', 429, {}, 'QUOTA_EXCEEDED'],
    [
      'serpapi',
      200,
      { error: 'Invalid API key private' },
      'INVALID_CREDENTIALS',
    ],
    ['serpapi', 503, {}, 'UNAVAILABLE'],
  ] as const)('handles %s %i safely', async (name, status, body, reason) => {
    const config = makeConfigService({
      RANKING_PROVIDER: name,
      DATAFORSEO_LOGIN: 'fixture',
      DATAFORSEO_PASSWORD: 'fixture',
      SERPAPI_API_KEY: 'fixture',
    });
    const registry = new RankingProviderRegistry(
      config,
      new DataForSeoRankingAdapter(config),
      new SerpApiRankingAdapter(config),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })),
    );
    const failure = await registry
      .resolveProvider()
      .adapter!.checkKeywordRank({
        keyword: 'coffee',
        deviceType: RankingDeviceType.DESKTOP,
        languageCode: 'en',
        countryCode: 'US',
        googleRegion: 'google.com',
        searchLocation: 'Austin',
        targetDomain: 'example.org',
      })
      .catch((error) => error);
    expect(failure.reason).toBe(reason);
    expect(failure.message).not.toContain('private');
    registry.pause(failure);
    expect(registry.resolveProvider().adapter).toBeNull();
  });
});
