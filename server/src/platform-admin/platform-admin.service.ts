import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { isUUID } from 'class-validator';
import { google } from 'googleapis';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  annotateSyncJobs,
  deriveConnectionSyncHealth,
} from '../google/google-sync-health.util.js';
import { AuditService } from '../audit/audit.service.js';
import { QueryAuditLogsDto } from '../audit/dto/query-audit-logs.dto.js';
import { parseDurationToSeconds } from '../auth/duration.util.js';
import {
  JWT_ISSUER,
  JWT_PLATFORM_AUDIENCE,
} from '../common/constants/api.constants.js';
import {
  InvalidTokenException,
  TokenReuseDetectedException,
} from '../common/exceptions/app.exceptions.js';
import type {
  PlatformAccessTokenPayload,
  PlatformRefreshTokenPayload,
} from '../common/types/auth.types.js';
import {
  generateOpaqueToken,
  generateUuid,
  hashPassword,
  hashToken,
  verifyDummyPassword,
  verifyPassword,
} from '../common/utils/crypto.util.js';
import { slugify } from '../common/utils/slug.util.js';
import { DatabaseService } from '../database/database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  AuditActorType,
  GoogleConnectionStatus,
  OrganizationStatus,
  OrganizationType,
  PerformanceMetricType,
  PlatformAdminStatus,
  PlatformRole,
  SubscriptionStatus,
  SyncJobStatus,
  SyncJobType,
} from '../generated/prisma/enums.js';
import { GbpSyncQueueService } from '../google/gbp-sync.processor.js';
import { GbpSyncService } from '../google/gbp-sync.service.js';
import { GoogleOAuthService } from '../google/google-oauth.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { BillingService } from '../billing/billing.service.js';
import {
  QueryAdminSubscriptionsDto,
  QueryAdminWebhooksDto,
  QueryBillingListDto,
} from '../billing/dto/billing.dto.js';
import {
  AssignSubscriptionDto,
  CreatePlanDto,
  UpdatePlanDto,
  UpdateSubscriptionDto,
} from '../subscriptions/dto/subscriptions.dto.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { UsageService } from '../usage/usage.service.js';
import {
  CreatePlatformBusinessDto,
  PlatformLoginDto,
  QueryBusinessAnalyticsDto,
  QueryBusinessLocationsDto,
  QueryBusinessMediaDto,
  QueryBusinessPostsDto,
  QueryBusinessReviewsDto,
  QueryPlatformLocationsDto,
  QueryPlatformOrganizationsDto,
  QueryPlatformOverviewDto,
  UpdateOrganizationStatusDto,
  UpdatePlatformBusinessDto,
  UpsertPlatformConfigDto,
} from './dto/platform-admin.dto.js';
import type { PlatformChangePasswordDto } from './dto/platform-users.dto.js';

const PLATFORM_ADMIN_SAFE_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  status: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const FORBIDDEN_CONFIG_KEY_PATTERN =
  /secret|password|token|api_?key|credential|database_url|jwt|google_client|gemini/i;

const PLATFORM_GOOGLE_LOGIN_STATE_PREFIX = 'platform:oauth:google:state:';
const PLATFORM_GOOGLE_LOGIN_EXCHANGE_PREFIX = 'platform:oauth:google:exchange:';
const PLATFORM_GOOGLE_LOGIN_TTL_SECONDS = 300;
const PLATFORM_GOOGLE_EXCHANGE_TTL_SECONDS = 120;
const GBP_MANAGE_SCOPE = 'https://www.googleapis.com/auth/business.manage';
const SUPER_ADMIN_GOOGLE_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  GBP_MANAGE_SCOPE,
] as const;

function normalizeNullableText(value?: string): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

@Injectable()
export class PlatformAdminService {
  private readonly logger = new Logger(PlatformAdminService.name);
  private readonly accessExpiresInSec: number;
  private readonly refreshExpiresInSec: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly database: DatabaseService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    private readonly subscriptionsService: SubscriptionsService,
    private readonly billingService: BillingService,
    private readonly usageService: UsageService,
    @Inject(forwardRef(() => GbpSyncService))
    private readonly gbpSyncService: GbpSyncService,
    @Inject(forwardRef(() => GbpSyncQueueService))
    private readonly gbpSyncQueueService: GbpSyncQueueService,
    @Inject(forwardRef(() => GoogleOAuthService))
    private readonly googleOAuthService: GoogleOAuthService,
    private readonly redisService: RedisService,
    private readonly permissionsService: PermissionsService,
  ) {
    this.accessExpiresInSec = parseDurationToSeconds(
      this.configService.get<string>('jwt.accessExpiresIn') ?? '15m',
    );
    this.refreshExpiresInSec = parseDurationToSeconds(
      this.configService.get<string>('jwt.refreshExpiresIn') ?? '7d',
    );
  }

  async login(
    dto: PlatformLoginDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const email = dto.email.trim().toLowerCase();

    const admin = await this.prisma.platformAdmin.findUnique({
      where: { email },
      select: {
        ...PLATFORM_ADMIN_SAFE_SELECT,
        passwordHash: true,
      },
    });

    if (!admin) {
      await verifyDummyPassword(dto.password);
      throw new UnauthorizedException('Invalid platform credentials');
    }

    const valid = await verifyPassword(dto.password, admin.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid platform credentials');
    }

    if (admin.status !== PlatformAdminStatus.ACTIVE) {
      throw new UnauthorizedException('Platform admin account is not active');
    }

    const updatedAdmin = await this.prisma.platformAdmin.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() },
      select: PLATFORM_ADMIN_SAFE_SELECT,
    });

    const sessionId = generateUuid();
    const familyId = generateUuid();
    const { accessToken, refreshToken } = await this.signPlatformTokens(
      updatedAdmin,
      sessionId,
      familyId,
    );

    await this.prisma.platformRefreshSession.create({
      data: {
        id: sessionId,
        platformAdminId: updatedAdmin.id,
        tokenHash: hashToken(refreshToken),
        familyId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        expiresAt: new Date(Date.now() + this.refreshExpiresInSec * 1000),
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: updatedAdmin.id,
      action: 'PLATFORM_ADMIN_LOGGED_IN',
      resourceType: 'PlatformAdmin',
      resourceId: updatedAdmin.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      admin: updatedAdmin,
      tokens: {
        accessToken,
        refreshToken,
        tokenType: 'Bearer' as const,
        expiresIn: this.accessExpiresInSec,
      },
    };
  }

  async loginForTeamAuth(
    email: string,
    password: string,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const normalizedEmail = email.trim().toLowerCase();
    const admin = await this.prisma.platformAdmin.findUnique({
      where: { email: normalizedEmail },
      select: {
        ...PLATFORM_ADMIN_SAFE_SELECT,
        passwordHash: true,
        sessionVersion: true,
      },
    });

    if (!admin) {
      await verifyDummyPassword(password);
      this.logger.warn('[TEAM_LOGIN_REJECTED] reason=account_not_found');
      throw new UnauthorizedException('Invalid email or password');
    }

    if (admin.role === PlatformRole.SUPER_ADMIN) {
      await verifyDummyPassword(password);
      this.logger.warn('[TEAM_LOGIN_REJECTED] reason=super_admin_must_use_google');
      throw new UnauthorizedException('Invalid email or password');
    }

    const valid = await verifyPassword(password, admin.passwordHash);
    if (!valid) {
      this.logger.warn(
        `[TEAM_LOGIN_REJECTED] accountType=PLATFORM_ADMIN reason=invalid_password adminId=${admin.id}`,
      );
      throw new UnauthorizedException('Invalid email or password');
    }

    if (admin.status !== PlatformAdminStatus.ACTIVE) {
      this.logger.warn(
        `[TEAM_LOGIN_REJECTED] accountType=PLATFORM_ADMIN reason=inactive_status status=${admin.status} adminId=${admin.id}`,
      );
      throw new UnauthorizedException('Invalid email or password');
    }

    const updatedAdmin = await this.prisma.platformAdmin.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() },
      select: PLATFORM_ADMIN_SAFE_SELECT,
    });

    const sessionId = generateUuid();
    const familyId = generateUuid();
    const { accessToken, refreshToken } = await this.signPlatformTokens(
      { ...updatedAdmin, sessionVersion: admin.sessionVersion },
      sessionId,
      familyId,
    );

    await this.prisma.platformRefreshSession.create({
      data: {
        id: sessionId,
        platformAdminId: updatedAdmin.id,
        tokenHash: hashToken(refreshToken),
        familyId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        expiresAt: new Date(Date.now() + this.refreshExpiresInSec * 1000),
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: updatedAdmin.id,
      action: 'TEAM_PORTAL_ADMIN_LOGGED_IN',
      resourceType: 'PlatformAdmin',
      resourceId: updatedAdmin.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      accountType: 'PLATFORM_ADMIN' as const,
      admin: updatedAdmin,
      tokens: {
        accessToken,
        refreshToken,
        tokenType: 'Bearer' as const,
        expiresIn: this.accessExpiresInSec,
      },
    };
  }

  async refresh(
    refreshToken: string,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    let payload: PlatformRefreshTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<PlatformRefreshTokenPayload>(
        refreshToken,
        {
          secret: this.configService.getOrThrow<string>('jwt.refreshSecret'),
          issuer: JWT_ISSUER,
          audience: JWT_PLATFORM_AUDIENCE,
        },
      );
    } catch {
      throw new InvalidTokenException('Invalid or expired platform token');
    }

    if (
      payload.tokenType !== 'refresh' ||
      payload.scope !== 'platform' ||
      !payload.sessionId ||
      !payload.sub ||
      !isUUID(payload.sessionId) ||
      !isUUID(payload.sub)
    ) {
      throw new InvalidTokenException('Invalid platform token scope');
    }

    const tokenHash = hashToken(refreshToken);

    const session = await this.prisma.platformRefreshSession.findUnique({
      where: { id: payload.sessionId },
      include: {
        platformAdmin: {
          select: PLATFORM_ADMIN_SAFE_SELECT,
        },
      },
    });

    if (!session || session.platformAdminId !== payload.sub) {
      throw new InvalidTokenException('Platform refresh session not found');
    }

    if (session.revokedAt !== null || session.tokenHash !== tokenHash) {
      await this.prisma.platformRefreshSession.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new TokenReuseDetectedException();
    }

    if (session.expiresAt <= new Date()) {
      throw new InvalidTokenException('Platform refresh session expired');
    }

    if (session.platformAdmin.status !== PlatformAdminStatus.ACTIVE) {
      throw new UnauthorizedException('Platform admin account is not active');
    }

    const nextSessionId = generateUuid();
    const { accessToken, refreshToken: nextRefreshToken } =
      await this.signPlatformTokens(
        session.platformAdmin,
        nextSessionId,
        session.familyId,
      );

    const now = new Date();
    const nextExpiresAt = new Date(
      now.getTime() + this.refreshExpiresInSec * 1000,
    );

    const rotated = await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.platformRefreshSession.updateMany({
        where: {
          id: session.id,
          revokedAt: null,
          tokenHash,
        },
        data: {
          revokedAt: now,
          replacedBySessionId: nextSessionId,
        },
      });

      if (revoked.count !== 1) {
        return false;
      }

      await tx.platformRefreshSession.create({
        data: {
          id: nextSessionId,
          platformAdminId: session.platformAdminId,
          tokenHash: hashToken(nextRefreshToken),
          familyId: session.familyId,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent ?? null,
          expiresAt: nextExpiresAt,
        },
      });

      return true;
    });

    if (!rotated) {
      await this.prisma.platformRefreshSession.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new TokenReuseDetectedException();
    }

    return {
      admin: session.platformAdmin,
      tokens: {
        accessToken,
        refreshToken: nextRefreshToken,
        tokenType: 'Bearer' as const,
        expiresIn: this.accessExpiresInSec,
      },
    };
  }

  async logout(adminId: string, refreshToken: string) {
    const result = await this.prisma.platformRefreshSession.updateMany({
      where: {
        platformAdminId: adminId,
        tokenHash: hashToken(refreshToken),
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    return { revoked: result.count > 0 };
  }

  async getAdminProfile(adminId: string) {
    const admin = await this.prisma.platformAdmin.findUnique({
      where: { id: adminId },
      select: PLATFORM_ADMIN_SAFE_SELECT,
    });
    if (!admin) {
      throw new NotFoundException('Platform admin not found');
    }
    const scope = await this.permissionsService.resolvePlatformAccessScope(
      admin.id,
      admin.role,
    );
    return {
      ...admin,
      unrestrictedBusinesses: scope.unrestrictedBusinesses,
      assignedBusinessIds: scope.assignedBusinessIds,
      effectivePermissions: scope.effectivePermissions,
    };
  }

  async changeOwnPassword(
    adminId: string,
    dto: PlatformChangePasswordDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException(
        'New password must be different from current password',
      );
    }
    const admin = await this.prisma.platformAdmin.findUnique({
      where: { id: adminId },
      select: { id: true, passwordHash: true },
    });
    if (!admin) {
      throw new NotFoundException('Platform admin not found');
    }
    const valid = await verifyPassword(dto.currentPassword, admin.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const newHash = await hashPassword(dto.newPassword);
    const now = new Date();
    const [, revokedResult] = await this.prisma.$transaction([
      this.prisma.platformAdmin.update({
        where: { id: adminId },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
          sessionVersion: { increment: 1 },
        },
      }),
      this.prisma.platformRefreshSession.updateMany({
        where: { platformAdminId: adminId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
      action: 'PLATFORM_ADMIN_PASSWORD_CHANGED',
      resourceType: 'PlatformAdmin',
      resourceId: adminId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { revokedSessionsCount: revokedResult.count },
    });

    await invalidateAnalyticsCache(this.redisService);

    return {
      revokedSessionsCount: revokedResult.count,
      mustChangePassword: false,
    };
  }

  private resolveDateRange(input: {
    datePreset?: '7d' | '30d' | '90d' | 'custom';
    startDate?: string;
    endDate?: string;
  }): {
    preset: '7d' | '30d' | '90d' | 'custom';
    start: Date;
    end: Date;
    startDate: string;
    endDate: string;
  } {
    const preset = input.datePreset ?? '30d';
    const now = new Date();
    const todayEndUtc = new Date(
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

    if (preset === 'custom') {
      if (!input.startDate || !input.endDate) {
        throw new BadRequestException(
          'Custom date range requires both startDate and endDate',
        );
      }
      const parsedStart = new Date(input.startDate);
      const parsedEnd = new Date(input.endDate);
      if (
        Number.isNaN(parsedStart.getTime()) ||
        Number.isNaN(parsedEnd.getTime())
      ) {
        throw new BadRequestException('Invalid custom date range');
      }
      const start = new Date(
        Date.UTC(
          parsedStart.getUTCFullYear(),
          parsedStart.getUTCMonth(),
          parsedStart.getUTCDate(),
          0,
          0,
          0,
          0,
        ),
      );
      const end = new Date(
        Date.UTC(
          parsedEnd.getUTCFullYear(),
          parsedEnd.getUTCMonth(),
          parsedEnd.getUTCDate(),
          23,
          59,
          59,
          999,
        ),
      );
      if (start.getTime() > end.getTime()) {
        throw new BadRequestException(
          'startDate must be before or equal to endDate',
        );
      }
      const spanDays = (end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000);
      if (spanDays > 366) {
        throw new BadRequestException(
          'Custom date range cannot exceed 366 days',
        );
      }
      return {
        preset: 'custom',
        start,
        end,
        startDate: start.toISOString().slice(0, 10),
        endDate: end.toISOString().slice(0, 10),
      };
    }

    const days = preset === '7d' ? 7 : preset === '90d' ? 90 : 30;
    const start = new Date(todayEndUtc);
    start.setUTCDate(start.getUTCDate() - (days - 1));
    start.setUTCHours(0, 0, 0, 0);

    return {
      preset,
      start,
      end: todayEndUtc,
      startDate: start.toISOString().slice(0, 10),
      endDate: todayEndUtc.toISOString().slice(0, 10),
    };
  }

  private resolveLocationVerificationStatus(
    metadata: unknown,
    accountVerificationState?: string | null,
  ): 'VERIFIED' | 'UNVERIFIED' | 'UNKNOWN' {
    if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
      const record = metadata as Record<string, unknown>;
      if (typeof record.hasVoiceOfMerchant === 'boolean') {
        return record.hasVoiceOfMerchant ? 'VERIFIED' : 'UNVERIFIED';
      }
      if (record.hasPendingVerification === true) {
        return 'UNVERIFIED';
      }
      if (typeof record.verificationState === 'string') {
        const upper = record.verificationState.toUpperCase();
        if (upper === 'VERIFIED') return 'VERIFIED';
        if (upper === 'UNVERIFIED') return 'UNVERIFIED';
      }
    }
    if (accountVerificationState) {
      const upper = accountVerificationState.toUpperCase();
      if (upper === 'VERIFIED') return 'VERIFIED';
      if (upper === 'UNVERIFIED') return 'UNVERIFIED';
    }
    return 'UNKNOWN';
  }

  private async resolveAuthorizedScopeAndFilters(
    actorAdminId: string | undefined,
    actorRole: PlatformRole | undefined,
    filters: {
      organizationId?: string;
      locationId?: string;
    },
  ) {
    const scope =
      actorAdminId && actorRole
        ? await this.permissionsService.resolvePlatformAccessScope(
            actorAdminId,
            actorRole,
          )
        : null;

    if (filters.organizationId) {
      if (
        scope &&
        !scope.unrestrictedBusinesses &&
        !(scope.assignedBusinessIds ?? []).includes(filters.organizationId)
      ) {
        throw new ForbiddenException(
          'You do not have platform assignment access to this business',
        );
      }
      await this.assertOrganizationExists(filters.organizationId);
    }

    let resolvedLocationOrgId: string | null = null;
    if (filters.locationId) {
      const loc = await this.prisma.location.findFirst({
        where: { id: filters.locationId },
        select: { id: true, organizationId: true },
      });
      if (!loc) {
        throw new NotFoundException('Business location not found');
      }
      if (
        scope &&
        !scope.unrestrictedBusinesses &&
        !(scope.assignedBusinessIds ?? []).includes(loc.organizationId)
      ) {
        throw new ForbiddenException(
          'You do not have platform access to this location',
        );
      }
      if (filters.organizationId && loc.organizationId !== filters.organizationId) {
        throw new BadRequestException(
          'Selected location does not belong to the selected business',
        );
      }
      resolvedLocationOrgId = loc.organizationId;
    }

    return { scope, resolvedLocationOrgId };
  }

  async getPlatformOverview(
    actorAdminId?: string,
    actorRole?: PlatformRole,
    query: QueryPlatformOverviewDto = {},
  ) {
    const dateRange = this.resolveDateRange(query);
    const { scope, resolvedLocationOrgId } =
      await this.resolveAuthorizedScopeAndFilters(actorAdminId, actorRole, {
        organizationId: query.organizationId,
        locationId: query.locationId,
      });

    const targetOrgId = query.organizationId ?? resolvedLocationOrgId ?? undefined;
    const assignedIds =
      scope && !scope.unrestrictedBusinesses
        ? (scope.assignedBusinessIds ?? [])
        : null;

    const orgWhere: Prisma.OrganizationWhereInput = {
      ...(targetOrgId
        ? { id: targetOrgId }
        : assignedIds !== null
          ? { id: { in: assignedIds } }
          : {}),
      status: {
        not: OrganizationStatus.ARCHIVED,
        ...(query.businessStatus
          ? { equals: query.businessStatus }
          : {}),
      },
      ...(query.googleConnectionStatus
        ? {
            googleConnections: {
              some: { status: query.googleConnectionStatus },
            },
          }
        : {}),
      ...(query.locationSearch?.trim()
        ? {
            locations: {
              some: {
                OR: [
                  {
                    name: {
                      contains: query.locationSearch.trim(),
                      mode: 'insensitive',
                    },
                  },
                  {
                    address: {
                      contains: query.locationSearch.trim(),
                      mode: 'insensitive',
                    },
                  },
                ],
              },
            },
          }
        : {}),
    };

    const matchingOrgs =
      assignedIds !== null && assignedIds.length === 0
        ? []
        : await this.prisma.organization.findMany({
            where: orgWhere,
            select: { id: true, name: true, slug: true, status: true },
          });

    const matchingOrgIds = matchingOrgs.map((o) => o.id);
    const orgMap = new Map(matchingOrgs.map((o) => [o.id, o]));

    let activeBusinesses = 0;
    let suspendedBusinesses = 0;
    let archivedBusinesses = 0;
    for (const org of matchingOrgs) {
      if (org.status === OrganizationStatus.ACTIVE) activeBusinesses++;
      else if (org.status === OrganizationStatus.SUSPENDED) suspendedBusinesses++;
      else if (org.status === OrganizationStatus.ARCHIVED) archivedBusinesses++;
    }

    if (matchingOrgIds.length === 0) {
      return {
        filters: {
          organizationId: query.organizationId ?? null,
          locationId: query.locationId ?? null,
          businessStatus: query.businessStatus ?? null,
          googleConnectionStatus: query.googleConnectionStatus ?? null,
          locationSearch: query.locationSearch?.trim() || null,
          dateRange: {
            preset: dateRange.preset,
            startDate: dateRange.startDate,
            endDate: dateRange.endDate,
          },
        },
        businesses: {
          total: 0,
          active: 0,
          inactive: 0,
          suspended: 0,
          archived: 0,
        },
        locations: {
          total: 0,
          active: 0,
          inactive: 0,
          verified: 0,
          unverified: 0,
          verificationUnknown: 0,
        },
        googleAccounts: {
          total: 0,
          active: 0,
          connectionsTotal: 0,
          connectionsActive: 0,
          connectionsReauthRequired: 0,
          connectionsDisconnected: 0,
          connectionsWithSyncError: 0,
        },
        reviews: {
          total: 0,
          pendingReplies: 0,
          repliedCount: 0,
          averageRating: null,
        },
        dateFilteredReviews: {
          total: 0,
          pendingReplies: 0,
          repliedCount: 0,
          averageRating: null,
        },
        performance: {
          dateRange: {
            preset: dateRange.preset,
            startDate: dateRange.startDate,
            endDate: dateRange.endDate,
          },
          metricsAvailable: false,
          websiteClicks: null,
          phoneCalls: null,
          directionRequests: null,
          bookings: null,
          bookingsAvailable: false,
          totalImpressions: null,
          rowCount: 0,
        },
        subscriptions: {
          active: 0,
          trialing: 0,
          pastDue: 0,
          expired: 0,
          canceled: 0,
        },
        recentActivity: [],
      };
    }

    const searchTerm = query.locationSearch?.trim();
    const locationWhere: Prisma.LocationWhereInput = {
      organizationId: { in: matchingOrgIds },
      ...(query.locationId ? { id: query.locationId } : {}),
      ...(query.googleConnectionStatus
        ? {
            googleAccount: {
              googleConnection: { status: query.googleConnectionStatus },
            },
          }
        : {}),
      ...(searchTerm
        ? {
            OR: [
              { name: { contains: searchTerm, mode: 'insensitive' } },
              { address: { contains: searchTerm, mode: 'insensitive' } },
              { primaryCategory: { contains: searchTerm, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const connectionWhere: Prisma.GoogleConnectionWhereInput = {
      organizationId: { in: matchingOrgIds },
      ...(query.googleConnectionStatus ? { status: query.googleConnectionStatus } : {}),
    };

    const [
      locations,
      connections,
      googleAccounts,
      subscriptions,
      recentActivity,
    ] = await Promise.all([
      this.prisma.location.findMany({
        where: locationWhere,
        select: {
          id: true,
          organizationId: true,
          isActive: true,
          metadata: true,
          googleAccount: {
            select: { verificationState: true },
          },
        },
      }),
      this.prisma.googleConnection.findMany({
        where: connectionWhere,
        select: {
          id: true,
          status: true,
          lastError: true,
          lastSyncedAt: true,
        },
      }),
      this.prisma.googleAccount.findMany({
        where: { organizationId: { in: matchingOrgIds } },
        select: { id: true, status: true },
      }),
      this.prisma.subscription.findMany({
        where: { organizationId: { in: matchingOrgIds } },
        select: { status: true },
      }),
      this.auditService.listPlatformLogs({
        page: 1,
        limit: 15,
        organizationIds: matchingOrgIds,
        startDate: dateRange.start,
        endDate: dateRange.end,
      }),
    ]);

    const matchingLocationIds = locations.map((l) => l.id);
    let activeLocations = 0;
    let verifiedLocations = 0;
    let unverifiedLocations = 0;
    let verificationUnknownLocations = 0;

    for (const loc of locations) {
      if (loc.isActive) activeLocations++;
      const vState = this.resolveLocationVerificationStatus(
        loc.metadata,
        loc.googleAccount?.verificationState,
      );
      if (vState === 'VERIFIED') verifiedLocations++;
      else if (vState === 'UNVERIFIED') unverifiedLocations++;
      else verificationUnknownLocations++;
    }

    const dateReviewWhere: Prisma.ReviewWhereInput = {
      locationId: { in: matchingLocationIds },
      OR: [
        { googleCreatedAt: { gte: dateRange.start, lte: dateRange.end } },
        {
          googleCreatedAt: null,
          createdAt: { gte: dateRange.start, lte: dateRange.end },
        },
      ],
    };

    const [
      allReviewAgg,
      pendingReplies,
      filteredReviewAgg,
      dateFilteredPending,
      performanceGroups,
    ] =
      matchingLocationIds.length > 0
        ? await Promise.all([
            this.prisma.review.aggregate({
              where: { locationId: { in: matchingLocationIds } },
              _count: { _all: true },
              _sum: { starRating: true },
            }),
            this.prisma.review.count({
              where: {
                locationId: { in: matchingLocationIds },
                publishedReply: null,
              },
            }),
            this.prisma.review.aggregate({
              where: dateReviewWhere,
              _count: { _all: true },
              _sum: { starRating: true },
            }),
            this.prisma.review.count({
              where: {
                ...dateReviewWhere,
                publishedReply: null,
              },
            }),
            this.prisma.locationPerformance.groupBy({
              by: ['metricType'],
              where: {
                locationId: { in: matchingLocationIds },
                metricDate: {
                  gte: dateRange.start,
                  lte: dateRange.end,
                },
              },
              _sum: { value: true },
              _count: { _all: true },
            }),
          ])
        : [
            { _count: { _all: 0 }, _sum: { starRating: 0 } },
            0,
            { _count: { _all: 0 }, _sum: { starRating: 0 } },
            0,
            [],
          ];

    const reviewsTotal = allReviewAgg._count._all;
    const ratingSum = allReviewAgg._sum.starRating ?? 0;
    const repliedCount = Math.max(0, reviewsTotal - pendingReplies);

    const dateFilteredTotal = filteredReviewAgg._count._all;
    const dateFilteredRatingSum = filteredReviewAgg._sum.starRating ?? 0;
    const dateFilteredReplied = Math.max(
      0,
      dateFilteredTotal - dateFilteredPending,
    );

    let websiteClicks = 0;
    let phoneCalls = 0;
    let directionRequests = 0;
    let bookings = 0;
    let totalImpressions = 0;
    let performanceRowCount = 0;
    let hasWebsiteData = false;
    let hasCallData = false;
    let hasDirectionData = false;
    let bookingsAvailable = false;
    let hasImpressionsData = false;

    for (const group of performanceGroups) {
      const value = group._sum.value ?? 0;
      performanceRowCount += group._count._all;
      switch (group.metricType) {
        case PerformanceMetricType.WEBSITE_CLICKS:
          websiteClicks += value;
          hasWebsiteData = true;
          break;
        case PerformanceMetricType.CALL_CLICKS:
          phoneCalls += value;
          hasCallData = true;
          break;
        case PerformanceMetricType.BUSINESS_DIRECTION_REQUESTS:
          directionRequests += value;
          hasDirectionData = true;
          break;
        case PerformanceMetricType.BUSINESS_BOOKINGS:
          bookings += value;
          bookingsAvailable = true;
          break;
        case PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_MAPS:
        case PerformanceMetricType.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH:
        case PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_MAPS:
        case PerformanceMetricType.BUSINESS_IMPRESSIONS_MOBILE_SEARCH:
          totalImpressions += value;
          hasImpressionsData = true;
          break;
        default:
          break;
      }
    }

    let connectionsActive = 0;
    let connectionsReauthRequired = 0;
    let connectionsDisconnected = 0;
    let connectionsWithSyncError = 0;
    for (const conn of connections) {
      if (conn.status === GoogleConnectionStatus.ACTIVE) connectionsActive++;
      else if (conn.status === GoogleConnectionStatus.REAUTH_REQUIRED) {
        connectionsReauthRequired++;
      } else if (conn.status === GoogleConnectionStatus.DISCONNECTED) {
        connectionsDisconnected++;
      }
      if (conn.lastError) connectionsWithSyncError++;
    }

    let activeSubscriptions = 0;
    let trialingSubscriptions = 0;
    let pastDueSubscriptions = 0;
    let expiredSubscriptions = 0;
    let canceledSubscriptions = 0;
    for (const sub of subscriptions) {
      if (sub.status === SubscriptionStatus.ACTIVE) activeSubscriptions++;
      else if (sub.status === SubscriptionStatus.TRIALING) trialingSubscriptions++;
      else if (sub.status === SubscriptionStatus.PAST_DUE) pastDueSubscriptions++;
      else if (sub.status === SubscriptionStatus.EXPIRED) expiredSubscriptions++;
      else if (sub.status === SubscriptionStatus.CANCELED) canceledSubscriptions++;
    }

    return {
      filters: {
        organizationId: query.organizationId ?? null,
        locationId: query.locationId ?? null,
        businessStatus: query.businessStatus ?? null,
        googleConnectionStatus: query.googleConnectionStatus ?? null,
        locationSearch: searchTerm || null,
        dateRange: {
          preset: dateRange.preset,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
        },
      },
      businesses: {
        total: matchingOrgs.length,
        active: activeBusinesses,
        inactive: suspendedBusinesses + archivedBusinesses,
        suspended: suspendedBusinesses,
        archived: archivedBusinesses,
      },
      locations: {
        total: locations.length,
        active: activeLocations,
        inactive: locations.length - activeLocations,
        verified: verifiedLocations,
        unverified: unverifiedLocations,
        verificationUnknown: verificationUnknownLocations,
      },
      googleAccounts: {
        total: googleAccounts.length,
        active: googleAccounts.filter(
          (a) => a.status === GoogleConnectionStatus.ACTIVE,
        ).length,
        connectionsTotal: connections.length,
        connectionsActive,
        connectionsReauthRequired,
        connectionsDisconnected,
        connectionsWithSyncError,
      },
      reviews: {
        total: reviewsTotal,
        pendingReplies,
        repliedCount,
        averageRating:
          reviewsTotal > 0 ? Number((ratingSum / reviewsTotal).toFixed(2)) : null,
      },
      dateFilteredReviews: {
        total: dateFilteredTotal,
        pendingReplies: dateFilteredPending,
        repliedCount: dateFilteredReplied,
        averageRating:
          dateFilteredTotal > 0
            ? Number((dateFilteredRatingSum / dateFilteredTotal).toFixed(2))
            : null,
      },
      performance: {
        dateRange: {
          preset: dateRange.preset,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
        },
        metricsAvailable: performanceRowCount > 0,
        websiteClicks: hasWebsiteData ? websiteClicks : null,
        phoneCalls: hasCallData ? phoneCalls : null,
        directionRequests: hasDirectionData ? directionRequests : null,
        bookings: bookingsAvailable ? bookings : null,
        bookingsAvailable,
        totalImpressions: hasImpressionsData ? totalImpressions : null,
        rowCount: performanceRowCount,
      },
      subscriptions: {
        active: activeSubscriptions,
        trialing: trialingSubscriptions,
        pastDue: pastDueSubscriptions,
        expired: expiredSubscriptions,
        canceled: canceledSubscriptions,
      },
      recentActivity: recentActivity.items.map((entry) => ({
        ...entry,
        organization: entry.organizationId
          ? (orgMap.get(entry.organizationId) ?? null)
          : null,
      })),
    };
  }

  async listOrganizations(
    query: QueryPlatformOrganizationsDto,
    actorAdminId?: string,
    actorRole?: PlatformRole,
  ) {
    const scope =
      actorAdminId && actorRole
        ? await this.permissionsService.resolvePlatformAccessScope(
            actorAdminId,
            actorRole,
          )
        : null;

    const { page, limit, skip, take } = this.database.buildPagination(query);
    const search = query.search?.trim();
    const locationSearch = query.locationSearch?.trim();

    if (
      scope &&
      !scope.unrestrictedBusinesses &&
      (scope.assignedBusinessIds ?? []).length === 0
    ) {
      return {
        items: [],
        meta: {
          page,
          limit,
          total: 0,
          totalPages: 0,
        },
      };
    }

    const where: Prisma.OrganizationWhereInput = {
      ...(scope &&
      !scope.unrestrictedBusinesses &&
      scope.assignedBusinessIds !== null
        ? { id: { in: scope.assignedBusinessIds } }
        : {}),
      status: query.status ?? {
        not: OrganizationStatus.ARCHIVED,
      },
      ...(query.type ? { type: query.type } : {}),
      ...(query.googleConnectionStatus
        ? {
            googleConnections: {
              some: { status: query.googleConnectionStatus },
            },
          }
        : {}),
      ...(locationSearch
        ? {
            locations: {
              some: {
                OR: [
                  { name: { contains: locationSearch, mode: 'insensitive' } },
                  { address: { contains: locationSearch, mode: 'insensitive' } },
                ],
              },
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
              { category: { contains: search, mode: 'insensitive' } },
              { contactEmail: { contains: search, mode: 'insensitive' } },
              { city: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.organization.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          subscriptions: {
            where: {
              status: {
                in: [
                  SubscriptionStatus.ACTIVE,
                  SubscriptionStatus.TRIALING,
                  SubscriptionStatus.PAST_DUE,
                ],
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              status: true,
              currentPeriodEnd: true,
              plan: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  interval: true,
                  amountPaise: true,
                  currency: true,
                },
              },
            },
          },
          _count: {
            select: {
              memberships: true,
              googleConnections: true,
              googleAccounts: true,
              locations: true,
              reviews: true,
              subscriptions: true,
            },
          },
        },
      }),
      this.prisma.organization.count({ where }),
    ]);

    const pageOrgIds = items.map((org) => org.id);
    const [pageConnections, pageLocations, pageReviews, pageFailedJobs] =
      pageOrgIds.length > 0
        ? await Promise.all([
            this.prisma.googleConnection.findMany({
              where: { organizationId: { in: pageOrgIds } },
              orderBy: { connectedAt: 'desc' },
              select: {
                id: true,
                organizationId: true,
                googleEmail: true,
                status: true,
                lastError: true,
                lastSyncedAt: true,
              },
            }),
            this.prisma.location.findMany({
              where: { organizationId: { in: pageOrgIds } },
              select: {
                id: true,
                organizationId: true,
                isActive: true,
                metadata: true,
                lastProfileSyncAt: true,
                lastReviewSyncAt: true,
                lastSyncError: true,
                googleAccount: { select: { verificationState: true } },
              },
            }),
            this.prisma.review.findMany({
              where: { organizationId: { in: pageOrgIds } },
              select: {
                organizationId: true,
                starRating: true,
                publishedReply: true,
              },
            }),
            this.prisma.syncJob.findMany({
              where: {
                organizationId: { in: pageOrgIds },
                status: SyncJobStatus.FAILED,
              },
              orderBy: { createdAt: 'desc' },
              take: 50,
              select: {
                organizationId: true,
                errorMessage: true,
                completedAt: true,
                createdAt: true,
              },
            }),
          ])
        : [[], [], [], []];

    const connectionsByOrg = new Map<string, typeof pageConnections>();
    for (const conn of pageConnections) {
      const bucket = connectionsByOrg.get(conn.organizationId) ?? [];
      bucket.push(conn);
      connectionsByOrg.set(conn.organizationId, bucket);
    }

    const locationsByOrg = new Map<string, typeof pageLocations>();
    for (const loc of pageLocations) {
      const bucket = locationsByOrg.get(loc.organizationId) ?? [];
      bucket.push(loc);
      locationsByOrg.set(loc.organizationId, bucket);
    }

    const reviewAggByOrg = new Map<
      string,
      { total: number; pendingReplies: number; repliedCount: number; sum: number }
    >();
    for (const rev of pageReviews) {
      if (!rev.organizationId) continue;
      const entry = reviewAggByOrg.get(rev.organizationId) ?? {
        total: 0,
        pendingReplies: 0,
        repliedCount: 0,
        sum: 0,
      };
      entry.total++;
      entry.sum += rev.starRating;
      if (rev.publishedReply === null) entry.pendingReplies++;
      else entry.repliedCount++;
      reviewAggByOrg.set(rev.organizationId, entry);
    }

    const latestFailedJobByOrg = new Map<string, (typeof pageFailedJobs)[number]>();
    for (const job of pageFailedJobs) {
      if (!latestFailedJobByOrg.has(job.organizationId)) {
        latestFailedJobByOrg.set(job.organizationId, job);
      }
    }

    return {
      items: items.map(({ subscriptions, ...org }) => {
        const orgConns = connectionsByOrg.get(org.id) ?? [];
        const orgLocs = locationsByOrg.get(org.id) ?? [];
        const orgRev = reviewAggByOrg.get(org.id) ?? {
          total: 0,
          pendingReplies: 0,
          repliedCount: 0,
          sum: 0,
        };

        let verifiedLocs = 0;
        let activeLocs = 0;
        let latestLocSync: Date | null = null;
        let locError: string | null = null;
        for (const loc of orgLocs) {
          if (loc.isActive) activeLocs++;
          if (
            this.resolveLocationVerificationStatus(
              loc.metadata,
              loc.googleAccount?.verificationState,
            ) === 'VERIFIED'
          ) {
            verifiedLocs++;
          }
          for (const dt of [loc.lastProfileSyncAt, loc.lastReviewSyncAt]) {
            if (dt && (!latestLocSync || dt.getTime() > latestLocSync.getTime())) {
              latestLocSync = dt;
            }
          }
          if (!locError && loc.lastSyncError) {
            locError = loc.lastSyncError;
          }
        }

        let activeConns = 0;
        let reauthConns = 0;
        let disconnectedConns = 0;
        let latestConnSync: Date | null = null;
        let connError: string | null = null;
        for (const conn of orgConns) {
          if (conn.status === GoogleConnectionStatus.ACTIVE) activeConns++;
          else if (conn.status === GoogleConnectionStatus.REAUTH_REQUIRED) reauthConns++;
          else disconnectedConns++;
          if (
            conn.lastSyncedAt &&
            (!latestConnSync || conn.lastSyncedAt.getTime() > latestConnSync.getTime())
          ) {
            latestConnSync = conn.lastSyncedAt;
          }
          if (!connError && conn.lastError) {
            connError = conn.lastError;
          }
        }

        const primaryConn = orgConns[0] ?? null;
        const lastSyncedAt =
          latestConnSync && latestLocSync
            ? latestConnSync.getTime() >= latestLocSync.getTime()
              ? latestConnSync
              : latestLocSync
            : (latestConnSync ?? latestLocSync);
        const failedJob = latestFailedJobByOrg.get(org.id);
        const syncError =
          connError ??
          locError ??
          (failedJob &&
          (!lastSyncedAt ||
            failedJob.createdAt.getTime() > lastSyncedAt.getTime())
            ? failedJob.errorMessage
            : null);

        return {
          ...org,
          activeSubscription: subscriptions?.[0] ?? null,
          portfolioSummary: {
            locationsCount: orgLocs.length,
            activeLocationsCount: activeLocs,
            verifiedLocationsCount: verifiedLocs,
            totalReviews: orgRev.total,
            pendingReplies: orgRev.pendingReplies,
            repliedCount: orgRev.repliedCount,
            averageRating:
              orgRev.total > 0
                ? Number((orgRev.sum / orgRev.total).toFixed(2))
                : null,
            googleConnectionSummary: {
              total: orgConns.length,
              active: activeConns,
              reauthRequired: reauthConns,
              disconnected: disconnectedConns,
              latestStatus: primaryConn?.status ?? null,
              latestEmail: primaryConn?.googleEmail ?? null,
            },
            lastSyncedAt,
            syncError,
          },
        };
      }),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async listLocationPortfolio(
    query: QueryPlatformLocationsDto,
    actorAdminId?: string,
    actorRole?: PlatformRole,
  ) {
    const { page, limit, skip, take } = this.database.buildPagination(query);
    const { scope } = await this.resolveAuthorizedScopeAndFilters(
      actorAdminId,
      actorRole,
      { organizationId: query.organizationId },
    );

    const assignedIds =
      scope && !scope.unrestrictedBusinesses
        ? (scope.assignedBusinessIds ?? [])
        : null;

    if (assignedIds !== null && assignedIds.length === 0) {
      return {
        items: [],
        meta: {
          page,
          limit,
          total: 0,
          totalPages: 0,
        },
      };
    }

    const search = query.search?.trim();
    const where: Prisma.LocationWhereInput = {
      ...(query.organizationId
        ? { organizationId: query.organizationId }
        : assignedIds !== null
          ? { organizationId: { in: assignedIds } }
          : {}),
      ...(query.businessStatus
        ? { organization: { status: query.businessStatus } }
        : {}),
      ...(query.googleConnectionStatus
        ? {
            googleAccount: {
              googleConnection: { status: query.googleConnectionStatus },
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { address: { contains: search, mode: 'insensitive' } },
              { primaryCategory: { contains: search, mode: 'insensitive' } },
              {
                organization: {
                  name: { contains: search, mode: 'insensitive' },
                },
              },
            ],
          }
        : {}),
    };

    const [locations, total] = await Promise.all([
      this.prisma.location.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }],
        select: {
          id: true,
          organizationId: true,
          googleLocationId: true,
          googleResourceName: true,
          name: true,
          address: true,
          primaryCategory: true,
          phoneNumber: true,
          websiteUri: true,
          isActive: true,
          metadata: true,
          averageRating: true,
          totalReviewCount: true,
          lastProfileSyncAt: true,
          lastReviewSyncAt: true,
          lastSyncError: true,
          organization: {
            select: {
              id: true,
              name: true,
              slug: true,
              status: true,
            },
          },
          googleAccount: {
            select: {
              id: true,
              accountName: true,
              googleEmail: true,
              verificationState: true,
              status: true,
              lastSyncedAt: true,
              lastSyncError: true,
              googleConnection: {
                select: {
                  id: true,
                  status: true,
                  googleEmail: true,
                  lastSyncedAt: true,
                  lastError: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.location.count({ where }),
    ]);

    const pageLocIds = locations.map((l) => l.id);
    const [allReviewGroups, pendingReviewGroups] =
      pageLocIds.length > 0
        ? await Promise.all([
            this.prisma.review.groupBy({
              by: ['locationId'],
              where: { locationId: { in: pageLocIds } },
              _count: { _all: true },
              _sum: { starRating: true },
            }),
            this.prisma.review.groupBy({
              by: ['locationId'],
              where: {
                locationId: { in: pageLocIds },
                publishedReply: null,
              },
              _count: { _all: true },
            }),
          ])
        : [[], []];

    const pendingByLoc = new Map(
      pendingReviewGroups.map((g) => [g.locationId, g._count._all]),
    );
    const reviewAggByLoc = new Map<
      string,
      { total: number; pendingReplies: number; sum: number }
    >(
      allReviewGroups.map((g) => [
        g.locationId,
        {
          total: g._count._all,
          pendingReplies: pendingByLoc.get(g.locationId) ?? 0,
          sum: g._sum.starRating ?? 0,
        },
      ]),
    );

    return {
      items: locations.map((loc) => {
        const revStats = reviewAggByLoc.get(loc.id);
        const reviewCount = revStats ? revStats.total : loc.totalReviewCount;
        const averageRating =
          revStats && revStats.total > 0
            ? Number((revStats.sum / revStats.total).toFixed(2))
            : loc.averageRating;
        const pendingReplies = revStats ? revStats.pendingReplies : 0;

        const conn = loc.googleAccount?.googleConnection ?? null;
        const connectionStatus =
          conn?.status ?? loc.googleAccount?.status ?? null;
        const syncDates = [
          loc.lastProfileSyncAt,
          loc.lastReviewSyncAt,
          loc.googleAccount?.lastSyncedAt ?? null,
          conn?.lastSyncedAt ?? null,
        ].filter((d): d is Date => Boolean(d));
        const lastSyncedAt =
          syncDates.length > 0
            ? new Date(Math.max(...syncDates.map((d) => d.getTime())))
            : null;
        const syncError =
          loc.lastSyncError ??
          loc.googleAccount?.lastSyncError ??
          conn?.lastError ??
          null;

        return {
          id: loc.id,
          organizationId: loc.organizationId,
          organization: loc.organization,
          googleLocationId: loc.googleLocationId,
          googleResourceName: loc.googleResourceName,
          name: loc.name,
          address: loc.address,
          primaryCategory: loc.primaryCategory,
          phoneNumber: loc.phoneNumber,
          websiteUri: loc.websiteUri,
          isActive: loc.isActive,
          verificationStatus: this.resolveLocationVerificationStatus(
            loc.metadata,
            loc.googleAccount?.verificationState,
          ),
          averageRating,
          reviewCount,
          pendingReplies,
          connectionStatus,
          googleEmail:
            conn?.googleEmail ?? loc.googleAccount?.googleEmail ?? null,
          lastSyncedAt,
          syncError,
        };
      }),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async createBusiness(
    adminId: string,
    dto: CreatePlatformBusinessDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const baseSlug = dto.slug ? dto.slug.trim().toLowerCase() : slugify(dto.name);
    if (!baseSlug) {
      throw new BadRequestException(
        'Could not derive a valid slug from business name',
      );
    }

    let finalSlug = baseSlug;
    const existingSlug = await this.prisma.organization.findUnique({
      where: { slug: finalSlug },
      select: { id: true },
    });

    if (existingSlug) {
      if (dto.slug) {
        throw new ConflictException(
          `Business slug "${finalSlug}" is already in use`,
        );
      }
      finalSlug = `${baseSlug.slice(0, 55)}-${Math.random().toString(36).slice(2, 8)}`;
    }

    const created = await this.prisma.organization.create({
      data: {
        name: dto.name.trim(),
        slug: finalSlug,
        type: dto.type ?? OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
        category: normalizeNullableText(dto.category) ?? null,
        contactName: normalizeNullableText(dto.contactName) ?? null,
        contactEmail: dto.contactEmail ? dto.contactEmail.trim().toLowerCase() : null,
        contactPhone: normalizeNullableText(dto.contactPhone) ?? null,
        websiteUrl: normalizeNullableText(dto.websiteUrl) ?? null,
        city: normalizeNullableText(dto.city) ?? null,
        country: normalizeNullableText(dto.country) ?? null,
        notes: normalizeNullableText(dto.notes) ?? null,
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
      organizationId: created.id,
      action: 'PLATFORM_BUSINESS_CREATED',
      resourceType: 'Organization',
      resourceId: created.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        name: created.name,
        slug: created.slug,
        type: created.type,
        category: created.category,
      },
    });

    return created;
  }

  async updateBusiness(
    adminId: string,
    organizationId: string,
    dto: UpdatePlatformBusinessDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const existing = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, status: true, type: true },
    });
    if (!existing) {
      throw new NotFoundException('Business organization not found');
    }

    if (
      dto.status === OrganizationStatus.ARCHIVED ||
      existing.status === OrganizationStatus.ARCHIVED
    ) {
      const actor = await this.prisma.platformAdmin.findUnique({
        where: { id: adminId },
        select: { role: true },
      });

      if (actor?.role !== PlatformRole.SUPER_ADMIN) {
        throw new ForbiddenException(
          'Only Super Admin can archive or restore a business',
        );
      }
    }

    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.type !== undefined ? { type: dto.type } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.category !== undefined
          ? { category: normalizeNullableText(dto.category) }
          : {}),
        ...(dto.contactName !== undefined
          ? { contactName: normalizeNullableText(dto.contactName) }
          : {}),
        ...(dto.contactEmail !== undefined
          ? {
              contactEmail: dto.contactEmail.trim().toLowerCase() || null,
            }
          : {}),
        ...(dto.contactPhone !== undefined
          ? { contactPhone: normalizeNullableText(dto.contactPhone) }
          : {}),
        ...(dto.websiteUrl !== undefined
          ? { websiteUrl: normalizeNullableText(dto.websiteUrl) }
          : {}),
        ...(dto.city !== undefined ? { city: normalizeNullableText(dto.city) } : {}),
        ...(dto.country !== undefined
          ? { country: normalizeNullableText(dto.country) }
          : {}),
        ...(dto.notes !== undefined
          ? { notes: normalizeNullableText(dto.notes) }
          : {}),
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
      organizationId,
      action: 'PLATFORM_BUSINESS_UPDATED',
      resourceType: 'Organization',
      resourceId: organizationId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        updatedFields: Object.keys(dto),
        previousStatus: existing.status,
        newStatus: updated.status,
      },
    });

    if (existing.status !== updated.status) {
      await invalidateAnalyticsCache(this.redisService);
    }

    return updated;
  }

  async getBusinessOverview(organizationId: string, locationId?: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        _count: {
          select: {
            memberships: true,
            googleConnections: true,
            googleAccounts: true,
            locations: true,
            reviews: true,
            businessPosts: true,
            businessMedia: true,
            agencyClients: true,
            subscriptions: true,
          },
        },
      },
    });

    if (!organization) {
      throw new NotFoundException('Business organization not found');
    }

    if (locationId) {
      const selectedLocation = await this.prisma.location.findFirst({
        where: { id: locationId, organizationId },
        select: { id: true },
      });
      if (!selectedLocation) {
        throw new NotFoundException(
          'Selected location does not belong to this business',
        );
      }
    }

    const [
      dashboard,
      googleConnections,
      googleAccounts,
      subscription,
      usageSummary,
      recentAudit,
      locationReviews,
    ] = await Promise.all([
      this.gbpSyncService.getDashboardOverview(organizationId),
      this.prisma.googleConnection.findMany({
        where: { organizationId },
        orderBy: { connectedAt: 'desc' },
        select: {
          id: true,
          googleSubjectId: true,
          googleEmail: true,
          authModel: true,
          status: true,
          scopes: true,
          lastError: true,
          connectedAt: true,
          lastRefreshedAt: true,
          lastSyncedAt: true,
          disconnectedAt: true,
          agencyClientId: true,
          _count: {
            select: { googleAccounts: true },
          },
        },
      }),
      this.prisma.googleAccount.findMany({
        where: { organizationId },
        orderBy: { connectedAt: 'desc' },
        select: {
          id: true,
          googleConnectionId: true,
          accountResourceName: true,
          accountName: true,
          accountType: true,
          googleEmail: true,
          verificationState: true,
          status: true,
          lastSyncedAt: true,
          lastSyncError: true,
          _count: {
            select: { locations: true },
          },
        },
      }),
      this.subscriptionsService.getOrganizationSubscription(organizationId),
      this.usageService.getOrganizationUsageSummary(organizationId),
      this.auditService.listOrganizationLogs(organizationId, {
        page: 1,
        limit: 10,
      }),
      locationId
        ? this.prisma.review.findMany({
            where: { organizationId, locationId },
            orderBy: { googleCreatedAt: 'desc' },
            select: {
              id: true,
              reviewerName: true,
              starRating: true,
              comment: true,
              sentiment: true,
              publishedReply: true,
              googleCreatedAt: true,
              locationId: true,
            },
          })
        : Promise.resolve(null),
    ]);

    const scopedTotalReviews = locationReviews
      ? locationReviews.length
      : dashboard.totalReviews;
    const scopedPendingReplies = locationReviews
      ? locationReviews.filter((r) => r.publishedReply === null).length
      : dashboard.unansweredReviews;
    const scopedAverageRating = locationReviews
      ? locationReviews.length > 0
        ? Math.round(
            (locationReviews.reduce((acc, r) => acc + r.starRating, 0) /
              locationReviews.length) *
              10,
          ) / 10
        : null
      : dashboard.averageRating;
    const scopedRecentReviews = locationReviews
      ? locationReviews.slice(0, 5)
      : dashboard.recentReviews;

    return {
      organization,
      selectedLocationId: locationId ?? null,
      kpis: {
        connectedGoogleConnections: dashboard.connectedGoogleConnections,
        connectedGoogleAccounts: dashboard.connectedGoogleAccounts,
        totalLocations: locationId ? 1 : dashboard.totalLocations,
        totalReviews: scopedTotalReviews,
        pendingReplies: scopedPendingReplies,
        averageRating: scopedAverageRating,
        postsCount: organization._count.businessPosts,
        mediaCount: organization._count.businessMedia,
        membersCount: organization._count.memberships,
      },
      googleConnections,
      googleAccounts,
      subscription,
      usageSummary,
      recentReviews: scopedRecentReviews,
      recentActivity: recentAudit.items,
    };
  }

  async listBusinessLocations(
    organizationId: string,
    query: QueryBusinessLocationsDto,
  ) {
    await this.assertOrganizationExists(organizationId);
    return this.gbpSyncService.listLocations(organizationId, query);
  }

  async listBusinessReviews(
    organizationId: string,
    query: QueryBusinessReviewsDto,
  ) {
    await this.assertOrganizationExists(organizationId);
    return this.gbpSyncService.listOrganizationReviews(organizationId, query);
  }

  async listBusinessPosts(
    organizationId: string,
    query: QueryBusinessPostsDto,
  ) {
    await this.assertOrganizationExists(organizationId);
    const { page, limit, skip, take } = this.database.buildPagination(query);

    const where: Prisma.BusinessPostWhereInput = {
      organizationId,
      ...(query.locationId ? { locationId: query.locationId } : {}),
      ...(query.state ? { state: query.state } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.businessPost.findMany({
        where,
        skip,
        take,
        orderBy: [{ googleCreatedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          location: {
            select: { id: true, name: true, googleLocationId: true },
          },
        },
      }),
      this.prisma.businessPost.count({ where }),
    ]);

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async listBusinessMedia(
    organizationId: string,
    query: QueryBusinessMediaDto,
  ) {
    await this.assertOrganizationExists(organizationId);
    const { page, limit, skip, take } = this.database.buildPagination(query);

    const where: Prisma.BusinessMediaWhereInput = {
      organizationId,
      ...(query.locationId ? { locationId: query.locationId } : {}),
      ...(query.mediaFormat ? { mediaFormat: query.mediaFormat } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.businessMedia.findMany({
        where,
        skip,
        take,
        orderBy: [{ googleCreatedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          location: {
            select: { id: true, name: true, googleLocationId: true },
          },
        },
      }),
      this.prisma.businessMedia.count({ where }),
    ]);

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getBusinessAnalytics(
    organizationId: string,
    query: QueryBusinessAnalyticsDto = {},
  ) {
    await this.assertOrganizationExists(organizationId);
    const dateRange = this.resolveDateRange(query);

    if (query.locationId) {
      const loc = await this.prisma.location.findFirst({
        where: { id: query.locationId, organizationId },
        select: { id: true },
      });
      if (!loc) {
        throw new NotFoundException(
          'Selected location does not belong to this business',
        );
      }
    }

    const [dashboard, usageSummary, recentMetrics] = await Promise.all([
      this.gbpSyncService.getDashboardOverview(organizationId),
      this.usageService.getOrganizationUsageSummary(organizationId),
      this.prisma.locationPerformance.findMany({
        where: {
          organizationId,
          ...(query.locationId ? { locationId: query.locationId } : {}),
          metricDate: {
            gte: dateRange.start,
            lte: dateRange.end,
          },
        },
        orderBy: { metricDate: 'desc' },
        take: 365,
        select: {
          id: true,
          locationId: true,
          metricType: true,
          metricDate: true,
          value: true,
        },
      }),
    ]);

    return {
      dashboard,
      usageSummary,
      recentMetrics,
      dateRange: {
        preset: dateRange.preset,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
      },
    };
  }

  async listBusinessMembers(organizationId: string) {
    await this.assertOrganizationExists(organizationId);

    const [memberships, agencyClients, assignmentCount] = await Promise.all([
      this.prisma.organizationMembership.findMany({
        where: { organizationId },
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          organizationId: true,
          userId: true,
          role: true,
          status: true,
          invitedAt: true,
          joinedAt: true,
          createdAt: true,
          updatedAt: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              status: true,
              lastLoginAt: true,
            },
          },
        },
      }),
      this.prisma.agencyClient.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          contactEmail: true,
          _count: {
            select: {
              locations: true,
              googleConnections: true,
              memberships: true,
            },
          },
        },
      }),
      this.prisma.locationAssignment.count({
        where: { organizationId, isActive: true },
      }),
    ]);

    return {
      memberships,
      agencyClients,
      activeLocationAssignmentCount: assignmentCount,
    };
  }

  async getBusinessSubscriptionDetails(organizationId: string) {
    await this.assertOrganizationExists(organizationId);

    const [
      currentSubscription,
      subscriptionHistory,
      usageSummary,
      paymentTransactions,
    ] = await Promise.all([
      this.subscriptionsService.getOrganizationSubscription(organizationId),
      this.prisma.subscription.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: {
          plan: {
            select: {
              id: true,
              code: true,
              name: true,
              interval: true,
              amountPaise: true,
              currency: true,
            },
          },
        },
      }),
      this.usageService.getOrganizationUsageSummary(organizationId),
      this.prisma.paymentTransaction.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          organizationId: true,
          subscriptionId: true,
          planId: true,
          provider: true,
          purpose: true,
          status: true,
          receipt: true,
          razorpayOrderId: true,
          razorpayPaymentId: true,
          amountPaise: true,
          currency: true,
          periodDays: true,
          failureCode: true,
          failureReason: true,
          capturedAt: true,
          expiresAt: true,
          createdAt: true,
          updatedAt: true,
          plan: {
            select: { id: true, code: true, name: true },
          },
        },
      }),
    ]);

    return {
      currentSubscription,
      subscriptionHistory,
      usageSummary,
      paymentTransactions,
    };
  }

  async listBusinessAuditLogs(
    organizationId: string,
    query: QueryAuditLogsDto,
  ) {
    await this.assertOrganizationExists(organizationId);
    return this.auditService.listOrganizationLogs(organizationId, query);
  }

  async updateOrganizationStatus(
    adminId: string,
    organizationId: string,
    dto: UpdateOrganizationStatusDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const existing = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, status: true },
    });
    if (!existing) {
      throw new NotFoundException('Organization not found');
    }

    if (
      dto.status === OrganizationStatus.ARCHIVED ||
      existing.status === OrganizationStatus.ARCHIVED
    ) {
      const actor = await this.prisma.platformAdmin.findUnique({
        where: { id: adminId },
        select: { role: true },
      });

      if (actor?.role !== PlatformRole.SUPER_ADMIN) {
        throw new ForbiddenException(
          'Only Super Admin can archive or restore a business',
        );
      }
    }

    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: { status: dto.status },
    });

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
      organizationId,
      action: 'PLATFORM_ORGANIZATION_STATUS_UPDATED',
      resourceType: 'Organization',
      resourceId: organizationId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { previousStatus: existing.status, newStatus: dto.status },
    });

    if (existing.status !== updated.status) {
      await invalidateAnalyticsCache(this.redisService);
    }

    return updated;
  }

  async listAllPlans() {
    return this.subscriptionsService.listPlans(false);
  }

  async createPlan(
    adminId: string,
    dto: CreatePlanDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const plan = await this.subscriptionsService.createPlan(dto);

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
      action: 'PLATFORM_PLAN_CREATED',
      resourceType: 'Plan',
      resourceId: plan.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { code: plan.code, name: plan.name },
    });

    return plan;
  }

  async updatePlan(
    adminId: string,
    planId: string,
    dto: UpdatePlanDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const plan = await this.subscriptionsService.updatePlan(planId, dto);

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
      action: 'PLATFORM_PLAN_UPDATED',
      resourceType: 'Plan',
      resourceId: plan.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        code: plan.code,
        isActive: plan.isActive,
        amountPaise: plan.amountPaise,
      },
    });

    return plan;
  }

  async updateOrganizationSubscription(
    adminId: string,
    subscriptionId: string,
    dto: UpdateSubscriptionDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const updated = await this.subscriptionsService.updateSubscription(
      subscriptionId,
      dto,
    );

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
      organizationId: updated.organizationId,
      action: 'PLATFORM_SUBSCRIPTION_UPDATED',
      resourceType: 'Subscription',
      resourceId: updated.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { status: updated.status },
    });

    return updated;
  }

  async getAdminBillingOverview() {
    return this.billingService.getAdminBillingOverview();
  }

  async listAdminSubscriptions(query: QueryAdminSubscriptionsDto) {
    return this.billingService.listAdminSubscriptions(query);
  }

  async listAdminPayments(query: QueryBillingListDto) {
    return this.billingService.listAdminPayments(query);
  }

  async reconcileAdminPayment(transactionId: string, adminId: string) {
    return this.billingService.reconcileTransactionByAdmin(
      transactionId,
      adminId,
    );
  }

  async listAdminInvoices(query: QueryBillingListDto) {
    return this.billingService.listAdminInvoices(query);
  }

  async downloadAdminInvoicePdf(invoiceId: string) {
    return this.billingService.downloadAdminInvoicePdf(invoiceId);
  }

  async listAdminWebhooks(query: QueryAdminWebhooksDto) {
    return this.billingService.listAdminWebhooks(query);
  }

  async retryAdminWebhook(eventId: string) {
    return this.billingService.processWebhookEvent(eventId);
  }

  async runBillingLifecycleSweep() {
    return this.billingService.runSubscriptionLifecycleSweep();
  }

  async assignOrganizationSubscription(
    adminId: string,
    organizationId: string,
    dto: AssignSubscriptionDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const subscription = await this.subscriptionsService.assignSubscription(
      organizationId,
      dto,
    );

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
      organizationId,
      action: 'PLATFORM_SUBSCRIPTION_ASSIGNED',
      resourceType: 'Subscription',
      resourceId: subscription.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { planId: dto.planId, status: subscription.status },
    });

    return subscription;
  }

  async listConfigs() {
    return this.prisma.platformConfig.findMany({
      orderBy: { key: 'asc' },
    });
  }

  async upsertConfig(
    adminId: string,
    dto: UpsertPlatformConfigDto,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const normalizedKey = dto.key.trim();
    if (FORBIDDEN_CONFIG_KEY_PATTERN.test(normalizedKey)) {
      throw new BadRequestException(
        'Provider credentials and secrets cannot be stored in PlatformConfig',
      );
    }

    const config = await this.prisma.platformConfig.upsert({
      where: { key: normalizedKey },
      create: {
        key: normalizedKey,
        value: dto.value,
        description: dto.description?.trim() ?? null,
        isPublic: dto.isPublic ?? false,
        updatedByAdminId: adminId,
      },
      update: {
        value: dto.value,
        description: dto.description?.trim() ?? null,
        isPublic: dto.isPublic ?? false,
        updatedByAdminId: adminId,
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
      action: 'PLATFORM_CONFIG_UPSERTED',
      resourceType: 'PlatformConfig',
      resourceId: config.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { key: config.key, isPublic: config.isPublic },
    });

    return config;
  }

  async listAuditLogs(
    query: QueryAuditLogsDto & { organizationId?: string },
    actorAdminId?: string,
    actorRole?: PlatformRole,
  ) {
    const { scope } = await this.resolveAuthorizedScopeAndFilters(
      actorAdminId,
      actorRole,
      { organizationId: query.organizationId },
    );

    const organizationIds =
      query.organizationId
        ? undefined
        : scope && !scope.unrestrictedBusinesses
          ? (scope.assignedBusinessIds ?? [])
          : undefined;

    return this.auditService.listPlatformLogs({
      page: query.page,
      limit: query.limit,
      organizationId: query.organizationId,
      action: query.action,
      resourceType: query.resourceType,
      ...(organizationIds !== undefined ? { organizationIds } : {}),
    });
  }

  private async assertOrganizationExists(organizationId: string): Promise<void> {
    const exists = await this.prisma.organization.findFirst({
      where: {
        id: organizationId,
        status: { not: OrganizationStatus.ARCHIVED },
      },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Business organization not found');
    }
  }

  private async signPlatformTokens(
    admin: {
      id: string;
      email: string;
      role: PlatformAccessTokenPayload['role'];
      sessionVersion?: number;
    },
    sessionId: string,
    familyId: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    let sessionVersion = admin.sessionVersion;
    if (typeof sessionVersion !== 'number') {
      const row = await this.prisma.platformAdmin.findUnique({
        where: { id: admin.id },
        select: { sessionVersion: true },
      });
      sessionVersion = row?.sessionVersion ?? 1;
    }

    const accessPayload: PlatformAccessTokenPayload = {
      sub: admin.id,
      email: admin.email,
      role: admin.role,
      tokenType: 'access',
      scope: 'platform',
      jti: generateUuid(),
      sv: sessionVersion,
    };

    const refreshPayload: PlatformRefreshTokenPayload = {
      sub: admin.id,
      sessionId,
      familyId,
      tokenType: 'refresh',
      scope: 'platform',
      jti: generateUuid(),
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: this.configService.getOrThrow<string>('jwt.accessSecret'),
        expiresIn: this.accessExpiresInSec,
        issuer: JWT_ISSUER,
        audience: JWT_PLATFORM_AUDIENCE,
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: this.configService.getOrThrow<string>('jwt.refreshSecret'),
        expiresIn: this.refreshExpiresInSec,
        issuer: JWT_ISSUER,
        audience: JWT_PLATFORM_AUDIENCE,
      }),
    ]);

    return { accessToken, refreshToken };
  }

  // ===========================================================================
  // Direct Super Admin Google OAuth & Automatic GBP Synchronization
  // ===========================================================================

  isSuperAdminGoogleState(state?: string): boolean {
    return typeof state === 'string' && state.startsWith('platform_login.');
  }

  private signGoogleStateNonce(nonce: string): string {
    const secret = this.configService.getOrThrow<string>('jwt.accessSecret');
    return createHmac('sha256', `${secret}:platform-google-login`)
      .update(nonce)
      .digest('hex');
  }

  getPlatformGoogleStatus() {
    const clientId = this.configService.get<string>('google.clientId') ?? '';
    const clientSecret =
      this.configService.get<string>('google.clientSecret') ?? '';
    const redirectUri =
      this.configService.get<string>('google.redirectUri') ?? '';
    return {
      configured: Boolean(clientId && clientSecret && redirectUri),
      redirectUriConfigured: Boolean(redirectUri),
    };
  }

  async createSuperAdminGoogleLoginUrl(
    returnPath = '/dashboard',
  ): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const clientId = this.configService.get<string>('google.clientId') ?? '';
    const clientSecret =
      this.configService.get<string>('google.clientSecret') ?? '';
    const redirectUri =
      this.configService.get<string>('google.redirectUri') ?? '';

    if (!clientId || !clientSecret || !redirectUri) {
      throw new ServiceUnavailableException(
        'Google OAuth is not configured on this server',
      );
    }

    const redis = this.redisService?.getClient?.();
    if (!redis) {
      throw new ServiceUnavailableException(
        'Redis session store is unavailable for Google Sign-In',
      );
    }

    const safeReturnPath =
      returnPath.startsWith('/') && !returnPath.startsWith('//')
        ? returnPath
        : '/dashboard';

    const nonce = generateOpaqueToken(24);
    const sig = this.signGoogleStateNonce(nonce);
    const state = `platform_login.${nonce}.${sig}`;

    await redis.set(
      `${PLATFORM_GOOGLE_LOGIN_STATE_PREFIX}${nonce}`,
      JSON.stringify({
        returnPath: safeReturnPath,
        createdAt: new Date().toISOString(),
      }),
      'EX',
      PLATFORM_GOOGLE_LOGIN_TTL_SECONDS,
    );

    const oauth2Client = new google.auth.OAuth2(
      clientId,
      clientSecret,
      redirectUri,
    );

    const authorizationUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'select_account consent',
      include_granted_scopes: true,
      scope: [...SUPER_ADMIN_GOOGLE_SCOPES],
      state,
    });

    return {
      authorizationUrl,
      expiresInSeconds: PLATFORM_GOOGLE_LOGIN_TTL_SECONDS,
    };
  }

  async handleSuperAdminGoogleCallback(
    code: string,
    state: string,
    meta: { ipAddress?: string; userAgent?: string },
  ): Promise<{ exchangeCode: string; returnPath: string }> {
    if (!code || !state) {
      throw new BadRequestException('Missing Google OAuth code or state');
    }

    const clientId = this.configService.get<string>('google.clientId') ?? '';
    const clientSecret =
      this.configService.get<string>('google.clientSecret') ?? '';
    const redirectUri =
      this.configService.get<string>('google.redirectUri') ?? '';
    if (!clientId || !clientSecret || !redirectUri) {
      throw new ServiceUnavailableException(
        'Google OAuth is not configured on this server',
      );
    }

    const redis = this.redisService?.getClient?.();
    if (!redis) {
      throw new ServiceUnavailableException(
        'Redis session store is unavailable for Google Sign-In',
      );
    }

    const parts = state.split('.');
    if (
      parts.length !== 3 ||
      parts[0] !== 'platform_login' ||
      !parts[1] ||
      !parts[2]
    ) {
      throw new BadRequestException('Invalid Google login state format');
    }

    const [, nonce, signature] = parts;
    const expectedSig = this.signGoogleStateNonce(nonce);
    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      throw new UnauthorizedException('Invalid Google login state signature');
    }

    const stateKey = `${PLATFORM_GOOGLE_LOGIN_STATE_PREFIX}${nonce}`;
    const rawState = await redis.get(stateKey);
    await redis.del(stateKey);
    if (!rawState) {
      throw new UnauthorizedException(
        'Google login session has expired or already been used',
      );
    }

    let returnPath = '/dashboard';
    try {
      const parsed = JSON.parse(rawState) as { returnPath?: string };
      if (
        parsed.returnPath &&
        parsed.returnPath.startsWith('/') &&
        !parsed.returnPath.startsWith('//')
      ) {
        returnPath = parsed.returnPath;
      }
    } catch {
      returnPath = '/dashboard';
    }

    const timingStarted = performance.now();
    let timingPrevious = timingStarted;
    const timing = (stage: string) => {
      const now = performance.now();
      this.logger.log(JSON.stringify({ event: 'google_login_timing', stage, durationMs: Math.round(now - timingPrevious), elapsedMs: Math.round(now - timingStarted) }));
      timingPrevious = now;
    };
    const oauth2Client = new google.auth.OAuth2(
      clientId,
      clientSecret,
      redirectUri,
    );

    let tokens: {
      id_token?: string | null;
      access_token?: string | null;
      refresh_token?: string | null;
      scope?: string | null;
      expiry_date?: number | null;
    };
    try {
      const tokenRes = await oauth2Client.getToken(code);
      tokens = tokenRes.tokens;
      timing('token_exchange');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Token exchange failed';
      this.logger.warn(`Super Admin Google token exchange failed: ${msg}`);
      throw new UnauthorizedException(
        'Failed to exchange Google authorization code',
      );
    }

    if (!tokens.id_token) {
      throw new UnauthorizedException(
        'Google response did not include a verified ID token',
      );
    }

    let email: string;
    let subjectId: string;
    try {
      const ticket = await oauth2Client.verifyIdToken({
        idToken: tokens.id_token,
        audience: clientId,
      });
      const payload = ticket.getPayload();
      if (!payload?.email || !payload.email_verified || !payload.sub) {
        throw new UnauthorizedException(
          'Google account identity is missing verified email or subject',
        );
      }
      email = payload.email.trim().toLowerCase();
      subjectId = payload.sub;
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : 'Verification failed';
      this.logger.warn(`Super Admin Google ID token verification failed: ${msg}`);
      throw new UnauthorizedException('Invalid Google identity token');
    }

    timing('identity_verification');
    // Strict Super Admin authorization check
    const allowedEmails =
      this.configService.get<string[]>('google.superAdminEmails') ?? [];
    if (allowedEmails.length > 0 && !allowedEmails.includes(email)) {
      throw new ForbiddenException(
        'This Google account is not authorized for Super Admin access',
      );
    }

    const allowedSubjects =
      this.configService.get<string[]>('google.superAdminSubjects') ?? [];
    if (allowedSubjects.length > 0 && !allowedSubjects.includes(subjectId)) {
      throw new ForbiddenException(
        'This Google subject identifier is not authorized for Super Admin access',
      );
    }

    const admin = await this.prisma.platformAdmin.findUnique({
      where: { email },
      select: {
        ...PLATFORM_ADMIN_SAFE_SELECT,
        sessionVersion: true,
      },
    });

    if (
      !admin ||
      admin.role !== PlatformRole.SUPER_ADMIN ||
      admin.status !== PlatformAdminStatus.ACTIVE
    ) {
      throw new ForbiddenException(
        'No active Super Admin account is authorized for this Google identity',
      );
    }

    timing('admin_lookup');
    // Bind / verify stable Google subject identifier in PlatformConfig atomically
    await this.ensureSuperAdminGoogleSubjectBound(admin.id, email, subjectId);

    timing('subject_binding');
    const updatedAdmin = await this.prisma.platformAdmin.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() },
      select: PLATFORM_ADMIN_SAFE_SELECT,
    });

    const sessionId = generateUuid();
    const familyId = generateUuid();
    const { accessToken, refreshToken } = await this.signPlatformTokens(
      { ...updatedAdmin, sessionVersion: admin.sessionVersion },
      sessionId,
      familyId,
    );

    await this.prisma.platformRefreshSession.create({
      data: {
        id: sessionId,
        platformAdminId: updatedAdmin.id,
        tokenHash: hashToken(refreshToken),
        familyId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        expiresAt: new Date(Date.now() + this.refreshExpiresInSec * 1000),
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: updatedAdmin.id,
      action: 'PLATFORM_ADMIN_LOGGED_IN_GOOGLE',
      resourceType: 'PlatformAdmin',
      resourceId: updatedAdmin.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { email, googleSubjectId: subjectId },
    });

    timing('session_and_audit');
    // Logically distinct GBP authorization + idempotent sync initiation
    const grantedScopes = (tokens.scope ?? '')
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const hasGbpScope = grantedScopes.includes(GBP_MANAGE_SCOPE);

    let gbpAuthorization: {
      granted: boolean;
      status: 'SYNC_QUEUED' | 'SCOPE_DECLINED' | 'SYNC_QUEUE_ERROR' | 'UP_TO_DATE';
      connectionId?: string;
      syncJobId?: string;
      message: string;
    };

    if (!hasGbpScope || !tokens.access_token) {
      gbpAuthorization = {
        granted: false,
        status: 'SCOPE_DECLINED',
        message:
          'Google authentication succeeded, but Google Business Profile permissions were not granted. Connect GBP from Google Accounts when ready.',
      };
    } else {
      const internalOrg = await this.resolveOrProvisionInternalOrganization();
      const persisted =
        await this.googleOAuthService.persistPlatformLoginGbpConnection({
          organizationId: internalOrg.id,
          platformAdminId: updatedAdmin.id,
          googleSubjectId: subjectId,
          googleEmail: email,
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiryDate: tokens.expiry_date,
          scopes: grantedScopes,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });

      timing('connection_persistence');
      try {
        const freshnessMinutes = Math.max(
          5,
          Number(process.env.GOOGLE_LOGIN_SYNC_FRESHNESS_MINUTES) || 360,
        );
        const freshCutoff = new Date(Date.now() - freshnessMinutes * 60_000);
        const [connMeta, recentOrActiveSync] = await Promise.all([
          this.prisma.googleConnection.findUnique({
            where: { id: persisted.connection.id },
            select: { lastSyncedAt: true },
          }),
          this.prisma.syncJob.findFirst({
            where: {
              organizationId: internalOrg.id,
              googleConnectionId: persisted.connection.id,
              jobType: {
                in: [SyncJobType.FULL_SYNC, SyncJobType.ACCOUNTS_SYNC],
              },
              OR: [
                {
                  status: {
                    in: [SyncJobStatus.QUEUED, SyncJobStatus.RUNNING],
                  },
                },
                {
                  status: {
                    in: [SyncJobStatus.COMPLETED, SyncJobStatus.PARTIAL],
                  },
                  completedAt: { gte: freshCutoff },
                },
              ],
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true, status: true },
          }),
        ]);

        const isActiveJob =
          recentOrActiveSync?.status === SyncJobStatus.QUEUED ||
          recentOrActiveSync?.status === SyncJobStatus.RUNNING;
        const isRecentlySynced =
          Boolean(recentOrActiveSync && !isActiveJob) ||
          Boolean(connMeta?.lastSyncedAt && connMeta.lastSyncedAt >= freshCutoff);

        if (isActiveJob && recentOrActiveSync) {
          gbpAuthorization = {
            granted: true,
            status: 'SYNC_QUEUED',
            connectionId: persisted.connection.id,
            syncJobId: recentOrActiveSync.id,
            message:
              recentOrActiveSync.status === SyncJobStatus.RUNNING
                ? 'Google Business Profile synchronization is already in progress.'
                : 'Google Business Profile synchronization is already queued.',
          };
        } else if (isRecentlySynced && !persisted.isNewConnection) {
          gbpAuthorization = {
            granted: true,
            status: 'UP_TO_DATE',
            connectionId: persisted.connection.id,
            message:
              'Showing recently synchronized Google Business Profile data. Sync Now remains available.',
          };
        } else {
          const queued = await this.gbpSyncQueueService.enqueueSyncJob({
            organizationId: internalOrg.id,
            jobType: SyncJobType.FULL_SYNC,
            googleConnectionId: persisted.connection.id,
          });
          gbpAuthorization = {
            granted: true,
            status: 'SYNC_QUEUED',
            connectionId: persisted.connection.id,
            syncJobId: queued.id,
            message:
              queued.status === SyncJobStatus.RUNNING
                ? 'Google Business Profile synchronization is already in progress.'
                : 'Google Business Profile synchronization queued automatically.',
          };
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to queue GBP sync';
        this.logger.warn(
          `Auto GBP sync queue failed after Super Admin Google login: ${msg}`,
        );
        gbpAuthorization = {
          granted: true,
          status: 'SYNC_QUEUE_ERROR',
          connectionId: persisted.connection.id,
          message:
            'Google account connected, but automatic GBP synchronization could not be queued. You can trigger Sync Now from the dashboard.',
        };
      }
    }

    timing('sync_enqueue');
    const exchangeCode = generateOpaqueToken(32);
    await redis.set(
      `${PLATFORM_GOOGLE_LOGIN_EXCHANGE_PREFIX}${exchangeCode}`,
      JSON.stringify({
        admin: updatedAdmin,
        tokens: {
          accessToken,
          refreshToken,
          tokenType: 'Bearer',
          expiresIn: this.accessExpiresInSec,
        },
        gbpAuthorization,
        returnPath,
      }),
      'EX',
      PLATFORM_GOOGLE_EXCHANGE_TTL_SECONDS,
    );

    timing('exchange_persistence');
    return { exchangeCode, returnPath };
  }

  async exchangeSuperAdminGoogleCode(exchangeCode: string) {
    if (!exchangeCode) {
      throw new BadRequestException('Missing Google auth exchange code');
    }

    const redis = this.redisService?.getClient?.();
    if (!redis) {
      throw new ServiceUnavailableException(
        'Redis session store is unavailable',
      );
    }

    const key = `${PLATFORM_GOOGLE_LOGIN_EXCHANGE_PREFIX}${exchangeCode}`;
    const raw = await redis.get(key);
    await redis.del(key);
    if (!raw) {
      throw new UnauthorizedException(
        'Google authentication code is invalid or expired',
      );
    }

    return JSON.parse(raw) as {
      admin: Record<string, unknown>;
      tokens: {
        accessToken: string;
        refreshToken: string;
        tokenType: 'Bearer';
        expiresIn: number;
      };
      gbpAuthorization: {
        granted: boolean;
        status: 'SYNC_QUEUED' | 'SCOPE_DECLINED' | 'SYNC_QUEUE_ERROR' | 'UP_TO_DATE';
        connectionId?: string;
        syncJobId?: string;
        message: string;
      };
      returnPath: string;
    };
  }

  private async resolveOrProvisionInternalOrganization() {
    const existing = await this.prisma.organization.findFirst({
      where: { status: OrganizationStatus.ACTIVE },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, slug: true },
    });
    if (existing) {
      return existing;
    }

    const slugBase = 'meridian-internal';
    const existingSlug = await this.prisma.organization.findUnique({
      where: { slug: slugBase },
      select: { id: true, name: true, slug: true, status: true },
    });
    if (existingSlug) {
      if (existingSlug.status !== OrganizationStatus.ACTIVE) {
        throw new ForbiddenException(
          'Internal workspace is inactive. Select or create an active business.',
        );
      }
      return existingSlug;
    }

    return this.prisma.organization.create({
      data: {
        name: 'Meridian Internal Workspace',
        slug: slugBase,
        type: OrganizationType.AGENCY,
        status: OrganizationStatus.ACTIVE,
        category: 'Internal Operations',
      },
      select: { id: true, name: true, slug: true },
    });
  }

  async listPlatformGoogleConnections(adminId: string, role: PlatformRole) {
    const scope = await this.permissionsService.resolvePlatformAccessScope(
      adminId,
      role,
    );
    const assignedIds = scope.assignedBusinessIds ?? [];
    const whereOrg = {
      organization: {
        status: { not: OrganizationStatus.ARCHIVED },
      },
      ...(scope.unrestrictedBusinesses
        ? {}
        : { organizationId: { in: assignedIds } }),
    };

    const connections = await this.prisma.googleConnection.findMany({
      where: whereOrg,
      orderBy: [{ createdAt: 'desc' }],
      select: {
        id: true,
        organizationId: true,
        googleSubjectId: true,
        googleEmail: true,
        status: true,
        lastError: true,
        connectedAt: true,
        lastRefreshedAt: true,
        lastSyncedAt: true,
        scopes: true,
        organization: {
          select: { id: true, name: true, slug: true, status: true },
        },
      },
    });

    const accountCounts = await this.prisma.googleAccount.groupBy({
      by: ['googleConnectionId'],
      where: {
        googleConnectionId: { in: connections.map((c) => c.id) },
      },
      _count: { _all: true },
    });
    const accountCountMap = new Map(
      accountCounts.map((row) => [row.googleConnectionId, row._count._all]),
    );

    const recentJobs = await this.prisma.syncJob.findMany({
      where: whereOrg,
      orderBy: { createdAt: 'desc' },
      take: 25,
      select: {
        id: true,
        organizationId: true,
        googleConnectionId: true,
        jobType: true,
        status: true,
        errorMessage: true,
        metadata: true,
        startedAt: true,
        completedAt: true,
        createdAt: true,
      },
    });

    const annotatedJobs = annotateSyncJobs(connections, recentJobs);

    return {
      connections: connections.map((conn) => {
        const health = deriveConnectionSyncHealth(conn, recentJobs);
        return {
          ...conn,
          lastSyncedAt: health.lastSyncedAt,
          lastError: health.activeError,
          syncHealth: health.syncHealth,
          syncHealthLabel: health.syncHealthLabel,
          unresolvedScopes: health.unresolvedScopes,
          succeededScopes: health.succeededScopes,
          accountsCount: accountCountMap.get(conn.id) ?? 0,
        };
      }),
      recentJobs: annotatedJobs,
    };
  }

  async createPlatformGoogleConnectUrl(
    adminId: string,
    role: PlatformRole,
    params: {
      organizationId?: string;
      reconnectConnectionId?: string;
      returnPath?: string;
    },
  ) {
    const scope = await this.permissionsService.resolvePlatformAccessScope(
      adminId,
      role,
    );

    let targetOrgId = params.organizationId;
    if (!targetOrgId && params.reconnectConnectionId) {
      const conn = await this.prisma.googleConnection.findUnique({
        where: { id: params.reconnectConnectionId },
        select: { organizationId: true },
      });
      if (!conn) {
        throw new NotFoundException('Google connection not found');
      }
      targetOrgId = conn.organizationId;
    }

    if (!targetOrgId) {
      const org = await this.resolveOrProvisionInternalOrganization();
      targetOrgId = org.id;
    }

    if (
      !scope.unrestrictedBusinesses &&
      !(scope.assignedBusinessIds ?? []).includes(targetOrgId)
    ) {
      throw new ForbiddenException(
        'Not authorized to connect Google accounts for this business',
      );
    }

    const targetOrganization = await this.prisma.organization.findUnique({
      where: { id: targetOrgId },
      select: { status: true },
    });

    if (!targetOrganization || targetOrganization.status !== OrganizationStatus.ACTIVE) {
      throw new ForbiddenException(
        'Google accounts can only be connected to active businesses',
      );
    }

    return this.googleOAuthService.createAuthorizationUrl(
      targetOrgId,
      adminId,
      params.returnPath ?? '/google-accounts',
      {
        platformAdminId: adminId,
        reconnectConnectionId: params.reconnectConnectionId,
      },
    );
  }

  async syncPlatformGoogleConnections(
    adminId: string,
    role: PlatformRole,
    connectionId?: string,
  ) {
    const scope = await this.permissionsService.resolvePlatformAccessScope(
      adminId,
      role,
    );

    const whereClause: Prisma.GoogleConnectionWhereInput = {
      organization: {
        status: OrganizationStatus.ACTIVE,
      },
      status: GoogleConnectionStatus.ACTIVE,
      ...(connectionId ? { id: connectionId } : {}),
      ...(scope.unrestrictedBusinesses
        ? {}
        : { organizationId: { in: scope.assignedBusinessIds ?? [] } }),
    };

    const connections = await this.prisma.googleConnection.findMany({
      where: whereClause,
      select: { id: true, organizationId: true, googleEmail: true },
    });

    if (connectionId && connections.length === 0) {
      throw new NotFoundException(
        'Active Google connection not found in authorized scope',
      );
    }

    const jobs: Array<{
      connectionId: string;
      organizationId: string;
      googleEmail: string | null;
      syncJobId?: string;
      deduplicated?: boolean;
      error?: string;
    }> = [];

    for (const conn of connections) {
      try {
        const queued = await this.gbpSyncQueueService.enqueueSyncJob({
          organizationId: conn.organizationId,
          jobType: SyncJobType.FULL_SYNC,
          googleConnectionId: conn.id,
        });
        jobs.push({
          connectionId: conn.id,
          organizationId: conn.organizationId,
          googleEmail: conn.googleEmail,
          syncJobId: queued.id,
          deduplicated:
            queued.status === SyncJobStatus.RUNNING ||
            Date.now() - queued.createdAt.getTime() > 2_000,
        });
      } catch (err) {
        jobs.push({
          connectionId: conn.id,
          organizationId: conn.organizationId,
          googleEmail: conn.googleEmail,
          error: err instanceof Error ? err.message : 'Failed to queue sync',
        });
      }
    }

    return {
      totalConnections: connections.length,
      queuedCount: jobs.filter((j) => Boolean(j.syncJobId)).length,
      jobs,
    };
  }

  async retryPlatformFailedSync(
    adminId: string,
    role: PlatformRole,
    params: { connectionId?: string; jobId?: string },
  ) {
    const scope = await this.permissionsService.resolvePlatformAccessScope(
      adminId,
      role,
    );

    const whereClause = {
      organization: {
        status: { not: OrganizationStatus.ARCHIVED },
      },
      status: GoogleConnectionStatus.ACTIVE,
      ...(params.connectionId ? { id: params.connectionId } : {}),
      ...(scope.unrestrictedBusinesses
        ? {}
        : { organizationId: { in: scope.assignedBusinessIds ?? [] } }),
    };

    const connections = await this.prisma.googleConnection.findMany({
      where: whereClause,
      select: { id: true, organizationId: true, googleEmail: true },
    });

    if (params.connectionId && connections.length === 0) {
      throw new NotFoundException(
        'Active Google connection not found in authorized scope',
      );
    }

    const jobs: Array<{
      connectionId: string;
      organizationId: string;
      googleEmail: string | null;
      syncJobId?: string;
      deduplicated?: boolean;
      targetScopes?: unknown;
      error?: string;
    }> = [];

    for (const conn of connections) {
      try {
        const queued = await this.gbpSyncQueueService.retryFailedScopes({
          organizationId: conn.organizationId,
          googleConnectionId: conn.id,
          ...(params.jobId ? { jobId: params.jobId } : {}),
        });
        const meta = queued.metadata as Record<string, unknown> | null;
        jobs.push({
          connectionId: conn.id,
          organizationId: conn.organizationId,
          googleEmail: conn.googleEmail,
          syncJobId: queued.id,
          deduplicated:
            queued.status === SyncJobStatus.RUNNING ||
            Date.now() - queued.createdAt.getTime() > 2_000,
          targetScopes: meta?.targetScopes,
        });
      } catch (err) {
        jobs.push({
          connectionId: conn.id,
          organizationId: conn.organizationId,
          googleEmail: conn.googleEmail,
          error: err instanceof Error ? err.message : 'Failed to queue retry',
        });
      }
    }

    return {
      totalConnections: connections.length,
      queuedCount: jobs.filter((j) => Boolean(j.syncJobId)).length,
      jobs,
    };
  }

  private parseBoundGoogleSubject(rawValue: unknown): string | null {
    if (typeof rawValue !== 'string' || !rawValue) {
      return null;
    }
    try {
      const parsed = JSON.parse(rawValue) as { googleSubjectId?: unknown };
      if (typeof parsed.googleSubjectId === 'string' && parsed.googleSubjectId) {
        return parsed.googleSubjectId;
      }
      return null;
    } catch {
      return rawValue || null;
    }
  }

  private async ensureSuperAdminGoogleSubjectBound(
    adminId: string,
    email: string,
    subjectId: string,
  ): Promise<void> {
    const subjectConfigKey = `auth.super_admin_google_sub.${adminId}`;

    const existingBinding = await this.prisma.platformConfig.findUnique({
      where: { key: subjectConfigKey },
      select: { value: true },
    });

    const existingSub = this.parseBoundGoogleSubject(existingBinding?.value);
    if (existingSub) {
      if (existingSub !== subjectId) {
        throw new ForbiddenException(
          'Google identity does not match the bound Super Admin Google subject',
        );
      }
      return;
    }

    const serialized = JSON.stringify({
      googleSubjectId: subjectId,
      email,
      boundAt: new Date().toISOString(),
    });

    try {
      await this.prisma.platformConfig.create({
        data: {
          key: subjectConfigKey,
          value: serialized,
          updatedByAdmin: {
            connect: { id: adminId },
          },
        },
      });
    } catch (error) {
      const isUniqueViolation =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: unknown }).code === 'P2002';

      if (!isUniqueViolation) {
        throw error;
      }

      // Concurrent first-login request bound the subject first; verify it matches.
      const racedBinding = await this.prisma.platformConfig.findUnique({
        where: { key: subjectConfigKey },
        select: { value: true },
      });
      const racedSub = this.parseBoundGoogleSubject(racedBinding?.value);
      if (racedSub !== subjectId) {
        throw new ForbiddenException(
          'Google identity does not match the bound Super Admin Google subject',
        );
      }
    }
  }
}
