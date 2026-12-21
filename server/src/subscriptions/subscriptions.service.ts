import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PlanInterval,
  SubscriptionStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AssignSubscriptionDto,
  CreatePlanDto,
  UpdatePlanDto,
  UpdateSubscriptionDto,
} from './dto/subscriptions.dto.js';

const SUPPORTED_CURRENCIES = new Set(['INR']);

export function resolvePlanPeriodDays(interval: PlanInterval): number {
  switch (interval) {
    case PlanInterval.YEARLY:
      return 365;
    case PlanInterval.MONTHLY:
    case PlanInterval.CUSTOM:
    default:
      return 30;
  }
}

@Injectable()
export class SubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async listPlans(onlyActive = true) {
    return this.prisma.plan.findMany({
      where: onlyActive ? { isActive: true } : undefined,
      include: {
        limits: {
          orderBy: { metricType: 'asc' },
        },
      },
      orderBy: [{ amountPaise: 'asc' }, { createdAt: 'asc' }],
    });
  }

  private normalizeCurrency(currency?: string): string {
    const normalized = (currency ?? 'INR').trim().toUpperCase();
    if (!SUPPORTED_CURRENCIES.has(normalized)) {
      throw new BadRequestException(
        `Unsupported currency "${normalized}". Only INR is enabled for Razorpay Test Mode.`,
      );
    }
    return normalized;
  }

  private normalizeStringList(items?: string[]): string[] {
    if (!items || items.length === 0) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of items) {
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
    return out;
  }

  async createPlan(dto: CreatePlanDto) {
    const code = dto.code.trim().toLowerCase();
    const existing = await this.prisma.plan.findUnique({
      where: { code },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException(`Plan with code "${code}" already exists`);
    }

    const amountPaise = dto.amountPaise ?? 0;
    if (amountPaise > 0 && amountPaise < 100) {
      throw new BadRequestException(
        'Paid plan amount must be 0 (free) or at least 100 paise (₹1.00).',
      );
    }
    const currency = this.normalizeCurrency(dto.currency);
    const features = this.normalizeStringList(dto.features);
    const allowedModules = this.normalizeStringList(dto.allowedModules);

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.plan.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      }

      const plan = await tx.plan.create({
        data: {
          code,
          name: dto.name.trim(),
          description: dto.description?.trim() ?? null,
          interval: dto.interval,
          amountPaise,
          currency,
          trialDays: dto.trialDays ?? 0,
          features,
          allowedModules,
          isActive: dto.isActive ?? true,
          isDefault: dto.isDefault ?? false,
        },
      });

      if (dto.limits && dto.limits.length > 0) {
        await tx.planLimit.createMany({
          data: dto.limits.map((limit) => ({
            planId: plan.id,
            metricType: limit.metricType,
            limitValue: limit.isUnlimited ? null : (limit.limitValue ?? 0),
            isUnlimited: Boolean(limit.isUnlimited),
          })),
        });
      }

      return tx.plan.findUniqueOrThrow({
        where: { id: plan.id },
        include: {
          limits: {
            orderBy: { metricType: 'asc' },
          },
        },
      });
    });
  }

  async updatePlan(planId: string, dto: UpdatePlanDto) {
    const existing = await this.prisma.plan.findUnique({
      where: { id: planId },
      select: { id: true, isDefault: true },
    });
    if (!existing) {
      throw new NotFoundException('Subscription plan not found');
    }

    if (
      dto.amountPaise !== undefined &&
      dto.amountPaise > 0 &&
      dto.amountPaise < 100
    ) {
      throw new BadRequestException(
        'Paid plan amount must be 0 (free) or at least 100 paise (₹1.00).',
      );
    }

    const currency =
      dto.currency !== undefined
        ? this.normalizeCurrency(dto.currency)
        : undefined;

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault === true) {
        await tx.plan.updateMany({
          where: { isDefault: true, id: { not: planId } },
          data: { isDefault: false },
        });
      }

      await tx.plan.update({
        where: { id: planId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.interval !== undefined ? { interval: dto.interval } : {}),
          ...(dto.amountPaise !== undefined
            ? { amountPaise: dto.amountPaise }
            : {}),
          ...(currency !== undefined ? { currency } : {}),
          ...(dto.trialDays !== undefined ? { trialDays: dto.trialDays } : {}),
          ...(dto.features !== undefined
            ? { features: this.normalizeStringList(dto.features) }
            : {}),
          ...(dto.allowedModules !== undefined
            ? { allowedModules: this.normalizeStringList(dto.allowedModules) }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        },
      });

      if (dto.limits !== undefined) {
        await tx.planLimit.deleteMany({ where: { planId } });
        if (dto.limits.length > 0) {
          await tx.planLimit.createMany({
            data: dto.limits.map((limit) => ({
              planId,
              metricType: limit.metricType,
              limitValue: limit.isUnlimited ? null : (limit.limitValue ?? 0),
              isUnlimited: Boolean(limit.isUnlimited),
            })),
          });
        }
      }

      return tx.plan.findUniqueOrThrow({
        where: { id: planId },
        include: {
          limits: {
            orderBy: { metricType: 'asc' },
          },
        },
      });
    });
  }

  async getOrganizationSubscription(organizationId: string) {
    return this.prisma.subscription.findFirst({
      where: {
        organizationId,
        status: {
          in: [
            SubscriptionStatus.ACTIVE,
            SubscriptionStatus.TRIALING,
            SubscriptionStatus.PAST_DUE,
          ],
        },
      },
      include: {
        plan: {
          include: {
            limits: {
              orderBy: { metricType: 'asc' },
            },
          },
        },
        scheduledPlan: {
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
      orderBy: { createdAt: 'desc' },
    });
  }

  async assignSubscription(organizationId: string, dto: AssignSubscriptionDto) {
    const [organization, plan] = await Promise.all([
      this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true },
      }),
      this.prisma.plan.findUnique({
        where: { id: dto.planId },
        select: { id: true, interval: true, trialDays: true, isActive: true },
      }),
    ]);

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    if (!plan || !plan.isActive) {
      throw new NotFoundException('Active plan not found');
    }

    const now = new Date();
    const periodDays = dto.periodDays ?? resolvePlanPeriodDays(plan.interval);
    const periodEnd = new Date(now.getTime() + periodDays * 86400 * 1000);
    const effectiveTrialDays =
      dto.trialDays !== undefined ? dto.trialDays : plan.trialDays;
    const hasTrial = effectiveTrialDays > 0 && dto.status === undefined;
    const status =
      dto.status ??
      (hasTrial ? SubscriptionStatus.TRIALING : SubscriptionStatus.ACTIVE);
    const trialEndDate =
      status === SubscriptionStatus.TRIALING && effectiveTrialDays > 0
        ? new Date(now.getTime() + effectiveTrialDays * 86400 * 1000)
        : null;

    return this.prisma.$transaction(async (tx) => {
      await tx.subscription.updateMany({
        where: {
          organizationId,
          status: {
            in: [
              SubscriptionStatus.ACTIVE,
              SubscriptionStatus.TRIALING,
              SubscriptionStatus.PAST_DUE,
            ],
          },
        },
        data: {
          status: SubscriptionStatus.CANCELED,
          canceledAt: now,
          endDate: now,
          cancellationReason: 'Replaced by Platform Administration assignment',
        },
      });

      return tx.subscription.create({
        data: {
          organizationId,
          planId: plan.id,
          status,
          startDate: now,
          trialStartDate: trialEndDate ? now : null,
          trialEndDate,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        },
        include: {
          plan: {
            include: { limits: { orderBy: { metricType: 'asc' } } },
          },
          scheduledPlan: {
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
      });
    });
  }

  async updateSubscription(subscriptionId: string, dto: UpdateSubscriptionDto) {
    const existing = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
    });
    if (!existing) {
      throw new NotFoundException('Subscription not found');
    }

    const now = new Date();
    const data: Record<string, unknown> = {};

    if (dto.status !== undefined) {
      data.status = dto.status;
      if (dto.status === SubscriptionStatus.CANCELED) {
        data.canceledAt = existing.canceledAt ?? now;
        data.endDate = existing.endDate ?? now;
      } else if (dto.status === SubscriptionStatus.EXPIRED) {
        data.expiredAt = existing.expiredAt ?? now;
        data.endDate = existing.endDate ?? now;
      } else if (dto.status === SubscriptionStatus.PAST_DUE) {
        data.pastDueAt = existing.pastDueAt ?? now;
      } else if (dto.status === SubscriptionStatus.ACTIVE) {
        data.pastDueAt = null;
        data.gracePeriodEndsAt = null;
        data.expiredAt = null;
        data.endDate = null;
      }
    }

    if (dto.currentPeriodEnd !== undefined) {
      const parsed = new Date(dto.currentPeriodEnd);
      if (Number.isNaN(parsed.getTime())) {
        throw new BadRequestException('Invalid currentPeriodEnd timestamp');
      }
      data.currentPeriodEnd = parsed;
    }

    if (dto.trialEndDate !== undefined) {
      if (dto.trialEndDate === null) {
        data.trialEndDate = null;
      } else {
        const parsed = new Date(dto.trialEndDate);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestException('Invalid trialEndDate timestamp');
        }
        data.trialEndDate = parsed;
        if (!existing.trialStartDate) {
          data.trialStartDate = now;
        }
      }
    }

    if (dto.gracePeriodEndsAt !== undefined) {
      if (dto.gracePeriodEndsAt === null) {
        data.gracePeriodEndsAt = null;
      } else {
        const parsed = new Date(dto.gracePeriodEndsAt);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestException('Invalid gracePeriodEndsAt timestamp');
        }
        data.gracePeriodEndsAt = parsed;
      }
    }

    if (dto.cancelAtPeriodEnd !== undefined) {
      data.cancelAtPeriodEnd = dto.cancelAtPeriodEnd;
      data.canceledAt = dto.cancelAtPeriodEnd ? (existing.canceledAt ?? now) : null;
    }

    if (dto.cancellationReason !== undefined) {
      data.cancellationReason = dto.cancellationReason?.trim() || null;
    }

    if (dto.clearScheduledPlan) {
      data.scheduledPlanId = null;
    }

    return this.prisma.subscription.update({
      where: { id: subscriptionId },
      data,
      include: {
        organization: { select: { id: true, name: true, slug: true } },
        plan: { include: { limits: { orderBy: { metricType: 'asc' } } } },
        scheduledPlan: {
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
    });
  }
}
