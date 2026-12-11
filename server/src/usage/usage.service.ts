import { ConflictException, Injectable } from '@nestjs/common';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  AgencyClientStatus,
  GoogleConnectionStatus,
  OutboxStatus,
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

export interface QuotaReservationItem {
  reservationId: string;
  reviewId?: string | null;
  amount?: number;
  bullmqJobId?: string | null;
  mode?: string | null;
}

export interface ReservationOwnershipExpectation {
  expectedOrganizationId?: string;
  expectedReviewId?: string | null;
}

export interface ReserveQuotaBatchParams {
  organizationId: string;
  metricType: UsageMetricType;
  items: QuotaReservationItem[];
  defaultLimitWhenUnconfigured?: number | null;
}

export interface QuotaReservationResult {
  reservedCount: number;
  reservedIds: string[];
  deduplicatedIds: string[];
}

export type QuotaDbClient =
  | PrismaService
  | Prisma.TransactionClient;

const QUOTA_RESERVATION_EVENT_TYPE = 'USAGE_QUOTA_RESERVATION';

const CAPACITY_METRICS = new Set<UsageMetricType>([
  UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
  UsageMetricType.MANAGED_LOCATIONS,
  UsageMetricType.LOCATIONS_PER_CLIENT,
  UsageMetricType.AGENCY_CLIENTS,
]);

@Injectable()
export class UsageService {
  constructor(private readonly prisma: PrismaService) {}

  async getCurrentPeriodWindow(
    organizationId: string,
    db: Pick<PrismaService, 'subscription'> = this.prisma,
  ): Promise<UsageWindow> {
    const subscription = await db.subscription.findFirst({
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
    db: Pick<PrismaService, 'subscription' | 'plan'> = this.prisma,
  ) {
    if (subscriptionId) {
      const subscription = await db.subscription.findUnique({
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

    if (typeof db.plan?.findFirst === 'function') {
      return db.plan.findFirst({
        where: { isDefault: true, isActive: true },
        include: { limits: true },
        orderBy: { createdAt: 'desc' },
      });
    }

    return null;
  }

  private resolveMetricLimit(
    effectivePlan: Awaited<ReturnType<UsageService['resolveEffectivePlan']>>,
    metricType: UsageMetricType,
    defaultLimitWhenUnconfigured?: number | null,
  ): number | null {
    const limit = effectivePlan?.limits?.find(
      (l) => l.metricType === metricType,
    );
    if (limit) {
      if (limit.isUnlimited || limit.limitValue === null) {
        return null;
      }
      return limit.limitValue;
    }
    if (
      typeof defaultLimitWhenUnconfigured === 'number' &&
      Number.isFinite(defaultLimitWhenUnconfigured)
    ) {
      return defaultLimitWhenUnconfigured;
    }
    return null;
  }

  private async acquireOrganizationLock(
    db: QuotaDbClient,
    organizationId: string,
  ): Promise<void> {
    if (typeof (db as PrismaService).$queryRaw === 'function') {
      await (db as PrismaService).$queryRaw`
        SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE
      `;
    }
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
    db: Pick<PrismaService, 'usageRecord' | 'subscription'> = this.prisma,
  ) {
    const window = await this.getCurrentPeriodWindow(organizationId, db);

    return db.usageRecord.upsert({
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

  /**
   * Atomically reserves quota inside a database transaction serialized per organization.
   * Uses OutboxEvent.id (= reservationId / jobRequestId) as a DB-enforced unique idempotency key.
   */
  async reserveQuota(params: {
    reservationId: string;
    organizationId: string;
    metricType: UsageMetricType;
    amount?: number;
    reviewId?: string | null;
    bullmqJobId?: string | null;
    mode?: string | null;
    defaultLimitWhenUnconfigured?: number | null;
  }): Promise<{
    reserved: boolean;
    deduplicated: boolean;
    metricType: UsageMetricType;
    quantity: number;
  }> {
    const amount = Math.max(1, params.amount ?? 1);
    const batch = await this.reserveQuotaBatch({
      organizationId: params.organizationId,
      metricType: params.metricType,
      items: [
        {
          reservationId: params.reservationId,
          reviewId: params.reviewId ?? null,
          amount,
          bullmqJobId: params.bullmqJobId ?? null,
          mode: params.mode ?? null,
        },
      ],
      defaultLimitWhenUnconfigured: params.defaultLimitWhenUnconfigured,
    });

    return {
      reserved: true,
      deduplicated: batch.deduplicatedIds.includes(params.reservationId),
      metricType: params.metricType,
      quantity: amount,
    };
  }

  /**
   * Atomically reserves quota for a batch of independent jobRequestIds in a single transaction.
   * Either all non-duplicate items fit within the limit and commit together, or none are reserved.
   */
  async reserveQuotaBatch(
    params: ReserveQuotaBatchParams,
  ): Promise<QuotaReservationResult> {
    if (params.items.length === 0) {
      return { reservedCount: 0, reservedIds: [], deduplicatedIds: [] };
    }

    const uniqueItems = new Map<string, QuotaReservationItem>();
    for (const item of params.items) {
      if (!uniqueItems.has(item.reservationId)) {
        uniqueItems.set(item.reservationId, {
          reservationId: item.reservationId,
          reviewId: item.reviewId ?? null,
          amount: Math.max(1, item.amount ?? 1),
          bullmqJobId: item.bullmqJobId ?? null,
          mode: item.mode ?? null,
        });
      }
    }

    return this.prisma.$transaction(async (tx) => {
      await this.acquireOrganizationLock(tx, params.organizationId);

      const deduplicatedIds: string[] = [];
      const toReserve: Array<{
        reservationId: string;
        reviewId: string | null;
        amount: number;
        bullmqJobId: string | null;
        mode: string | null;
      }> = [];

      for (const item of uniqueItems.values()) {
        const existing = await tx.outboxEvent.findUnique({
          where: { id: item.reservationId },
        });
        if (existing) {
          if (existing.status === OutboxStatus.FAILED) {
            throw new ConflictException(
              'Quota reservation was already released and cannot be reused.',
            );
          }
          deduplicatedIds.push(item.reservationId);
        } else {
          toReserve.push({
            reservationId: item.reservationId,
            reviewId: item.reviewId ?? null,
            amount: item.amount ?? 1,
            bullmqJobId: item.bullmqJobId ?? null,
            mode: item.mode ?? null,
          });
        }
      }

      if (toReserve.length === 0) {
        return { reservedCount: 0, reservedIds: [], deduplicatedIds };
      }

      const window = await this.getCurrentPeriodWindow(
        params.organizationId,
        tx,
      );
      const effectivePlan = await this.resolveEffectivePlan(
        params.organizationId,
        window.subscriptionId,
        tx,
      );
      const limitValue = this.resolveMetricLimit(
        effectivePlan,
        params.metricType,
        params.defaultLimitWhenUnconfigured,
      );

      const totalDelta = toReserve.reduce((sum, item) => sum + item.amount, 0);

      if (limitValue !== null) {
        const record = await tx.usageRecord.findUnique({
          where: {
            organizationId_metricType_periodStart_periodEnd: {
              organizationId: params.organizationId,
              metricType: params.metricType,
              periodStart: window.periodStart,
              periodEnd: window.periodEnd,
            },
          },
          select: { quantity: true },
        });
        const currentQuantity = record?.quantity ?? 0;
        if (currentQuantity + totalDelta > limitValue) {
          throw new QuotaExceededException(params.metricType, limitValue);
        }
      }

      await this.incrementUsage(
        params.organizationId,
        params.metricType,
        totalDelta,
        tx,
      );

      for (const item of toReserve) {
        await tx.outboxEvent.create({
          data: {
            id: item.reservationId,
            reviewId: item.reviewId,
            eventType: QUOTA_RESERVATION_EVENT_TYPE,
            status: OutboxStatus.PENDING,
            payload: {
              organizationId: params.organizationId,
              metricType: params.metricType,
              subscriptionId: window.subscriptionId,
              periodStart: window.periodStart.toISOString(),
              periodEnd: window.periodEnd.toISOString(),
              quantity: item.amount,
              ...(item.bullmqJobId ? { bullmqJobId: item.bullmqJobId } : {}),
              ...(item.mode ? { mode: item.mode } : {}),
            } as Prisma.InputJsonValue,
          },
        });
      }

      return {
        reservedCount: totalDelta,
        reservedIds: toReserve.map((item) => item.reservationId),
        deduplicatedIds,
      };
    });
  }

  /**
   * Settles a pre-existing PENDING reservation (or atomically charges once if no prior
   * reservation row existed) inside the worker's commit transaction.
   */
  async settleOrChargeReservation(
    params: {
      reservationId: string;
      organizationId: string;
      metricType: UsageMetricType;
      amount?: number;
      reviewId?: string | null;
      defaultLimitWhenUnconfigured?: number | null;
    },
    db: QuotaDbClient,
  ): Promise<{ settled: boolean; alreadySettled: boolean }> {
    // Serialize settlement with reservation/release before reading status.
    await this.acquireOrganizationLock(db, params.organizationId);
    const amount = Math.max(1, params.amount ?? 1);
    const existing = await db.outboxEvent.findUnique({
      where: { id: params.reservationId },
    });

    if (existing) {
      if (existing.status === OutboxStatus.COMPLETED) {
        return { settled: true, alreadySettled: true };
      }
      if (existing.status === OutboxStatus.FAILED) {
        throw new ConflictException(
          'Quota reservation was already released before settlement.',
        );
      }
      await db.outboxEvent.update({
        where: { id: params.reservationId },
        data: {
          status: OutboxStatus.COMPLETED,
          processedAt: new Date(),
          lastError: null,
        },
      });
      return { settled: true, alreadySettled: false };
    }

    // Fallback for direct processor invocations without pre-enqueue reservation:
    // atomically lock, enforce quota, increment UsageRecord once, and record COMPLETED.
    const rechecked = await db.outboxEvent.findUnique({
      where: { id: params.reservationId },
    });
    if (rechecked) {
      if (rechecked.status === OutboxStatus.COMPLETED) {
        return { settled: true, alreadySettled: true };
      }
      if (rechecked.status === OutboxStatus.FAILED) {
        throw new ConflictException(
          'Quota reservation was already released before settlement.',
        );
      }
    }

    const window = await this.getCurrentPeriodWindow(params.organizationId, db);
    const effectivePlan = await this.resolveEffectivePlan(
      params.organizationId,
      window.subscriptionId,
      db,
    );
    const limitValue = this.resolveMetricLimit(
      effectivePlan,
      params.metricType,
      params.defaultLimitWhenUnconfigured,
    );

    if (limitValue !== null) {
      const record = await db.usageRecord.findUnique({
        where: {
          organizationId_metricType_periodStart_periodEnd: {
            organizationId: params.organizationId,
            metricType: params.metricType,
            periodStart: window.periodStart,
            periodEnd: window.periodEnd,
          },
        },
        select: { quantity: true },
      });
      const currentQuantity = record?.quantity ?? 0;
      if (currentQuantity + amount > limitValue) {
        throw new QuotaExceededException(params.metricType, limitValue);
      }
    }

    await this.incrementUsage(
      params.organizationId,
      params.metricType,
      amount,
      db,
    );

    await db.outboxEvent.create({
      data: {
        id: params.reservationId,
        reviewId: params.reviewId ?? null,
        eventType: QUOTA_RESERVATION_EVENT_TYPE,
        status: OutboxStatus.COMPLETED,
        processedAt: new Date(),
        payload: {
          organizationId: params.organizationId,
          metricType: params.metricType,
          subscriptionId: window.subscriptionId,
          periodStart: window.periodStart.toISOString(),
          periodEnd: window.periodEnd.toISOString(),
          quantity: amount,
        } as Prisma.InputJsonValue,
      },
    });

    return { settled: true, alreadySettled: false };
  }

  /**
   * Idempotently releases a PENDING quota reservation on permanent failure, enqueue rollback,
   * or stale-reservation reconciliation. Subsequent calls or calls after settlement are strict no-ops.
   */
  async releaseQuotaReservation(
    reservationId: string,
    reason?: string,
    ownership?: ReservationOwnershipExpectation,
  ): Promise<{ released: boolean; refundedQuantity: number }> {
    return this.prisma.$transaction(async (tx) => {
      const initial = await tx.outboxEvent.findUnique({
        where: { id: reservationId },
      });
      if (!initial || initial.status !== OutboxStatus.PENDING) {
        return { released: false, refundedQuantity: 0 };
      }

      const payload = (
        initial.payload &&
        typeof initial.payload === 'object' &&
        !Array.isArray(initial.payload)
          ? initial.payload
          : {}
      ) as Record<string, unknown>;

      const organizationId =
        typeof payload.organizationId === 'string'
          ? payload.organizationId
          : null;
      const metricType = payload.metricType as UsageMetricType | undefined;
      const periodStartStr =
        typeof payload.periodStart === 'string' ? payload.periodStart : null;
      const periodEndStr =
        typeof payload.periodEnd === 'string' ? payload.periodEnd : null;
      const quantity =
        typeof payload.quantity === 'number' && payload.quantity > 0
          ? payload.quantity
          : 1;

      if (!organizationId || !metricType || !periodStartStr || !periodEndStr) {
        return { released: false, refundedQuantity: 0 };
      }

      if (
        ownership?.expectedOrganizationId &&
        organizationId !== ownership.expectedOrganizationId
      ) {
        return { released: false, refundedQuantity: 0 };
      }

      if (
        ownership?.expectedReviewId !== undefined &&
        initial.reviewId !== ownership.expectedReviewId
      ) {
        return { released: false, refundedQuantity: 0 };
      }

      await this.acquireOrganizationLock(tx, organizationId);

      const lockedRow = await tx.outboxEvent.findUnique({
        where: { id: reservationId },
      });
      if (!lockedRow || lockedRow.status !== OutboxStatus.PENDING) {
        return { released: false, refundedQuantity: 0 };
      }

      await tx.outboxEvent.update({
        where: { id: reservationId },
        data: {
          status: OutboxStatus.FAILED,
          processedAt: new Date(),
          lastError: reason ? reason.slice(0, 500) : 'Reservation released',
        },
      });

      const periodStart = new Date(periodStartStr);
      const periodEnd = new Date(periodEndStr);
      const usage = await tx.usageRecord.findUnique({
        where: {
          organizationId_metricType_periodStart_periodEnd: {
            organizationId,
            metricType,
            periodStart,
            periodEnd,
          },
        },
        select: { id: true, quantity: true },
      });

      if (usage && usage.quantity > 0) {
        const nextQuantity = Math.max(0, usage.quantity - quantity);
        await tx.usageRecord.update({
          where: { id: usage.id },
          data: { quantity: nextQuantity },
        });
      }

      return { released: true, refundedQuantity: quantity };
    });
  }

  /**
   * Marks an orphaned PENDING reservation as COMPLETED without touching UsageRecord,
   * used when reconciliation finds committed job artifacts so a completed job is never refunded.
   */
  async markReservationCompletedIfPending(
    reservationId: string,
    organizationId: string,
  ): Promise<{ updated: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      await this.acquireOrganizationLock(tx, organizationId);
      const row = await tx.outboxEvent.findUnique({
        where: { id: reservationId },
      });
      if (!row || row.status !== OutboxStatus.PENDING) {
        return { updated: false };
      }
      await tx.outboxEvent.update({
        where: { id: reservationId },
        data: {
          status: OutboxStatus.COMPLETED,
          processedAt: new Date(),
          lastError: null,
        },
      });
      return { updated: true };
    });
  }

  /**
   * Reads remaining quota for a metric (or null if unlimited). Useful for informational checks;
   * authoritative concurrency control always runs inside reserveQuota/reserveQuotaBatch.
   */
  async getRemainingQuota(
    organizationId: string,
    metricType: UsageMetricType,
    defaultLimitWhenUnconfigured?: number | null,
  ): Promise<{ limit: number | null; used: number; remaining: number | null }> {
    const window = await this.getCurrentPeriodWindow(organizationId);
    const effectivePlan = await this.resolveEffectivePlan(
      organizationId,
      window.subscriptionId,
    );
    const limit = this.resolveMetricLimit(
      effectivePlan,
      metricType,
      defaultLimitWhenUnconfigured,
    );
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
    const used = record?.quantity ?? 0;
    return {
      limit,
      used,
      remaining: limit === null ? null : Math.max(0, limit - used),
    };
  }
}
