import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  ANALYTICS_CACHE_VERSION_KEY,
  getAnalyticsCacheVersion,
  getAnalyticsRedisClient,
  invalidateAnalyticsCache,
} from '../analytics/analytics-cache.util.js';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  AuditActorType,
  GoogleConnectionStatus,
  PlatformRole,
} from '../generated/prisma/enums.js';
import {
  GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
  GoogleOAuthService,
} from '../google/google-oauth.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import type {
  GscDatePreset,
  GscSearchType,
  SearchConsoleConnectQueryDto,
  SearchConsoleDimensionQueryDto,
  SearchConsoleDiscoverQueryDto,
  SearchConsoleListPropertiesQueryDto,
  SearchConsoleMapPropertyDto,
  SearchConsoleOverviewQueryDto,
  SearchConsoleUpdatePropertyMappingDto,
} from './dto/search-console.dto.js';
import {
  SearchConsoleApiClientService,
  type GscSearchAnalyticsRow,
} from './search-console-api-client.service.js';
import type {
  SearchConsoleComparisonDelta,
  SearchConsoleDimensionResponse,
  SearchConsoleDimensionRow,
  SearchConsoleDiscoveredSite,
  SearchConsoleKpiSet,
  SearchConsoleOverviewResponse,
  SearchConsolePropertySummary,
  SearchConsoleStatusResponse,
} from './search-console.types.js';

export type SearchConsoleActor =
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

const CACHE_TTL_SECONDS = 180;
const GSC_TYPICAL_DELAY_HOURS = 48;

function toNum(value: number | undefined | null): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function derivePropertyType(siteUrl: string): 'DOMAIN' | 'URL_PREFIX' {
  return siteUrl.startsWith('sc-domain:') ? 'DOMAIN' : 'URL_PREFIX';
}

function deriveDisplayName(siteUrl: string): string {
  if (siteUrl.startsWith('sc-domain:')) {
    return siteUrl.slice('sc-domain:'.length);
  }
  try {
    const parsed = new URL(siteUrl);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return siteUrl;
  }
}

function computeKpisFromAggregateRows(
  rows?: GscSearchAnalyticsRow[],
): SearchConsoleKpiSet & { hasData: boolean } {
  if (!rows || rows.length === 0) {
    return { clicks: 0, impressions: 0, ctr: 0, position: null, hasData: false };
  }
  const first = rows[0];
  const clicks = toNum(first.clicks);
  const impressions = toNum(first.impressions);
  const ctr =
    impressions > 0
      ? round(clicks / impressions, 4)
      : round(toNum(first.ctr), 4);
  const position =
    impressions > 0 && typeof first.position === 'number'
      ? round(first.position, 2)
      : null;

  return { clicks, impressions, ctr, position, hasData: true };
}

function buildComparisonDelta(
  current: number | null,
  previous: number | null,
  options?: { invertPositionSign?: boolean },
): SearchConsoleComparisonDelta {
  if (current === null || previous === null) {
    return { current, previous, delta: null, deltaPercent: null };
  }
  const rawDelta = options?.invertPositionSign
    ? previous - current
    : current - previous;
  const delta = round(rawDelta, 4);
  const deltaPercent =
    previous > 0 ? round((rawDelta / previous) * 100, 1) : null;
  return { current, previous, delta, deltaPercent };
}

@Injectable()
export class SearchConsoleService {
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly oauthService: GoogleOAuthService,
    private readonly apiClient: SearchConsoleApiClientService,
    private readonly permissionsService: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly auditService: AuditService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  private orgIdOf(actor: SearchConsoleActor): string {
    return actor.kind === 'USER'
      ? actor.orgContext.organizationId
      : actor.organizationId;
  }

  private async authorize(
    actor: SearchConsoleActor,
    requiredPermissions: (typeof PERMISSION_KEYS)[keyof typeof PERMISSION_KEYS][],
    locationId?: string | null,
    requireManageLocation = false,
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
        requireManageLocation ? 'canManageSettings' : 'canView',
      );
    }

    return {
      unrestrictedLocations: locScope.unrestricted,
      allowedLocationIds: locScope.allowedLocationIds,
    };
  }

  async getStatus(
    actor: SearchConsoleActor,
  ): Promise<SearchConsoleStatusResponse> {
    const scope = await this.authorize(actor, [
      PERMISSION_KEYS.SEARCH_CONSOLE_VIEW,
    ]);
    const organizationId = this.orgIdOf(actor);

    const [oauthStatus, connections, properties] = await Promise.all([
      Promise.resolve(this.oauthService.getConfigurationStatus()),
      this.prisma.googleConnection.findMany({
        where: {
          organizationId,
          status: { not: GoogleConnectionStatus.DISCONNECTED },
        },
        select: {
          id: true,
          googleEmail: true,
          status: true,
          scopes: true,
        },
        orderBy: { connectedAt: 'desc' },
      }),
      this.listMappedPropertiesInternal(organizationId, scope),
    ]);

    const mappedConns = connections.map((c) => ({
      id: c.id,
      googleEmail: c.googleEmail,
      status: c.status,
      hasSearchConsoleScope: (c.scopes ?? []).includes(
        GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
      ),
      scopes: c.scopes ?? [],
    }));

    return {
      oauthConfigured: oauthStatus.configured,
      searchConsoleScope: GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
      hasActiveConnection: mappedConns.some(
        (c) => c.status === GoogleConnectionStatus.ACTIVE,
      ),
      hasSearchConsoleScope: mappedConns.some(
        (c) =>
          c.status === GoogleConnectionStatus.ACTIVE && c.hasSearchConsoleScope,
      ),
      connections: mappedConns,
      mappedPropertiesCount: properties.length,
      properties,
    };
  }

  async getAuthorizationUrl(
    actor: SearchConsoleActor,
    query: SearchConsoleConnectQueryDto,
  ) {
    await this.authorize(actor, [
      PERMISSION_KEYS.SEARCH_CONSOLE_VIEW,
      PERMISSION_KEYS.SEARCH_CONSOLE_MANAGE,
    ]);
    const organizationId = this.orgIdOf(actor);

    if (query.connectionId) {
      const conn = await this.prisma.googleConnection.findFirst({
        where: { id: query.connectionId, organizationId },
        select: { id: true },
      });
      if (!conn) {
        throw new NotFoundException(
          'Google connection not found in this workspace',
        );
      }
    }

    const returnPath =
      query.returnPath?.startsWith('/') && !query.returnPath.startsWith('//')
        ? query.returnPath
        : '/search-console';

    return this.oauthService.createAuthorizationUrl(
      organizationId,
      actor.kind === 'USER' ? actor.userId : actor.adminId,
      returnPath,
      {
        ...(actor.kind === 'PLATFORM_ADMIN'
          ? { platformAdminId: actor.adminId }
          : {}),
        ...(query.connectionId
          ? { reconnectConnectionId: query.connectionId }
          : {}),
        extraScopes: [GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE],
      },
    );
  }

  async discoverSites(
    actor: SearchConsoleActor,
    query: SearchConsoleDiscoverQueryDto,
  ): Promise<SearchConsoleDiscoveredSite[]> {
    const scope = await this.authorize(actor, [
      PERMISSION_KEYS.SEARCH_CONSOLE_VIEW,
      PERMISSION_KEYS.SEARCH_CONSOLE_MANAGE,
    ]);
    const organizationId = this.orgIdOf(actor);

    let connectionId = query.connectionId;
    if (!connectionId) {
      const conns = await this.prisma.googleConnection.findMany({
        where: {
          organizationId,
          status: GoogleConnectionStatus.ACTIVE,
        },
        select: { id: true, scopes: true },
        orderBy: { connectedAt: 'desc' },
      });
      const withScope = conns.find((c) =>
        (c.scopes ?? []).includes(GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE),
      );
      connectionId = withScope?.id ?? conns[0]?.id;
    }

    if (!connectionId) {
      throw new NotFoundException(
        'No active Google connection found. Connect a Google account with Search Console permissions first.',
      );
    }

    const [sites, existing] = await Promise.all([
      this.apiClient.listSites(organizationId, connectionId),
      this.prisma.googleSearchConsoleProperty.findMany({
        where: { organizationId },
        select: { id: true, siteUrl: true, locationId: true, isActive: true },
      }),
    ]);

    const existingMap = new Map(existing.map((e) => [e.siteUrl, e]));
    const discovered: SearchConsoleDiscoveredSite[] = [];

    for (const entry of sites) {
      const siteUrl = entry.siteUrl?.trim();
      if (!siteUrl) continue;
      const permissionLevel = entry.permissionLevel ?? 'siteUnverifiedUser';
      const mapped = existingMap.get(siteUrl);
      if (mapped && !scope.unrestrictedLocations &&
          (!mapped.locationId || !scope.allowedLocationIds?.includes(mapped.locationId))) continue;
      discovered.push({
        siteUrl,
        displayName: deriveDisplayName(siteUrl),
        propertyType: derivePropertyType(siteUrl),
        permissionLevel,
        verified: permissionLevel !== 'siteUnverifiedUser',
        alreadyMapped: Boolean(mapped?.isActive),
        mappedId: mapped?.id ?? null,
        mappedLocationId: mapped?.locationId ?? null,
      });
    }

    return discovered;
  }

  async listProperties(
    actor: SearchConsoleActor,
    query: SearchConsoleListPropertiesQueryDto,
  ): Promise<SearchConsolePropertySummary[]> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.SEARCH_CONSOLE_VIEW],
      query.locationId,
    );
    const organizationId = this.orgIdOf(actor);
    return this.listMappedPropertiesInternal(organizationId, scope, query);
  }

  private async listMappedPropertiesInternal(
    organizationId: string,
    scope: {
      unrestrictedLocations: boolean;
      allowedLocationIds: string[] | null;
    },
    query?: SearchConsoleListPropertiesQueryDto,
  ): Promise<SearchConsolePropertySummary[]> {
    const includeInactive =
      query?.includeInactive === 'true' || query?.includeInactive === '1';

    const rows = await this.prisma.googleSearchConsoleProperty.findMany({
      where: {
        organizationId,
        ...(includeInactive ? {} : { isActive: true }),
        ...(query?.connectionId ? { googleConnectionId: query.connectionId } : {}),
        ...(query?.locationId ? { locationId: query.locationId } : {}),
        ...(!scope.unrestrictedLocations && !query?.locationId
          ? {
              locationId: { in: scope.allowedLocationIds ?? [] },
            }
          : {}),
      },
      include: {
        location: { select: { id: true, name: true } },
        googleConnection: {
          select: {
            id: true,
            googleEmail: true,
            status: true,
            scopes: true,
          },
        },
      },
      orderBy: [{ isDefault: 'desc' }, { displayName: 'asc' }],
    });

    return rows.map((row) => ({
      id: row.id,
      organizationId: row.organizationId,
      locationId: row.locationId,
      locationName: row.location?.name ?? null,
      googleConnectionId: row.googleConnectionId,
      connectionEmail: row.googleConnection?.googleEmail ?? null,
      connectionStatus:
        row.googleConnection?.status ?? GoogleConnectionStatus.ACTIVE,
      hasSearchConsoleScope: (row.googleConnection?.scopes ?? []).includes(
        GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
      ),
      siteUrl: row.siteUrl,
      propertyType: row.propertyType,
      permissionLevel: row.permissionLevel,
      displayName: row.displayName,
      isDefault: row.isDefault,
      isActive: row.isActive,
      lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
      lastError: row.lastError ? 'Unable to sync. Check connection and property access.' : null,
    }));
  }

  async mapProperty(
    actor: SearchConsoleActor,
    dto: SearchConsoleMapPropertyDto,
  ): Promise<SearchConsolePropertySummary> {
    const scope = await this.authorize(
      actor,
      [
        PERMISSION_KEYS.SEARCH_CONSOLE_VIEW,
        PERMISSION_KEYS.SEARCH_CONSOLE_MANAGE,
      ],
      dto.locationId ?? undefined,
      true,
    );
    const organizationId = this.orgIdOf(actor);

    const conn = await this.prisma.googleConnection.findFirst({
      where: {
        id: dto.connectionId,
        organizationId,
        status: { not: GoogleConnectionStatus.DISCONNECTED },
      },
      select: { id: true, scopes: true, status: true },
    });
    if (!conn) {
      throw new NotFoundException(
        'Active Google connection not found in this organization',
      );
    }

    if (dto.locationId) {
      const location = await this.prisma.location.findFirst({
        where: { id: dto.locationId, organizationId },
        select: { id: true },
      });
      if (!location) {
        throw new NotFoundException('Target location not found in this business');
      }
    }

    // Verify property ownership/access directly against Search Console API
    const accessibleSites = await this.apiClient.listSites(
      organizationId,
      conn.id,
    );
    const matchedSite = accessibleSites.find(
      (s) => s.siteUrl?.trim() === dto.siteUrl.trim(),
    );
    if (!matchedSite) {
      throw new ForbiddenException({
        message: `Google account does not have verified Search Console access to ${dto.siteUrl}.`,
        code: 'GSC_SITE_NOT_ACCESSIBLE',
      });
    }
    if (matchedSite.permissionLevel === 'siteUnverifiedUser') {
      throw new ForbiddenException({
        message: `Search Console property ${dto.siteUrl} is unverified (siteUnverifiedUser) on this Google account.`,
        code: 'GSC_SITE_UNVERIFIED',
      });
    }

    const siteUrl = matchedSite.siteUrl!.trim();
    const displayName = dto.displayName?.trim() || deriveDisplayName(siteUrl);
    const propertyType = derivePropertyType(siteUrl);
    const permissionLevel = matchedSite.permissionLevel ?? 'siteRestrictedUser';

    if (!scope.unrestrictedLocations && !dto.locationId) {
      throw new ForbiddenException('Choose an authorized location for this property.');
    }
    const saved = await this.prisma.$transaction(async (tx) => {
      if (!scope.unrestrictedLocations) {
        const previous = await tx.googleSearchConsoleProperty.findFirst({
          where: { organizationId, siteUrl: siteUrl },
          select: { locationId: true },
        });
        if (previous && (!previous.locationId || !scope.allowedLocationIds?.includes(previous.locationId))) {
          throw new ForbiddenException('This property is outside your location access.');
        }
      }
      if (dto.isDefault) {
        await tx.googleSearchConsoleProperty.updateMany({
          where: { organizationId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const existingCount = await tx.googleSearchConsoleProperty.count({
        where: { organizationId, isActive: true },
      });

      return tx.googleSearchConsoleProperty.upsert({
        where: {
          organizationId_siteUrl: { organizationId, siteUrl },
        },
        create: {
          organizationId,
          locationId: dto.locationId ?? null,
          googleConnectionId: conn.id,
          siteUrl,
          propertyType,
          permissionLevel,
          displayName,
          isDefault: dto.isDefault ?? existingCount === 0,
          isActive: true,
          lastSyncedAt: new Date(),
          lastError: null,
        },
        update: {
          locationId: dto.locationId ?? null,
          googleConnectionId: conn.id,
          propertyType,
          permissionLevel,
          displayName,
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          isActive: true,
          lastSyncedAt: new Date(),
          lastError: null,
        },
      });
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
      action: 'GSC_PROPERTY_MAPPED',
      resourceType: 'GoogleSearchConsoleProperty',
      resourceId: saved.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        siteUrl,
        propertyType,
        locationId: dto.locationId ?? null,
      },
    });

    await invalidateAnalyticsCache(this.redisService);

    const list = await this.listMappedPropertiesInternal(organizationId, scope);
    const found = list.find((p) => p.id === saved.id);
    if (!found) {
      throw new NotFoundException(
        'Mapped Search Console property could not be loaded',
      );
    }
    return found;
  }

  async updatePropertyMapping(
    actor: SearchConsoleActor,
    propertyMappingId: string,
    dto: SearchConsoleUpdatePropertyMappingDto,
  ): Promise<SearchConsolePropertySummary> {
    const organizationId = this.orgIdOf(actor);
    const existing = await this.prisma.googleSearchConsoleProperty.findFirst({
      where: { id: propertyMappingId, organizationId },
    });
    if (!existing) {
      throw new NotFoundException(
        'Search Console property mapping not found in this business',
      );
    }

    const scope = await this.authorize(
      actor,
      [
        PERMISSION_KEYS.SEARCH_CONSOLE_VIEW,
        PERMISSION_KEYS.SEARCH_CONSOLE_MANAGE,
      ],
      existing.locationId ?? undefined,
      true,
    );

    if (!scope.unrestrictedLocations && (!existing.locationId || dto.locationId === null)) {
      throw new ForbiddenException('Business-wide property access is required.');
    }
    if (actor.kind === 'USER' && dto.locationId && dto.locationId !== existing.locationId) {
      await this.accessPolicy.assertLocationPermission(
        actor.orgContext, actor.userId, dto.locationId, 'canManageSettings',
      );
    }
    if (dto.locationId) {
      const loc = await this.prisma.location.findFirst({
        where: { id: dto.locationId, organizationId },
        select: { id: true },
      });
      if (!loc) {
        throw new NotFoundException('Target location not found in this business');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.googleSearchConsoleProperty.updateMany({
          where: { organizationId, isDefault: true },
          data: { isDefault: false },
        });
      }
      await tx.googleSearchConsoleProperty.update({
        where: { id: existing.id },
        data: {
          ...(dto.locationId !== undefined
            ? { locationId: dto.locationId }
            : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
    });

    await invalidateAnalyticsCache(this.redisService);

    const list = await this.listMappedPropertiesInternal(
      organizationId,
      scope,
      { includeInactive: 'true' },
    );
    const found = list.find((p) => p.id === existing.id);
    if (!found) {
      throw new NotFoundException(
        'Search Console property mapping not found after update',
      );
    }
    return found;
  }

  async deletePropertyMapping(
    actor: SearchConsoleActor,
    propertyMappingId: string,
  ): Promise<{ deleted: boolean }> {
    const organizationId = this.orgIdOf(actor);
    const existing = await this.prisma.googleSearchConsoleProperty.findFirst({
      where: { id: propertyMappingId, organizationId },
    });
    if (!existing) {
      throw new NotFoundException(
        'Search Console property mapping not found in this business',
      );
    }

    const scope = await this.authorize(
      actor,
      [
        PERMISSION_KEYS.SEARCH_CONSOLE_VIEW,
        PERMISSION_KEYS.SEARCH_CONSOLE_MANAGE,
      ],
      existing.locationId ?? undefined,
      true,
    );

    if (!scope.unrestrictedLocations && !existing.locationId) {
      throw new ForbiddenException('Business-wide property access is required.');
    }
    await this.prisma.googleSearchConsoleProperty.delete({
      where: { id: existing.id },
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
      action: 'GSC_PROPERTY_UNMAPPED',
      resourceType: 'GoogleSearchConsoleProperty',
      resourceId: existing.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: { siteUrl: existing.siteUrl },
    });

    await invalidateAnalyticsCache(this.redisService);
    return { deleted: true };
  }

  private async resolveAuthorizedProperty(
    organizationId: string,
    scope: {
      unrestrictedLocations: boolean;
      allowedLocationIds: string[] | null;
    },
    propertyMappingId?: string,
    locationId?: string,
  ) {
    const candidates = await this.prisma.googleSearchConsoleProperty.findMany({
      where: {
        organizationId,
        isActive: true,
        ...(propertyMappingId ? { id: propertyMappingId } : {}),
        ...(locationId ? { locationId } : {}),
      },
      include: {
        location: { select: { id: true, name: true } },
        googleConnection: {
          select: { id: true, status: true, scopes: true },
        },
      },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });

    const selected = candidates[0];
    if (!selected) {
      throw new NotFoundException({
        message:
          'No active Search Console property mapped for this business or selection.',
        code: 'GSC_PROPERTY_NOT_MAPPED',
      });
    }

    if (!scope.unrestrictedLocations) {
      const allowed = new Set(scope.allowedLocationIds ?? []);
      if (!selected.locationId || !allowed.has(selected.locationId)) {
        throw new ForbiddenException(
          'You do not have location permission to access this Search Console property.',
        );
      }
    }

    if (selected.googleConnection.status !== GoogleConnectionStatus.ACTIVE) {
      throw new ConflictException({
        message:
          'The Google connection linked to this Search Console property requires reconnection.',
        code: 'REAUTH_REQUIRED',
      });
    }

    return selected;
  }

  private resolveDateRanges(query: SearchConsoleOverviewQueryDto): {
    preset: GscDatePreset;
    startDate: string;
    endDate: string;
    previousStartDate: string;
    previousEndDate: string;
  } {
    const preset: GscDatePreset = query.days ?? '28d';
    const fmt = (d: Date) => d.toISOString().slice(0, 10);

    let start: Date;
    let end: Date;

    if (preset === 'custom') {
      if (!query.from || !query.to) {
        throw new BadRequestException(
          'Custom date range requires both "from" and "to" ISO dates.',
        );
      }
      start = new Date(query.from);
      end = new Date(query.to);
      if (
        Number.isNaN(start.getTime()) ||
        Number.isNaN(end.getTime()) ||
        start > end
      ) {
        throw new BadRequestException(
          '"from" date must be valid and earlier than or equal to "to" date.',
        );
      }
      const spanDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
      if (spanDays > 490) {
        throw new BadRequestException(
          'Custom Search Console reporting window cannot exceed 490 days (16-month GSC retention).',
        );
      }
    } else {
      const daysCount = preset === '7d' ? 7 : preset === '90d' ? 90 : 28;
      // Search Console data has typical ~2-day processing latency; anchor endDate to today when fresh data requested or 2 days ago when finalized
      const includeFresh =
        query.includeFreshData === 'true' || query.includeFreshData === '1';
      const now = new Date();
      end = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
          (includeFresh ? 0 : 2 * 86_400_000),
      );
      start = new Date(end.getTime() - (daysCount - 1) * 86_400_000);
    }

    const spanDays =
      Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    const prevEnd = new Date(start.getTime() - 86_400_000);
    const prevStart = new Date(prevEnd.getTime() - (spanDays - 1) * 86_400_000);

    return {
      preset,
      startDate: fmt(start),
      endDate: fmt(end),
      previousStartDate: fmt(prevStart),
      previousEndDate: fmt(prevEnd),
    };
  }

  private buildDimensionFilters(query: SearchConsoleOverviewQueryDto) {
    const filters: Array<{
      dimension: string;
      operator: string;
      expression: string;
    }> = [];

    if (query.queryFilter?.trim()) {
      filters.push({
        dimension: 'query',
        operator: 'contains',
        expression: query.queryFilter.trim(),
      });
    }
    if (query.pageFilter?.trim()) {
      filters.push({
        dimension: 'page',
        operator: 'contains',
        expression: query.pageFilter.trim(),
      });
    }
    if (query.countryFilter?.trim()) {
      filters.push({
        dimension: 'country',
        operator: 'equals',
        expression: query.countryFilter.trim().toLowerCase(),
      });
    }
    if (query.deviceFilter) {
      filters.push({
        dimension: 'device',
        operator: 'equals',
        expression: query.deviceFilter,
      });
    }

    return filters.length > 0
      ? [{ groupType: 'and', filters }]
      : undefined;
  }

  private async runCachedAndDeduplicated<T>(
    cacheKey: string,
    forceRefresh: boolean,
    markCached: (value: T, cached: boolean) => T,
    fetcher: () => Promise<T>,
  ): Promise<T> {
    const redis = getAnalyticsRedisClient(this.redisService);
    if (redis && !forceRefresh) {
      try {
        const hit = await redis.get(cacheKey);
        if (hit) {
          return markCached(JSON.parse(hit) as T, true);
        }
      } catch {
        // Fallback to live API fetch if Redis read fails
      }
    }

    const existingPromise = this.inFlight.get(cacheKey) as
      | Promise<T>
      | undefined;
    if (existingPromise) {
      return existingPromise;
    }

    const promise = fetcher()
      .then(async (result) => {
        if (redis) {
          await redis
            .set(
              cacheKey,
              JSON.stringify(markCached(result, false)),
              'EX',
              CACHE_TTL_SECONDS,
            )
            .catch(() => undefined);
        }
        return result;
      })
      .finally(() => {
        if (this.inFlight.get(cacheKey) === promise) {
          this.inFlight.delete(cacheKey);
        }
      });

    this.inFlight.set(cacheKey, promise);
    return promise;
  }

  private mapDimensionRows(
    rawRows: GscSearchAnalyticsRow[] | undefined,
    totalClicks: number,
    totalImpressions: number,
  ): SearchConsoleDimensionRow[] {
    return (rawRows ?? []).map((row) => {
      const clicks = toNum(row.clicks);
      const impressions = toNum(row.impressions);
      const ctr =
        impressions > 0
          ? round(clicks / impressions, 4)
          : round(toNum(row.ctr), 4);
      const position =
        impressions > 0 && typeof row.position === 'number'
          ? round(row.position, 2)
          : null;
      return {
        key: row.keys?.[0] ?? '(not set)',
        clicks,
        impressions,
        ctr,
        position,
        clickSharePercent:
          totalClicks > 0 ? round((clicks / totalClicks) * 100, 1) : 0,
        impressionSharePercent:
          totalImpressions > 0
            ? round((impressions / totalImpressions) * 100, 1)
            : 0,
      };
    });
  }

  async getOverview(
    actor: SearchConsoleActor,
    query: SearchConsoleOverviewQueryDto,
  ): Promise<SearchConsoleOverviewResponse> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.SEARCH_CONSOLE_VIEW],
      query.locationId,
    );
    const organizationId = this.orgIdOf(actor);
    const prop = await this.resolveAuthorizedProperty(
      organizationId,
      scope,
      query.propertyMappingId,
      query.locationId,
    );

    const ranges = this.resolveDateRanges(query);
    const searchType: GscSearchType = query.searchType ?? 'web';
    const includeFresh =
      query.includeFreshData === 'true' || query.includeFreshData === '1';
    const dataState = includeFresh ? 'all' : 'final';
    const forceRefresh = query.refresh === 'true' || query.refresh === '1';
    const dimensionFilterGroups = this.buildDimensionFilters(query);
    const querySupported =
      searchType !== 'discover' && searchType !== 'googleNews';

    const cacheVer = await getAnalyticsCacheVersion(this.redisService);
    const siteHash = createHash('sha256')
      .update(prop.siteUrl)
      .digest('hex')
      .slice(0, 12);
    const filterHash = createHash('sha256')
      .update(
        JSON.stringify({
          organizationId,
          siteUrl: prop.siteUrl,
          startDate: ranges.startDate,
          endDate: ranges.endDate,
          searchType,
          dataState,
          dimensionFilterGroups,
          cacheVer,
        }),
      )
      .digest('hex')
      .slice(0, 20);
    const cacheKey = `gsc:v1:org:${organizationId}:site:${siteHash}:overview:${ANALYTICS_CACHE_VERSION_KEY}:${filterHash}`;

    return this.runCachedAndDeduplicated<SearchConsoleOverviewResponse>(
      cacheKey,
      forceRefresh,
      (value, cached) => ({
        ...value,
        metadata: { ...value.metadata, cached },
      }),
      async () => {
        const baseFilter = dimensionFilterGroups
          ? { dimensionFilterGroups }
          : {};

        const [
          currentTotalsRes,
          previousTotalsRes,
          dailyRes,
          queriesRes,
          pagesRes,
          countriesRes,
          devicesRes,
        ] = await Promise.all([
          this.apiClient.querySearchAnalytics(
            organizationId,
            prop.googleConnectionId,
            prop.siteUrl,
            {
              startDate: ranges.startDate,
              endDate: ranges.endDate,
              type: searchType,
              dataState,
              ...baseFilter,
            },
          ),
          this.apiClient.querySearchAnalytics(
            organizationId,
            prop.googleConnectionId,
            prop.siteUrl,
            {
              startDate: ranges.previousStartDate,
              endDate: ranges.previousEndDate,
              type: searchType,
              dataState: 'final',
              ...baseFilter,
            },
          ),
          this.apiClient.querySearchAnalytics(
            organizationId,
            prop.googleConnectionId,
            prop.siteUrl,
            {
              startDate: ranges.startDate,
              endDate: ranges.endDate,
              dimensions: ['date'],
              type: searchType,
              dataState,
              rowLimit: 500,
              ...baseFilter,
            },
          ),
          querySupported
            ? this.apiClient.querySearchAnalytics(
                organizationId,
                prop.googleConnectionId,
                prop.siteUrl,
                {
                  startDate: ranges.startDate,
                  endDate: ranges.endDate,
                  dimensions: ['query'],
                  type: searchType,
                  dataState,
                  rowLimit: 10,
                  ...baseFilter,
                },
              )
            : Promise.resolve({ rows: [] }),
          this.apiClient.querySearchAnalytics(
            organizationId,
            prop.googleConnectionId,
            prop.siteUrl,
            {
              startDate: ranges.startDate,
              endDate: ranges.endDate,
              dimensions: ['page'],
              type: searchType,
              dataState,
              rowLimit: 10,
              ...baseFilter,
            },
          ),
          this.apiClient.querySearchAnalytics(
            organizationId,
            prop.googleConnectionId,
            prop.siteUrl,
            {
              startDate: ranges.startDate,
              endDate: ranges.endDate,
              dimensions: ['country'],
              type: searchType,
              dataState,
              rowLimit: 10,
              ...baseFilter,
            },
          ),
          this.apiClient.querySearchAnalytics(
            organizationId,
            prop.googleConnectionId,
            prop.siteUrl,
            {
              startDate: ranges.startDate,
              endDate: ranges.endDate,
              dimensions: ['device'],
              type: searchType,
              dataState,
              rowLimit: 10,
              ...baseFilter,
            },
          ),
        ]);

        const currentKpis = computeKpisFromAggregateRows(currentTotalsRes.rows);
        const previousKpis = computeKpisFromAggregateRows(
          previousTotalsRes.rows,
        );

        await this.prisma.googleSearchConsoleProperty
          .update({
            where: { id: prop.id },
            data: { lastSyncedAt: new Date(), lastError: null },
          })
          .catch(() => undefined);

        const dailySeries = (dailyRes.rows ?? [])
          .map((row) => {
            const clicks = toNum(row.clicks);
            const impressions = toNum(row.impressions);
            return {
              date: row.keys?.[0] ?? '',
              clicks,
              impressions,
              ctr:
                impressions > 0
                  ? round(clicks / impressions, 4)
                  : round(toNum(row.ctr), 4),
              position:
                impressions > 0 && typeof row.position === 'number'
                  ? round(row.position, 2)
                  : null,
            };
          })
          .filter((d) => Boolean(d.date))
          .sort((a, b) => a.date.localeCompare(b.date));

        const kpis: SearchConsoleKpiSet = {
          clicks: currentKpis.clicks,
          impressions: currentKpis.impressions,
          ctr: currentKpis.ctr,
          position: currentKpis.position,
        };

        return {
          property: {
            id: prop.id,
            siteUrl: prop.siteUrl,
            displayName: prop.displayName,
            propertyType: prop.propertyType,
            permissionLevel: prop.permissionLevel,
            locationId: prop.locationId,
            locationName: prop.location?.name ?? null,
          },
          dateRange: ranges,
          searchType,
          dataState,
          kpis,
          previousKpis,
          comparisons: {
            clicks: buildComparisonDelta(
              kpis.clicks,
              previousKpis.hasData ? previousKpis.clicks : null,
            ),
            impressions: buildComparisonDelta(
              kpis.impressions,
              previousKpis.hasData ? previousKpis.impressions : null,
            ),
            ctr: buildComparisonDelta(
              kpis.ctr,
              previousKpis.hasData ? previousKpis.ctr : null,
            ),
            position: buildComparisonDelta(
              kpis.position,
              previousKpis.hasData ? previousKpis.position : null,
              { invertPositionSign: true },
            ),
          },
          dailySeries,
          topPreview: {
            queries: this.mapDimensionRows(
              queriesRes.rows,
              kpis.clicks,
              kpis.impressions,
            ),
            pages: this.mapDimensionRows(
              pagesRes.rows,
              kpis.clicks,
              kpis.impressions,
            ),
            countries: this.mapDimensionRows(
              countriesRes.rows,
              kpis.clicks,
              kpis.impressions,
            ),
            devices: this.mapDimensionRows(
              devicesRes.rows,
              kpis.clicks,
              kpis.impressions,
            ),
          },
          metadata: {
            responseAggregationType:
              currentTotalsRes.responseAggregationType ?? null,
            hasData: currentKpis.hasData || dailySeries.length > 0,
            freshDataIncluded: includeFresh,
            typicalDelayHours: GSC_TYPICAL_DELAY_HOURS,
            freshnessNote: includeFresh
              ? 'Includes preliminary fresh data (dataState=all). Metrics from the last 48 hours may shift until finalized.'
              : 'Finalized Google Search Console metrics (dataState=final). Typical GSC indexing latency is ~2 days.',
            queryDimensionSupported: querySupported,
            fetchedAt: new Date().toISOString(),
            cached: false,
          },
        };
      },
    );
  }

  async getDimensionBreakdown(
    actor: SearchConsoleActor,
    query: SearchConsoleDimensionQueryDto,
  ): Promise<SearchConsoleDimensionResponse> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.SEARCH_CONSOLE_VIEW],
      query.locationId,
    );
    const organizationId = this.orgIdOf(actor);
    const prop = await this.resolveAuthorizedProperty(
      organizationId,
      scope,
      query.propertyMappingId,
      query.locationId,
    );

    const ranges = this.resolveDateRanges(query);
    const searchType: GscSearchType = query.searchType ?? 'web';
    const includeFresh =
      query.includeFreshData === 'true' || query.includeFreshData === '1';
    const dataState = includeFresh ? 'all' : 'final';
    const forceRefresh = query.refresh === 'true' || query.refresh === '1';
    const dimensionFilterGroups = this.buildDimensionFilters(query);

    if (
      query.dimension === 'query' &&
      (searchType === 'discover' || searchType === 'googleNews')
    ) {
      return {
        property: {
          id: prop.id,
          siteUrl: prop.siteUrl,
          displayName: prop.displayName,
        },
        dimension: query.dimension,
        dateRange: {
          preset: ranges.preset,
          startDate: ranges.startDate,
          endDate: ranges.endDate,
        },
        searchType,
        dataState,
        supported: false,
        unsupportedReason: `Google Search Console API does not expose query-level keywords when searchType is "${searchType}". Switch to Pages, Countries, Devices, Dates, or Web search type.`,
        totals: {
          clicks: 0,
          impressions: 0,
          ctr: 0,
          totalMatchingRows: 0,
          apiTruncated: false,
        },
        pagination: {
          page: query.page ?? 1,
          limit: query.limit ?? 25,
          totalItems: 0,
          totalPages: 0,
        },
        rows: [],
        fetchedAt: new Date().toISOString(),
        cached: false,
      };
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const sortBy = query.sortBy ?? (query.dimension === 'date' ? 'key' : 'clicks');
    const sortDir = query.sortDir ?? 'desc';
    const searchTerm = query.search?.trim().toLowerCase() ?? '';

    const cacheVer = await getAnalyticsCacheVersion(this.redisService);
    const siteHash = createHash('sha256')
      .update(prop.siteUrl)
      .digest('hex')
      .slice(0, 12);
    const keyHash = createHash('sha256')
      .update(
        JSON.stringify({
          organizationId,
          siteUrl: prop.siteUrl,
          dimension: query.dimension,
          startDate: ranges.startDate,
          endDate: ranges.endDate,
          searchType,
          dataState,
          dimensionFilterGroups,
          cacheVer,
        }),
      )
      .digest('hex')
      .slice(0, 20);
    const cacheKey = `gsc:v1:org:${organizationId}:site:${siteHash}:dim:${query.dimension}:${ANALYTICS_CACHE_VERSION_KEY}:${keyHash}`;

    const fullDataset = await this.runCachedAndDeduplicated<{
      rows: SearchConsoleDimensionRow[];
      apiTruncated: boolean;
      fetchedAt: string;
      cached: boolean;
    }>(
      cacheKey,
      forceRefresh,
      (value, cached) => ({ ...value, cached }),
      async () => {
        const res = await this.apiClient.querySearchAnalytics(
          organizationId,
          prop.googleConnectionId,
          prop.siteUrl,
          {
            startDate: ranges.startDate,
            endDate: ranges.endDate,
            dimensions: [query.dimension],
            type: searchType,
            dataState,
            rowLimit: 5000,
            ...(dimensionFilterGroups ? { dimensionFilterGroups } : {}),
          },
        );
        const rawRows = res.rows ?? [];
        const totalClicks = rawRows.reduce((acc, r) => acc + toNum(r.clicks), 0);
        const totalImpressions = rawRows.reduce(
          (acc, r) => acc + toNum(r.impressions),
          0,
        );
        return {
          rows: this.mapDimensionRows(rawRows, totalClicks, totalImpressions),
          apiTruncated: rawRows.length >= 5000,
          fetchedAt: new Date().toISOString(),
          cached: false,
        };
      },
    );

    const filtered = searchTerm
      ? fullDataset.rows.filter((r) => r.key.toLowerCase().includes(searchTerm))
      : fullDataset.rows;

    const sorted = [...filtered].sort((a, b) => {
      if (sortBy === 'key') {
        const cmp = a.key.localeCompare(b.key);
        return sortDir === 'asc' ? cmp : -cmp;
      }
      if (sortBy === 'position') {
        if (a.position === null && b.position === null) return 0;
        if (a.position === null) return 1;
        if (b.position === null) return -1;
        return sortDir === 'asc'
          ? a.position - b.position
          : b.position - a.position;
      }
      const va = a[sortBy];
      const vb = b[sortBy];
      return sortDir === 'asc' ? va - vb : vb - va;
    });

    const totalItems = sorted.length;
    const totalPages = totalItems > 0 ? Math.ceil(totalItems / limit) : 0;
    const safePage = totalPages > 0 ? Math.min(page, totalPages) : 1;
    const startIdx = (safePage - 1) * limit;
    const pagedRows = sorted.slice(startIdx, startIdx + limit);

    const matchedClicks = sorted.reduce((acc, r) => acc + r.clicks, 0);
    const matchedImpressions = sorted.reduce((acc, r) => acc + r.impressions, 0);

    return {
      property: {
        id: prop.id,
        siteUrl: prop.siteUrl,
        displayName: prop.displayName,
      },
      dimension: query.dimension,
      dateRange: {
        preset: ranges.preset,
        startDate: ranges.startDate,
        endDate: ranges.endDate,
      },
      searchType,
      dataState,
      supported: true,
      unsupportedReason: null,
      totals: {
        clicks: matchedClicks,
        impressions: matchedImpressions,
        ctr:
          matchedImpressions > 0
            ? round(matchedClicks / matchedImpressions, 4)
            : 0,
        totalMatchingRows: totalItems,
        apiTruncated: fullDataset.apiTruncated,
      },
      pagination: {
        page: safePage,
        limit,
        totalItems,
        totalPages,
      },
      rows: pagedRows,
      fetchedAt: fullDataset.fetchedAt,
      cached: fullDataset.cached,
    };
  }
}
