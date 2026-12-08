import { Injectable } from '@nestjs/common';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import {
  AgencyClientStatus,
  GoogleConnectionStatus,
  SubscriptionStatus,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface UsageWindow {
  periodStart: Date;
  periodEnd: Date;
  subscriptionId: string | null;
}

export interface QuotaCheckContext {
  agencyClientId?: string | null;
}

const CAPACITY_METRICS = new Set<UsageMetricType>([
  UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
  UsageMetricType.MANAGED_LOCATIONS,
  UsageMetricType.LOCATIONS_PER_CLIENT,
  UsageMetricType.AGENCY_CLIENTS,
]);

@Injectable()
export class UsageService {
  constructor(private readonly prisma: PrismaService) {}

  async getCurrentPeriodWindow(organizationId: string): Promise<UsageWindow> {
    const subscription = await this.prisma.subscription.findFirst({
      where: {
        organizationId,
        status: {
          in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING],
        },
      },
      select: {
        id: true,
        currentPeriodStart: true,
        currentPeriodEnd: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (subscription) {
      return {
        periodStart: subscription.currentPeriodStart,
        periodEnd: subscription.currentPeriodEnd,
        subscriptionId: subscription.id,
      };
    }

    const now = new Date();
    const periodStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
    );
    const periodEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0),
    );

    return {
      periodStart,
      periodEnd,
      subscriptionId: null,
    };
  }

  private async resolveEffectivePlan(
    organizationId: string,
    subscriptionId: string | null,
  ) {
    if (subscriptionId) {
      const subscription = await this.prisma.subscription.findUnique({
        where: { id: subscriptionId },
        include: {
          plan: {
            include: { limits: true },
          },
        },
      });
      if (subscription?.plan) {
        return subscription.plan;
      }
    }

    if (typeof this.prisma.plan?.findFirst === 'function') {
      return this.prisma.plan.findFirst({
        where: { isDefault: true, isActive: true },
        include: { limits: true },
        orderBy: { createdAt: 'desc' },
      });
    }

    return null;
  }

  private async getCurrentCapacityUsage(
    organizationId: string,
    metricType: UsageMetricType,
    context?: QuotaCheckContext,
  ): Promise<number> {
    switch (metricType) {
      case UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS: {
        if (typeof this.prisma.googleConnection?.count === 'function') {
          return this.prisma.googleConnection.count({
            where: {
              organizationId,
              status: {
                in: [
                  GoogleConnectionStatus.ACTIVE,
                  GoogleConnectionStatus.REAUTH_REQUIRED,
                ],
              },
            },
          });
        }
        return 0;
      }
      case UsageMetricType.MANAGED_LOCATIONS: {
        if (typeof this.prisma.location?.count === 'function') {
          return this.prisma.location.count({
            where: { organizationId, isActive: true },
          });
        }
        return 0;
      }
      case UsageMetricType.AGENCY_CLIENTS: {
        if (typeof this.prisma.agencyClient?.count === 'function') {
          return this.prisma.agencyClient.count({
            where: {
              organizationId,
              status: { not: AgencyClientStatus.DISCONNECTED },
            },
          });
        }
        return 0;
      }
      case UsageMetricType.LOCATIONS_PER_CLIENT: {
        if (
          context?.agencyClientId &&
          typeof this.prisma.location?.count === 'function'
        ) {
          return this.prisma.location.count({
            where: {
              organizationId,
              agencyClientId: context.agencyClientId,
              isActive: true,
            },
          });
        }
        if (typeof this.prisma.location?.groupBy === 'function') {
          const grouped = await this.prisma.location.groupBy({
            by: ['agencyClientId'],
            where: {
              organizationId,
              agencyClientId: { not: null },
              isActive: true,
            },
            _count: { id: true },
          });
          return grouped.reduce(
            (max, row) => Math.max(max, row._count?.id ?? 0),
            0,
          );
        }
        return 0;
      }
      default:
        return 0;
    }
  }

  async getOrganizationUsageSummary(organizationId: string) {
    const window = await this.getCurrentPeriodWindow(organizationId);

    const [
      records,
      effectivePlan,
      activeConnectionsCount,
      activeLocationsCount,
      activeClientsCount,
      maxLocationsPerClient,
    ] = await Promise.all([
      this.prisma.usageRecord.findMany({
        where: {
          organizationId,
          periodStart: window.periodStart,
          periodEnd: window.periodEnd,
        },
        orderBy: { metricType: 'asc' },
      }),
      this.resolveEffectivePlan(organizationId, window.subscriptionId),
      this.getCurrentCapacityUsage(
        organizationId,
        UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
      ),
      this.getCurrentCapacityUsage(
        organizationId,
        UsageMetricType.MANAGED_LOCATIONS,
      ),
      this.getCurrentCapacityUsage(
        organizationId,
        UsageMetricType.AGENCY_CLIENTS,
      ),
      this.getCurrentCapacityUsage(
        organizationId,
        UsageMetricType.LOCATIONS_PER_CLIENT,
      ),
    ]);

    const limitMap = new Map(
      (effectivePlan?.limits ?? []).map((l) => [l.metricType, l]),
    );
    const usageMap = new Map(records.map((r) => [r.metricType, r.quantity]));

    usageMap.set(
      UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
      activeConnectionsCount,
    );
    usageMap.set(UsageMetricType.MANAGED_LOCATIONS, activeLocationsCount);
    usageMap.set(UsageMetricType.AGENCY_CLIENTS, activeClientsCount);
    usageMap.set(
      UsageMetricType.LOCATIONS_PER_CLIENT,
      maxLocationsPerClient,
    );

    const metrics = Object.values(UsageMetricType).map((metricType) => {
      const limit = limitMap.get(metricType);
      return {
        metricType,
        quantity: usageMap.get(metricType) ?? 0,
        limitValue: limit ? limit.limitValue : null,
        isUnlimited: limit ? limit.isUnlimited : false,
      };
    });

    return {
      organizationId,
      subscriptionId: window.subscriptionId,
      periodStart: window.periodStart,
      periodEnd: window.periodEnd,
      metrics,
    };
  }

  async incrementUsage(
    organizationId: string,
    metricType: UsageMetricType,
    delta = 1,
  ) {
    const window = await this.getCurrentPeriodWindow(organizationId);

    return this.prisma.usageRecord.upsert({
      where: {
        organizationId_metricType_periodStart_periodEnd: {
          organizationId,
          metricType,
          periodStart: window.periodStart,
          periodEnd: window.periodEnd,
        },
      },
      create: {
        organizationId,
        subscriptionId: window.subscriptionId,
        metricType,
        periodStart: window.periodStart,
        periodEnd: window.periodEnd,
        quantity: delta,
      },
      update: {
        quantity: { increment: delta },
      },
    });
  }

  async checkQuota(
    organizationId: string,
    metricType: UsageMetricType,
    requestedDelta = 1,
    context?: QuotaCheckContext,
  ): Promise<void> {
    const window = await this.getCurrentPeriodWindow(organizationId);
    const effectivePlan = await this.resolveEffectivePlan(
      organizationId,
      window.subscriptionId,
    );

    const limit = effectivePlan?.limits?.find(
      (l) => l.metricType === metricType,
    );
    if (!limit || limit.isUnlimited || limit.limitValue === null) {
      return;
    }

    let currentQuantity = 0;
    if (CAPACITY_METRICS.has(metricType)) {
      currentQuantity = await this.getCurrentCapacityUsage(
        organizationId,
        metricType,
        context,
      );
    } else {
      const record = await this.prisma.usageRecord.findUnique({
        where: {
          organizationId_metricType_periodStart_periodEnd: {
            organizationId,
            metricType,
            periodStart: window.periodStart,
            periodEnd: window.periodEnd,
          },
        },
        select: { quantity: true },
      });
      currentQuantity = record?.quantity ?? 0;
    }

    if (currentQuantity + requestedDelta > limit.limitValue) {
      throw new QuotaExceededException(metricType, limit.limitValue);
    }
  }
}
