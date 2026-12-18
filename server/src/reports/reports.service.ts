import {
  diagnostic,
  missingSchema,
  reportFailure,
  schemaNotice,
} from '../common/utils/module-errors.js';
import type {
  ReportDefinition,
  ReportRun,
} from '../generated/prisma/client.js';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import { Ga4Service, type Ga4Actor } from '../ga4/ga4.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  AuditActorType,
  MembershipStatus,
  OrganizationStatus,
  PerformanceMetricType,
  PlatformAdminStatus,
  PlatformRole,
  ReportRunStatus,
  ReportScheduleFrequency,
  ReportType,
  UserStatus,
} from '../generated/prisma/enums.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DEFAULT_JOB_OPTIONS, QUEUE_NAMES } from '../queue/queue.constants.js';
import { RedisService } from '../queue/redis.service.js';
import {
  SearchConsoleService,
  type SearchConsoleActor,
} from '../search-console/search-console.service.js';
import type {
  CreateReportDto,
  ExportReportQueryDto,
  KeywordsQueryDto,
  ListReportsQueryDto,
  UpdateReportDto,
} from './dto/reports.dto.js';
import {
  buildReportCsvBuffer,
  buildReportPdfBuffer,
} from './reports-export.util.js';
import {
  assertValidTimezone,
  computeNextScheduledRunAt,
} from './reports-schedule.util.js';
import type {
  ReportDefinitionSummary,
  ReportDetailResponse,
  ReportGa4Section,
  ReportGbpSection,
  ReportListResponse,
  ReportReviewsSection,
  ReportRunSummary,
  ReportSearchConsoleSection,
  ReportSearchKeywordRow,
  ReportSnapshotPayload,
} from './reports.types.js';

export type ReportsActor =
  | {
      kind: 'USER';
      userId: string;
      orgContext: OrganizationContext;
      ipAddress?: string;
      userAgent?: string;
    }
  | {
      kind: 'PLATFORM_ADMIN';
      adminId: string;
      role: PlatformRole;
      organizationId: string;
      ipAddress?: string;
      userAgent?: string;
    };

export interface ReportGenerationJobData {
  runId: string;
  reportDefinitionId: string;
  organizationId: string;
  triggerSource: 'MANUAL' | 'SCHEDULED';
}

function round(val: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

// Historical rows can predate sanitized integration errors. Never echo stored diagnostics.
function readSnapshot(
  value: Prisma.JsonValue | undefined,
): ReportSnapshotPayload | null {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !value.dateRange ||
    typeof value.dateRange !== 'object' ||
    !Array.isArray(value.partialSources) ||
    !Array.isArray(value.availabilityNotes) ||
    typeof value.businessName !== 'string' ||
    typeof value.reportType !== 'string'
  )
    return null;
  const snapshot = structuredClone(value) as Partial<ReportSnapshotPayload>;
  const notes: string[] = [];
  for (const [label, section] of [
    ['GBP performance', snapshot.gbp],
    ['Reviews', snapshot.reviews],
    ['Website Analytics (GA4)', snapshot.websiteAnalytics],
    ['Search Console', snapshot.searchConsole],
  ] as const) {
    if (!section) continue;
    section.unavailableReason = section.available
      ? null
      : section.unavailableReason === schemaNotice
        ? schemaNotice
        : label +
          ' unavailable. Check the connection, permissions and reporting period.';
    if (section.unavailableReason) notes.push(section.unavailableReason);
  }
  snapshot.availabilityNotes = notes;
  return snapshot as ReportSnapshotPayload;
}

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionsService: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly auditService: AuditService,
    private readonly ga4Service: Ga4Service,
    private readonly searchConsoleService: SearchConsoleService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.REPORTS_GENERATION)
    private readonly reportsQueue?: Queue<ReportGenerationJobData>,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  private orgIdOf(actor: ReportsActor): string {
    return actor.kind === 'USER'
      ? actor.orgContext.organizationId
      : actor.organizationId;
  }

  private async authorize(
    actor: ReportsActor,
    requiredPermissions: (typeof PERMISSION_KEYS)[keyof typeof PERMISSION_KEYS][],
    locationId?: string | null,
  ): Promise<{
    unrestrictedLocations: boolean;
    allowedLocationIds: string[] | null;
  }> {
    const organizationId = this.orgIdOf(actor);

    if (actor.kind === 'PLATFORM_ADMIN') {
      await this.permissionsService.assertPlatformAccess(
        actor.adminId,
        actor.role,
        requiredPermissions,
        organizationId,
      );
      return { unrestrictedLocations: true, allowedLocationIds: null };
    }

    await this.permissionsService.assertTenantPermissions(
      actor.userId,
      organizationId,
      actor.orgContext.role,
      requiredPermissions,
    );

    const locScope = await this.accessPolicy.resolveLocationAccessScope(
      actor.orgContext,
      actor.userId,
    );

    if (locationId) {
      await this.accessPolicy.assertLocationPermission(
        actor.orgContext,
        actor.userId,
        locationId,
        'canView',
      );
    }

    return {
      unrestrictedLocations: locScope.unrestricted,
      allowedLocationIds: locScope.allowedLocationIds,
    };
  }

  private resolveDateRange(
    preset: string,
    customStart?: string | null,
    customEnd?: string | null,
  ): {
    preset: string;
    startDate: string;
    endDate: string;
    start: Date;
    end: Date;
  } {
    const fmt = (d: Date) => d.toISOString().slice(0, 10);

    if (preset === 'custom') {
      if (!customStart || !customEnd) {
        throw new BadRequestException(
          'Custom date range requires both "from" and "to" dates.',
        );
      }
      const start = new Date(`${customStart.slice(0, 10)}T00:00:00.000Z`);
      const end = new Date(`${customEnd.slice(0, 10)}T23:59:59.999Z`);
      if (
        Number.isNaN(start.getTime()) ||
        Number.isNaN(end.getTime()) ||
        fmt(start) !== customStart.slice(0, 10) ||
        fmt(end) !== customEnd.slice(0, 10) ||
        start > end
      ) {
        throw new BadRequestException(
          '"from" date must be valid and on or before "to" date.',
        );
      }
      const spanDays = (end.getTime() - start.getTime()) / 86_400_000;
      if (spanDays > 366) {
        throw new BadRequestException(
          'Custom report date window cannot exceed 366 days.',
        );
      }
      return {
        preset,
        startDate: fmt(start),
        endDate: fmt(end),
        start,
        end,
      };
    }

    const days =
      preset === '7d' ? 7 : preset === '28d' ? 28 : preset === '90d' ? 90 : 30;
    const now = new Date();
    const end = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        23,
        59,
        59,
        999,
      ),
    );
    const start = new Date(end.getTime() - (days - 1) * 86_400_000);
    start.setUTCHours(0, 0, 0, 0);

    return {
      preset,
      startDate: fmt(start),
      endDate: fmt(end),
      start,
      end,
    };
  }

  private mapRunSummary(row: ReportRun): ReportRunSummary {
    return {
      id: row.id,
      reportDefinitionId: row.reportDefinitionId,
      triggerSource: row.triggerSource,
      status: row.status,
      startDate: row.startDate,
      endDate: row.endDate,
      partialSources: row.partialSources ?? [],
      summaryText: row.summaryText ?? null,
      errorMessage: row.errorMessage
        ? row.errorMessage === schemaNotice
          ? schemaNotice
          : reportFailure
        : null,
      startedAt: row.startedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapDefinitionSummary(
    row: ReportDefinition & {
      runs?: ReportRun[];
      location?: { name: string } | null;
    },
  ): ReportDefinitionSummary {
    const latestRun = row.runs?.[0] ? this.mapRunSummary(row.runs[0]) : null;
    return {
      id: row.id,
      organizationId: row.organizationId,
      locationId: row.locationId,
      locationName: row.location?.name ?? null,
      creatorActorType: row.creatorActorType,
      title: row.title,
      description: row.description ?? null,
      category: row.category,
      reportType: row.reportType,
      datePreset: row.datePreset,
      customStartDate: row.customStartDate ?? null,
      customEndDate: row.customEndDate ?? null,
      scheduleFrequency: row.scheduleFrequency,
      timezone: row.timezone,
      scheduleDayOfWeek: row.scheduleDayOfWeek ?? null,
      scheduleDayOfMonth: row.scheduleDayOfMonth ?? null,
      scheduleHourUtc: row.scheduleHourUtc,
      scheduleMinuteUtc: row.scheduleMinuteUtc,
      runOnceAt: row.runOnceAt?.toISOString() ?? null,
      nextRunAt: row.nextRunAt?.toISOString() ?? null,
      lastRunAt: row.lastRunAt?.toISOString() ?? null,
      lastStatus: row.lastStatus ?? null,
      lastError: row.lastError
        ? row.lastError === schemaNotice
          ? schemaNotice
          : reportFailure
        : null,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      latestRun,
    };
  }

  async listReports(
    actor: ReportsActor,
    query: ListReportsQueryDto,
  ): Promise<ReportListResponse> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.REPORTS_VIEW],
      query.locationId,
    );
    const organizationId = this.orgIdOf(actor);

    const rows = await this.prisma.reportDefinition.findMany({
      where: {
        organizationId,
        ...(query.reportType ? { reportType: query.reportType } : {}),
        ...(query.category ? { category: query.category } : {}),
        ...(query.locationId ? { locationId: query.locationId } : {}),
        ...(query.status ? { lastStatus: query.status } : {}),
        ...(query.scheduleFrequency
          ? { scheduleFrequency: query.scheduleFrequency }
          : {}),
        ...(!scope.unrestrictedLocations && !query.locationId
          ? { locationId: { in: scope.allowedLocationIds ?? [] } }
          : {}),
        ...(query.search?.trim()
          ? {
              OR: [
                {
                  title: {
                    contains: query.search.trim(),
                    mode: 'insensitive',
                  },
                },
                {
                  description: {
                    contains: query.search.trim(),
                    mode: 'insensitive',
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        location: { select: { id: true, name: true } },
        runs: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    });

    const reports = rows.map((r) => this.mapDefinitionSummary(r));
    const scheduledReports = reports.filter(
      (r) =>
        r.isActive &&
        r.scheduleFrequency !== ReportScheduleFrequency.NONE &&
        r.nextRunAt !== null,
    ).length;
    const completedRuns = reports.filter(
      (r) => r.lastStatus === ReportRunStatus.COMPLETED,
    ).length;
    const failedOrPartialRuns = reports.filter(
      (r) =>
        r.lastStatus === ReportRunStatus.FAILED ||
        r.lastStatus === ReportRunStatus.PARTIAL,
    ).length;

    return {
      summary: {
        totalReports: reports.length,
        scheduledReports,
        completedRuns,
        failedOrPartialRuns,
      },
      reports,
    };
  }

  async getSearchKeywords(
    actor: ReportsActor,
    query: KeywordsQueryDto,
  ): Promise<{
    monthYear: string | null;
    totalKeywords: number;
    keywords: ReportSearchKeywordRow[];
  }> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.REPORTS_VIEW],
      query.locationId,
    );
    const organizationId = this.orgIdOf(actor);

    const rows = await this.prisma.locationSearchKeyword.findMany({
      where: {
        organizationId,
        ...(query.locationId ? { locationId: query.locationId } : {}),
        ...(query.monthYear ? { monthYear: query.monthYear } : {}),
        ...(!scope.unrestrictedLocations && !query.locationId
          ? { locationId: { in: scope.allowedLocationIds ?? [] } }
          : {}),
        ...(query.search?.trim()
          ? {
              searchKeyword: {
                contains: query.search.trim(),
                mode: 'insensitive',
              },
            }
          : {}),
      },
      include: {
        location: { select: { id: true, name: true } },
      },
      orderBy: [{ impressions: 'desc' }, { monthYear: 'desc' }],
      take: query.limit ?? 100,
    });

    return {
      monthYear: query.monthYear ?? rows[0]?.monthYear ?? null,
      totalKeywords: rows.length,
      keywords: rows.map((r) => ({
        monthYear: r.monthYear,
        searchKeyword: r.searchKeyword,
        impressions: r.impressions,
        isThresholded: r.isThresholded,
        locationId: r.locationId,
        locationName: r.location?.name ?? 'Unavailable location',
      })),
    };
  }

  async createReport(
    actor: ReportsActor,
    dto: CreateReportDto,
  ): Promise<ReportDetailResponse> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.REPORTS_VIEW, PERMISSION_KEYS.REPORTS_GENERATE],
      dto.locationId ?? undefined,
    );
    const organizationId = this.orgIdOf(actor);

    if (!scope.unrestrictedLocations && !dto.locationId) {
      throw new ForbiddenException(
        'Location-restricted users must target a specific authorized location when creating reports.',
      );
    }

    if (dto.locationId) {
      const loc = await this.prisma.location.findFirst({
        where: { id: dto.locationId, organizationId },
        select: { id: true },
      });
      if (!loc) {
        throw new NotFoundException(
          'Target location not found in this business',
        );
      }
    }

    const datePreset = dto.datePreset ?? '30d';
    this.resolveDateRange(datePreset, dto.from, dto.to);
    const timezone = assertValidTimezone(dto.timezone);
    const scheduleFrequency =
      dto.scheduleFrequency ?? ReportScheduleFrequency.NONE;
    const runOnceAt = dto.runOnceAt ? new Date(dto.runOnceAt) : null;
    if (runOnceAt && Number.isNaN(runOnceAt.getTime())) {
      throw new BadRequestException('Invalid runOnceAt timestamp');
    }

    const nextRunAt = computeNextScheduledRunAt({
      frequency: scheduleFrequency,
      timezone,
      dayOfWeek: dto.scheduleDayOfWeek,
      dayOfMonth: dto.scheduleDayOfMonth,
      hour: dto.scheduleHourUtc ?? 8,
      minute: dto.scheduleMinuteUtc ?? 0,
      runOnceAt,
    });

    const created = await this.prisma.reportDefinition.create({
      data: {
        organizationId,
        locationId: dto.locationId ?? null,
        createdByUserId: actor.kind === 'USER' ? actor.userId : null,
        createdByAdminId:
          actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
        creatorActorType:
          actor.kind === 'PLATFORM_ADMIN'
            ? AuditActorType.PLATFORM_ADMIN
            : AuditActorType.USER,
        title: dto.title.trim(),
        description: dto.description?.trim() ?? null,
        category: dto.category ?? 'executive',
        reportType: dto.reportType,
        datePreset,
        customStartDate: dto.from ?? null,
        customEndDate: dto.to ?? null,
        scheduleFrequency,
        timezone,
        scheduleDayOfWeek: dto.scheduleDayOfWeek ?? null,
        scheduleDayOfMonth: dto.scheduleDayOfMonth ?? null,
        scheduleHourUtc: dto.scheduleHourUtc ?? 8,
        scheduleMinuteUtc: dto.scheduleMinuteUtc ?? 0,
        runOnceAt,
        nextRunAt,
        isActive: true,
      },
    });

    await this.auditService.record({
      actorType:
        actor.kind === 'PLATFORM_ADMIN'
          ? AuditActorType.PLATFORM_ADMIN
          : AuditActorType.USER,
      userId: actor.kind === 'USER' ? actor.userId : undefined,
      platformAdminId:
        actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
      organizationId,
      action: 'REPORT_CREATED',
      resourceType: 'ReportDefinition',
      resourceId: created.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: { reportType: created.reportType, scheduleFrequency },
    });

    if (dto.generateImmediately !== false) {
      await this.enqueueReportRun(actor, created.id, 'MANUAL').catch((err) => {
        this.logger.warn(
          `Immediate generation enqueue warning for report ${created.id}: ${diagnostic(
            err,
          )}`,
        );
      });
    }

    return this.getReportDetail(actor, created.id);
  }

  private async loadAuthorizedDefinition(
    actor: ReportsActor,
    reportId: string,
    requiredPermissions: (typeof PERMISSION_KEYS)[keyof typeof PERMISSION_KEYS][],
  ) {
    const organizationId = this.orgIdOf(actor);
    const definition = await this.prisma.reportDefinition.findFirst({
      where: { id: reportId, organizationId },
      include: {
        location: { select: { id: true, name: true } },
      },
    });
    if (!definition) {
      throw new NotFoundException(
        'Report definition not found in this business',
      );
    }

    const scope = await this.authorize(
      actor,
      requiredPermissions,
      definition.locationId ?? undefined,
    );

    if (!scope.unrestrictedLocations) {
      const allowed = new Set(scope.allowedLocationIds ?? []);
      if (!definition.locationId || !allowed.has(definition.locationId)) {
        throw new ForbiddenException(
          'You do not have location permission to access this report.',
        );
      }
    }

    return { definition, scope };
  }

  async getReportDetail(
    actor: ReportsActor,
    reportId: string,
  ): Promise<ReportDetailResponse> {
    const { definition } = await this.loadAuthorizedDefinition(
      actor,
      reportId,
      [PERMISSION_KEYS.REPORTS_VIEW],
    );

    const runs = await this.prisma.reportRun.findMany({
      where: {
        reportDefinitionId: definition.id,
        organizationId: definition.organizationId,
        locationId: definition.locationId,
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });

    const latestCompleted = runs.find(
      (r) =>
        (r.status === ReportRunStatus.COMPLETED ||
          r.status === ReportRunStatus.PARTIAL) &&
        r.payloadJson,
    );

    return {
      definition: this.mapDefinitionSummary({
        ...definition,
        runs: runs.slice(0, 1),
      }),
      latestPayload: readSnapshot(latestCompleted?.payloadJson),
      runs: runs.map((r) => this.mapRunSummary(r)),
    };
  }

  async updateReport(
    actor: ReportsActor,
    reportId: string,
    dto: UpdateReportDto,
  ): Promise<ReportDetailResponse> {
    const { definition, scope } = await this.loadAuthorizedDefinition(
      actor,
      reportId,
      [PERMISSION_KEYS.REPORTS_VIEW, PERMISSION_KEYS.REPORTS_GENERATE],
    );
    const organizationId = this.orgIdOf(actor);

    const nextLocationId =
      dto.locationId !== undefined ? dto.locationId : definition.locationId;
    if (!scope.unrestrictedLocations && !nextLocationId) {
      throw new ForbiddenException(
        'Location-restricted users must keep a specific authorized location on reports.',
      );
    }
    if (dto.locationId) {
      if (actor.kind === 'USER') {
        await this.accessPolicy.assertLocationPermission(
          actor.orgContext,
          actor.userId,
          dto.locationId,
          'canView',
        );
      }
      const loc = await this.prisma.location.findFirst({
        where: { id: dto.locationId, organizationId },
        select: { id: true },
      });
      if (!loc) {
        throw new NotFoundException(
          'Target location not found in this business',
        );
      }
    }

    const nextDatePreset = dto.datePreset ?? definition.datePreset;
    const nextFrom =
      dto.from !== undefined ? dto.from : definition.customStartDate;
    const nextTo = dto.to !== undefined ? dto.to : definition.customEndDate;
    this.resolveDateRange(nextDatePreset, nextFrom, nextTo);

    const nextTimezone = assertValidTimezone(
      dto.timezone ?? definition.timezone,
    );
    const nextFrequency = dto.scheduleFrequency ?? definition.scheduleFrequency;
    const nextRunOnceAt =
      dto.runOnceAt !== undefined
        ? dto.runOnceAt
          ? new Date(dto.runOnceAt)
          : null
        : definition.runOnceAt;

    const nextActive =
      dto.isActive !== undefined ? dto.isActive : definition.isActive;
    const nextRunAt = nextActive
      ? computeNextScheduledRunAt({
          frequency: nextFrequency,
          timezone: nextTimezone,
          dayOfWeek:
            dto.scheduleDayOfWeek !== undefined
              ? dto.scheduleDayOfWeek
              : definition.scheduleDayOfWeek,
          dayOfMonth:
            dto.scheduleDayOfMonth !== undefined
              ? dto.scheduleDayOfMonth
              : definition.scheduleDayOfMonth,
          hour: dto.scheduleHourUtc ?? definition.scheduleHourUtc,
          minute: dto.scheduleMinuteUtc ?? definition.scheduleMinuteUtc,
          runOnceAt: nextRunOnceAt,
        })
      : null;

    await this.prisma.reportDefinition.update({
      where: { id: definition.id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description?.trim() ?? null }
          : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.reportType !== undefined ? { reportType: dto.reportType } : {}),
        ...(dto.locationId !== undefined ? { locationId: dto.locationId } : {}),
        datePreset: nextDatePreset,
        customStartDate: nextFrom,
        customEndDate: nextTo,
        scheduleFrequency: nextFrequency,
        timezone: nextTimezone,
        ...(dto.scheduleDayOfWeek !== undefined
          ? { scheduleDayOfWeek: dto.scheduleDayOfWeek }
          : {}),
        ...(dto.scheduleDayOfMonth !== undefined
          ? { scheduleDayOfMonth: dto.scheduleDayOfMonth }
          : {}),
        ...(dto.scheduleHourUtc !== undefined
          ? { scheduleHourUtc: dto.scheduleHourUtc }
          : {}),
        ...(dto.scheduleMinuteUtc !== undefined
          ? { scheduleMinuteUtc: dto.scheduleMinuteUtc }
          : {}),
        runOnceAt: nextRunOnceAt,
        nextRunAt,
        isActive: nextActive,
      },
    });

    await this.auditService.record({
      actorType:
        actor.kind === 'PLATFORM_ADMIN'
          ? AuditActorType.PLATFORM_ADMIN
          : AuditActorType.USER,
      userId: actor.kind === 'USER' ? actor.userId : undefined,
      platformAdminId:
        actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
      organizationId,
      action: 'REPORT_UPDATED',
      resourceType: 'ReportDefinition',
      resourceId: definition.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: { scheduleFrequency: nextFrequency },
    });

    return this.getReportDetail(actor, definition.id);
  }

  async duplicateReport(
    actor: ReportsActor,
    reportId: string,
  ): Promise<ReportDetailResponse> {
    const { definition } = await this.loadAuthorizedDefinition(
      actor,
      reportId,
      [PERMISSION_KEYS.REPORTS_VIEW, PERMISSION_KEYS.REPORTS_GENERATE],
    );
    const organizationId = this.orgIdOf(actor);

    const copy = await this.prisma.reportDefinition.create({
      data: {
        organizationId,
        locationId: definition.locationId,
        createdByUserId: actor.kind === 'USER' ? actor.userId : null,
        createdByAdminId:
          actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
        creatorActorType:
          actor.kind === 'PLATFORM_ADMIN'
            ? AuditActorType.PLATFORM_ADMIN
            : AuditActorType.USER,
        title: `${definition.title} (Copy)`.slice(0, 140),
        description: definition.description,
        category: definition.category,
        reportType: definition.reportType,
        datePreset: definition.datePreset,
        customStartDate: definition.customStartDate,
        customEndDate: definition.customEndDate,
        // Duplicated reports start unscheduled so copies do not trigger surprise runs
        scheduleFrequency: ReportScheduleFrequency.NONE,
        timezone: definition.timezone,
        scheduleDayOfWeek: definition.scheduleDayOfWeek,
        scheduleDayOfMonth: definition.scheduleDayOfMonth,
        scheduleHourUtc: definition.scheduleHourUtc,
        scheduleMinuteUtc: definition.scheduleMinuteUtc,
        runOnceAt: null,
        nextRunAt: null,
        isActive: true,
      },
    });

    await this.auditService.record({
      actorType:
        actor.kind === 'PLATFORM_ADMIN'
          ? AuditActorType.PLATFORM_ADMIN
          : AuditActorType.USER,
      userId: actor.kind === 'USER' ? actor.userId : undefined,
      platformAdminId:
        actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
      organizationId,
      action: 'REPORT_DUPLICATED',
      resourceType: 'ReportDefinition',
      resourceId: copy.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: { sourceReportId: definition.id },
    });

    return this.getReportDetail(actor, copy.id);
  }

  async deleteReport(
    actor: ReportsActor,
    reportId: string,
  ): Promise<{ deleted: boolean }> {
    const { definition } = await this.loadAuthorizedDefinition(
      actor,
      reportId,
      [PERMISSION_KEYS.REPORTS_VIEW, PERMISSION_KEYS.REPORTS_GENERATE],
    );
    const organizationId = this.orgIdOf(actor);

    await this.prisma.reportDefinition.delete({
      where: { id: definition.id },
    });

    await this.auditService.record({
      actorType:
        actor.kind === 'PLATFORM_ADMIN'
          ? AuditActorType.PLATFORM_ADMIN
          : AuditActorType.USER,
      userId: actor.kind === 'USER' ? actor.userId : undefined,
      platformAdminId:
        actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
      organizationId,
      action: 'REPORT_DELETED',
      resourceType: 'ReportDefinition',
      resourceId: definition.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return { deleted: true };
  }

  async enqueueReportRun(
    actor: ReportsActor,
    reportId: string,
    triggerSource: 'MANUAL' | 'SCHEDULED' = 'MANUAL',
  ): Promise<ReportRunSummary> {
    const { definition } = await this.loadAuthorizedDefinition(
      actor,
      reportId,
      [PERMISSION_KEYS.REPORTS_VIEW, PERMISSION_KEYS.REPORTS_GENERATE],
    );
    return this.enqueueDefinitionRunInternal(
      definition.id,
      definition.organizationId,
      triggerSource,
      actor.kind === 'USER' ? actor.userId : undefined,
      actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
    );
  }

  async enqueueDefinitionRunInternal(
    reportDefinitionId: string,
    organizationId: string,
    triggerSource: 'MANUAL' | 'SCHEDULED',
    triggeredByUserId?: string,
    triggeredByAdminId?: string,
  ): Promise<ReportRunSummary> {
    const definition = await this.prisma.reportDefinition.findFirst({
      where: { id: reportDefinitionId, organizationId },
    });
    if (!definition) {
      throw new NotFoundException('Report definition not found');
    }

    // Duplicate job prevention: check active QUEUED or RUNNING run + Redis NX guard
    const existingActive = await this.prisma.reportRun.findFirst({
      where: {
        reportDefinitionId: definition.id,
        status: { in: [ReportRunStatus.QUEUED, ReportRunStatus.RUNNING] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (existingActive) {
      throw new ConflictException({
        message:
          'A report generation run is already queued or running for this report.',
        code: 'REPORT_RUN_IN_PROGRESS',
        runId: existingActive.id,
      });
    }

    const redis = this.redisService?.getClient();
    const dedupeKey = `reports:enqueue-lock:${definition.id}`;
    if (redis?.status === 'ready') {
      const acquired = await redis
        .set(dedupeKey, triggerSource, 'EX', 15, 'NX')
        .catch(() => 'OK');
      if (!acquired) {
        throw new ConflictException({
          message: 'A generation request for this report was just submitted.',
          code: 'REPORT_RUN_IN_PROGRESS',
        });
      }
    }

    const range = this.resolveDateRange(
      definition.datePreset,
      definition.customStartDate,
      definition.customEndDate,
    );

    const run = await this.prisma.reportRun.create({
      data: {
        reportDefinitionId: definition.id,
        organizationId: definition.organizationId,
        locationId: definition.locationId,
        triggeredByUserId: triggeredByUserId ?? null,
        triggeredByAdminId: triggeredByAdminId ?? null,
        triggerSource,
        status: ReportRunStatus.QUEUED,
        startDate: range.startDate,
        endDate: range.endDate,
      },
    });

    const deterministicJobId = `report-gen:${definition.id}:${run.id}`;

    try {
      if (this.reportsQueue) {
        await this.reportsQueue.add(
          'generate-report',
          {
            runId: run.id,
            reportDefinitionId: definition.id,
            organizationId: definition.organizationId,
            triggerSource,
          },
          {
            ...DEFAULT_JOB_OPTIONS,
            attempts: 3,
            jobId: deterministicJobId,
          },
        );
        await this.prisma.reportRun.update({
          where: { id: run.id },
          data: { jobId: deterministicJobId },
        });
      } else {
        // Fallback direct execution if BullMQ queue is absent in isolated test setup
        await this.executeReportRun(run.id);
        const refreshed = await this.prisma.reportRun.findUnique({
          where: { id: run.id },
        });
        if (refreshed) return this.mapRunSummary(refreshed);
      }
    } catch (err) {
      const msg = reportFailure;
      this.logger.warn('Report queue failed: ' + diagnostic(err));
      await this.prisma.reportRun.update({
        where: { id: run.id },
        data: {
          status: ReportRunStatus.FAILED,
          errorMessage: msg,
          completedAt: new Date(),
        },
      });
      await this.prisma.reportDefinition.update({
        where: { id: definition.id },
        data: {
          lastStatus: ReportRunStatus.FAILED,
          lastError: msg,
        },
      });
      throw err;
    }

    return this.mapRunSummary(run);
  }

  private async reverifyCreatorAuthorizationForRun(
    definition: ReportDefinition,
  ): Promise<{
    ga4Actor: Ga4Actor;
    gscActor: SearchConsoleActor;
    unrestrictedLocations: boolean;
    allowedLocationIds: string[] | null;
    organizationName: string;
  }> {
    const org = await this.prisma.organization.findUnique({
      where: { id: definition.organizationId },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        status: true,
      },
    });
    if (!org || org.status !== OrganizationStatus.ACTIVE) {
      throw new ForbiddenException(
        'Business is inactive or archived; scheduled report execution aborted.',
      );
    }

    if (definition.creatorActorType === AuditActorType.PLATFORM_ADMIN) {
      if (!definition.createdByAdminId) {
        throw new ForbiddenException(
          'Scheduled report creator platform admin reference missing.',
        );
      }
      const admin = await this.prisma.platformAdmin.findUnique({
        where: { id: definition.createdByAdminId },
        select: { id: true, role: true, status: true },
      });
      if (!admin || admin.status !== PlatformAdminStatus.ACTIVE) {
        throw new ForbiddenException(
          'Creator platform admin account is suspended or removed.',
        );
      }
      await this.permissionsService.assertPlatformAccess(
        admin.id,
        admin.role,
        [PERMISSION_KEYS.REPORTS_VIEW, PERMISSION_KEYS.REPORTS_GENERATE],
        org.id,
      );
      return {
        ga4Actor: {
          kind: 'PLATFORM_ADMIN',
          adminId: admin.id,
          role: admin.role,
          organizationId: org.id,
        },
        gscActor: {
          kind: 'PLATFORM_ADMIN',
          adminId: admin.id,
          role: admin.role,
          organizationId: org.id,
        },
        unrestrictedLocations: true,
        allowedLocationIds: null,
        organizationName: org.name,
      };
    }

    if (!definition.createdByUserId) {
      throw new ForbiddenException(
        'Scheduled report creator user reference missing.',
      );
    }
    const [user, membership] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: definition.createdByUserId },
        select: { id: true, status: true },
      }),
      this.prisma.organizationMembership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: org.id,
            userId: definition.createdByUserId,
          },
        },
        select: {
          id: true,
          role: true,
          status: true,
          locationAccessMode: true,
        },
      }),
    ]);

    if (
      !user ||
      user.status !== UserStatus.ACTIVE ||
      !membership ||
      membership.status !== MembershipStatus.ACTIVE
    ) {
      throw new ForbiddenException(
        'Report creator user or workspace membership is no longer active.',
      );
    }

    await this.permissionsService.assertTenantPermissions(
      user.id,
      org.id,
      membership.role,
      [PERMISSION_KEYS.REPORTS_VIEW, PERMISSION_KEYS.REPORTS_GENERATE],
    );

    const orgContext: OrganizationContext = {
      organizationId: org.id,
      organizationName: org.name,
      organizationSlug: org.slug,
      organizationStatus: org.status,
      organizationType: org.type,
      membershipId: membership.id,
      role: membership.role,
      locationAccessMode: membership.locationAccessMode,
    };

    const locScope = await this.accessPolicy.resolveLocationAccessScope(
      orgContext,
      user.id,
    );
    if (definition.locationId) {
      await this.accessPolicy.assertLocationPermission(
        orgContext,
        user.id,
        definition.locationId,
        'canView',
      );
    } else if (!locScope.unrestricted) {
      throw new ForbiddenException(
        'Creator no longer holds ALL_LOCATIONS permission required for business-wide reports.',
      );
    }

    return {
      ga4Actor: {
        kind: 'USER',
        userId: user.id,
        orgContext,
      },
      gscActor: {
        kind: 'USER',
        userId: user.id,
        orgContext,
      },
      unrestrictedLocations: locScope.unrestricted,
      allowedLocationIds: locScope.allowedLocationIds,
      organizationName: org.name,
    };
  }

  async executeReportRun(runId: string): Promise<void> {
    const run = await this.prisma.reportRun.findUnique({
      where: { id: runId },
      include: {
        reportDefinition: {
          include: {
            location: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!run || !run.reportDefinition) {
      return;
    }

    const definition = run.reportDefinition;
    const startedAt = new Date();
    await this.prisma.reportRun.update({
      where: { id: run.id },
      data: { status: ReportRunStatus.RUNNING, startedAt },
    });

    try {
      if (
        definition.locationId !== run.locationId ||
        definition.organizationId !== run.organizationId
      ) {
        throw new ConflictException(
          'Report scope changed. Generate a new report.',
        );
      }
      const verified =
        await this.reverifyCreatorAuthorizationForRun(definition);
      // A delayed job must retain the period selected at enqueue time.
      const range = this.resolveDateRange('custom', run.startDate, run.endDate);

      const partialSources: string[] = [];
      const availabilityNotes: string[] = [];

      const wantsGbp =
        definition.reportType === ReportType.GBP_PERFORMANCE ||
        definition.reportType === ReportType.COMBINED_BUSINESS;
      const wantsReviews =
        definition.reportType === ReportType.REVIEWS ||
        definition.reportType === ReportType.COMBINED_BUSINESS;
      const wantsGa4 =
        definition.reportType === ReportType.WEBSITE_ANALYTICS ||
        definition.reportType === ReportType.COMBINED_BUSINESS;
      const wantsGsc =
        definition.reportType === ReportType.SEARCH_CONSOLE ||
        definition.reportType === ReportType.COMBINED_BUSINESS;

      const permittedLocationWhere = definition.locationId
        ? { id: definition.locationId }
        : !verified.unrestrictedLocations
          ? { id: { in: verified.allowedLocationIds ?? [] } }
          : {};

      let gbpSection: ReportGbpSection | undefined;
      if (wantsGbp) {
        gbpSection = await this.buildGbpSection(
          definition.organizationId,
          permittedLocationWhere,
          range.start,
          range.end,
        );
        if (!gbpSection.available) {
          partialSources.push('GBP_PERFORMANCE');
          if (gbpSection.unavailableReason) {
            availabilityNotes.push(gbpSection.unavailableReason);
          }
        }
      }

      let reviewsSection: ReportReviewsSection | undefined;
      if (wantsReviews) {
        reviewsSection = await this.buildReviewsSection(
          definition.organizationId,
          permittedLocationWhere,
          range.start,
          range.end,
        );
        if (!reviewsSection.available && reviewsSection.unavailableReason) {
          partialSources.push('REVIEWS');
          availabilityNotes.push(reviewsSection.unavailableReason);
        }
      }

      let ga4Section: ReportGa4Section | undefined;
      if (wantsGa4) {
        ga4Section = await this.buildGa4Section(
          verified.ga4Actor,
          definition.locationId ?? undefined,
          range.startDate,
          range.endDate,
        );
        if (!ga4Section.available) {
          partialSources.push('WEBSITE_ANALYTICS');
          if (ga4Section.unavailableReason) {
            availabilityNotes.push(ga4Section.unavailableReason);
          }
        }
      }

      let gscSection: ReportSearchConsoleSection | undefined;
      if (wantsGsc) {
        gscSection = await this.buildGscSection(
          verified.gscActor,
          definition.locationId ?? undefined,
          range.startDate,
          range.endDate,
        );
        if (!gscSection.available) {
          partialSources.push('SEARCH_CONSOLE');
          if (gscSection.unavailableReason) {
            availabilityNotes.push(gscSection.unavailableReason);
          }
        }
      }

      const isPartial = partialSources.length > 0;
      const finalStatus = isPartial
        ? ReportRunStatus.PARTIAL
        : ReportRunStatus.COMPLETED;

      const payload: ReportSnapshotPayload = {
        reportType: definition.reportType,
        businessName: verified.organizationName,
        locationName: definition.location?.name ?? null,
        dateRange: {
          preset: definition.datePreset,
          startDate: range.startDate,
          endDate: range.endDate,
        },
        generatedAt: new Date().toISOString(),
        isPartial,
        partialSources,
        availabilityNotes,
        ...(gbpSection ? { gbp: gbpSection } : {}),
        ...(reviewsSection ? { reviews: reviewsSection } : {}),
        ...(ga4Section ? { websiteAnalytics: ga4Section } : {}),
        ...(gscSection ? { searchConsole: gscSection } : {}),
      };

      const summaryParts: string[] = [];
      if (gbpSection?.available) {
        summaryParts.push(
          `GBP: ${gbpSection.totalImpressions} impressions, ${gbpSection.actions.totalActions} actions`,
        );
      }
      if (reviewsSection?.available) {
        summaryParts.push(
          `Reviews: ${reviewsSection.totalReviews} (${reviewsSection.averageRating ?? '—'}★)`,
        );
      }
      if (ga4Section?.available) {
        summaryParts.push(`GA4: ${ga4Section.totalUsers ?? 0} users`);
      }
      if (gscSection?.available) {
        summaryParts.push(`GSC: ${gscSection.clicks ?? 0} clicks`);
      }
      if (isPartial) {
        summaryParts.push(`Partial (${partialSources.join(', ')})`);
      }

      const completedAt = new Date();
      const nextScheduled =
        definition.scheduleFrequency === ReportScheduleFrequency.ONCE
          ? null
          : definition.isActive
            ? computeNextScheduledRunAt({
                frequency: definition.scheduleFrequency,
                timezone: definition.timezone,
                dayOfWeek: definition.scheduleDayOfWeek,
                dayOfMonth: definition.scheduleDayOfMonth,
                hour: definition.scheduleHourUtc,
                minute: definition.scheduleMinuteUtc,
                fromDate: completedAt,
              })
            : null;

      await this.prisma.$transaction([
        this.prisma.reportRun.update({
          where: { id: run.id },
          data: {
            status: finalStatus,
            payloadJson: JSON.parse(JSON.stringify(payload)),
            partialSources,
            summaryText: summaryParts.join(' · ') || 'Report generated',
            errorMessage: null,
            completedAt,
          },
        }),
        this.prisma.reportDefinition.update({
          where: { id: definition.id },
          data: {
            lastRunAt: completedAt,
            lastStatus: finalStatus,
            lastError: null,
            nextRunAt: nextScheduled,
          },
        }),
      ]);
    } catch (error) {
      const msg = missingSchema(error) ? schemaNotice : reportFailure;
      this.logger.warn('Report generation failed: ' + diagnostic(error));
      const completedAt = new Date();
      const isPermErr = error instanceof ForbiddenException;
      const nextScheduled =
        isPermErr ||
        definition.scheduleFrequency === ReportScheduleFrequency.ONCE
          ? null
          : definition.isActive
            ? computeNextScheduledRunAt({
                frequency: definition.scheduleFrequency,
                timezone: definition.timezone,
                dayOfWeek: definition.scheduleDayOfWeek,
                dayOfMonth: definition.scheduleDayOfMonth,
                hour: definition.scheduleHourUtc,
                minute: definition.scheduleMinuteUtc,
                fromDate: completedAt,
              })
            : null;

      await this.prisma.$transaction([
        this.prisma.reportRun.update({
          where: { id: run.id },
          data: {
            status: ReportRunStatus.FAILED,
            errorMessage: msg,
            completedAt,
          },
        }),
        this.prisma.reportDefinition.update({
          where: { id: definition.id },
          data: {
            lastRunAt: completedAt,
            lastStatus: ReportRunStatus.FAILED,
            lastError: msg,
            nextRunAt: nextScheduled,
            ...(isPermErr ? { isActive: false } : {}),
          },
        }),
      ]);

      throw error;
    }
  }

  private async buildGbpSection(
    organizationId: string,
    locationFilter: { id?: string | { in: string[] } },
    start: Date,
    end: Date,
  ): Promise<ReportGbpSection> {
    const locationWhere = locationFilter.id
      ? { locationId: locationFilter.id }
      : {};

    const [perfRows, kwRows] = await Promise.all([
      this.prisma.locationPerformance.findMany({
        where: {
          organizationId,
          ...locationWhere,
          metricDate: { gte: start, lte: end },
        },
        select: {
          metricType: true,
          metricDate: true,
          value: true,
        },
        orderBy: { metricDate: 'asc' },
      }),
      this.prisma.locationSearchKeyword.findMany({
        where: {
          organizationId,
          ...locationWhere,
          monthYear: {
            gte: start.toISOString().slice(0, 7),
            lte: end.toISOString().slice(0, 7),
          },
        },
        include: {
          location: { select: { id: true, name: true } },
        },
        orderBy: [{ impressions: 'desc' }],
        take: 50,
      }),
    ]);

    if (perfRows.length === 0 && kwRows.length === 0) {
      return {
        available: false,
        unavailableReason:
          'No synced Google Business Profile performance metrics or search keywords found for the selected date range.',
        totalImpressions: 0,
        discoveryBreakdown: {
          searchImpressions: 0,
          mapsImpressions: 0,
          searchSharePercent: 0,
          mapsSharePercent: 0,
        },
        deviceBreakdown: {
          desktopImpressions: 0,
          mobileImpressions: 0,
          desktopSharePercent: 0,
          mobileSharePercent: 0,
        },
        actions: {
          websiteClicks: 0,
          callClicks: 0,
          directionRequests: 0,
          bookings: 0,
          totalActions: 0,
        },
        dailyTrend: [],
        searchKeywords: [],
      };
    }

    let desktopSearch = 0;
    let mobileSearch = 0;
    let desktopMaps = 0;
    let mobileMaps = 0;
    let websiteClicks = 0;
    let callClicks = 0;
    let directionRequests = 0;
    let bookings = 0;

    const byDate = new Map<
      string,
      {
        date: string;
        searchImpressions: number;
        mapsImpressions: number;
        websiteClicks: number;
        callClicks: number;
        directionRequests: number;
      }
    >();

    for (const r of perfRows) {
      const dateStr = r.metricDate.toISOString().slice(0, 10);
      const day = byDate.get(dateStr) ?? {
        date: dateStr,
        searchImpressions: 0,
        mapsImpressions: 0,
        websiteClicks: 0,
        callClicks: 0,
        directionRequests: 0,
      };
      const v = r.value ?? 0;

      switch (r.metricType) {
        case PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH:
          desktopSearch += v;
          day.searchImpressions += v;
          break;
        case PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_SEARCH:
          mobileSearch += v;
          day.searchImpressions += v;
          break;
        case PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_MAPS:
          desktopMaps += v;
          day.mapsImpressions += v;
          break;
        case PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_MAPS:
          mobileMaps += v;
          day.mapsImpressions += v;
          break;
        case PerformanceMetricType.WEBSITE_CLICKS:
          websiteClicks += v;
          day.websiteClicks += v;
          break;
        case PerformanceMetricType.CALL_CLICKS:
          callClicks += v;
          day.callClicks += v;
          break;
        case PerformanceMetricType.BUSINESS_DIRECTION_REQUESTS:
          directionRequests += v;
          day.directionRequests += v;
          break;
        case PerformanceMetricType.BUSINESS_BOOKINGS:
          bookings += v;
          break;
        default:
          break;
      }

      byDate.set(dateStr, day);
    }

    const searchImpressions = desktopSearch + mobileSearch;
    const mapsImpressions = desktopMaps + mobileMaps;
    const desktopImpressions = desktopSearch + desktopMaps;
    const mobileImpressions = mobileSearch + mobileMaps;
    const totalImpressions = searchImpressions + mapsImpressions;

    return {
      available: true,
      unavailableReason: null,
      totalImpressions,
      discoveryBreakdown: {
        searchImpressions,
        mapsImpressions,
        searchSharePercent:
          totalImpressions > 0
            ? round((searchImpressions / totalImpressions) * 100)
            : 0,
        mapsSharePercent:
          totalImpressions > 0
            ? round((mapsImpressions / totalImpressions) * 100)
            : 0,
      },
      deviceBreakdown: {
        desktopImpressions,
        mobileImpressions,
        desktopSharePercent:
          totalImpressions > 0
            ? round((desktopImpressions / totalImpressions) * 100)
            : 0,
        mobileSharePercent:
          totalImpressions > 0
            ? round((mobileImpressions / totalImpressions) * 100)
            : 0,
      },
      actions: {
        websiteClicks,
        callClicks,
        directionRequests,
        bookings,
        totalActions: websiteClicks + callClicks + directionRequests + bookings,
      },
      dailyTrend: Array.from(byDate.values()).sort((a, b) =>
        a.date.localeCompare(b.date),
      ),
      searchKeywords: kwRows.map((kw) => ({
        monthYear: kw.monthYear,
        searchKeyword: kw.searchKeyword,
        impressions: kw.impressions,
        isThresholded: kw.isThresholded,
        locationId: kw.locationId,
        locationName: kw.location?.name ?? 'Unavailable location',
      })),
    };
  }

  private async buildReviewsSection(
    organizationId: string,
    locationFilter: { id?: string | { in: string[] } },
    start: Date,
    end: Date,
  ): Promise<ReportReviewsSection> {
    const locationWhere = locationFilter.id
      ? { locationId: locationFilter.id }
      : {};

    const reviews = await this.prisma.review.findMany({
      where: {
        organizationId,
        ...locationWhere,
        remoteDeletedAt: null,
        googleCreatedAt: { gte: start, lte: end },
      },
      select: {
        starRating: true,
        publishedReply: true,
        status: true,
      },
    });

    if (reviews.length === 0) {
      return {
        available: true,
        unavailableReason: null,
        totalReviews: 0,
        averageRating: null,
        repliedCount: 0,
        replyRatePercent: 0,
        pendingApprovalCount: 0,
        ratingDistribution: [1, 2, 3, 4, 5].map((rating) => ({
          rating,
          count: 0,
        })),
      };
    }

    const totalReviews = reviews.length;
    const sumRatings = reviews.reduce((acc, r) => acc + r.starRating, 0);
    const repliedCount = reviews.filter((r) =>
      Boolean(r.publishedReply),
    ).length;
    const pendingApprovalCount = reviews.filter(
      (r) => r.status === 'PENDING_APPROVAL',
    ).length;

    const countsByRating = new Map<number, number>([
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
    ]);
    for (const r of reviews) {
      countsByRating.set(
        r.starRating,
        (countsByRating.get(r.starRating) ?? 0) + 1,
      );
    }

    return {
      available: true,
      unavailableReason: null,
      totalReviews,
      averageRating: round(sumRatings / totalReviews, 2),
      repliedCount,
      replyRatePercent: round((repliedCount / totalReviews) * 100),
      pendingApprovalCount,
      ratingDistribution: [1, 2, 3, 4, 5].map((rating) => ({
        rating,
        count: countsByRating.get(rating) ?? 0,
      })),
    };
  }

  private async buildGa4Section(
    ga4Actor: Ga4Actor,
    locationId: string | undefined,
    startDate: string,
    endDate: string,
  ): Promise<ReportGa4Section> {
    try {
      const report = await this.ga4Service.getHistoricalReport(ga4Actor, {
        ...(locationId ? { locationId } : {}),
        days: 'custom',
        from: startDate,
        to: endDate,
      });
      if (report.metadata?.hasData === false) {
        throw new NotFoundException('No data for the selected dates.');
      }
      return {
        available: true,
        unavailableReason: null,
        propertyName: report.property.displayName,
        totalUsers: report.kpis.totalUsers,
        newUsers: report.kpis.newUsers,
        sessions: report.kpis.sessions,
        engagementRate: report.kpis.engagementRate,
        totalRevenue: report.kpis.totalRevenue,
        currencyCode: report.metadata.currencyCode,
        topChannels: report.channels.slice(0, 6).map((c) => ({
          channel: c.channel,
          users: c.totalUsers,
          sessions: c.sessions,
        })),
      };
    } catch (err) {
      this.logger.warn('Report integration unavailable: ' + diagnostic(err));
      return {
        available: false,
        unavailableReason: missingSchema(err)
          ? schemaNotice
          : 'Website Analytics (GA4) unavailable. Check the connection and property access.',
        propertyName: null,
        totalUsers: null,
        newUsers: null,
        sessions: null,
        engagementRate: null,
        totalRevenue: null,
        currencyCode: null,
        topChannels: [],
      };
    }
  }

  private async buildGscSection(
    gscActor: SearchConsoleActor,
    locationId: string | undefined,
    startDate: string,
    endDate: string,
  ): Promise<ReportSearchConsoleSection> {
    try {
      const overview = await this.searchConsoleService.getOverview(gscActor, {
        ...(locationId ? { locationId } : {}),
        days: 'custom',
        from: startDate,
        to: endDate,
      });
      if (overview.metadata?.hasData === false) {
        throw new NotFoundException('No data for the selected dates.');
      }
      return {
        available: true,
        unavailableReason: null,
        siteUrl: overview.property.siteUrl,
        clicks: overview.kpis.clicks,
        impressions: overview.kpis.impressions,
        ctr: overview.kpis.ctr,
        position: overview.kpis.position,
        topQueries: overview.topPreview.queries.slice(0, 6).map((q) => ({
          query: q.key,
          clicks: q.clicks,
          impressions: q.impressions,
          position: q.position,
        })),
      };
    } catch (err) {
      this.logger.warn('Report integration unavailable: ' + diagnostic(err));
      return {
        available: false,
        unavailableReason: missingSchema(err)
          ? schemaNotice
          : 'Search Console unavailable. Check the connection and property access.',
        siteUrl: null,
        clicks: null,
        impressions: null,
        ctr: null,
        position: null,
        topQueries: [],
      };
    }
  }

  async processDueScheduledReports(): Promise<number> {
    const now = new Date();
    const due = await this.prisma.reportDefinition.findMany({
      where: {
        isActive: true,
        scheduleFrequency: { not: ReportScheduleFrequency.NONE },
        nextRunAt: { lte: now },
      },
      select: {
        id: true,
        organizationId: true,
      },
      take: 25,
    });

    let enqueued = 0;
    for (const def of due) {
      try {
        await this.enqueueDefinitionRunInternal(
          def.id,
          def.organizationId,
          'SCHEDULED',
        );
        enqueued++;
      } catch (err) {
        if (missingSchema(err)) throw err;
        if (err instanceof ConflictException) {
          continue;
        }
        this.logger.warn(
          `Scheduled report ${def.id} failed to enqueue: ${diagnostic(err)}`,
        );
      }
    }
    return enqueued;
  }

  async exportReport(
    actor: ReportsActor,
    reportId: string,
    query: ExportReportQueryDto,
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string }> {
    const { definition } = await this.loadAuthorizedDefinition(
      actor,
      reportId,
      [PERMISSION_KEYS.REPORTS_VIEW, PERMISSION_KEYS.REPORTS_EXPORT],
    );
    const organizationId = this.orgIdOf(actor);

    const run = await this.prisma.reportRun.findFirst({
      where: {
        reportDefinitionId: definition.id,
        organizationId,
        locationId: definition.locationId,
        ...(query.runId ? { id: query.runId } : {}),
        status: {
          in: [ReportRunStatus.COMPLETED, ReportRunStatus.PARTIAL],
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!run || !run.payloadJson) {
      throw new NotFoundException(
        'No generated report snapshot available to export yet. Generate the report first.',
      );
    }

    const payload = readSnapshot(run.payloadJson);
    if (!payload)
      throw new ConflictException(
        'Report snapshot unavailable. Generate the report again.',
      );
    const safeSlug =
      definition.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48) || 'meridian-report';

    await this.auditService.record({
      actorType:
        actor.kind === 'PLATFORM_ADMIN'
          ? AuditActorType.PLATFORM_ADMIN
          : AuditActorType.USER,
      userId: actor.kind === 'USER' ? actor.userId : undefined,
      platformAdminId:
        actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
      organizationId,
      action: 'REPORT_EXPORTED',
      resourceType: 'ReportDefinition',
      resourceId: definition.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: { runId: run.id, format: query.format },
    });

    if (query.format === 'csv') {
      return {
        buffer: buildReportCsvBuffer(payload),
        filename: `${safeSlug}-${run.endDate}.csv`,
        mimeType: 'text/csv; charset=utf-8',
      };
    }

    return {
      buffer: buildReportPdfBuffer(payload),
      filename: `${safeSlug}-${run.endDate}.pdf`,
      mimeType: 'application/pdf',
    };
  }
}
