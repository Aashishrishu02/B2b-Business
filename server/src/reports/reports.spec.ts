import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ValidationPipe,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import {
  AuditActorType,
  LocationAccessMode,
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PerformanceMetricType,
  ReportRunStatus,
  ReportScheduleFrequency,
  ReportType,
  ReviewStatus,
  UserStatus,
} from '../generated/prisma/enums.js';
import { GbpApiClientService } from '../google/gbp-api-client.service.js';
import {
  CreateReportDto,
  ExportReportQueryDto,
  ListReportsQueryDto,
} from './dto/reports.dto.js';
import {
  buildReportCsvBuffer,
  buildReportPdfBuffer,
} from './reports-export.util.js';
import {
  assertValidTimezone,
  computeNextScheduledRunAt,
} from './reports-schedule.util.js';
import { ReportsService, type ReportsActor } from './reports.service.js';

function createMemoryRedis() {
  const store = new Map<string, string>();
  const get = vi.fn(async (key: string) => store.get(key) ?? null);
  const set = vi.fn(async (key: string, val: string, ...args: any[]) => {
    if (args.includes('NX') && store.has(key)) return null;
    store.set(key, val);
    return 'OK';
  });
  return {
    store,
    get,
    set,
    redisService: {
      getClient: () => ({ status: 'ready', get, set }),
    } as any,
  };
}

function makeTenantActor(
  overrides?: Partial<ReportsActor & { kind: 'USER' }>,
): ReportsActor {
  return {
    kind: 'USER',
    userId: overrides?.userId ?? '11111111-1111-4111-8111-111111111111',
    orgContext: overrides?.orgContext ?? {
      organizationId: '22222222-2222-4222-8222-222222222222',
      organizationName: 'Alpha Bistro',
      organizationSlug: 'alpha-bistro',
      organizationStatus: OrganizationStatus.ACTIVE,
      organizationType: OrganizationType.BUSINESS,
      membershipId: 'mem-1',
      role: OrganizationRole.OWNER,
      locationAccessMode: LocationAccessMode.ALL_LOCATIONS,
    },
  };
}

describe('Phase 3D Reports & Scheduled Reporting Module', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Timezone & Schedule Computation', () => {
    it('computes ONCE, WEEKLY, and MONTHLY next run timestamps and validates IANA timezones', () => {
      expect(assertValidTimezone('America/New_York')).toBe('America/New_York');
      expect(() => assertValidTimezone('Invalid/Zone_XYZ')).toThrow(
        BadRequestException,
      );

      const base = new Date('2026-12-18T10:00:00.000Z');
      const weekly = computeNextScheduledRunAt({
        frequency: ReportScheduleFrequency.WEEKLY,
        timezone: 'America/New_York',
        dayOfWeek: 1,
        hour: 9,
        minute: 0,
        fromDate: base,
      });
      expect(weekly).toBeInstanceOf(Date);
      expect(weekly!.getTime()).toBeGreaterThan(base.getTime());

      const monthly = computeNextScheduledRunAt({
        frequency: ReportScheduleFrequency.MONTHLY,
        timezone: 'UTC',
        dayOfMonth: 1,
        hour: 8,
        minute: 0,
        fromDate: base,
      });
      expect(monthly?.toISOString().startsWith('2027-01-01T08:00')).toBe(true);
    });
  });

  describe('GBP Official Monthly Search Keywords Client', () => {
    it('paginates searchkeywords.impressions.monthly.list and preserves threshold flags', async () => {
      const requestMock = vi
        .fn()
        .mockResolvedValueOnce({
          data: {
            searchKeywordsCounts: [
              {
                searchKeyword: 'coffee near me',
                insightsValue: { value: '240' },
              },
              {
                searchKeyword: 'oat latte',
                insightsValue: { threshold: '10' },
              },
            ],
            nextPageToken: 'page-2',
          },
        })
        .mockResolvedValueOnce({
          data: {
            searchKeywordsCounts: [
              { searchKeyword: 'espresso bar', insightsValue: { value: '85' } },
            ],
          },
        });

      const client = new GbpApiClientService();
      const keywords = await client.fetchMonthlySearchKeywords(
        { request: requestMock } as any,
        'locations/998877',
        { year: 2026, month: 12 },
        { year: 2026, month: 12 },
      );

      expect(requestMock).toHaveBeenCalledTimes(2);
      expect(keywords).toEqual([
        {
          searchKeyword: 'coffee near me',
          impressions: 240,
          isThresholded: false,
        },
        { searchKeyword: 'oat latte', impressions: 10, isThresholded: true },
        {
          searchKeyword: 'espresso bar',
          impressions: 85,
          isThresholded: false,
        },
      ]);
    });
  });

  describe('Reports CRUD, Duplicate Job Prevention, Scheduled Re-auth, Partial Reports & Export', () => {
    function buildReportsDeps(overrides?: {
      assertTenantPermissions?: any;
      resolveLocationAccessScope?: any;
      orgStatus?: OrganizationStatus;
      membershipStatus?: MembershipStatus;
      ga4Error?: Error;
      gscError?: Error;
    }) {
      const { store, redisService } = createMemoryRedis();
      const definitions: any[] = [];
      const runs: any[] = [];
      let idSeq = 1;

      const prismaMock: any = {
        $transaction: async (input: any) => {
          if (typeof input === 'function') return input(prismaMock);
          return Promise.all(input);
        },
        organization: {
          findUnique: vi.fn().mockResolvedValue({
            id: '22222222-2222-4222-8222-222222222222',
            name: 'Alpha Bistro',
            slug: 'alpha-bistro',
            type: OrganizationType.BUSINESS,
            status: overrides?.orgStatus ?? OrganizationStatus.ACTIVE,
          }),
        },
        user: {
          findUnique: vi.fn().mockResolvedValue({
            id: '11111111-1111-4111-8111-111111111111',
            status: UserStatus.ACTIVE,
          }),
        },
        organizationMembership: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'mem-1',
            role: OrganizationRole.OWNER,
            status: overrides?.membershipStatus ?? MembershipStatus.ACTIVE,
            locationAccessMode: LocationAccessMode.ALL_LOCATIONS,
          }),
        },
        location: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ id: 'loc-1', name: 'Downtown' }),
        },
        locationPerformance: {
          findMany: vi.fn().mockResolvedValue([
            {
              metricType:
                PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH,
              metricDate: new Date('2026-12-10'),
              value: 300,
            },
            {
              metricType:
                PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_SEARCH,
              metricDate: new Date('2026-12-10'),
              value: 500,
            },
            {
              metricType:
                PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_MAPS,
              metricDate: new Date('2026-12-10'),
              value: 200,
            },
            {
              metricType: PerformanceMetricType.WEBSITE_CLICKS,
              metricDate: new Date('2026-12-10'),
              value: 45,
            },
            {
              metricType: PerformanceMetricType.CALL_CLICKS,
              metricDate: new Date('2026-12-10'),
              value: 22,
            },
            {
              metricType: PerformanceMetricType.BUSINESS_DIRECTION_REQUESTS,
              metricDate: new Date('2026-12-10'),
              value: 60,
            },
            {
              metricType: PerformanceMetricType.BUSINESS_BOOKINGS,
              metricDate: new Date('2026-12-10'),
              value: 8,
            },
          ]),
        },
        locationSearchKeyword: {
          findMany: vi.fn().mockResolvedValue([
            {
              monthYear: '2026-12',
              searchKeyword: '=cmd|calc',
              impressions: 120,
              isThresholded: false,
              locationId: 'loc-1',
              location: { id: 'loc-1', name: 'Downtown' },
            },
          ]),
        },
        review: {
          findMany: vi.fn().mockResolvedValue([
            {
              starRating: 5,
              publishedReply: 'Thanks!',
              status: ReviewStatus.PUBLISHED,
            },
            {
              starRating: 4,
              publishedReply: null,
              status: ReviewStatus.PENDING_APPROVAL,
            },
          ]),
        },
        reportDefinition: {
          findMany: vi.fn(async ({ where }: any) =>
            definitions
              .filter((d) => {
                if (
                  where?.organizationId &&
                  d.organizationId !== where.organizationId
                )
                  return false;
                if (where?.locationId?.in)
                  return (
                    d.locationId && where.locationId.in.includes(d.locationId)
                  );
                return true;
              })
              .map((d) => ({
                ...d,
                location: d.locationId
                  ? { id: d.locationId, name: 'Downtown' }
                  : null,
                runs: runs
                  .filter((r) => r.reportDefinitionId === d.id)
                  .slice(-1),
              })),
          ),
          findFirst: vi.fn(async ({ where }: any) => {
            const hit = definitions.find(
              (d) =>
                (!where?.id || d.id === where.id) &&
                (!where?.organizationId ||
                  d.organizationId === where.organizationId),
            );
            return hit
              ? {
                  ...hit,
                  location: hit.locationId
                    ? { id: hit.locationId, name: 'Downtown' }
                    : null,
                }
              : null;
          }),
          create: vi.fn(async ({ data }: any) => {
            const row = {
              id: `rep-${idSeq++}`,
              ...data,
              createdAt: new Date(),
              updatedAt: new Date(),
              lastRunAt: null,
              lastStatus: null,
              lastError: null,
            };
            definitions.push(row);
            return row;
          }),
          update: vi.fn(async ({ where, data }: any) => {
            const hit = definitions.find((d) => d.id === where.id);
            Object.assign(hit, data, { updatedAt: new Date() });
            return hit;
          }),
          delete: vi.fn(async ({ where }: any) => {
            const idx = definitions.findIndex((d) => d.id === where.id);
            if (idx >= 0) definitions.splice(idx, 1);
            return { id: where.id };
          }),
        },
        reportRun: {
          findMany: vi.fn(async ({ where }: any) =>
            runs
              .filter((r) => r.reportDefinitionId === where.reportDefinitionId)
              .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
          ),
          findFirst: vi.fn(async ({ where }: any) => {
            return (
              runs.find((r) => {
                if (
                  where?.reportDefinitionId &&
                  r.reportDefinitionId !== where.reportDefinitionId
                )
                  return false;
                if (
                  where?.organizationId &&
                  r.organizationId !== where.organizationId
                )
                  return false;
                if (where?.status?.in && !where.status.in.includes(r.status))
                  return false;
                return true;
              }) ?? null
            );
          }),
          findUnique: vi.fn(async ({ where }: any) => {
            const hit = runs.find((r) => r.id === where.id);
            if (!hit) return null;
            const def = definitions.find(
              (d) => d.id === hit.reportDefinitionId,
            );
            return {
              ...hit,
              reportDefinition: def
                ? {
                    ...def,
                    location: def.locationId
                      ? { id: def.locationId, name: 'Downtown' }
                      : null,
                  }
                : null,
            };
          }),
          create: vi.fn(async ({ data }: any) => {
            const row = {
              id: `run-${idSeq++}`,
              ...data,
              partialSources: [],
              payloadJson: null,
              summaryText: null,
              errorMessage: null,
              startedAt: null,
              completedAt: null,
              createdAt: new Date(),
            };
            runs.push(row);
            return row;
          }),
          update: vi.fn(async ({ where, data }: any) => {
            const hit = runs.find((r) => r.id === where.id);
            Object.assign(hit, data);
            return hit;
          }),
        },
      };

      const permissionsMock: any = {
        assertPlatformAccess: vi.fn().mockResolvedValue(undefined),
        assertTenantPermissions:
          overrides?.assertTenantPermissions ??
          vi.fn().mockResolvedValue(undefined),
      };
      const accessPolicyMock: any = {
        resolveLocationAccessScope:
          overrides?.resolveLocationAccessScope ??
          vi
            .fn()
            .mockResolvedValue({
              unrestricted: true,
              allowedLocationIds: null,
            }),
        assertLocationPermission: vi.fn().mockResolvedValue(undefined),
      };
      const auditMock: any = { record: vi.fn().mockResolvedValue(undefined) };

      const ga4Mock: any = {
        getHistoricalReport: overrides?.ga4Error
          ? vi.fn().mockRejectedValue(overrides.ga4Error)
          : vi.fn().mockResolvedValue({
              property: { displayName: 'Alpha Web GA4' },
              kpis: {
                totalUsers: 500,
                newUsers: 320,
                sessions: 700,
                engagementRate: 0.65,
                totalRevenue: 1200,
              },
              metadata: { currencyCode: 'USD' },
              channels: [
                { channel: 'Organic Search', totalUsers: 300, sessions: 420 },
              ],
            }),
      };

      const gscMock: any = {
        getOverview: overrides?.gscError
          ? vi.fn().mockRejectedValue(overrides.gscError)
          : vi.fn().mockResolvedValue({
              property: { siteUrl: 'sc-domain:alpha.test' },
              kpis: {
                clicks: 210,
                impressions: 4000,
                ctr: 0.0525,
                position: 5.4,
              },
              topPreview: {
                queries: [
                  {
                    key: 'alpha coffee',
                    clicks: 90,
                    impressions: 1000,
                    position: 3.1,
                  },
                ],
              },
            }),
      };

      const queueAddMock = vi.fn().mockResolvedValue({ id: 'job-1' });
      const queueMock: any = { add: queueAddMock };

      const service = new ReportsService(
        prismaMock,
        permissionsMock,
        accessPolicyMock,
        auditMock,
        ga4Mock,
        gscMock,
        queueMock,
        redisService,
      );

      return {
        service,
        definitions,
        runs,
        queueAddMock,
        store,
        permissionsMock,
        prismaMock,
        ga4Mock,
        gscMock,
      };
    }

    it.each([
      ReportType.GBP_PERFORMANCE,
      ReportType.REVIEWS,
      ReportType.WEBSITE_ANALYTICS,
      ReportType.SEARCH_CONSOLE,
      ReportType.COMBINED_BUSINESS,
    ])(
      'generates and exports %s for the exact authorized window',
      async (reportType) => {
        const { service, runs, prismaMock, ga4Mock, gscMock } =
          buildReportsDeps();
        const actor = makeTenantActor();
        const created = await service.createReport(actor, {
          title: 'Location summary',
          locationId: 'loc-1',
          reportType,
          generateImmediately: true,
          datePreset: 'custom',
          from: '2026-01-31',
          to: '2026-02-02',
        });
        await service.executeReportRun(runs[0].id);
        expect(runs[0].status).toBe(ReportRunStatus.COMPLETED);
        const filter = {
          organizationId: created.definition.organizationId,
          locationId: 'loc-1',
        };
        const period = {
          gte: new Date('2026-01-31T00:00:00Z'),
          lte: new Date('2026-02-02T23:59:59.999Z'),
        };
        if (reportType === ReportType.COMBINED_BUSINESS) {
          expect(prismaMock.review.findMany.mock.calls[0][0].where).toEqual({
            ...filter,
            remoteDeletedAt: null,
            googleCreatedAt: period,
          });
          expect(
            prismaMock.locationPerformance.findMany.mock.calls[0][0].where,
          ).toEqual({
            ...filter,
            metricDate: period,
          });
          expect(
            prismaMock.locationSearchKeyword.findMany.mock.calls[0][0].where,
          ).toEqual({
            ...filter,
            monthYear: { gte: '2026-01', lte: '2026-02' },
          });
          for (const fn of [ga4Mock.getHistoricalReport, gscMock.getOverview]) {
            expect(fn).toHaveBeenCalledWith(expect.anything(), {
              locationId: 'loc-1',
              days: 'custom',
              from: '2026-01-31',
              to: '2026-02-02',
            });
          }
        }
        for (const format of ['csv', 'pdf'] as const) {
          const file = await service.exportReport(
            actor,
            created.definition.id,
            { format },
          );
          expect(file.buffer.length).toBeGreaterThan(100);
        }
      },
    );

    it('sanitizes a failed scheduled run and permits a successful manual retry', async () => {
      const { service, runs, prismaMock, store, definitions } =
        buildReportsDeps();
      const actor = makeTenantActor();
      const created = await service.createReport(actor, {
        title: 'Weekly feedback',
        reportType: ReportType.REVIEWS,
        generateImmediately: false,
        scheduleFrequency: ReportScheduleFrequency.WEEKLY,
        scheduleDayOfWeek: 1,
      });
      definitions[0].nextRunAt = new Date(Date.now() - 1000);
      expect(await service.processDueScheduledReports()).toBe(1);
      prismaMock.review.findMany.mockRejectedValueOnce(
        new Error('Prisma query organizationId=private'),
      );
      await expect(service.executeReportRun(runs[0].id)).rejects.toThrow();
      expect(runs[0].status).toBe(ReportRunStatus.FAILED);
      expect(runs[0].errorMessage).not.toMatch(/private|Prisma/);
      store.clear(); // Simulate the Redis enqueue lock expiring.
      await service.enqueueReportRun(actor, created.definition.id);
      await service.executeReportRun(runs[1].id);
      expect(runs[1].status).toBe(ReportRunStatus.COMPLETED);
    });

    it('omits internal integration diagnostics from partial results and historical exports', async () => {
      const { service, runs } = buildReportsDeps({
        ga4Error: new Error('Prisma organizationId=private'),
      });
      const actor = makeTenantActor();
      const created = await service.createReport(actor, {
        title: 'Web traffic',
        reportType: ReportType.WEBSITE_ANALYTICS,
        generateImmediately: true,
      });
      await service.executeReportRun(runs[0].id);
      expect(runs[0].status).toBe(ReportRunStatus.PARTIAL);
      expect(JSON.stringify(runs[0].payloadJson)).not.toContain('private');
      runs[0].payloadJson.availabilityNotes = ['Prisma organizationId=private'];
      runs[0].payloadJson.websiteAnalytics.unavailableReason = 'private';
      const csv = await service.exportReport(actor, created.definition.id, {
        format: 'csv',
      });
      expect(csv.buffer.toString()).not.toContain('private');
    });

    it('creates, updates, duplicates, generates partial reports honestly, and neutralizes CSV/PDF exports', async () => {
      const { service, runs, queueAddMock } = buildReportsDeps({
        gscError: new Error('No Search Console property mapped'),
      });
      const actor = makeTenantActor();

      const created = await service.createReport(actor, {
        title: 'Combined Monthly Report',
        reportType: ReportType.COMBINED_BUSINESS,
        category: 'executive',
        datePreset: '30d',
        scheduleFrequency: ReportScheduleFrequency.WEEKLY,
        timezone: 'UTC',
        scheduleDayOfWeek: 1,
        generateImmediately: true,
      });

      expect(created.definition.title).toBe('Combined Monthly Report');
      expect(created.definition.nextRunAt).toBeTruthy();
      expect(queueAddMock).toHaveBeenCalledTimes(1);
      expect(runs).toHaveLength(1);

      // Duplicate job prevention rejects concurrent manual generation while QUEUED
      await expect(
        service.enqueueReportRun(actor, created.definition.id, 'MANUAL'),
      ).rejects.toBeInstanceOf(ConflictException);

      // Execute queued BullMQ run
      await service.executeReportRun(runs[0].id);
      const detail = await service.getReportDetail(
        actor,
        created.definition.id,
      );
      expect(detail.definition.lastStatus).toBe(ReportRunStatus.PARTIAL);
      expect(detail.latestPayload?.isPartial).toBe(true);
      expect(detail.latestPayload?.partialSources).toEqual(['SEARCH_CONSOLE']);
      expect(detail.latestPayload?.gbp?.totalImpressions).toBe(1000);
      expect(
        detail.latestPayload?.gbp?.discoveryBreakdown.searchImpressions,
      ).toBe(800);
      expect(
        detail.latestPayload?.gbp?.discoveryBreakdown.mapsImpressions,
      ).toBe(200);
      expect(detail.latestPayload?.gbp?.actions.bookings).toBe(8);
      expect(detail.latestPayload?.reviews?.averageRating).toBe(4.5);

      // CSV formula neutralization & PDF magic bytes check
      const csvFile = await service.exportReport(actor, created.definition.id, {
        format: 'csv',
      });
      const csvText = csvFile.buffer.toString('utf8');
      expect(csvText).toContain("'=cmd|calc");

      const pdfFile = await service.exportReport(actor, created.definition.id, {
        format: 'pdf',
      });
      const pdfText = pdfFile.buffer.toString('utf8');
      expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
      expect(pdfText.endsWith('%%EOF')).toBe(true);

      // Duplicate report starts unscheduled
      const copy = await service.duplicateReport(actor, created.definition.id);
      expect(copy.definition.title).toContain('(Copy)');
      expect(copy.definition.scheduleFrequency).toBe(
        ReportScheduleFrequency.NONE,
      );
      expect(copy.definition.nextRunAt).toBeNull();
    });

    it('rechecks creator permissions before running scheduled jobs and aborts when revoked', async () => {
      let revoked = false;
      const { service, runs, definitions } = buildReportsDeps({
        assertTenantPermissions: vi.fn(async () => {
          if (revoked)
            throw new ForbiddenException('Reports generate permission revoked');
        }),
      });
      const actor = makeTenantActor();

      const created = await service.createReport(actor, {
        title: 'Scheduled Weekly Digest',
        reportType: ReportType.REVIEWS,
        scheduleFrequency: ReportScheduleFrequency.WEEKLY,
        generateImmediately: false,
      });

      // Make due now & revoke creator permission before scheduled worker runs
      definitions[0].nextRunAt = new Date(Date.now() - 1000);
      const count = await service.processDueScheduledReports();
      expect(count).toBe(1);

      revoked = true;
      await expect(service.executeReportRun(runs[0].id)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(runs[0].status).toBe(ReportRunStatus.FAILED);
      expect(definitions[0].isActive).toBe(false);
    });

    it('enforces cross-tenant isolation and REPORTS_EXPORT denial', async () => {
      const { service } = buildReportsDeps({
        assertTenantPermissions: vi
          .fn()
          .mockImplementation(async (_u, _o, _r, perms: string[]) => {
            if (perms.includes(PERMISSION_KEYS.REPORTS_EXPORT)) {
              throw new ForbiddenException('Export denied');
            }
          }),
      });
      const actor = makeTenantActor();
      const created = await service.createReport(actor, {
        title: 'Alpha Confidential',
        reportType: ReportType.REVIEWS,
        generateImmediately: false,
      });

      await expect(
        service.exportReport(actor, created.definition.id, { format: 'csv' }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      const otherTenant = makeTenantActor({
        orgContext: {
          organizationId: '99999999-9999-4999-8999-999999999999',
          organizationName: 'Other',
          organizationSlug: 'other',
          organizationStatus: OrganizationStatus.ACTIVE,
          membershipId: 'mem-other',
          role: OrganizationRole.OWNER,
        },
      });
      await expect(
        service.getReportDetail(otherTenant, created.definition.id),
      ).rejects.toThrow(/not found/i);
    });

    it('builds valid standalone CSV and PDF buffers directly from utility helpers', () => {
      const samplePayload: any = {
        reportType: ReportType.GBP_PERFORMANCE,
        businessName: 'Alpha Bistro',
        locationName: 'Downtown',
        dateRange: {
          preset: '30d',
          startDate: '2026-11-18',
          endDate: '2026-12-18',
        },
        generatedAt: new Date().toISOString(),
        isPartial: false,
        partialSources: [],
        availabilityNotes: [],
      };
      expect(buildReportCsvBuffer(samplePayload).toString('utf8')).toContain(
        'Alpha Bistro',
      );
      expect(buildReportPdfBuffer(samplePayload).toString('utf8')).toContain(
        '%PDF-1.4',
      );
    });
  });

  describe('Strict DTO Validation (forbidNonWhitelisted)', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('rejects unknown fields and invalid report parameters', async () => {
      await expect(
        pipe.transform(
          {
            title: 'Test Report',
            reportType: ReportType.GBP_PERFORMANCE,
            injectedField: 'evil',
          },
          { type: 'body', metatype: CreateReportDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          { format: 'exe' },
          { type: 'query', metatype: ExportReportQueryDto },
        ),
      ).rejects.toThrow();

      const validQuery = await pipe.transform(
        { category: 'executive', search: 'monthly' },
        { type: 'query', metatype: ListReportsQueryDto },
      );
      expect(validQuery.category).toBe('executive');
    });
  });
});
