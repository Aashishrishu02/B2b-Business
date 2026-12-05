import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  SubscriptionStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AssignSubscriptionDto,
  CreatePlanDto,
} from './dto/subscriptions.dto.js';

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
      orderBy: { createdAt: 'asc' },
    });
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

    return this.prisma.$transaction(async (tx) => {
      const plan = await tx.plan.create({
        data: {
          code,
          name: dto.name.trim(),
          description: dto.description?.trim() ?? null,
          interval: dto.interval,
          trialDays: dto.trialDays ?? 0,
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
        include: { limits: true },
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
        select: { id: true, trialDays: true, isActive: true },
      }),
    ]);

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    if (!plan || !plan.isActive) {
      throw new NotFoundException('Active plan not found');
    }

    const now = new Date();
    const periodDays = dto.periodDays ?? 30;
    const periodEnd = new Date(now.getTime() + periodDays * 86400 * 1000);
    const hasTrial = plan.trialDays > 0 && dto.status === undefined;
    const status =
      dto.status ??
      (hasTrial ? SubscriptionStatus.TRIALING : SubscriptionStatus.ACTIVE);
    const trialEndDate =
      plan.trialDays > 0
        ? new Date(now.getTime() + plan.trialDays * 86400 * 1000)
        : null;

    return this.prisma.$transaction(async (tx) => {
      await tx.subscription.updateMany({
        where: {
          organizationId,
          status: {
            in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING],
          },
        },
        data: {
          status: SubscriptionStatus.CANCELED,
          canceledAt: now,
          endDate: now,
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
            include: { limits: true },
          },
        },
      });
    });
  }
}
