import { diagnostic, missingSchema, rankingFailure } from '../common/utils/module-errors.js';
import {
  ProviderError,
  storedProviderFailure,
} from './providers/provider-error.js';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  AuditActorType,
  MembershipStatus,
  OrganizationStatus,
  PlatformAdminStatus,
  PlatformRole,
  RankingCheckFrequency,
  RankingProviderType,
  RankingTaskStatus,
  UserStatus,
} from '../generated/prisma/enums.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DEFAULT_JOB_OPTIONS, QUEUE_NAMES } from '../queue/queue.constants.js';
import { RedisService } from '../queue/redis.service.js';
import { assertValidTimezone } from '../reports/reports-schedule.util.js';
import type {
  AddRankingKeywordsDto,
  CreateRankingProjectDto,
  ListRankingProjectsQueryDto,
  RankingProjectDetailQueryDto,
  UpdateRankingProjectDto,
} from './dto/ranking.dto.js';
import {
  normalizeDomainHost,
  type RankingSearchResult,
} from './providers/ranking-provider.interface.js';
import { RankingProviderRegistry } from './providers/ranking-provider.registry.js';
import type {
  RankingKeywordSummary,
  RankingProjectDetailResponse,
  RankingProjectListResponse,
  RankingProjectSummary,
  RankingTaskSummary,
} from './ranking.types.js';

export type RankingActor =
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

export interface RankingCheckJobData {
  taskId: string;
  projectId: string;
  organizationId: string;
  triggerSource: 'MANUAL' | 'SCHEDULED';
}

function computeNextCheckAt(
  frequency: RankingCheckFrequency,
  fromDate = new Date(),
): Date | null {
  if (frequency === RankingCheckFrequency.MANUAL) return null;
  const days =
    frequency === RankingCheckFrequency.DAILY
      ? 1
      : frequency === RankingCheckFrequency.MONTHLY
        ? 30
        : 7;
  return new Date(fromDate.getTime() + days * 86_400_000);
}

function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function dedupeKeywords(raw: string[] | undefined): string[] {
  if (!raw || raw.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

@Injectable()
export class RankingService {
  private readonly logger = new Logger(RankingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly providerRegistry: RankingProviderRegistry,
    private readonly permissionsService: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly auditService: AuditService,
    @Optional()
    @InjectQueue(QUEUE_NAMES.RANKING_CHECKS)
    private readonly rankingQueue?: Queue<RankingCheckJobData>,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  private orgIdOf(actor: RankingActor): string {
    return actor.kind === 'USER'
      ? actor.orgContext.organizationId
      : actor.organizationId;
  }

  private limits() {
    const maxProjects = Number(
      this.configService.get<string>('RANKING_MAX_PROJECTS_PER_ORG') ?? 25,
    );
    const maxKeywords = Number(
      this.configService.get<string>('RANKING_MAX_KEYWORDS_PER_PROJECT') ?? 50,
    );
    return {
      maxProjectsPerOrg:
        Number.isFinite(maxProjects) && maxProjects > 0 ? maxProjects : 25,
      maxKeywordsPerProject:
        Number.isFinite(maxKeywords) && maxKeywords > 0 ? maxKeywords : 50,
    };
  }

  private async authorize(
    actor: RankingActor,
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

  private mapProjectSummary(row: any): RankingProjectSummary {
    const kws = (row.keywords ?? []) as Array<{
      isActive: boolean;
      currentPosition: number | null;
    }>;
    const activeKws = kws.filter((k) => k.isActive !== false);
    const rankedPositions = activeKws
      .map((k) => k.currentPosition)
      .filter((p): p is number => typeof p === 'number' && p > 0);
    const avgPos =
      rankedPositions.length > 0
        ? Math.round(
            (rankedPositions.reduce((a, b) => a + b, 0) /
              rankedPositions.length) *
              10,
          ) / 10
        : null;

    return {
      id: row.id,
      organizationId: row.organizationId,
      locationId: row.locationId,
      locationName: row.location?.name ?? null,
      projectName: row.projectName,
      businessType: row.businessType,
      websiteDomain: row.websiteDomain,
      googleRegion: row.googleRegion,
      languageCode: row.languageCode,
      countryCode: row.countryCode,
      deviceType: row.deviceType,
      searchLocation: row.searchLocation,
      latitude: row.latitude ?? null,
      longitude: row.longitude ?? null,
      checkFrequency: row.checkFrequency,
      timezone: row.timezone,
      nextCheckAt: row.nextCheckAt?.toISOString() ?? null,
      lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
      lastTaskStatus: row.lastTaskStatus ?? null,
      lastError: storedProviderFailure(row.lastError, rankingFailure),
      isActive: row.isActive,
      keywordCount: activeKws.length,
      averagePosition: avgPos,
      top3Count: rankedPositions.filter((p) => p <= 3).length,
      top10Count: rankedPositions.filter((p) => p <= 10).length,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private mapKeywordSummary(row: any): RankingKeywordSummary {
    return {
      id: row.id,
      projectId: row.projectId,
      keyword: row.keyword,
      isActive: row.isActive,
      currentPosition: row.currentPosition ?? null,
      previousPosition: row.previousPosition ?? null,
      positionChange: row.positionChange ?? null,
      bestPosition: row.bestPosition ?? null,
      localPackPosition: row.localPackPosition ?? null,
      matchedUrl: row.matchedUrl ?? null,
      providerName: row.providerName ?? null,
      lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapTaskSummary(row: any): RankingTaskSummary {
    return {
      id: row.id,
      projectId: row.projectId,
      triggerSource: row.triggerSource,
      providerName: row.providerName,
      status: row.status,
      keywordsTotal: row.keywordsTotal,
      keywordsChecked: row.keywordsChecked,
      keywordsFailed: row.keywordsFailed,
      errorMessage: storedProviderFailure(row.errorMessage, rankingFailure),
      startedAt: row.startedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listProjects(
    actor: RankingActor,
    query: ListRankingProjectsQueryDto,
  ): Promise<RankingProjectListResponse> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.RANKING_VIEW],
      query.locationId,
    );
    const organizationId = this.orgIdOf(actor);
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const where: any = {
      organizationId,
      ...(query.locationId ? { locationId: query.locationId } : {}),
      ...(query.deviceType ? { deviceType: query.deviceType } : {}),
      ...(query.checkFrequency ? { checkFrequency: query.checkFrequency } : {}),
      ...(query.status ? { lastTaskStatus: query.status } : {}),
      ...(!scope.unrestrictedLocations && !query.locationId
        ? { locationId: { in: scope.allowedLocationIds ?? [] } }
        : {}),
      ...(query.search?.trim()
        ? {
            OR: [
              {
                projectName: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                websiteDomain: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                searchLocation: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    };

    const [totalItems, rows] = await Promise.all([
      this.prisma.rankingProject.count({ where }),
      this.prisma.rankingProject.findMany({
        where,
        include: {
          location: { select: { id: true, name: true } },
          keywords: {
            select: { isActive: true, currentPosition: true },
          },
        },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    const totalPages = totalItems > 0 ? Math.ceil(totalItems / limit) : 0;

    return {
      providerStatus: this.providerRegistry.resolveProvider().status,
      limits: this.limits(),
      pagination: {
        page: totalPages > 0 ? Math.min(page, totalPages) : 1,
        limit,
        totalItems,
        totalPages,
      },
      projects: rows.map((r) => this.mapProjectSummary(r)),
    };
  }

  async createProject(
    actor: RankingActor,
    dto: CreateRankingProjectDto,
  ): Promise<RankingProjectDetailResponse> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.RANKING_VIEW, PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS],
      dto.locationId ?? undefined,
    );
    const organizationId = this.orgIdOf(actor);

    if (!scope.unrestrictedLocations && !dto.locationId) {
      throw new ForbiddenException(
        'Location-restricted users must assign ranking projects to a specific authorized location.',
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

    const { maxProjectsPerOrg, maxKeywordsPerProject } = this.limits();
    const existingProjectCount = await this.prisma.rankingProject.count({
      where: { organizationId },
    });
    if (existingProjectCount >= maxProjectsPerOrg) {
      throw new BadRequestException({
        message: `Ranking project limit reached (${maxProjectsPerOrg} projects max per workspace).`,
        code: 'RANKING_PROJECT_LIMIT_REACHED',
      });
    }

    const keywords = dedupeKeywords(dto.keywords);
    if (keywords.length > maxKeywordsPerProject) {
      throw new BadRequestException({
        message: `Keyword limit exceeded (${maxKeywordsPerProject} keywords max per project).`,
        code: 'RANKING_KEYWORD_LIMIT_REACHED',
      });
    }

    const timezone = assertValidTimezone(dto.timezone);
    const frequency = dto.checkFrequency ?? RankingCheckFrequency.MANUAL;
    const nextCheckAt = computeNextCheckAt(frequency);
    const normalizedDomain = normalizeDomainHost(dto.websiteDomain);

    const created = await this.prisma.rankingProject.create({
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
        projectName: dto.projectName.trim(),
        businessType: dto.businessType.trim(),
        websiteDomain: normalizedDomain,
        googleRegion: dto.googleRegion?.trim() || 'google.com',
        languageCode: dto.languageCode?.trim() || 'en',
        countryCode: dto.countryCode?.trim().toLowerCase() || 'us',
        deviceType: dto.deviceType ?? 'MOBILE',
        searchLocation: dto.searchLocation.trim(),
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        checkFrequency: frequency,
        timezone,
        nextCheckAt,
        isActive: true,
        ...(keywords.length > 0
          ? {
              keywords: {
                create: keywords.map((kw) => ({
                  organizationId,
                  keyword: kw,
                  isActive: true,
                })),
              },
            }
          : {}),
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
      action: 'RANKING_PROJECT_CREATED',
      resourceType: 'RankingProject',
      resourceId: created.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        websiteDomain: normalizedDomain,
        keywordCount: keywords.length,
        checkFrequency: frequency,
      },
    });

    return this.getProjectDetail(actor, created.id, {});
  }

  private async loadAuthorizedProject(
    actor: RankingActor,
    projectId: string,
    requiredPermissions: (typeof PERMISSION_KEYS)[keyof typeof PERMISSION_KEYS][],
  ) {
    const organizationId = this.orgIdOf(actor);
    const project = await this.prisma.rankingProject.findFirst({
      where: { id: projectId, organizationId },
      include: {
        location: { select: { id: true, name: true } },
      },
    });
    if (!project) {
      throw new NotFoundException('Ranking project not found in this business');
    }

    const scope = await this.authorize(
      actor,
      requiredPermissions,
      project.locationId ?? undefined,
    );

    if (!scope.unrestrictedLocations) {
      const allowed = new Set(scope.allowedLocationIds ?? []);
      if (!project.locationId || !allowed.has(project.locationId)) {
        throw new ForbiddenException(
          'You do not have location permission to access this ranking project.',
        );
      }
    }

    return { project, scope };
  }

  async getProjectDetail(
    actor: RankingActor,
    projectId: string,
    query: RankingProjectDetailQueryDto,
  ): Promise<RankingProjectDetailResponse> {
    const { project } = await this.loadAuthorizedProject(actor, projectId, [
      PERMISSION_KEYS.RANKING_VIEW,
    ]);

    const days = query.days === '7d' ? 7 : query.days === '90d' ? 90 : 30;
    const since = new Date(Date.now() - days * 86_400_000);

    const [keywords, results, tasks] = await Promise.all([
      this.prisma.rankingKeyword.findMany({
        where: {
          projectId: project.id,
          organizationId: project.organizationId,
        },
        orderBy: [{ currentPosition: 'asc' }, { keyword: 'asc' }],
      }),
      this.prisma.rankingCheckResult.findMany({
        where: {
          projectId: project.id,
          organizationId: project.organizationId,
          checkedAt: { gte: since },
        },
        select: {
          checkedDate: true,
          position: true,
        },
        orderBy: { checkedDate: 'asc' },
      }),
      this.prisma.rankingTask.findMany({
        where: {
          projectId: project.id,
          organizationId: project.organizationId,
        },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
    ]);

    const trendMap = new Map<
      string,
      { positions: number[]; total: number; top10: number }
    >();
    for (const r of results) {
      const entry = trendMap.get(r.checkedDate) ?? {
        positions: [],
        total: 0,
        top10: 0,
      };
      entry.total += 1;
      if (typeof r.position === 'number' && r.position > 0) {
        entry.positions.push(r.position);
        if (r.position <= 10) entry.top10 += 1;
      }
      trendMap.set(r.checkedDate, entry);
    }

    const trendSeries = Array.from(trendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, info]) => ({
        date,
        averagePosition:
          info.positions.length > 0
            ? Math.round(
                (info.positions.reduce((x, y) => x + y, 0) /
                  info.positions.length) *
                  10,
              ) / 10
            : null,
        top10Count: info.top10,
        checkedKeywords: info.total,
      }));

    return {
      providerStatus: this.providerRegistry.resolveProvider().status,
      project: this.mapProjectSummary({ ...project, keywords }),
      keywords: keywords.map((k) => this.mapKeywordSummary(k)),
      trendSeries,
      recentTasks: tasks.map((t) => this.mapTaskSummary(t)),
    };
  }

  async updateProject(
    actor: RankingActor,
    projectId: string,
    dto: UpdateRankingProjectDto,
  ): Promise<RankingProjectDetailResponse> {
    const { project, scope } = await this.loadAuthorizedProject(
      actor,
      projectId,
      [PERMISSION_KEYS.RANKING_VIEW, PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS],
    );
    const organizationId = this.orgIdOf(actor);

    const nextLocationId =
      dto.locationId !== undefined ? dto.locationId : project.locationId;
    if (!scope.unrestrictedLocations && !nextLocationId) {
      throw new ForbiddenException(
        'Location-restricted users must assign ranking projects to a specific authorized location.',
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

    const nextFreq = dto.checkFrequency ?? project.checkFrequency;
    const nextTz = assertValidTimezone(dto.timezone ?? project.timezone);
    const nextActive =
      dto.isActive !== undefined ? dto.isActive : project.isActive;
    const nextCheckAt = nextActive ? computeNextCheckAt(nextFreq) : null;

    await this.prisma.rankingProject.update({
      where: { id: project.id },
      data: {
        ...(dto.projectName !== undefined
          ? { projectName: dto.projectName.trim() }
          : {}),
        ...(dto.businessType !== undefined
          ? { businessType: dto.businessType.trim() }
          : {}),
        ...(dto.websiteDomain !== undefined
          ? { websiteDomain: normalizeDomainHost(dto.websiteDomain) }
          : {}),
        ...(dto.locationId !== undefined ? { locationId: dto.locationId } : {}),
        ...(dto.googleRegion !== undefined
          ? { googleRegion: dto.googleRegion.trim() }
          : {}),
        ...(dto.languageCode !== undefined
          ? { languageCode: dto.languageCode.trim() }
          : {}),
        ...(dto.countryCode !== undefined
          ? { countryCode: dto.countryCode.trim().toLowerCase() }
          : {}),
        ...(dto.deviceType !== undefined ? { deviceType: dto.deviceType } : {}),
        ...(dto.searchLocation !== undefined
          ? { searchLocation: dto.searchLocation.trim() }
          : {}),
        checkFrequency: nextFreq,
        timezone: nextTz,
        nextCheckAt,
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
      action: 'RANKING_PROJECT_UPDATED',
      resourceType: 'RankingProject',
      resourceId: project.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return this.getProjectDetail(actor, project.id, {});
  }

  async deleteProject(
    actor: RankingActor,
    projectId: string,
  ): Promise<{ deleted: boolean }> {
    const { project } = await this.loadAuthorizedProject(actor, projectId, [
      PERMISSION_KEYS.RANKING_VIEW,
      PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS,
    ]);
    const organizationId = this.orgIdOf(actor);

    await this.prisma.rankingProject.delete({
      where: { id: project.id },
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
      action: 'RANKING_PROJECT_DELETED',
      resourceType: 'RankingProject',
      resourceId: project.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return { deleted: true };
  }

  async addKeywords(
    actor: RankingActor,
    projectId: string,
    dto: AddRankingKeywordsDto,
  ): Promise<RankingKeywordSummary[]> {
    const { project } = await this.loadAuthorizedProject(actor, projectId, [
      PERMISSION_KEYS.RANKING_VIEW,
      PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS,
    ]);
    const organizationId = this.orgIdOf(actor);
    const { maxKeywordsPerProject } = this.limits();

    const existing = await this.prisma.rankingKeyword.findMany({
      where: { projectId: project.id, organizationId },
      select: { keyword: true },
    });
    const existingSet = new Set(existing.map((e) => e.keyword.toLowerCase()));
    const incoming = dedupeKeywords(dto.keywords).filter(
      (kw) => !existingSet.has(kw.toLowerCase()),
    );

    if (existing.length + incoming.length > maxKeywordsPerProject) {
      throw new BadRequestException({
        message: `Keyword limit exceeded (${maxKeywordsPerProject} keywords max per project).`,
        code: 'RANKING_KEYWORD_LIMIT_REACHED',
      });
    }

    for (const kw of incoming) {
      await this.prisma.rankingKeyword.create({
        data: {
          projectId: project.id,
          organizationId,
          keyword: kw,
          isActive: true,
        },
      });
    }

    const updated = await this.prisma.rankingKeyword.findMany({
      where: { projectId: project.id, organizationId },
      orderBy: [{ currentPosition: 'asc' }, { keyword: 'asc' }],
    });
    return updated.map((k) => this.mapKeywordSummary(k));
  }

  async removeKeyword(
    actor: RankingActor,
    projectId: string,
    keywordId: string,
  ): Promise<{ deleted: boolean }> {
    const { project } = await this.loadAuthorizedProject(actor, projectId, [
      PERMISSION_KEYS.RANKING_VIEW,
      PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS,
    ]);
    const kw = await this.prisma.rankingKeyword.findFirst({
      where: {
        id: keywordId,
        projectId: project.id,
        organizationId: project.organizationId,
      },
      select: { id: true },
    });
    if (!kw) {
      throw new NotFoundException('Keyword not found in this project');
    }
    await this.prisma.rankingKeyword.delete({ where: { id: kw.id } });
    return { deleted: true };
  }

  async triggerProjectCheck(
    actor: RankingActor,
    projectId: string,
  ): Promise<RankingTaskSummary> {
    const { project } = await this.loadAuthorizedProject(actor, projectId, [
      PERMISSION_KEYS.RANKING_VIEW,
      PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS,
    ]);

    const resolved = this.providerRegistry.resolveProvider();
    if (!resolved.adapter) {
      throw new ServiceUnavailableException({
        message: resolved.status.reason,
        code:
          resolved.status.mode === 'PAUSED'
            ? 'RANKING_PROVIDER_PAUSED'
            : 'RANKING_PROVIDER_NOT_CONFIGURED',
      });
    }

    return this.enqueueProjectCheckInternal(
      project.id,
      project.organizationId,
      'MANUAL',
    );
  }

  async enqueueProjectCheckInternal(
    projectId: string,
    organizationId: string,
    triggerSource: 'MANUAL' | 'SCHEDULED',
  ): Promise<RankingTaskSummary> {
    const project = await this.prisma.rankingProject.findFirst({
      where: { id: projectId, organizationId },
      include: {
        keywords: { where: { isActive: true }, select: { id: true } },
      },
    });
    if (!project) {
      throw new NotFoundException('Ranking project not found');
    }
    if (project.keywords.length === 0) {
      throw new BadRequestException(
        'Add at least one active keyword before running a rank check.',
      );
    }

    const activeTask = await this.prisma.rankingTask.findFirst({
      where: {
        projectId: project.id,
        status: { in: [RankingTaskStatus.QUEUED, RankingTaskStatus.RUNNING] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (activeTask) {
      throw new ConflictException({
        message:
          'A rank check task is already queued or running for this project.',
        code: 'RANKING_CHECK_IN_PROGRESS',
        taskId: activeTask.id,
      });
    }

    const redis = this.redisService?.getClient();
    if (redis?.status === 'ready') {
      const acquired = await redis
        .set(
          `ranking:enqueue-lock:${project.id}`,
          triggerSource,
          'EX',
          15,
          'NX',
        )
        .catch(() => 'OK');
      if (!acquired) {
        throw new ConflictException({
          message: 'A rank check for this project was just requested.',
          code: 'RANKING_CHECK_IN_PROGRESS',
        });
      }
    }

    const { status: providerStatus } = this.providerRegistry.resolveProvider();
    const task = await this.prisma.rankingTask.create({
      data: {
        projectId: project.id,
        organizationId: project.organizationId,
        triggerSource,
        providerName: providerStatus.provider,
        status: RankingTaskStatus.QUEUED,
        keywordsTotal: project.keywords.length,
      },
    });

    const jobId = `ranking-check:${project.id}:${task.id}`;
    try {
      if (this.rankingQueue) {
        await this.rankingQueue.add(
          'check-project-rankings',
          {
            taskId: task.id,
            projectId: project.id,
            organizationId: project.organizationId,
            triggerSource,
          },
          { ...DEFAULT_JOB_OPTIONS, attempts: 3, jobId },
        );
        await this.prisma.rankingTask.update({
          where: { id: task.id },
          data: { jobId },
        });
      } else {
        await this.executeCheckTask(task.id);
        const refreshed = await this.prisma.rankingTask.findUnique({
          where: { id: task.id },
        });
        if (refreshed) return this.mapTaskSummary(refreshed);
      }
    } catch (err) {
      const msg = rankingFailure;
      await this.prisma.rankingTask.update({
        where: { id: task.id },
        data: {
          status: RankingTaskStatus.FAILED,
          errorMessage: msg,
          completedAt: new Date(),
        },
      });
      throw err;
    }

    return this.mapTaskSummary(task);
  }

  private async reverifyProjectCreatorPermissions(project: any): Promise<void> {
    const org = await this.prisma.organization.findUnique({
      where: { id: project.organizationId },
      select: { id: true, name: true, slug: true, type: true, status: true },
    });
    if (!org || org.status !== OrganizationStatus.ACTIVE) {
      throw new ForbiddenException(
        'Workspace is inactive; scheduled ranking check aborted.',
      );
    }

    if (project.creatorActorType === AuditActorType.PLATFORM_ADMIN) {
      if (!project.createdByAdminId) {
        throw new ForbiddenException('Creator admin missing');
      }
      const admin = await this.prisma.platformAdmin.findUnique({
        where: { id: project.createdByAdminId },
        select: { id: true, role: true, status: true },
      });
      if (!admin || admin.status !== PlatformAdminStatus.ACTIVE) {
        throw new ForbiddenException('Creator admin account suspended');
      }
      await this.permissionsService.assertPlatformAccess(
        admin.id,
        admin.role,
        [PERMISSION_KEYS.RANKING_VIEW, PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS],
        org.id,
      );
      return;
    }

    if (!project.createdByUserId) {
      throw new ForbiddenException('Creator user missing');
    }
    const [user, membership] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: project.createdByUserId },
        select: { id: true, status: true },
      }),
      this.prisma.organizationMembership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: org.id,
            userId: project.createdByUserId,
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
      throw new ForbiddenException('Creator membership is inactive');
    }

    await this.permissionsService.assertTenantPermissions(
      user.id,
      org.id,
      membership.role,
      [PERMISSION_KEYS.RANKING_VIEW, PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS],
    );

    const orgCtx: OrganizationContext = {
      organizationId: org.id,
      organizationName: org.name,
      organizationSlug: org.slug,
      organizationStatus: org.status,
      organizationType: org.type,
      membershipId: membership.id,
      role: membership.role,
      locationAccessMode: membership.locationAccessMode,
    };

    if (project.locationId) {
      await this.accessPolicy.assertLocationPermission(
        orgCtx,
        user.id,
        project.locationId,
        'canView',
      );
    }
  }

  async executeCheckTask(taskId: string): Promise<void> {
    const task = await this.prisma.rankingTask.findUnique({
      where: { id: taskId },
      include: {
        project: {
          include: {
            keywords: { where: { isActive: true } },
          },
        },
      },
    });
    if (!task || !task.project) return;

    const project = task.project;
    const startedAt = new Date();
    await this.prisma.rankingTask.update({
      where: { id: task.id },
      data: { status: RankingTaskStatus.RUNNING, startedAt },
    });

    try {
      await this.reverifyProjectCreatorPermissions(project);

      const resolved = this.providerRegistry.resolveProvider();
      if (!resolved.adapter) {
        const completedAt = new Date();
        await this.prisma.$transaction([
          this.prisma.rankingTask.update({
            where: { id: task.id },
            data: {
              status: RankingTaskStatus.PROVIDER_UNCONFIGURED,
              providerName: RankingProviderType.NONE,
              errorMessage: resolved.status.reason,
              completedAt,
            },
          }),
          this.prisma.rankingProject.update({
            where: { id: project.id },
            data: {
              lastTaskStatus: RankingTaskStatus.PROVIDER_UNCONFIGURED,
              lastError: resolved.status.reason,
              nextCheckAt: computeNextCheckAt(
                project.checkFrequency,
                completedAt,
              ),
            },
          }),
        ]);
        return;
      }

      let checked = 0;
      let failed = 0;
      let lastKwErr: string | null = null;
      const checkedDate = new Date().toISOString().slice(0, 10);

      for (const kw of project.keywords) {
        try {
          const result: RankingSearchResult =
            await resolved.adapter.checkKeywordRank({
              keyword: kw.keyword,
              targetDomain: project.websiteDomain,
              googleRegion: project.googleRegion,
              languageCode: project.languageCode,
              countryCode: project.countryCode,
              deviceType: project.deviceType,
              searchLocation: project.searchLocation,
              latitude: project.latitude,
              longitude: project.longitude,
            });

          const prevPos = kw.currentPosition ?? null;
          const nextPos = result.position;
          const posChange =
            prevPos !== null && nextPos !== null ? prevPos - nextPos : null;
          const bestPos =
            nextPos !== null
              ? kw.bestPosition !== null
                ? Math.min(kw.bestPosition, nextPos)
                : nextPos
              : kw.bestPosition;
          const now = new Date();

          await this.prisma.$transaction([
            this.prisma.rankingKeyword.update({
              where: { id: kw.id },
              data: {
                previousPosition: prevPos,
                currentPosition: nextPos,
                positionChange: posChange,
                bestPosition: bestPos,
                localPackPosition: result.localPackPosition,
                matchedUrl: result.matchedUrl,
                providerName: result.providerName,
                lastCheckedAt: now,
              },
            }),
            this.prisma.rankingCheckResult.create({
              data: {
                taskId: task.id,
                projectId: project.id,
                keywordId: kw.id,
                organizationId: project.organizationId,
                checkedDate,
                checkedAt: now,
                position: nextPos,
                previousPosition: prevPos,
                positionChange: posChange,
                localPackPosition: result.localPackPosition,
                matchedUrl: result.matchedUrl,
                checkUrl: result.checkUrl,
                providerName: result.providerName,
                isMockData: result.isMockData,
              },
            }),
          ]);
          checked++;
        } catch (err) {
          failed++;
          lastKwErr = rankingFailure;
          if (err instanceof ProviderError) {
            this.providerRegistry.pause(err);
            lastKwErr = err.message;
            failed = project.keywords.length - checked;
            break;
          }
          this.logger.warn('Ranking check failed: ' + diagnostic(err));
        }
      }

      const finalStatus =
        failed === 0
          ? RankingTaskStatus.COMPLETED
          : checked > 0
            ? RankingTaskStatus.PARTIAL
            : RankingTaskStatus.FAILED;
      const completedAt = new Date();

      await this.prisma.$transaction([
        this.prisma.rankingTask.update({
          where: { id: task.id },
          data: {
            status: finalStatus,
            providerName: resolved.status.provider,
            keywordsChecked: checked,
            keywordsFailed: failed,
            errorMessage: lastKwErr,
            completedAt,
          },
        }),
        this.prisma.rankingProject.update({
          where: { id: project.id },
          data: {
            lastCheckedAt: completedAt,
            lastTaskStatus: finalStatus,
            lastError: lastKwErr,
            nextCheckAt: computeNextCheckAt(
              project.checkFrequency,
              completedAt,
            ),
          },
        }),
      ]);
    } catch (error) {
      const msg = rankingFailure;
      const isPerm = error instanceof ForbiddenException;
      const completedAt = new Date();
      await this.prisma.$transaction([
        this.prisma.rankingTask.update({
          where: { id: task.id },
          data: {
            status: RankingTaskStatus.FAILED,
            errorMessage: msg,
            completedAt,
          },
        }),
        this.prisma.rankingProject.update({
          where: { id: project.id },
          data: {
            lastTaskStatus: RankingTaskStatus.FAILED,
            lastError: msg,
            nextCheckAt: isPerm
              ? null
              : computeNextCheckAt(project.checkFrequency, completedAt),
            ...(isPerm ? { isActive: false } : {}),
          },
        }),
      ]);
      throw error;
    }
  }

  async processDueScheduledChecks(): Promise<number> {
    if (!this.providerRegistry.resolveProvider().adapter) return 0;
    const now = new Date();
    const due = await this.prisma.rankingProject.findMany({
      where: {
        isActive: true,
        checkFrequency: { not: RankingCheckFrequency.MANUAL },
        nextCheckAt: { lte: now },
      },
      select: { id: true, organizationId: true },
      take: 20,
    });

    let enqueued = 0;
    for (const p of due) {
      try {
        await this.enqueueProjectCheckInternal(
          p.id,
          p.organizationId,
          'SCHEDULED',
        );
        enqueued++;
      } catch (err) {
        if (missingSchema(err)) throw err;
        if (
          err instanceof ConflictException ||
          err instanceof BadRequestException
        ) {
          continue;
        }
        this.logger.warn(
          `Scheduled rank check enqueue failed for ${p.id}: ${diagnostic(err)}`,
        );
      }
    }
    return enqueued;
  }

  async exportProjectCsv(
    actor: RankingActor,
    projectId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { project } = await this.loadAuthorizedProject(actor, projectId, [
      PERMISSION_KEYS.RANKING_VIEW,
      PERMISSION_KEYS.RANKING_EXPORT,
    ]);

    const keywords = await this.prisma.rankingKeyword.findMany({
      where: { projectId: project.id, organizationId: project.organizationId },
      orderBy: [{ currentPosition: 'asc' }, { keyword: 'asc' }],
    });

    const header = [
      'Project',
      'Domain',
      'Device',
      'Search Location',
      'Keyword',
      'Current Position',
      'Previous Position',
      'Change',
      'Local Pack',
      'Matched URL',
      'Provider',
      'Last Checked',
    ]
      .map(sanitizeCsvCell)
      .join(',');

    const lines = keywords.map((kw) =>
      [
        project.projectName,
        project.websiteDomain,
        project.deviceType,
        project.searchLocation,
        kw.keyword,
        kw.currentPosition ?? 'Unranked',
        kw.previousPosition ?? '',
        kw.positionChange ?? '',
        kw.localPackPosition ?? '',
        kw.matchedUrl ?? '',
        kw.providerName ?? '',
        kw.lastCheckedAt?.toISOString() ?? 'Never checked',
      ]
        .map(sanitizeCsvCell)
        .join(','),
    );

    const slug = project.projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    return {
      buffer: Buffer.from([header, ...lines].join('\r\n'), 'utf8'),
      filename: `${slug || 'ranking-project'}-keywords.csv`,
    };
  }
}
