import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuditService } from '../audit/audit.service.js';
import { AuditActorType, PlatformRole } from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export type PublishingControlFeature =
  | 'reviewReplies'
  | 'posts'
  | 'media'
  | 'scheduledPosts'
  | 'postAutoPilot';

export const PUBLISHING_CONTROL_KEYS: Record<PublishingControlFeature, string> = {
  reviewReplies: 'automation.live_publishing_enabled',
  posts: 'publishing.live_posts_enabled',
  media: 'publishing.live_media_enabled',
  scheduledPosts: 'publishing.live_scheduled_posts_enabled',
  postAutoPilot: 'publishing.post_autopilot_enabled',
};

const CONTROL_DESCRIPTIONS: Record<PublishingControlFeature, string> = {
  reviewReplies: 'Super Admin fail-closed gate for live Google review reply publishing',
  posts: 'Super Admin fail-closed gate for live Google Business Profile post publishing',
  media: 'Super Admin fail-closed gate for live Google Business Profile media upload',
  scheduledPosts: 'Super Admin fail-closed gate for live scheduled Google post execution',
  postAutoPilot: 'Super Admin fail-closed gate for Auto-Pilot automated post live publishing',
};

export interface FeaturePublishingGateStatus {
  feature: PublishingControlFeature;
  configKey: string;
  envEnabled: boolean;
  configEnabled: boolean;
  effectiveEnabled: boolean;
  updatedAt: string | null;
  updatedByAdminId: string | null;
  reason: string | null;
}

export function isEnvLivePublishingEnabled(configService?: ConfigService): boolean {
  const raw =
    configService?.get<string>('LIVE_GBP_PUBLISH_ENABLED') ??
    process.env.LIVE_GBP_PUBLISH_ENABLED ??
    'false';
  return raw.trim().toLowerCase() === 'true';
}

export function isLocalManualPublishOverrideActive(
  feature: PublishingControlFeature,
  configService?: ConfigService,
): boolean {
  if (feature !== 'reviewReplies' && feature !== 'posts' && feature !== 'media') {
    return false;
  }
  const nodeEnv = (
    configService?.get<string>('NODE_ENV') ??
    process.env.NODE_ENV ??
    'development'
  )
    .trim()
    .toLowerCase();
  if (nodeEnv === 'production') {
    return false;
  }
  const localFlag = (
    configService?.get<string>('LOCAL_MANUAL_GBP_PUBLISH_ENABLED') ??
    process.env.LOCAL_MANUAL_GBP_PUBLISH_ENABLED ??
    'false'
  )
    .trim()
    .toLowerCase();
  return localFlag === 'true' && isEnvLivePublishingEnabled(configService);
}

export async function readFeaturePublishingGate(
  prisma: PrismaService,
  feature: PublishingControlFeature,
  configService?: ConfigService,
): Promise<FeaturePublishingGateStatus> {
  const envEnabled = isEnvLivePublishingEnabled(configService);
  const localManualOverride = isLocalManualPublishOverrideActive(feature, configService);
  const configKey = PUBLISHING_CONTROL_KEYS[feature];

  try {
    const row = await prisma.platformConfig.findUnique({
      where: { key: configKey },
      select: { value: true, updatedAt: true, updatedByAdminId: true },
    });
    if (!row) {
      return {
        feature,
        configKey,
        envEnabled,
        configEnabled: localManualOverride,
        effectiveEnabled: envEnabled && localManualOverride,
        updatedAt: null,
        updatedByAdminId: null,
        reason: localManualOverride
          ? 'Local manual publishing enabled for SUPER_ADMIN (Auto-Pilot disabled)'
          : null,
      };
    }
    const parsed = JSON.parse(row.value) as {
      enabled?: boolean;
      reason?: string | null;
      updatedAt?: string;
      updatedByAdminId?: string;
    };
    const dbConfigEnabled = parsed?.enabled === true;
    const configEnabled = dbConfigEnabled || localManualOverride;
    return {
      feature,
      configKey,
      envEnabled,
      configEnabled,
      effectiveEnabled: envEnabled && configEnabled,
      updatedAt: parsed.updatedAt ?? row.updatedAt?.toISOString() ?? null,
      updatedByAdminId: parsed.updatedByAdminId ?? row.updatedByAdminId,
      reason:
        !dbConfigEnabled && localManualOverride
          ? 'Local manual publishing enabled for SUPER_ADMIN (Auto-Pilot disabled)'
          : typeof parsed.reason === 'string'
            ? parsed.reason
            : null,
    };
  } catch {
    return {
      feature,
      configKey,
      envEnabled,
      configEnabled: false,
      effectiveEnabled: false,
      updatedAt: null,
      updatedByAdminId: null,
      reason: `Live publishing gate (${feature}) could not be verified (fail-closed)`,
    };
  }
}

export async function readAllFeaturePublishingGates(
  prisma: PrismaService,
  configService?: ConfigService,
): Promise<Record<PublishingControlFeature, FeaturePublishingGateStatus>> {
  const features = Object.keys(PUBLISHING_CONTROL_KEYS) as PublishingControlFeature[];
  const entries = await Promise.all(
    features.map(async (f) => [f, await readFeaturePublishingGate(prisma, f, configService)] as const),
  );
  return Object.fromEntries(entries) as Record<
    PublishingControlFeature,
    FeaturePublishingGateStatus
  >;
}

export async function assertFeaturePublishingEnabled(
  prisma: PrismaService,
  feature: PublishingControlFeature,
  configService?: ConfigService,
): Promise<FeaturePublishingGateStatus> {
  const status = await readFeaturePublishingGate(prisma, feature, configService);
  if (!status.effectiveEnabled) {
    const labelMap: Record<PublishingControlFeature, string> = {
      reviewReplies: 'review reply publishing',
      posts: 'Google post publishing',
      media: 'Google media publishing',
      scheduledPosts: 'scheduled Google post publishing',
      postAutoPilot: 'Auto-Pilot Google post publishing',
    };
    throw new ServiceUnavailableException(
      `Live ${labelMap[feature]} is disabled (${!status.envEnabled ? 'LIVE_GBP_PUBLISH_ENABLED=false' : 'Super Admin gate disabled'})`,
    );
  }
  return status;
}

export async function setFeaturePublishingGate(
  prisma: PrismaService,
  auditService: AuditService | undefined,
  actorAdminId: string,
  actorRole: PlatformRole,
  feature: PublishingControlFeature,
  enabled: boolean,
  reason?: string,
  meta?: { ipAddress?: string; userAgent?: string },
  configService?: ConfigService,
): Promise<FeaturePublishingGateStatus> {
  if (actorRole !== PlatformRole.SUPER_ADMIN) {
    throw new ForbiddenException(
      'Only SUPER_ADMIN can control live Google Business Profile publishing gates',
    );
  }

  const configKey = PUBLISHING_CONTROL_KEYS[feature];
  const nowIso = new Date().toISOString();
  const payload = JSON.stringify({
    enabled,
    reason: reason?.trim() || null,
    updatedByAdminId: actorAdminId,
    updatedAt: nowIso,
  });

  await prisma.$transaction(async (tx) => {
    await tx.platformConfig.upsert({
      where: { key: configKey },
      create: {
        key: configKey,
        value: payload,
        description: CONTROL_DESCRIPTIONS[feature],
        isPublic: false,
        updatedByAdmin: { connect: { id: actorAdminId } },
      },
      update: {
        value: payload,
        updatedByAdmin: { connect: { id: actorAdminId } },
      },
    });

    if (auditService) {
      await auditService.record(
        {
          actorType: AuditActorType.PLATFORM_ADMIN,
          platformAdminId: actorAdminId,
          action: enabled
            ? `LIVE_GBP_${feature.toUpperCase()}_ENABLED`
            : `LIVE_GBP_${feature.toUpperCase()}_DISABLED`,
          resourceType: 'PlatformConfig',
          resourceId: configKey,
          ipAddress: meta?.ipAddress,
          userAgent: meta?.userAgent,
          metadata: { feature, enabled, reason: reason?.trim() || null },
        },
        tx,
      );
    }
  });

  return readFeaturePublishingGate(prisma, feature, configService);
}
