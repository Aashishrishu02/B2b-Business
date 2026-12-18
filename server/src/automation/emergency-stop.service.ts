import {
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import {
  AuditActorType,
  PlatformRole,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';

export const GLOBAL_EMERGENCY_STOP_KEY = 'automation.global_emergency_stop';
const REDIS_EMERGENCY_STOP_KEY = 'automation:emergency_stop:v1';

export interface EmergencyStopState {
  active: boolean;
  reason: string | null;
  updatedByAdminId: string | null;
  updatedByAdminEmail: string | null;
  updatedByAdminName: string | null;
  updatedAt: string | null;
  verified: boolean;
}

@Injectable()
export class EmergencyStopService {
  private readonly logger = new Logger(EmergencyStopService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  /**
   * Always verifies authoritative state from PostgreSQL PlatformConfig.
   * Fails closed (active=true, verified=false) if state cannot be verified.
   */
  async getStatus(): Promise<EmergencyStopState> {
    try {
      const row = await this.prisma.platformConfig.findUnique({
        where: { key: GLOBAL_EMERGENCY_STOP_KEY },
        select: {
          value: true,
          updatedAt: true,
          updatedByAdminId: true,
        },
      });

      if (!row) {
        return {
          active: false,
          reason: null,
          updatedByAdminId: null,
          updatedByAdminEmail: null,
          updatedByAdminName: null,
          updatedAt: null,
          verified: true,
        };
      }

      const parsed = JSON.parse(row.value) as Partial<EmergencyStopState>;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.active !== 'boolean') {
        throw new Error('Invalid Emergency Stop configuration');
      }
      const state: EmergencyStopState = {
        active: Boolean(parsed.active),
        reason: typeof parsed.reason === 'string' ? parsed.reason : null,
        updatedByAdminId:
          typeof parsed.updatedByAdminId === 'string'
            ? parsed.updatedByAdminId
            : row.updatedByAdminId,
        updatedByAdminEmail:
          typeof parsed.updatedByAdminEmail === 'string'
            ? parsed.updatedByAdminEmail
            : null,
        updatedByAdminName:
          typeof parsed.updatedByAdminName === 'string'
            ? parsed.updatedByAdminName
            : null,
        updatedAt:
          typeof parsed.updatedAt === 'string'
            ? parsed.updatedAt
            : row.updatedAt.toISOString(),
        verified: true,
      };

      await this.syncRedisHint(state);
      return state;
    } catch (error) {
      this.logger.error(
        `Failed to verify global emergency stop state; failing closed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return {
        active: true,
        reason: 'Emergency stop state could not be verified (fail-closed)',
        updatedByAdminId: null,
        updatedByAdminEmail: null,
        updatedByAdminName: null,
        updatedAt: null,
        verified: false,
      };
    }
  }

  /**
   * Reusable guard for future review processing & publishing workers.
   */
  async assertNotStopped(): Promise<void> {
    const state = await this.getStatus();
    if (!state.verified || state.active) {
      throw new ServiceUnavailableException(
        state.reason || 'Global AI review automation emergency stop is active',
      );
    }
  }

  async setEmergencyStop(
    actorAdminId: string,
    actorRole: PlatformRole,
    active: boolean,
    reason?: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<EmergencyStopState> {
    if (actorRole !== PlatformRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can control the global automation emergency stop',
      );
    }

    const admin = await this.prisma.platformAdmin.findUnique({
      where: { id: actorAdminId },
      select: { id: true, email: true, name: true },
    });

    const trimmedReason = reason?.trim() || null;
    const nowIso = new Date().toISOString();
    const statePayload: EmergencyStopState = {
      active,
      reason: trimmedReason,
      updatedByAdminId: actorAdminId,
      updatedByAdminEmail: admin?.email ?? null,
      updatedByAdminName: admin?.name ?? null,
      updatedAt: nowIso,
      verified: true,
    };

    const serialized = JSON.stringify(statePayload);

    await this.prisma.$transaction(async (tx) => {
      await tx.platformConfig.upsert({
        where: { key: GLOBAL_EMERGENCY_STOP_KEY },
        create: {
          key: GLOBAL_EMERGENCY_STOP_KEY,
          value: serialized,
          description:
            'Global Super Admin emergency stop for AI review automation and auto-publishing',
          isPublic: false,
          updatedByAdmin: { connect: { id: actorAdminId } },
        },
        update: {
          value: serialized,
          updatedByAdmin: { connect: { id: actorAdminId } },
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.PLATFORM_ADMIN,
          platformAdminId: actorAdminId,
          action: active
            ? 'AUTOMATION_EMERGENCY_STOP_ACTIVATED'
            : 'AUTOMATION_EMERGENCY_STOP_DEACTIVATED',
          resourceType: 'PlatformConfig',
          resourceId: GLOBAL_EMERGENCY_STOP_KEY,
          ipAddress: meta?.ipAddress,
          userAgent: meta?.userAgent,
          metadata: {
            active,
            reason: trimmedReason,
            updatedAt: nowIso,
          },
        },
        tx,
      );
    });

    await this.syncRedisHint(statePayload);
    await invalidateAnalyticsCache(this.redisService);
    return statePayload;
  }

  private async syncRedisHint(state: EmergencyStopState): Promise<void> {
    try {
      const client = this.redisService?.getClient();
      if (!client) return;
      await client.set(
        REDIS_EMERGENCY_STOP_KEY,
        JSON.stringify({ active: state.active, updatedAt: state.updatedAt }),
        'EX',
        30,
      );
    } catch {
      // Redis hint is best-effort; authoritative state lives in PostgreSQL
    }
  }
}
