import { Injectable } from '@nestjs/common';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import {
  SubscriptionStatus,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface UsageWindow {
  periodStart: Date;
  periodEnd: Date;
  subscriptionId: string | null;
}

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

  async getOrganizationUsageSummary(organizationId: string) {
    const window = await this.getCurrentPeriodWindow(organizationId);

    const [records, subscription] = await Promise.all([
      this.prisma.usageRecord.findMany({
        where: {
          organizationId,
          periodStart: window.periodStart,
          periodEnd: window.periodEnd,
        },
        orderBy: { metricType: 'asc' },
      }),
      window.subscriptionId
        ? this.prisma.subscription.findUnique({
            where: { id: window.subscriptionId },
            include: {
              plan: {
                include: { limits: true },
              },
            },
          })
        : Promise.resolve(null),
    ]);

    const limitMap = new Map(
      (subscription?.plan.limits ?? []).map((l) => [l.metricType, l]),
    );
    const usageMap = new Map(records.map((r) => [r.metricType, r.quantity]));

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
  ): Promise<void> {
    const window = await this.getCurrentPeriodWindow(organizationId);
    if (!window.subscriptionId) {
      return;
    }

    const subscription = await this.prisma.subscription.findUnique({
      where: { id: window.subscriptionId },
      include: {
        plan: {
          include: {
            limits: {
              where: { metricType },
            },
          },
        },
      },
    });

    const limit = subscription?.plan.limits[0];
    if (!limit || limit.isUnlimited || limit.limitValue === null) {
      return;
    }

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

    const currentQuantity = record?.quantity ?? 0;
    if (currentQuantity + requestedDelta > limit.limitValue) {
      throw new QuotaExceededException(metricType, limit.limitValue);
    }
  }
}
