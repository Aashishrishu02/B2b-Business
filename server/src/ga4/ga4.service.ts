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
  GOOGLE_ANALYTICS_READONLY_SCOPE,
  GoogleOAuthService,
} from '../google/google-oauth.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import type {
  Ga4ConnectQueryDto,
  Ga4DiscoverPropertiesQueryDto,
  Ga4ListPropertiesQueryDto,
  Ga4MapPropertyDto,
  Ga4RealtimeQueryDto,
  Ga4ReportQueryDto,
  Ga4UpdatePropertyMappingDto,
} from './dto/ga4.dto.js';
import { Ga4ApiClientService, type Ga4RawReportResponse } from './ga4-api-client.service.js';
import type {
  Ga4DiscoveredProperty,
  Ga4PropertySummary,
  Ga4RealtimeResponse,
  Ga4ReportResponse,
  Ga4StatusResponse,
} from './ga4.types.js';

export type Ga4Actor =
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

const HISTORICAL_CACHE_TTL_SECONDS = 180;
const REALTIME_CACHE_TTL_SECONDS = 25;

function toNum(value?: string): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function normalizeGa4Date(raw?: string): string {
  if (!raw || raw.length !== 8) return raw ?? '';
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

@Injectable()
export class Ga4Service {
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly oauthService: GoogleOAuthService,
    private readonly ga4ApiClient: Ga4ApiClientService,
    private readonly permissionsService: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly auditService: AuditService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  private orgIdOf(actor: Ga4Actor): string {
    return actor.kind === 'USER'
      ? actor.orgContext.organizationId
      : actor.organizationId;
  }

  private async authorize(
    actor: Ga4Actor,
    requiredPermissions: (typeof PERMISSION_KEYS)[keyof typeof PERMISSION_KEYS][],
    locationId?: string | null,
    requireManageLocation = false,
  ): Promise<{ unrestrictedLocations: boolean; allowedLocationIds: string[] | null }> {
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

  async getStatus(actor: Ga4Actor): Promise<Ga4StatusResponse> {
    const scope = await this.authorize(actor, [PERMISSION_KEYS.ANALYTICS_GOOGLE]);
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
      hasAnalyticsScope: (c.scopes ?? []).includes(
        GOOGLE_ANALYTICS_READONLY_SCOPE,
      ),
      scopes: c.scopes ?? [],
    }));

    return {
      oauthConfigured: oauthStatus.configured,
      analyticsScope: GOOGLE_ANALYTICS_READONLY_SCOPE,
      hasActiveConnection: mappedConns.some(
        (c) => c.status === GoogleConnectionStatus.ACTIVE,
      ),
      hasAnalyticsScope: mappedConns.some(
        (c) => c.status === GoogleConnectionStatus.ACTIVE && c.hasAnalyticsScope,
      ),
      connections: mappedConns,
      mappedPropertiesCount: properties.length,
      properties,
    };
  }

  async getAuthorizationUrl(actor: Ga4Actor, query: Ga4ConnectQueryDto) {
    await this.authorize(actor, [
      PERMISSION_KEYS.ANALYTICS_GOOGLE,
      PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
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
        : '/website-analytics';

    return this.oauthService.createAuthorizationUrl(
      organizationId,
      actor.kind === 'USER' ? actor.userId : actor.adminId,
      returnPath,
      {
        ...(actor.kind === 'PLATFORM_ADMIN'
          ? { platformAdminId: actor.adminId }
          : {}),
        ...(query.connectionId ? { reconnectConnectionId: query.connectionId } : {}),
        extraScopes: [GOOGLE_ANALYTICS_READONLY_SCOPE],
      },
    );
  }

  async discoverProperties(
    actor: Ga4Actor,
    query: Ga4DiscoverPropertiesQueryDto,
  ): Promise<Ga4DiscoveredProperty[]> {
    const scope = await this.authorize(actor, [
      PERMISSION_KEYS.ANALYTICS_GOOGLE,
      PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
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
        (c.scopes ?? []).includes(GOOGLE_ANALYTICS_READONLY_SCOPE),
      );
      connectionId = withScope?.id ?? conns[0]?.id;
    }

    if (!connectionId) {
      throw new NotFoundException(
        'No active Google connection found. Connect a Google account with GA4 permissions first.',
      );
    }

    const [summaries, existing] = await Promise.all([
      this.ga4ApiClient.listAccountSummaries(organizationId, connectionId),
      this.prisma.googleAnalyticsProperty.findMany({
        where: { organizationId },
        select: { id: true, propertyId: true, locationId: true, isActive: true },
      }),
    ]);

    const existingMap = new Map(existing.map((e) => [e.propertyId, e]));
    const discovered: Ga4DiscoveredProperty[] = [];

    for (const acc of summaries) {
      const accountResource = acc.account ?? '';
      const accountDisplayName = acc.displayName ?? accountResource;
      for (const prop of acc.propertySummaries ?? []) {
        const propertyResource = prop.property ?? '';
        const propertyId = propertyResource.replace(/^properties\//, '');
        if (!propertyId) continue;
        const mapped = existingMap.get(propertyId);
        if (mapped && !scope.unrestrictedLocations &&
            (!mapped.locationId || !scope.allowedLocationIds?.includes(mapped.locationId))) continue;
        discovered.push({
          propertyResource: `properties/${propertyId}`,
          propertyId,
          displayName: prop.displayName ?? `Property ${propertyId}`,
          propertyType: prop.propertyType ?? null,
          accountResource,
          accountDisplayName,
          alreadyMapped: Boolean(mapped?.isActive),
          mappedId: mapped?.id ?? null,
          mappedLocationId: mapped?.locationId ?? null,
        });
      }
    }

    return discovered;
  }

  async listProperties(
    actor: Ga4Actor,
    query: Ga4ListPropertiesQueryDto,
  ): Promise<Ga4PropertySummary[]> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.ANALYTICS_GOOGLE],
      query.locationId,
    );
    const organizationId = this.orgIdOf(actor);
    return this.listMappedPropertiesInternal(organizationId, scope, query);
  }

  private async listMappedPropertiesInternal(
    organizationId: string,
    scope: { unrestrictedLocations: boolean; allowedLocationIds: string[] | null },
    query?: Ga4ListPropertiesQueryDto,
  ): Promise<Ga4PropertySummary[]> {
    const includeInactive =
      query?.includeInactive === 'true' || query?.includeInactive === '1';

    const rows = await this.prisma.googleAnalyticsProperty.findMany({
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
      connectionStatus: row.googleConnection?.status ?? GoogleConnectionStatus.ACTIVE,
      hasAnalyticsScope: (row.googleConnection?.scopes ?? []).includes(
        GOOGLE_ANALYTICS_READONLY_SCOPE,
      ),
      propertyResource: row.propertyResource,
      propertyId: row.propertyId,
      displayName: row.displayName,
      accountResource: row.accountResource,
      accountDisplayName: row.accountDisplayName,
      timeZone: row.timeZone,
      currencyCode: row.currencyCode,
      industryCategory: row.industryCategory,
      propertyType: row.propertyType,
      isDefault: row.isDefault,
      isActive: row.isActive,
      lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
      lastError: row.lastError ? 'Unable to sync. Check connection and property access.' : null,
    }));
  }

  async mapProperty(
    actor: Ga4Actor,
    dto: Ga4MapPropertyDto,
  ): Promise<Ga4PropertySummary> {
    const scope = await this.authorize(
      actor,
      [
        PERMISSION_KEYS.ANALYTICS_GOOGLE,
        PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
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

    const cleanPropertyId = dto.propertyId.replace(/^properties\//, '');

    // Verify access and enrich official property metadata via Admin API
    let displayName = dto.displayName?.trim() || `GA4 Property ${cleanPropertyId}`;
    let timeZone: string | null = null;
    let currencyCode: string | null = null;
    let industryCategory: string | null = null;
    let propertyType: string | null = null;
    let accountResource: string | null = null;
    let accountDisplayName: string | null = null;

    const [meta, summaries] = await Promise.all([
      this.ga4ApiClient.getPropertyMetadata(
        organizationId,
        conn.id,
        cleanPropertyId,
      ),
      this.ga4ApiClient
        .listAccountSummaries(organizationId, conn.id)
        .catch(() => []),
    ]);

    displayName = meta.displayName ?? displayName;
    timeZone = meta.timeZone ?? null;
    currencyCode = meta.currencyCode ?? null;
    industryCategory = meta.industryCategory ?? null;
    propertyType = meta.propertyType ?? null;
    accountResource = meta.parent ?? null;

    for (const acc of summaries) {
      const hit = acc.propertySummaries?.find(
        (p) => p.property?.replace(/^properties\//, '') === cleanPropertyId,
      );
      if (hit) {
        accountResource = acc.account ?? accountResource;
        accountDisplayName = acc.displayName ?? null;
        propertyType = hit.propertyType ?? propertyType;
        break;
      }
    }

    if (!scope.unrestrictedLocations && !dto.locationId) {
      throw new ForbiddenException('Choose an authorized location for this property.');
    }
    const saved = await this.prisma.$transaction(async (tx) => {
      if (!scope.unrestrictedLocations) {
        const previous = await tx.googleAnalyticsProperty.findFirst({
          where: { organizationId, propertyId: cleanPropertyId },
          select: { locationId: true },
        });
        if (previous && (!previous.locationId || !scope.allowedLocationIds?.includes(previous.locationId))) {
          throw new ForbiddenException('This property is outside your location access.');
        }
      }
      if (dto.isDefault) {
        await tx.googleAnalyticsProperty.updateMany({
          where: { organizationId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const existingCount = await tx.googleAnalyticsProperty.count({
        where: { organizationId, isActive: true },
      });

      return tx.googleAnalyticsProperty.upsert({
        where: {
          organizationId_propertyId: {
            organizationId,
            propertyId: cleanPropertyId,
          },
        },
        create: {
          organizationId,
          locationId: dto.locationId ?? null,
          googleConnectionId: conn.id,
          propertyResource: `properties/${cleanPropertyId}`,
          propertyId: cleanPropertyId,
          displayName,
          accountResource,
          accountDisplayName,
          timeZone,
          currencyCode,
          industryCategory,
          propertyType,
          isDefault: dto.isDefault ?? existingCount === 0,
          isActive: true,
          lastSyncedAt: new Date(),
          lastError: null,
        },
        update: {
          locationId: dto.locationId ?? null,
          googleConnectionId: conn.id,
          displayName,
          accountResource,
          accountDisplayName,
          timeZone,
          currencyCode,
          industryCategory,
          propertyType,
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
      action: 'GA4_PROPERTY_MAPPED',
      resourceType: 'GoogleAnalyticsProperty',
      resourceId: saved.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        propertyId: cleanPropertyId,
        locationId: dto.locationId ?? null,
      },
    });

    await invalidateAnalyticsCache(this.redisService);

    const list = await this.listMappedPropertiesInternal(organizationId, scope);
    const found = list.find((p) => p.id === saved.id);
    if (!found) {
      throw new NotFoundException('Mapped GA4 property could not be loaded');
    }
    return found;
  }

  async updatePropertyMapping(
    actor: Ga4Actor,
    propertyMappingId: string,
    dto: Ga4UpdatePropertyMappingDto,
  ): Promise<Ga4PropertySummary> {
    const organizationId = this.orgIdOf(actor);
    const existing = await this.prisma.googleAnalyticsProperty.findFirst({
      where: { id: propertyMappingId, organizationId },
    });
    if (!existing) {
      throw new NotFoundException('GA4 property mapping not found in this business');
    }

    const scope = await this.authorize(
      actor,
      [
        PERMISSION_KEYS.ANALYTICS_GOOGLE,
        PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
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
        await tx.googleAnalyticsProperty.updateMany({
          where: { organizationId, isDefault: true },
          data: { isDefault: false },
        });
      }
      await tx.googleAnalyticsProperty.update({
        where: { id: existing.id },
        data: {
          ...(dto.locationId !== undefined ? { locationId: dto.locationId } : {}),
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
      throw new NotFoundException('GA4 property mapping not found after update');
    }
    return found;
  }

  async deletePropertyMapping(
    actor: Ga4Actor,
    propertyMappingId: string,
  ): Promise<{ deleted: boolean }> {
    const organizationId = this.orgIdOf(actor);
    const existing = await this.prisma.googleAnalyticsProperty.findFirst({
      where: { id: propertyMappingId, organizationId },
    });
    if (!existing) {
      throw new NotFoundException('GA4 property mapping not found in this business');
    }

    const scope = await this.authorize(
      actor,
      [
        PERMISSION_KEYS.ANALYTICS_GOOGLE,
        PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
      ],
      existing.locationId ?? undefined,
      true,
    );

    if (!scope.unrestrictedLocations && !existing.locationId) {
      throw new ForbiddenException('Business-wide property access is required.');
    }
    await this.prisma.googleAnalyticsProperty.delete({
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
      action: 'GA4_PROPERTY_UNMAPPED',
      resourceType: 'GoogleAnalyticsProperty',
      resourceId: existing.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: { propertyId: existing.propertyId },
    });

    await invalidateAnalyticsCache(this.redisService);
    return { deleted: true };
  }

  private async resolveAuthorizedProperty(
    organizationId: string,
    scope: { unrestrictedLocations: boolean; allowedLocationIds: string[] | null },
    propertyMappingId?: string,
    locationId?: string,
  ) {
    const candidates = await this.prisma.googleAnalyticsProperty.findMany({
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
        message: 'No active GA4 property mapped for this business or selection.',
        code: 'GA4_PROPERTY_NOT_MAPPED',
      });
    }

    if (!scope.unrestrictedLocations) {
      const allowed = new Set(scope.allowedLocationIds ?? []);
      if (!selected.locationId || !allowed.has(selected.locationId)) {
        throw new ForbiddenException(
          'You do not have location permission to access this GA4 property.',
        );
      }
    }

    if (selected.googleConnection.status !== GoogleConnectionStatus.ACTIVE) {
      throw new ConflictException({
        message:
          'The Google connection linked to this GA4 property requires reconnection.',
        code: 'REAUTH_REQUIRED',
      });
    }

    return selected;
  }

  private resolveDateRange(query: Ga4ReportQueryDto): {
    preset: '7d' | '30d' | '90d' | 'custom';
    startDate: string;
    endDate: string;
  } {
    const preset = query.days ?? '30d';
    const now = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);

    if (preset === 'custom') {
      if (!query.from || !query.to) {
        throw new BadRequestException(
          'Custom date range requires both "from" and "to" ISO dates.',
        );
      }
      const start = new Date(query.from);
      const end = new Date(query.to);
      if (
        Number.isNaN(start.getTime()) ||
        Number.isNaN(end.getTime()) ||
        start > end
      ) {
        throw new BadRequestException(
          '"from" date must be valid and earlier than or equal to "to" date.',
        );
      }
      const spanDays = (end.getTime() - start.getTime()) / 86_400_000;
      if (spanDays > 366) {
        throw new BadRequestException(
          'Custom GA4 reporting window cannot exceed 366 days.',
        );
      }
      return { preset, startDate: fmt(start), endDate: fmt(end) };
    }

    const daysCount = preset === '7d' ? 7 : preset === '90d' ? 90 : 30;
    const endDate = fmt(now);
    const start = new Date(now.getTime() - (daysCount - 1) * 86_400_000);
    return { preset, startDate: fmt(start), endDate };
  }

  private async runCachedAndDeduplicated<T>(
    cacheKey: string,
    ttlSeconds: number,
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
        // Fallback cleanly to live fetch when cache read fails
      }
    }

    const existingPromise = this.inFlight.get(cacheKey) as Promise<T> | undefined;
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
              ttlSeconds,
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

  async getHistoricalReport(
    actor: Ga4Actor,
    query: Ga4ReportQueryDto,
  ): Promise<Ga4ReportResponse> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.ANALYTICS_GOOGLE],
      query.locationId,
    );
    const organizationId = this.orgIdOf(actor);
    const prop = await this.resolveAuthorizedProperty(
      organizationId,
      scope,
      query.propertyMappingId,
      query.locationId,
    );
    const range = this.resolveDateRange(query);
    const forceRefresh = query.refresh === 'true' || query.refresh === '1';

    const cacheVer = await getAnalyticsCacheVersion(this.redisService);
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          organizationId,
          propertyId: prop.propertyId,
          locationId: prop.locationId,
          startDate: range.startDate,
          endDate: range.endDate,
          cacheVer,
        }),
      )
      .digest('hex')
      .slice(0, 20);
    const cacheKey = `ga4:v1:org:${organizationId}:prop:${prop.propertyId}:report:${ANALYTICS_CACHE_VERSION_KEY}:${hash}`;

    const report = await this.runCachedAndDeduplicated<Ga4ReportResponse>(
      cacheKey,
      HISTORICAL_CACHE_TTL_SECONDS,
      forceRefresh,
      (value, cached) => ({
        ...value,
        metadata: { ...value.metadata, cached },
      }),
      async () => {
        const dateRanges = [
          { startDate: range.startDate, endDate: range.endDate },
        ];

        const [
          summaryRes,
          newVsReturningRes,
          trendRes,
          deviceRes,
          channelRes,
          countryRes,
          cityRes,
          ageRes,
        ] = await Promise.all([
          this.ga4ApiClient.runReport(
            organizationId,
            prop.googleConnectionId,
            prop.propertyId,
            {
              dateRanges,
              metrics: [
                { name: 'totalUsers' },
                { name: 'newUsers' },
                { name: 'activeUsers' },
                { name: 'sessions' },
                { name: 'engagementRate' },
                { name: 'userEngagementDuration' },
                { name: 'averageSessionDuration' },
                { name: 'totalRevenue' },
                { name: 'screenPageViews' },
              ],
            },
          ),
          this.ga4ApiClient.runReport(
            organizationId,
            prop.googleConnectionId,
            prop.propertyId,
            {
              dateRanges,
              dimensions: [{ name: 'newVsReturning' }],
              metrics: [{ name: 'totalUsers' }, { name: 'sessions' }],
            },
          ),
          this.ga4ApiClient.runReport(
            organizationId,
            prop.googleConnectionId,
            prop.propertyId,
            {
              dateRanges,
              dimensions: [{ name: 'date' }],
              metrics: [
                { name: 'totalUsers' },
                { name: 'newUsers' },
                { name: 'sessions' },
                { name: 'engagementRate' },
                { name: 'totalRevenue' },
              ],
              orderBys: [{ dimension: { dimensionName: 'date' }, desc: false }],
            },
          ),
          this.ga4ApiClient.runReport(
            organizationId,
            prop.googleConnectionId,
            prop.propertyId,
            {
              dateRanges,
              dimensions: [{ name: 'deviceCategory' }],
              metrics: [
                { name: 'totalUsers' },
                { name: 'newUsers' },
                { name: 'sessions' },
                { name: 'engagementRate' },
              ],
              orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
            },
          ),
          this.ga4ApiClient.runReport(
            organizationId,
            prop.googleConnectionId,
            prop.propertyId,
            {
              dateRanges,
              dimensions: [{ name: 'sessionDefaultChannelGroup' }],
              metrics: [
                { name: 'totalUsers' },
                { name: 'newUsers' },
                { name: 'sessions' },
                { name: 'engagementRate' },
                { name: 'averageSessionDuration' },
                { name: 'totalRevenue' },
              ],
              orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
              limit: 50,
            },
          ),
          this.ga4ApiClient.runReport(
            organizationId,
            prop.googleConnectionId,
            prop.propertyId,
            {
              dateRanges,
              dimensions: [{ name: 'country' }],
              metrics: [
                { name: 'totalUsers' },
                { name: 'newUsers' },
                { name: 'sessions' },
                { name: 'engagementRate' },
                { name: 'totalRevenue' },
              ],
              orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
              limit: 20,
            },
          ),
          this.ga4ApiClient.runReport(
            organizationId,
            prop.googleConnectionId,
            prop.propertyId,
            {
              dateRanges,
              dimensions: [{ name: 'city' }, { name: 'country' }],
              metrics: [
                { name: 'totalUsers' },
                { name: 'newUsers' },
                { name: 'sessions' },
                { name: 'engagementRate' },
              ],
              orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
              limit: 20,
            },
          ),
          this.ga4ApiClient
            .runReport(
              organizationId,
              prop.googleConnectionId,
              prop.propertyId,
              {
                dateRanges,
                dimensions: [{ name: 'userAgeBracket' }],
                metrics: [{ name: 'totalUsers' }, { name: 'sessions' }],
                orderBys: [{ dimension: { dimensionName: 'userAgeBracket' }, desc: false }],
              },
            )
            .catch(
              (): Ga4RawReportResponse => ({
                rows: [],
                metadata: { subjectToThresholding: true },
              }),
            ),
        ]);

        const sumMetrics = summaryRes.rows?.[0]?.metricValues ?? [];
        const totalUsers = toNum(sumMetrics[0]?.value);
        const newUsers = toNum(sumMetrics[1]?.value);
        const activeUsers = toNum(sumMetrics[2]?.value);
        const sessions = toNum(sumMetrics[3]?.value);
        const engagementRate = toNum(sumMetrics[4]?.value);
        const userEngagementDurationSeconds = toNum(sumMetrics[5]?.value);
        const averageSessionDurationSeconds = toNum(sumMetrics[6]?.value);
        const totalRevenue = toNum(sumMetrics[7]?.value);
        const screenPageViews = toNum(sumMetrics[8]?.value);

        const nvrRows = newVsReturningRes.rows ?? [];
        let returningUsers: number | null = null;
        if (nvrRows.length > 0) {
          const returningRow = nvrRows.find((r) => {
            const label = (r.dimensionValues?.[0]?.value ?? '').toLowerCase();
            return label === 'returning' || label === 'established';
          });
          returningUsers = returningRow
            ? toNum(returningRow.metricValues?.[0]?.value)
            : 0;
        }

        const trend = (trendRes.rows ?? []).map((r) => ({
          date: normalizeGa4Date(r.dimensionValues?.[0]?.value),
          totalUsers: toNum(r.metricValues?.[0]?.value),
          newUsers: toNum(r.metricValues?.[1]?.value),
          sessions: toNum(r.metricValues?.[2]?.value),
          engagementRate: toNum(r.metricValues?.[3]?.value),
          totalRevenue: toNum(r.metricValues?.[4]?.value),
        }));

        const rawDevices = deviceRes.rows ?? [];
        const totalDeviceUsers = rawDevices.reduce(
          (acc, r) => acc + toNum(r.metricValues?.[0]?.value),
          0,
        );
        const devices = rawDevices.map((r) => {
          const usersCount = toNum(r.metricValues?.[0]?.value);
          return {
            deviceCategory: r.dimensionValues?.[0]?.value || 'unknown',
            totalUsers: usersCount,
            newUsers: toNum(r.metricValues?.[1]?.value),
            sessions: toNum(r.metricValues?.[2]?.value),
            engagementRate: toNum(r.metricValues?.[3]?.value),
            sharePercent:
              totalDeviceUsers > 0
                ? Number(((usersCount / totalDeviceUsers) * 100).toFixed(1))
                : 0,
          };
        });

        const channels = (channelRes.rows ?? []).map((r) => ({
          channel: r.dimensionValues?.[0]?.value || 'Unassigned',
          totalUsers: toNum(r.metricValues?.[0]?.value),
          newUsers: toNum(r.metricValues?.[1]?.value),
          sessions: toNum(r.metricValues?.[2]?.value),
          engagementRate: toNum(r.metricValues?.[3]?.value),
          averageSessionDurationSeconds: toNum(r.metricValues?.[4]?.value),
          totalRevenue: toNum(r.metricValues?.[5]?.value),
        }));

        const countries = (countryRes.rows ?? []).map((r) => ({
          country: r.dimensionValues?.[0]?.value || '(not set)',
          totalUsers: toNum(r.metricValues?.[0]?.value),
          newUsers: toNum(r.metricValues?.[1]?.value),
          sessions: toNum(r.metricValues?.[2]?.value),
          engagementRate: toNum(r.metricValues?.[3]?.value),
          totalRevenue: toNum(r.metricValues?.[4]?.value),
        }));

        const cities = (cityRes.rows ?? []).map((r) => ({
          city: r.dimensionValues?.[0]?.value || '(not set)',
          country: r.dimensionValues?.[1]?.value || '(not set)',
          totalUsers: toNum(r.metricValues?.[0]?.value),
          newUsers: toNum(r.metricValues?.[1]?.value),
          sessions: toNum(r.metricValues?.[2]?.value),
          engagementRate: toNum(r.metricValues?.[3]?.value),
        }));

        const ageRows = (ageRes.rows ?? []).filter(
          (r) =>
            r.dimensionValues?.[0]?.value &&
            r.dimensionValues[0].value !== 'unknown',
        );
        const totalAgeUsers = ageRows.reduce(
          (acc, r) => acc + toNum(r.metricValues?.[0]?.value),
          0,
        );
        const demographicsThresholded = Boolean(
          ageRes.metadata?.subjectToThresholding ||
            ageRes.metadata?.dataLossFromOtherRow,
        );
        const ageGroups = ageRows.map((r) => {
          const usersCount = toNum(r.metricValues?.[0]?.value);
          return {
            ageBracket: r.dimensionValues?.[0]?.value || 'unknown',
            totalUsers: usersCount,
            sessions: toNum(r.metricValues?.[1]?.value),
            sharePercent:
              totalAgeUsers > 0
                ? Number(((usersCount / totalAgeUsers) * 100).toFixed(1))
                : 0,
          };
        });

        await this.prisma.googleAnalyticsProperty
          .update({
            where: { id: prop.id },
            data: { lastSyncedAt: new Date(), lastError: null },
          })
          .catch(() => undefined);

        return {
          property: {
            id: prop.id,
            propertyId: prop.propertyId,
            displayName: prop.displayName,
            accountDisplayName: prop.accountDisplayName,
            timeZone: prop.timeZone ?? summaryRes.metadata?.timeZone ?? null,
            currencyCode:
              prop.currencyCode ?? summaryRes.metadata?.currencyCode ?? null,
            locationId: prop.locationId,
            locationName: prop.location?.name ?? null,
          },
          dateRange: range,
          kpis: {
            totalUsers,
            newUsers,
            returningUsers,
            activeUsers,
            sessions,
            engagementRate,
            averageSessionDurationSeconds,
            userEngagementDurationSeconds,
            avgEngagementTimePerUserSeconds:
              totalUsers > 0
                ? Number((userEngagementDurationSeconds / totalUsers).toFixed(1))
                : 0,
            totalRevenue,
            screenPageViews,
          },
          trend,
          devices,
          countries,
          cities,
          demographics: {
            available: ageGroups.length > 0,
            thresholded: demographicsThresholded,
            reason:
              ageGroups.length === 0
                ? demographicsThresholded
                  ? 'Age-group demographics were withheld or thresholded by Google Analytics privacy protections (Google Signals).'
                  : 'No age-group demographic data was reported for this property and date range.'
                : demographicsThresholded
                  ? 'Some age brackets may be subject to Google Analytics privacy thresholding.'
                  : null,
            ageGroups,
          },
          channels,
          metadata: {
            currencyCode:
              summaryRes.metadata?.currencyCode ?? prop.currencyCode ?? null,
            hasData: Boolean(summaryRes.rows?.length || trend.length),
            dataLossFromOtherRow: Boolean(
              summaryRes.metadata?.dataLossFromOtherRow,
            ),
            subjectToThresholding: Boolean(
              summaryRes.metadata?.subjectToThresholding ||
                demographicsThresholded,
            ),
            fetchedAt: new Date().toISOString(),
            cached: false,
          },
        };
      },
    );

    if (query.channelSearch?.trim()) {
      const term = query.channelSearch.trim().toLowerCase();
      return {
        ...report,
        channels: report.channels.filter((c) =>
          c.channel.toLowerCase().includes(term),
        ),
      };
    }

    return report;
  }

  async getRealtimeReport(
    actor: Ga4Actor,
    query: Ga4RealtimeQueryDto,
  ): Promise<Ga4RealtimeResponse> {
    const scope = await this.authorize(
      actor,
      [PERMISSION_KEYS.ANALYTICS_GOOGLE],
      query.locationId,
    );
    const organizationId = this.orgIdOf(actor);
    const prop = await this.resolveAuthorizedProperty(
      organizationId,
      scope,
      query.propertyMappingId,
      query.locationId,
    );
    const forceRefresh = query.refresh === 'true' || query.refresh === '1';

    const cacheVer = await getAnalyticsCacheVersion(this.redisService);
    const cacheKey = `ga4:v1:org:${organizationId}:prop:${prop.propertyId}:realtime:${ANALYTICS_CACHE_VERSION_KEY}:${cacheVer}`;

    return this.runCachedAndDeduplicated<Ga4RealtimeResponse>(
      cacheKey,
      REALTIME_CACHE_TTL_SECONDS,
      forceRefresh,
      (value, cached) => ({ ...value, cached }),
      async () => {
        const minuteRanges = [{ startMinutesAgo: 29, endMinutesAgo: 0 }];

        const [totalsRes, minutesRes, countriesRes, pagesRes, devicesRes] =
          await Promise.all([
            this.ga4ApiClient.runRealtimeReport(
              organizationId,
              prop.googleConnectionId,
              prop.propertyId,
              {
                minuteRanges,
                metrics: [
                  { name: 'activeUsers' },
                  { name: 'screenPageViews' },
                ],
              },
            ),
            this.ga4ApiClient.runRealtimeReport(
              organizationId,
              prop.googleConnectionId,
              prop.propertyId,
              {
                minuteRanges,
                dimensions: [{ name: 'minutesAgo' }],
                metrics: [
                  { name: 'activeUsers' },
                  { name: 'screenPageViews' },
                ],
              },
            ),
            this.ga4ApiClient.runRealtimeReport(
              organizationId,
              prop.googleConnectionId,
              prop.propertyId,
              {
                minuteRanges,
                dimensions: [{ name: 'country' }],
                metrics: [{ name: 'activeUsers' }],
                orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
                limit: 10,
              },
            ),
            this.ga4ApiClient.runRealtimeReport(
              organizationId,
              prop.googleConnectionId,
              prop.propertyId,
              {
                minuteRanges,
                dimensions: [{ name: 'unifiedScreenName' }],
                metrics: [
                  { name: 'activeUsers' },
                  { name: 'screenPageViews' },
                ],
                orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
                limit: 15,
              },
            ),
            this.ga4ApiClient.runRealtimeReport(
              organizationId,
              prop.googleConnectionId,
              prop.propertyId,
              {
                minuteRanges,
                dimensions: [{ name: 'deviceCategory' }],
                metrics: [{ name: 'activeUsers' }],
                orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
              },
            ),
          ]);

        const totalMetrics = totalsRes.rows?.[0]?.metricValues ?? [];
        const activeUsers = toNum(totalMetrics[0]?.value);
        const screenPageViews = toNum(totalMetrics[1]?.value);

        const minuteMap = new Map<
          number,
          { activeUsers: number; screenPageViews: number }
        >();
        for (const r of minutesRes.rows ?? []) {
          const min = Number(r.dimensionValues?.[0]?.value ?? -1);
          if (!Number.isInteger(min) || min < 0 || min > 29) continue;
          minuteMap.set(min, {
            activeUsers: toNum(r.metricValues?.[0]?.value),
            screenPageViews: toNum(r.metricValues?.[1]?.value),
          });
        }

        const minuteSeries = Array.from({ length: 30 }, (_, idx) => {
          const min = 29 - idx;
          const entry = minuteMap.get(min) ?? {
            activeUsers: 0,
            screenPageViews: 0,
          };
          return {
            minutesAgo: min,
            label: min === 0 ? 'Now' : `-${min}m`,
            activeUsers: entry.activeUsers,
            screenPageViews: entry.screenPageViews,
          };
        });

        let last5MinutesActiveUsers = 0;
        let last5MinutesScreenPageViews = 0;
        for (let m = 0; m < 5; m++) {
          const entry = minuteMap.get(m);
          if (entry) {
            last5MinutesActiveUsers += entry.activeUsers;
            last5MinutesScreenPageViews += entry.screenPageViews;
          }
        }

        const countryRows = countriesRes.rows ?? [];
        const totalCountryUsers = countryRows.reduce(
          (acc, r) => acc + toNum(r.metricValues?.[0]?.value),
          0,
        );
        const leadingCountries = countryRows.map((r) => {
          const count = toNum(r.metricValues?.[0]?.value);
          return {
            country: r.dimensionValues?.[0]?.value || '(not set)',
            activeUsers: count,
            sharePercent:
              totalCountryUsers > 0
                ? Number(((count / totalCountryUsers) * 100).toFixed(1))
                : 0,
          };
        });

        const currentlyViewedPages = (pagesRes.rows ?? []).map((r) => ({
          screenName: r.dimensionValues?.[0]?.value || '(not set)',
          activeUsers: toNum(r.metricValues?.[0]?.value),
          screenPageViews: toNum(r.metricValues?.[1]?.value),
        }));

        const devices = (devicesRes.rows ?? []).map((r) => ({
          deviceCategory: r.dimensionValues?.[0]?.value || 'unknown',
          activeUsers: toNum(r.metricValues?.[0]?.value),
        }));

        return {
          property: {
            id: prop.id,
            propertyId: prop.propertyId,
            displayName: prop.displayName,
            locationId: prop.locationId,
            locationName: prop.location?.name ?? null,
          },
          activeUsers,
          screenPageViews,
          last5MinutesActiveUsers,
          last5MinutesScreenPageViews,
          minuteSeries,
          leadingCountries,
          currentlyViewedPages,
          devices,
          fetchedAt: new Date().toISOString(),
          cached: false,
        };
      },
    );
  }
}
