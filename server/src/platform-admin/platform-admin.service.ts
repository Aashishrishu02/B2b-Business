import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { isUUID } from 'class-validator';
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
  generateUuid,
  hashToken,
  verifyDummyPassword,
  verifyPassword,
} from '../common/utils/crypto.util.js';
import { DatabaseService } from '../database/database.service.js';
import {
  AuditActorType,
  PlatformAdminStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AssignSubscriptionDto,
  CreatePlanDto,
} from '../subscriptions/dto/subscriptions.dto.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import {
  PlatformLoginDto,
  QueryPlatformOrganizationsDto,
  UpdateOrganizationStatusDto,
  UpsertPlatformConfigDto,
} from './dto/platform-admin.dto.js';

const PLATFORM_ADMIN_SAFE_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const FORBIDDEN_CONFIG_KEY_PATTERN =
  /secret|password|token|api_?key|credential|database_url|jwt|google_client|gemini/i;

@Injectable()
export class PlatformAdminService {
  private readonly accessExpiresInSec: number;
  private readonly refreshExpiresInSec: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly database: DatabaseService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    private readonly subscriptionsService: SubscriptionsService,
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
    return admin;
  }

  async listOrganizations(query: QueryPlatformOrganizationsDto) {
    const { page, limit, skip, take } = this.database.buildPagination(query);
    const where = query.status ? { status: query.status } : undefined;

    const [items, total] = await Promise.all([
      this.prisma.organization.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          _count: {
            select: {
              memberships: true,
              googleAccounts: true,
              locations: true,
              subscriptions: true,
            },
          },
        },
      }),
      this.prisma.organization.count({ where }),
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

  async listAuditLogs(query: QueryAuditLogsDto & { organizationId?: string }) {
    return this.auditService.listPlatformLogs(query);
  }

  private async signPlatformTokens(
    admin: { id: string; email: string; role: PlatformAccessTokenPayload['role'] },
    sessionId: string,
    familyId: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const accessPayload: PlatformAccessTokenPayload = {
      sub: admin.id,
      email: admin.email,
      role: admin.role,
      tokenType: 'access',
      scope: 'platform',
      jti: generateUuid(),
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
}
