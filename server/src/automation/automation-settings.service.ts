import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { BRAND_TONES, type BrandTone } from '../ai/ai.types.js';
import { AuditService } from '../audit/audit.service.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  AuditActorType,
  PlatformRole,
  ReplyMode,
} from '../generated/prisma/enums.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import type {
  AutomationConsentDto,
  UpdateLocationAutomationDto,
  UpdateOrganizationAutomationDto,
} from './dto/automation.dto.js';
import {
  EmergencyStopService,
  type EmergencyStopState,
} from './emergency-stop.service.js';

export type AutomationActor =
  | {
      kind: 'PLATFORM_ADMIN';
      adminId: string;
      role: PlatformRole;
      ipAddress?: string;
      userAgent?: string;
    }
  | {
      kind: 'USER';
      userId: string;
      organizationId: string;
      orgContext: Pick<
        OrganizationContext,
        | 'organizationId'
        | 'organizationType'
        | 'membershipId'
        | 'role'
        | 'locationAccessMode'
      >;
      ipAddress?: string;
      userAgent?: string;
    };

export interface PolicySnapshot {
  replyMode: ReplyMode;
  autoPilotEnabled: boolean;
  minAutoPublishRating: number;
  maxAutoPublishRating: number;
  defaultTone: BrandTone;
  matchReviewerLanguage: boolean;
  customInstructions: string | null;
  autoPublishConsent: boolean;
  autoPublishConsentAt: string | null;
  autoPublishConsentByUserId: string | null;
  autoPublishConsentByAdminId: string | null;
  policyVersion: number;
  policyUpdatedAt: string | null;
}

export interface LocationPolicyView extends PolicySnapshot {
  locationId: string;
  locationName: string;
  organizationId: string;
  useOrganizationDefaults: boolean;
}

export interface EffectiveLocationPolicy {
  organizationId: string;
  locationId: string;
  locationName: string;
  useOrganizationDefaults: boolean;
  emergencyStop: EmergencyStopState;
  organizationPolicy: PolicySnapshot;
  locationPolicy: LocationPolicyView;
  effective: {
    replyMode: ReplyMode;
    autoPilotEnabled: boolean;
    minAutoPublishRating: number;
    maxAutoPublishRating: number;
    defaultTone: BrandTone;
    matchReviewerLanguage: boolean;
    customInstructions: string | null;
    autoPublishConsent: boolean;
    autoPublishEligible: boolean;
    eligibilityBlockReason: string | null;
  };
}

// Collision-free revision identity within PostgreSQL Int capacity. Negative values
// distinguish inherited policies from location overrides; include both revisions.
export function effectivePolicyRevision(policy: Pick<EffectiveLocationPolicy, 'useOrganizationDefaults' | 'organizationPolicy' | 'locationPolicy'>): number {
  const local = policy.locationPolicy.policyVersion;
  if (!policy.useOrganizationDefaults) return local;
  const parent = policy.organizationPolicy.policyVersion;
  const sum = parent + local;
  const paired = sum * (sum + 1) / 2 + local + 1;
  if (!Number.isSafeInteger(paired) || paired > 2147483647 || parent < 1 || local < 1) {
    throw new ConflictException('Automation policy revision exceeds supported range; publishing blocked');
  }
  return -paired;
}

const VALID_TONES = new Set<string>(BRAND_TONES);

@Injectable()
export class AutomationSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly permissionsService: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly emergencyStopService: EmergencyStopService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  async getOrganizationSettings(
    actor: AutomationActor,
    organizationId: string,
  ): Promise<{
    organizationId: string;
    organizationName: string;
    policy: PolicySnapshot;
    emergencyStop: EmergencyStopState;
  }> {
    await this.assertOrganizationAccess(actor, organizationId);
    const [org, emergencyStop] = await Promise.all([
      this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: {
          id: true,
          name: true,
          automationReplyMode: true,
          automationAutoPilotEnabled: true,
          automationMinRating: true,
          automationMaxRating: true,
          automationDefaultTone: true,
          automationMatchLanguage: true,
          automationInstructions: true,
          automationAutoPublishConsent: true,
          automationConsentGrantedAt: true,
          automationConsentByUserId: true,
          automationConsentByAdminId: true,
          automationPolicyVersion: true,
          automationPolicyUpdatedAt: true,
        },
      }),
      this.emergencyStopService.getStatus(),
    ]);

    if (!org) {
      throw new NotFoundException('Business not found');
    }

    return {
      organizationId: org.id,
      organizationName: org.name,
      policy: this.mapOrganizationPolicy(org),
      emergencyStop,
    };
  }

  async updateOrganizationSettings(
    actor: AutomationActor,
    organizationId: string,
    dto: UpdateOrganizationAutomationDto,
  ) {
    await this.assertOrganizationAccess(actor, organizationId);

    const existing = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        id: true,
        name: true,
        automationReplyMode: true,
        automationAutoPilotEnabled: true,
        automationMinRating: true,
        automationMaxRating: true,
        automationDefaultTone: true,
        automationMatchLanguage: true,
        automationInstructions: true,
        automationAutoPublishConsent: true,
        automationConsentGrantedAt: true,
        automationConsentByUserId: true,
        automationConsentByAdminId: true,
        automationPolicyVersion: true,
        automationPolicyUpdatedAt: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Business not found');
    }

    if (
      dto.expectedPolicyVersion !== undefined &&
      dto.expectedPolicyVersion !== existing.automationPolicyVersion
    ) {
      throw new ConflictException(
        'Automation settings were modified concurrently. Refresh and try again.',
      );
    }

    const previousSnapshot = this.mapOrganizationPolicy(existing);
    const nextReplyMode = dto.replyMode ?? existing.automationReplyMode;
    const nextMinRating =
      dto.minAutoPublishRating ?? existing.automationMinRating;
    const nextMaxRating =
      dto.maxAutoPublishRating ?? existing.automationMaxRating;
    const nextTone = this.normalizeTone(
      dto.defaultTone ?? existing.automationDefaultTone,
    );
    const nextMatchLang =
      dto.matchReviewerLanguage ?? existing.automationMatchLanguage;
    const nextInstructions =
      dto.customInstructions !== undefined
        ? dto.customInstructions?.trim() || null
        : existing.automationInstructions;

    let nextAutoPilot =
      dto.autoPilotEnabled ??
      (nextReplyMode === ReplyMode.AUTO_PILOT
        ? existing.automationAutoPilotEnabled
        : false);

    if (nextReplyMode !== ReplyMode.AUTO_PILOT) {
      if (dto.autoPilotEnabled === true) {
        throw new BadRequestException(
          'Auto-Pilot can only be enabled when automation mode is AUTO_PILOT',
        );
      }
      nextAutoPilot = false;
    }

    this.validateRatingRange(nextMinRating, nextMaxRating);

    const shouldInvalidateConsent =
      existing.automationAutoPublishConsent &&
      (nextReplyMode !== ReplyMode.AUTO_PILOT ||
        !nextAutoPilot ||
        nextMinRating !== existing.automationMinRating ||
        nextMaxRating !== existing.automationMaxRating ||
        nextTone !== existing.automationDefaultTone ||
        nextMatchLang !== existing.automationMatchLanguage ||
        nextInstructions !== existing.automationInstructions);

    const nextConsent = shouldInvalidateConsent
      ? false
      : existing.automationAutoPublishConsent;
    const nextConsentAt = shouldInvalidateConsent
      ? null
      : existing.automationConsentGrantedAt;
    const nextConsentByUserId = shouldInvalidateConsent
      ? null
      : existing.automationConsentByUserId;
    const nextConsentByAdminId = shouldInvalidateConsent
      ? null
      : existing.automationConsentByAdminId;

    const now = new Date();
    const nextVersion = existing.automationPolicyVersion + 1;

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.organization.updateMany({
        where: {
          id: organizationId,
          automationPolicyVersion: existing.automationPolicyVersion,
        },
        data: {
          automationReplyMode: nextReplyMode,
          automationAutoPilotEnabled: nextAutoPilot,
          automationMinRating: nextMinRating,
          automationMaxRating: nextMaxRating,
          automationDefaultTone: nextTone,
          automationMatchLanguage: nextMatchLang,
          automationInstructions: nextInstructions,
          automationAutoPublishConsent: nextConsent,
          automationConsentGrantedAt: nextConsentAt,
          automationConsentByUserId: nextConsentByUserId,
          automationConsentByAdminId: nextConsentByAdminId,
          automationPolicyVersion: nextVersion,
          automationPolicyUpdatedAt: now,
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Automation settings were modified concurrently. Refresh and try again.',
        );
      }

      const nextSnapshot: PolicySnapshot = {
        replyMode: nextReplyMode,
        autoPilotEnabled: nextAutoPilot,
        minAutoPublishRating: nextMinRating,
        maxAutoPublishRating: nextMaxRating,
        defaultTone: nextTone,
        matchReviewerLanguage: nextMatchLang,
        customInstructions: nextInstructions,
        autoPublishConsent: nextConsent,
        autoPublishConsentAt: nextConsentAt?.toISOString() ?? null,
        autoPublishConsentByUserId: nextConsentByUserId,
        autoPublishConsentByAdminId: nextConsentByAdminId,
        policyVersion: nextVersion,
        policyUpdatedAt: now.toISOString(),
      };

      await tx.automationPolicyHistory.create({
        data: {
          organizationId,
          scopeType: 'ORGANIZATION',
          action: shouldInvalidateConsent
            ? 'POLICY_UPDATED_CONSENT_INVALIDATED'
            : 'POLICY_UPDATED',
          actorType: this.toAuditActorType(actor),
          actorUserId: actor.kind === 'USER' ? actor.userId : null,
          actorAdminId: actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          policyVersion: nextVersion,
          previousState: previousSnapshot as object,
          nextState: nextSnapshot as object,
          reason: dto.reason?.trim() || null,
        },
      });

      await this.auditService.record(
        {
          actorType: this.toAuditActorType(actor),
          userId: actor.kind === 'USER' ? actor.userId : undefined,
          platformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
          organizationId,
          action: 'ORGANIZATION_AUTOMATION_POLICY_UPDATED',
          resourceType: 'Organization',
          resourceId: organizationId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            policyVersion: nextVersion,
            replyMode: nextReplyMode,
            autoPilotEnabled: nextAutoPilot,
            consentInvalidated: shouldInvalidateConsent,
          },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);
    return this.getOrganizationSettings(actor, organizationId);
  }

  async setOrganizationConsent(
    actor: AutomationActor,
    organizationId: string,
    grant: boolean,
    dto: AutomationConsentDto,
  ) {
    this.assertSuperAdmin(actor);
    if (grant && !dto.confirmed) {
      throw new BadRequestException(
        'Explicit confirmation is required to grant automatic publishing consent',
      );
    }

    const existing = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        id: true,
        automationReplyMode: true,
        automationAutoPilotEnabled: true,
        automationMinRating: true,
        automationMaxRating: true,
        automationDefaultTone: true,
        automationMatchLanguage: true,
        automationInstructions: true,
        automationAutoPublishConsent: true,
        automationConsentGrantedAt: true,
        automationConsentByUserId: true,
        automationConsentByAdminId: true,
        automationPolicyVersion: true,
        automationPolicyUpdatedAt: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Business not found');
    }

    if (grant && existing.automationReplyMode !== ReplyMode.AUTO_PILOT) {
      throw new BadRequestException(
        'Business automation mode must be AUTO_PILOT before granting automatic publishing consent',
      );
    }

    const prevSnapshot = this.mapOrganizationPolicy(existing);
    const now = new Date();
    const nextVersion = existing.automationPolicyVersion + 1;
    const adminId = actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null;

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.organization.updateMany({
        where: {
          id: organizationId,
          automationPolicyVersion: existing.automationPolicyVersion,
        },
        data: {
          automationAutoPublishConsent: grant,
          automationAutoPilotEnabled: grant
            ? existing.automationAutoPilotEnabled
            : false,
          automationConsentGrantedAt: grant ? now : null,
          automationConsentByUserId: null,
          automationConsentByAdminId: grant ? adminId : null,
          automationPolicyVersion: nextVersion,
          automationPolicyUpdatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Automation settings were modified concurrently. Refresh and try again.',
        );
      }

      const nextSnapshot: PolicySnapshot = {
        ...prevSnapshot,
        autoPilotEnabled: grant ? existing.automationAutoPilotEnabled : false,
        autoPublishConsent: grant,
        autoPublishConsentAt: grant ? now.toISOString() : null,
        autoPublishConsentByUserId: null,
        autoPublishConsentByAdminId: grant ? adminId : null,
        policyVersion: nextVersion,
        policyUpdatedAt: now.toISOString(),
      };

      await tx.automationPolicyHistory.create({
        data: {
          organizationId,
          scopeType: 'ORGANIZATION',
          action: grant ? 'CONSENT_GRANTED' : 'CONSENT_REVOKED',
          actorType: AuditActorType.PLATFORM_ADMIN,
          actorAdminId: adminId,
          policyVersion: nextVersion,
          previousState: prevSnapshot as object,
          nextState: nextSnapshot as object,
          reason: dto.reason?.trim() || null,
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.PLATFORM_ADMIN,
          platformAdminId: adminId ?? undefined,
          organizationId,
          action: grant
            ? 'ORGANIZATION_AUTOPUBLISH_CONSENT_GRANTED'
            : 'ORGANIZATION_AUTOPUBLISH_CONSENT_REVOKED',
          resourceType: 'Organization',
          resourceId: organizationId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: { policyVersion: nextVersion, reason: dto.reason ?? null },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);
    return this.getOrganizationSettings(actor, organizationId);
  }

  async getLocationSettings(
    actor: AutomationActor,
    organizationId: string,
    locationId: string,
  ): Promise<EffectiveLocationPolicy> {
    await this.assertLocationAccess(actor, organizationId, locationId, false);
    return this.resolveEffectiveLocationPolicy(organizationId, locationId);
  }

  async updateLocationSettings(
    actor: AutomationActor,
    organizationId: string,
    locationId: string,
    dto: UpdateLocationAutomationDto,
  ): Promise<EffectiveLocationPolicy> {
    await this.assertLocationAccess(actor, organizationId, locationId, true);

    const existing = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId },
      select: {
        id: true,
        name: true,
        organizationId: true,
        useOrganizationDefaults: true,
        replyMode: true,
        autoPilotEnabled: true,
        minAutoPublishRating: true,
        maxAutoPublishRating: true,
        defaultTone: true,
        matchReviewerLanguage: true,
        customInstructions: true,
        autoPublishConsent: true,
        autoPublishConsentAt: true,
        autoPublishConsentByUserId: true,
        autoPublishConsentByAdminId: true,
        automationPolicyVersion: true,
        automationPolicyUpdatedAt: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Location not found in this business');
    }

    if (
      dto.expectedPolicyVersion !== undefined &&
      dto.expectedPolicyVersion !== existing.automationPolicyVersion
    ) {
      throw new ConflictException(
        'Location automation settings were modified concurrently. Refresh and try again.',
      );
    }

    const prevSnapshot = this.mapLocationPolicy(existing);
    const nextUseOrgDefaults =
      dto.useOrganizationDefaults ?? existing.useOrganizationDefaults;
    const nextReplyMode = dto.replyMode ?? existing.replyMode;
    const nextMinRating =
      dto.minAutoPublishRating ?? existing.minAutoPublishRating;
    const nextMaxRating =
      dto.maxAutoPublishRating ?? existing.maxAutoPublishRating;
    const nextTone = this.normalizeTone(
      dto.defaultTone ?? existing.defaultTone,
    );
    const nextMatchLang =
      dto.matchReviewerLanguage ?? existing.matchReviewerLanguage;
    const nextInstructions =
      dto.customInstructions !== undefined
        ? dto.customInstructions?.trim() || null
        : existing.customInstructions;

    let nextAutoPilot =
      dto.autoPilotEnabled ??
      (nextReplyMode === ReplyMode.AUTO_PILOT
        ? existing.autoPilotEnabled
        : false);

    if (nextReplyMode !== ReplyMode.AUTO_PILOT) {
      if (dto.autoPilotEnabled === true) {
        throw new BadRequestException(
          'Auto-Pilot can only be enabled when automation mode is AUTO_PILOT',
        );
      }
      nextAutoPilot = false;
    }

    this.validateRatingRange(nextMinRating, nextMaxRating);

    const shouldInvalidateConsent =
      existing.autoPublishConsent &&
      (nextUseOrgDefaults !== existing.useOrganizationDefaults ||
        nextReplyMode !== ReplyMode.AUTO_PILOT ||
        !nextAutoPilot ||
        nextMinRating !== existing.minAutoPublishRating ||
        nextMaxRating !== existing.maxAutoPublishRating ||
        nextTone !== existing.defaultTone ||
        nextMatchLang !== existing.matchReviewerLanguage ||
        nextInstructions !== existing.customInstructions);

    const nextConsent = shouldInvalidateConsent
      ? false
      : existing.autoPublishConsent;
    const nextConsentAt = shouldInvalidateConsent
      ? null
      : existing.autoPublishConsentAt;
    const nextConsentByUserId = shouldInvalidateConsent
      ? null
      : existing.autoPublishConsentByUserId;
    const nextConsentByAdminId = shouldInvalidateConsent
      ? null
      : existing.autoPublishConsentByAdminId;

    const now = new Date();
    const nextVersion = existing.automationPolicyVersion + 1;

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.location.updateMany({
        where: {
          id: locationId,
          organizationId,
          automationPolicyVersion: existing.automationPolicyVersion,
        },
        data: {
          useOrganizationDefaults: nextUseOrgDefaults,
          replyMode: nextReplyMode,
          autoPilotEnabled: nextAutoPilot,
          minAutoPublishRating: nextMinRating,
          maxAutoPublishRating: nextMaxRating,
          defaultTone: nextTone,
          matchReviewerLanguage: nextMatchLang,
          customInstructions: nextInstructions,
          autoPublishConsent: nextConsent,
          autoPublishConsentAt: nextConsentAt,
          autoPublishConsentByUserId: nextConsentByUserId,
          autoPublishConsentByAdminId: nextConsentByAdminId,
          automationPolicyVersion: nextVersion,
          automationPolicyUpdatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Location automation settings were modified concurrently. Refresh and try again.',
        );
      }

      const nextSnapshot: LocationPolicyView = {
        ...prevSnapshot,
        useOrganizationDefaults: nextUseOrgDefaults,
        replyMode: nextReplyMode,
        autoPilotEnabled: nextAutoPilot,
        minAutoPublishRating: nextMinRating,
        maxAutoPublishRating: nextMaxRating,
        defaultTone: nextTone,
        matchReviewerLanguage: nextMatchLang,
        customInstructions: nextInstructions,
        autoPublishConsent: nextConsent,
        autoPublishConsentAt: nextConsentAt?.toISOString() ?? null,
        autoPublishConsentByUserId: nextConsentByUserId,
        autoPublishConsentByAdminId: nextConsentByAdminId,
        policyVersion: nextVersion,
        policyUpdatedAt: now.toISOString(),
      };

      await tx.automationPolicyHistory.create({
        data: {
          organizationId,
          locationId,
          scopeType: 'LOCATION',
          action: shouldInvalidateConsent
            ? 'POLICY_UPDATED_CONSENT_INVALIDATED'
            : 'POLICY_UPDATED',
          actorType: this.toAuditActorType(actor),
          actorUserId: actor.kind === 'USER' ? actor.userId : null,
          actorAdminId: actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null,
          policyVersion: nextVersion,
          previousState: prevSnapshot as object,
          nextState: nextSnapshot as object,
          reason: dto.reason?.trim() || null,
        },
      });

      await this.auditService.record(
        {
          actorType: this.toAuditActorType(actor),
          userId: actor.kind === 'USER' ? actor.userId : undefined,
          platformAdminId:
            actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
          organizationId,
          action: 'LOCATION_AUTOMATION_POLICY_UPDATED',
          resourceType: 'Location',
          resourceId: locationId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            policyVersion: nextVersion,
            useOrganizationDefaults: nextUseOrgDefaults,
            replyMode: nextReplyMode,
            autoPilotEnabled: nextAutoPilot,
            consentInvalidated: shouldInvalidateConsent,
          },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);
    return this.resolveEffectiveLocationPolicy(organizationId, locationId);
  }

  async setLocationConsent(
    actor: AutomationActor,
    organizationId: string,
    locationId: string,
    grant: boolean,
    dto: AutomationConsentDto,
  ): Promise<EffectiveLocationPolicy> {
    this.assertSuperAdmin(actor);
    if (grant && !dto.confirmed) {
      throw new BadRequestException(
        'Explicit confirmation is required to grant automatic publishing consent',
      );
    }

    const existing = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId },
      select: {
        id: true,
        name: true,
        organizationId: true,
        useOrganizationDefaults: true,
        replyMode: true,
        autoPilotEnabled: true,
        minAutoPublishRating: true,
        maxAutoPublishRating: true,
        defaultTone: true,
        matchReviewerLanguage: true,
        customInstructions: true,
        autoPublishConsent: true,
        autoPublishConsentAt: true,
        autoPublishConsentByUserId: true,
        autoPublishConsentByAdminId: true,
        automationPolicyVersion: true,
        automationPolicyUpdatedAt: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Location not found in this business');
    }

    if (grant) {
      if (existing.useOrganizationDefaults) {
        throw new BadRequestException(
          'Disable organization-default inheritance on this location before granting location-specific consent, or grant consent at the business level',
        );
      }
      if (existing.replyMode !== ReplyMode.AUTO_PILOT) {
        throw new BadRequestException(
          'Location automation mode must be AUTO_PILOT before granting automatic publishing consent',
        );
      }
    }

    const prevSnapshot = this.mapLocationPolicy(existing);
    const now = new Date();
    const nextVersion = existing.automationPolicyVersion + 1;
    const adminId = actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : null;

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.location.updateMany({
        where: {
          id: locationId,
          organizationId,
          automationPolicyVersion: existing.automationPolicyVersion,
        },
        data: {
          autoPublishConsent: grant,
          autoPublishConsentAt: grant ? now : null,
          autoPublishConsentByUserId: null,
          autoPublishConsentByAdminId: grant ? adminId : null,
          autoPilotEnabled: grant ? existing.autoPilotEnabled : false,
          automationPolicyVersion: nextVersion,
          automationPolicyUpdatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Location automation settings were modified concurrently. Refresh and try again.',
        );
      }

      const nextSnapshot: LocationPolicyView = {
        ...prevSnapshot,
        autoPilotEnabled: grant ? existing.autoPilotEnabled : false,
        autoPublishConsent: grant,
        autoPublishConsentAt: grant ? now.toISOString() : null,
        autoPublishConsentByUserId: null,
        autoPublishConsentByAdminId: grant ? adminId : null,
        policyVersion: nextVersion,
        policyUpdatedAt: now.toISOString(),
      };

      await tx.automationPolicyHistory.create({
        data: {
          organizationId,
          locationId,
          scopeType: 'LOCATION',
          action: grant ? 'CONSENT_GRANTED' : 'CONSENT_REVOKED',
          actorType: AuditActorType.PLATFORM_ADMIN,
          actorAdminId: adminId,
          policyVersion: nextVersion,
          previousState: prevSnapshot as object,
          nextState: nextSnapshot as object,
          reason: dto.reason?.trim() || null,
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.PLATFORM_ADMIN,
          platformAdminId: adminId ?? undefined,
          organizationId,
          action: grant
            ? 'LOCATION_AUTOPUBLISH_CONSENT_GRANTED'
            : 'LOCATION_AUTOPUBLISH_CONSENT_REVOKED',
          resourceType: 'Location',
          resourceId: locationId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: { policyVersion: nextVersion, reason: dto.reason ?? null },
        },
        tx,
      );
    });

    await invalidateAnalyticsCache(this.redisService);
    return this.resolveEffectiveLocationPolicy(organizationId, locationId);
  }

  async resolveEffectiveLocationPolicy(
    organizationId: string,
    locationId: string,
  ): Promise<EffectiveLocationPolicy> {
    const [location, org, emergencyStop] = await Promise.all([
      this.prisma.location.findFirst({
        where: { id: locationId, organizationId },
        select: {
          id: true,
          name: true,
          organizationId: true,
          useOrganizationDefaults: true,
          replyMode: true,
          autoPilotEnabled: true,
          minAutoPublishRating: true,
          maxAutoPublishRating: true,
          defaultTone: true,
          matchReviewerLanguage: true,
          customInstructions: true,
          autoPublishConsent: true,
          autoPublishConsentAt: true,
          autoPublishConsentByUserId: true,
          autoPublishConsentByAdminId: true,
          automationPolicyVersion: true,
          automationPolicyUpdatedAt: true,
        },
      }),
      this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: {
          id: true,
          automationReplyMode: true,
          automationAutoPilotEnabled: true,
          automationMinRating: true,
          automationMaxRating: true,
          automationDefaultTone: true,
          automationMatchLanguage: true,
          automationInstructions: true,
          automationAutoPublishConsent: true,
          automationConsentGrantedAt: true,
          automationConsentByUserId: true,
          automationConsentByAdminId: true,
          automationPolicyVersion: true,
          automationPolicyUpdatedAt: true,
        },
      }),
      this.emergencyStopService.getStatus(),
    ]);

    if (!location || !org) {
      throw new NotFoundException('Location or business not found');
    }

    const organizationPolicy = this.mapOrganizationPolicy(org);
    const locationPolicy = this.mapLocationPolicy(location);
    const source = location.useOrganizationDefaults
      ? organizationPolicy
      : locationPolicy;

    let blockReason: string | null = null;
    if (!emergencyStop.verified || emergencyStop.active) {
      blockReason =
        emergencyStop.reason || 'Global emergency stop is active';
    } else if (source.replyMode !== ReplyMode.AUTO_PILOT) {
      blockReason = `Reply mode is ${source.replyMode}`;
    } else if (!source.autoPilotEnabled) {
      blockReason = 'Auto-Pilot is disabled';
    } else if (!source.autoPublishConsent) {
      blockReason = 'Explicit Super Admin auto-publish consent has not been granted';
    } else if (
      source.minAutoPublishRating < 4 ||
      source.maxAutoPublishRating > 5 ||
      source.minAutoPublishRating > source.maxAutoPublishRating
    ) {
      blockReason = 'Auto-publish rating eligibility is invalid';
    }

    return {
      organizationId,
      locationId: location.id,
      locationName: location.name,
      useOrganizationDefaults: location.useOrganizationDefaults,
      emergencyStop,
      organizationPolicy,
      locationPolicy,
      effective: {
        replyMode: source.replyMode,
        autoPilotEnabled: source.autoPilotEnabled,
        minAutoPublishRating: source.minAutoPublishRating,
        maxAutoPublishRating: source.maxAutoPublishRating,
        defaultTone: source.defaultTone,
        matchReviewerLanguage: source.matchReviewerLanguage,
        customInstructions: source.customInstructions,
        autoPublishConsent: source.autoPublishConsent,
        autoPublishEligible: blockReason === null,
        eligibilityBlockReason: blockReason,
      },
    };
  }

  async getPolicyHistory(
    actor: AutomationActor,
    organizationId: string,
    locationId?: string,
    limit = 30,
  ) {
    if (locationId) {
      await this.assertLocationAccess(actor, organizationId, locationId, false);
    } else {
      await this.assertOrganizationAccess(actor, organizationId);
    }

    const take = Math.min(Math.max(limit, 1), 100);
    return this.prisma.automationPolicyHistory.findMany({
      where: {
        organizationId,
        ...(locationId ? { locationId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
      include: {
        actorUser: { select: { id: true, name: true, email: true } },
        actorAdmin: { select: { id: true, name: true, email: true, role: true } },
        location: { select: { id: true, name: true } },
      },
    });
  }

  private assertSuperAdmin(actor: AutomationActor): void {
    if (
      actor.kind !== 'PLATFORM_ADMIN' ||
      actor.role !== PlatformRole.SUPER_ADMIN
    ) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can grant or revoke automatic publishing consent',
      );
    }
  }

  private async assertOrganizationAccess(
    actor: AutomationActor,
    organizationId: string,
  ): Promise<void> {
    if (actor.kind === 'USER') {
      if (actor.organizationId !== organizationId) {
        throw new ForbiddenException(
          'Cross-organization automation access is denied',
        );
      }
      return;
    }

    const scope = await this.permissionsService.resolvePlatformAccessScope(
      actor.adminId,
      actor.role,
    );
    if (
      !scope.unrestrictedBusinesses &&
      !(scope.assignedBusinessIds ?? []).includes(organizationId)
    ) {
      throw new ForbiddenException(
        'You do not have access to this business',
      );
    }
  }

  private async assertLocationAccess(
    actor: AutomationActor,
    organizationId: string,
    locationId: string,
    requireManage: boolean,
  ): Promise<void> {
    await this.assertOrganizationAccess(actor, organizationId);

    const loc = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId },
      select: { id: true },
    });
    if (!loc) {
      throw new NotFoundException('Location not found in this business');
    }

    if (actor.kind === 'USER') {
      await this.accessPolicy.assertLocationPermission(
        actor.orgContext,
        actor.userId,
        locationId,
        requireManage ? 'canManageSettings' : 'canView',
      );
    }
  }

  private validateRatingRange(minRating: number, maxRating: number): void {
    if (minRating < 4 || maxRating > 5 || minRating > maxRating) {
      throw new BadRequestException(
        'Automatic publishing eligibility must be within 4 to 5 stars (min <= max)',
      );
    }
  }

  private normalizeTone(tone: string): BrandTone {
    const upper = tone.trim().toUpperCase();
    if (!VALID_TONES.has(upper)) {
      throw new BadRequestException(
        `Unsupported AI response tone "${tone}". Supported tones: ${BRAND_TONES.join(', ')}`,
      );
    }
    return upper as BrandTone;
  }

  private toAuditActorType(actor: AutomationActor): AuditActorType {
    return actor.kind === 'PLATFORM_ADMIN'
      ? AuditActorType.PLATFORM_ADMIN
      : AuditActorType.USER;
  }

  private mapOrganizationPolicy(org: {
    automationReplyMode: ReplyMode;
    automationAutoPilotEnabled: boolean;
    automationMinRating: number;
    automationMaxRating: number;
    automationDefaultTone: string;
    automationMatchLanguage: boolean;
    automationInstructions: string | null;
    automationAutoPublishConsent: boolean;
    automationConsentGrantedAt: Date | null;
    automationConsentByUserId: string | null;
    automationConsentByAdminId: string | null;
    automationPolicyVersion: number;
    automationPolicyUpdatedAt: Date | null;
  }): PolicySnapshot {
    return {
      replyMode: org.automationReplyMode,
      autoPilotEnabled: org.automationAutoPilotEnabled,
      minAutoPublishRating: org.automationMinRating,
      maxAutoPublishRating: org.automationMaxRating,
      defaultTone: (VALID_TONES.has(org.automationDefaultTone)
        ? org.automationDefaultTone
        : 'PROFESSIONAL') as BrandTone,
      matchReviewerLanguage: org.automationMatchLanguage,
      customInstructions: org.automationInstructions,
      autoPublishConsent: org.automationAutoPublishConsent,
      autoPublishConsentAt:
        org.automationConsentGrantedAt?.toISOString() ?? null,
      autoPublishConsentByUserId: org.automationConsentByUserId,
      autoPublishConsentByAdminId: org.automationConsentByAdminId,
      policyVersion: org.automationPolicyVersion,
      policyUpdatedAt: org.automationPolicyUpdatedAt?.toISOString() ?? null,
    };
  }

  private mapLocationPolicy(loc: {
    id: string;
    name: string;
    organizationId: string;
    useOrganizationDefaults: boolean;
    replyMode: ReplyMode;
    autoPilotEnabled: boolean;
    minAutoPublishRating: number;
    maxAutoPublishRating: number;
    defaultTone: string;
    matchReviewerLanguage: boolean;
    customInstructions: string | null;
    autoPublishConsent: boolean;
    autoPublishConsentAt: Date | null;
    autoPublishConsentByUserId: string | null;
    autoPublishConsentByAdminId: string | null;
    automationPolicyVersion: number;
    automationPolicyUpdatedAt: Date | null;
  }): LocationPolicyView {
    return {
      locationId: loc.id,
      locationName: loc.name,
      organizationId: loc.organizationId,
      useOrganizationDefaults: loc.useOrganizationDefaults,
      replyMode: loc.replyMode,
      autoPilotEnabled: loc.autoPilotEnabled,
      minAutoPublishRating: loc.minAutoPublishRating,
      maxAutoPublishRating: loc.maxAutoPublishRating,
      defaultTone: (VALID_TONES.has(loc.defaultTone)
        ? loc.defaultTone
        : 'PROFESSIONAL') as BrandTone,
      matchReviewerLanguage: loc.matchReviewerLanguage,
      customInstructions: loc.customInstructions,
      autoPublishConsent: loc.autoPublishConsent,
      autoPublishConsentAt: loc.autoPublishConsentAt?.toISOString() ?? null,
      autoPublishConsentByUserId: loc.autoPublishConsentByUserId,
      autoPublishConsentByAdminId: loc.autoPublishConsentByAdminId,
      policyVersion: loc.automationPolicyVersion,
      policyUpdatedAt: loc.automationPolicyUpdatedAt?.toISOString() ?? null,
    };
  }
}
