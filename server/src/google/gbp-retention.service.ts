import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  AuditActorType,
  OffboardingStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const GBP_CONTENT_RETENTION_DAYS = 30;
export const CLIENT_DISASSOCIATION_SLA_BUSINESS_DAYS = 7;

export function computeRetentionExpiry(cachedAt = new Date()): Date {
  return new Date(
    cachedAt.getTime() + GBP_CONTENT_RETENTION_DAYS * 86400 * 1000,
  );
}

export function addBusinessDays(start: Date, businessDays: number): Date {
  const result = new Date(start.getTime());
  let remaining = businessDays;
  while (remaining > 0) {
    result.setUTCDate(result.getUTCDate() + 1);
    const day = result.getUTCDay();
    if (day !== 0 && day !== 6) {
      remaining--;
    }
  }
  return result;
}

@Injectable()
export class GbpRetentionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getRetentionAuditSummary(organizationId: string) {
    const now = new Date();

    const [
      totalLocations,
      expiredLocations,
      unstampedLocations,
      totalReviews,
      expiredReviews,
      totalMedia,
      expiredMedia,
      totalPosts,
      expiredPosts,
      totalPerformanceRows,
      expiredPerformanceRows,
      activeOffboardings,
      recentAudits,
    ] = await Promise.all([
      this.prisma.location.count({ where: { organizationId } }),
      this.prisma.location.count({
        where: { organizationId, retentionExpiresAt: { lt: now } },
      }),
      this.prisma.location.count({
        where: {
          organizationId,
          retentionExpiresAt: null,
          lastProfileSyncAt: { not: null },
        },
      }),
      this.prisma.review.count({ where: { organizationId } }),
      this.prisma.review.count({
        where: { organizationId, retentionExpiresAt: { lt: now } },
      }),
      this.prisma.businessMedia.count({ where: { organizationId } }),
      this.prisma.businessMedia.count({
        where: { organizationId, retentionExpiresAt: { lt: now } },
      }),
      this.prisma.businessPost.count({ where: { organizationId } }),
      this.prisma.businessPost.count({
        where: { organizationId, retentionExpiresAt: { lt: now } },
      }),
      this.prisma.locationPerformance.count({ where: { organizationId } }),
      this.prisma.locationPerformance.count({
        where: { organizationId, retentionExpiresAt: { lt: now } },
      }),
      this.prisma.agencyClient.findMany({
        where: {
          organizationId,
          offboardingStatus: {
            in: [OffboardingStatus.REQUESTED, OffboardingStatus.IN_PROGRESS],
          },
        },
        select: {
          id: true,
          name: true,
          offboardingStatus: true,
          offboardingRequestedAt: true,
          offboardingDueAt: true,
        },
      }),
      this.prisma.googleRetentionAudit.findMany({
        where: { organizationId },
        orderBy: { executedAt: 'desc' },
        take: 10,
      }),
    ]);

    return {
      policyDays: GBP_CONTENT_RETENTION_DAYS,
      disassociationSlaBusinessDays: CLIENT_DISASSOCIATION_SLA_BUSINESS_DAYS,
      evaluatedAt: now,
      counts: {
        locations: {
          total: totalLocations,
          expired: expiredLocations,
          unstampedLegacy: unstampedLocations,
        },
        reviews: { total: totalReviews, expired: expiredReviews },
        media: { total: totalMedia, expired: expiredMedia },
        posts: { total: totalPosts, expired: expiredPosts },
        performanceRows: {
          total: totalPerformanceRows,
          expired: expiredPerformanceRows,
        },
      },
      hasExpiredContent:
        expiredLocations +
          expiredReviews +
          expiredMedia +
          expiredPosts +
          expiredPerformanceRows >
        0,
      activeOffboardings,
      recentAudits,
    };
  }

  async purgeExpiredContent(
    organizationId: string,
    actorUserId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const [
        deletedReviews,
        deletedMedia,
        deletedPosts,
        deletedMetrics,
        scrubbedLocations,
      ] = await Promise.all([
        tx.review.deleteMany({
          where: { organizationId, retentionExpiresAt: { lt: now } },
        }),
        tx.businessMedia.deleteMany({
          where: { organizationId, retentionExpiresAt: { lt: now } },
        }),
        tx.businessPost.deleteMany({
          where: { organizationId, retentionExpiresAt: { lt: now } },
        }),
        tx.locationPerformance.deleteMany({
          where: { organizationId, retentionExpiresAt: { lt: now } },
        }),
        tx.location.updateMany({
          where: { organizationId, retentionExpiresAt: { lt: now } },
          data: {
            description: null,
            additionalCategories: Prisma.JsonNull,
            storefrontAddress: Prisma.JsonNull,
            regularHours: Prisma.JsonNull,
            specialHours: Prisma.JsonNull,
            attributes: Prisma.JsonNull,
            openInfo: Prisma.JsonNull,
            metadata: Prisma.JsonNull,
            serviceArea: Prisma.JsonNull,
            contentCachedAt: null,
            retentionExpiresAt: null,
          },
        }),
      ]);

      return tx.googleRetentionAudit.create({
        data: {
          organizationId,
          triggeredByUserId: actorUserId,
          actionType: 'THIRTY_DAY_EXPIRY_PURGE',
          expiredReviewsPurged: deletedReviews.count,
          expiredMediaPurged: deletedMedia.count,
          expiredPostsPurged: deletedPosts.count,
          expiredMetricsPurged: deletedMetrics.count,
          locationsScrubbed: scrubbedLocations.count,
          notes: `Purged Google Business Profile cached content past ${GBP_CONTENT_RETENTION_DAYS}-day retention policy.`,
        },
      });
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId,
      action: 'GBP_RETENTION_PURGE_EXECUTED',
      resourceType: 'GoogleRetentionAudit',
      resourceId: result.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        expiredReviewsPurged: result.expiredReviewsPurged,
        expiredMediaPurged: result.expiredMediaPurged,
        expiredPostsPurged: result.expiredPostsPurged,
        expiredMetricsPurged: result.expiredMetricsPurged,
        locationsScrubbed: result.locationsScrubbed,
      },
    });

    return result;
  }

  async purgeClientCachedContent(
    organizationId: string,
    agencyClientId: string,
    actorUserId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const locations = await this.prisma.location.findMany({
      where: { organizationId, agencyClientId },
      select: { id: true },
    });
    const locationIds = locations.map((l) => l.id);

    const auditRow = await this.prisma.$transaction(async (tx) => {
      if (locationIds.length === 0) {
        return tx.googleRetentionAudit.create({
          data: {
            organizationId,
            triggeredByUserId: actorUserId,
            actionType: 'CLIENT_OFFBOARDING_PURGE',
            notes: `Client ${agencyClientId} disconnected with 0 cached locations.`,
          },
        });
      }

      const [
        deletedReviews,
        deletedMedia,
        deletedPosts,
        deletedMetrics,
        scrubbedLocations,
      ] = await Promise.all([
        tx.review.deleteMany({
          where: { organizationId, locationId: { in: locationIds } },
        }),
        tx.businessMedia.deleteMany({
          where: { organizationId, locationId: { in: locationIds } },
        }),
        tx.businessPost.deleteMany({
          where: { organizationId, locationId: { in: locationIds } },
        }),
        tx.locationPerformance.deleteMany({
          where: { organizationId, locationId: { in: locationIds } },
        }),
        tx.location.updateMany({
          where: { organizationId, id: { in: locationIds } },
          data: {
            isActive: false,
            description: null,
            additionalCategories: Prisma.JsonNull,
            storefrontAddress: Prisma.JsonNull,
            regularHours: Prisma.JsonNull,
            specialHours: Prisma.JsonNull,
            attributes: Prisma.JsonNull,
            openInfo: Prisma.JsonNull,
            metadata: Prisma.JsonNull,
            serviceArea: Prisma.JsonNull,
            contentCachedAt: null,
            retentionExpiresAt: null,
          },
        }),
      ]);

      return tx.googleRetentionAudit.create({
        data: {
          organizationId,
          triggeredByUserId: actorUserId,
          actionType: 'CLIENT_OFFBOARDING_PURGE',
          expiredReviewsPurged: deletedReviews.count,
          expiredMediaPurged: deletedMedia.count,
          expiredPostsPurged: deletedPosts.count,
          expiredMetricsPurged: deletedMetrics.count,
          locationsScrubbed: scrubbedLocations.count,
          notes: `Purged Google Business Profile cached content during offboarding of client ${agencyClientId}.`,
        },
      });
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId,
      action: 'GOOGLE_OFFBOARDING_PURGED',
      resourceType: 'AgencyClient',
      resourceId: agencyClientId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        retentionAuditId: auditRow.id,
        locationsScrubbed: auditRow.locationsScrubbed,
      },
    });

    return auditRow;
  }
}
