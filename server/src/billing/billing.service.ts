import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  AuditActorType,
  PaymentAttemptStatus,
  PaymentProvider,
  PaymentPurpose,
  PaymentTransactionStatus,
  PlanInterval,
  WebhookProcessingStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { CreateCheckoutDto, VerifyPaymentDto } from './dto/billing.dto.js';
import { RazorpayClientService } from './razorpay-client.service.js';

export const MAX_WEBHOOK_PAYLOAD_BYTES = 100 * 1024;
const SUPPORTED_CURRENCIES = new Set(['INR']);
const MIN_RAZORPAY_AMOUNT_PAISE = 100;
const CHECKOUT_ORDER_TTL_MS = 30 * 60 * 1000;
const PENDING_INTENT_PREFIX = 'pending_';
const PENDING_INTENT_WAIT_TIMEOUT_MS = 5000;
const PENDING_INTENT_POLL_INTERVAL_MS = 50;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function resolvePeriodDays(interval: PlanInterval): number {
  switch (interval) {
    case PlanInterval.YEARLY:
      return 365;
    case PlanInterval.MONTHLY:
    case PlanInterval.CUSTOM:
    default:
      return 30;
  }
}

export function sanitizeRazorpayWebhookPayload(
  rawObj: Record<string, unknown>,
): Record<string, unknown> {
  const payload = isPlainRecord(rawObj.payload) ? rawObj.payload : {};
  const paymentWrapper = isPlainRecord(payload.payment) ? payload.payment : null;
  const paymentEntity =
    paymentWrapper && isPlainRecord(paymentWrapper.entity)
      ? paymentWrapper.entity
      : null;
  const orderWrapper = isPlainRecord(payload.order) ? payload.order : null;
  const orderEntity =
    orderWrapper && isPlainRecord(orderWrapper.entity)
      ? orderWrapper.entity
      : null;
  const refundWrapper = isPlainRecord(payload.refund) ? payload.refund : null;
  const refundEntity =
    refundWrapper && isPlainRecord(refundWrapper.entity)
      ? refundWrapper.entity
      : null;

  const sanitizeNotes = (notesVal: unknown) => {
    if (!isPlainRecord(notesVal)) return undefined;
    const safeNotes: Record<string, string> = {};
    for (const key of [
      'organizationId',
      'planId',
      'purpose',
      'receipt',
      'transactionId',
    ]) {
      const val = asNonEmptyString(notesVal[key]);
      if (val) safeNotes[key] = val.slice(0, 128);
    }
    return Object.keys(safeNotes).length > 0 ? safeNotes : undefined;
  };

  const sanitized: Record<string, unknown> = {
    event: asNonEmptyString(rawObj.event),
    created_at:
      typeof rawObj.created_at === 'number' ? rawObj.created_at : undefined,
    contains: Array.isArray(rawObj.contains)
      ? rawObj.contains.filter((item): item is string => typeof item === 'string')
      : undefined,
  };

  if (paymentEntity) {
    const notes = sanitizeNotes(paymentEntity.notes);
    sanitized.payment = {
      id: asNonEmptyString(paymentEntity.id),
      order_id: asNonEmptyString(paymentEntity.order_id),
      status: asNonEmptyString(paymentEntity.status),
      amount:
        typeof paymentEntity.amount === 'number'
          ? paymentEntity.amount
          : undefined,
      currency: asNonEmptyString(paymentEntity.currency),
      method: asNonEmptyString(paymentEntity.method),
      captured:
        typeof paymentEntity.captured === 'boolean'
          ? paymentEntity.captured
          : undefined,
      error_code: asNonEmptyString(paymentEntity.error_code),
      error_description: asNonEmptyString(paymentEntity.error_description),
      error_source: asNonEmptyString(paymentEntity.error_source),
      error_step: asNonEmptyString(paymentEntity.error_step),
      error_reason: asNonEmptyString(paymentEntity.error_reason),
      created_at:
        typeof paymentEntity.created_at === 'number'
          ? paymentEntity.created_at
          : undefined,
      ...(notes ? { notes } : {}),
    };
  }

  if (orderEntity) {
    const notes = sanitizeNotes(orderEntity.notes);
    sanitized.order = {
      id: asNonEmptyString(orderEntity.id),
      status: asNonEmptyString(orderEntity.status),
      amount:
        typeof orderEntity.amount === 'number' ? orderEntity.amount : undefined,
      amount_paid:
        typeof orderEntity.amount_paid === 'number'
          ? orderEntity.amount_paid
          : undefined,
      currency: asNonEmptyString(orderEntity.currency),
      receipt: asNonEmptyString(orderEntity.receipt),
      attempts:
        typeof orderEntity.attempts === 'number'
          ? orderEntity.attempts
          : undefined,
      created_at:
        typeof orderEntity.created_at === 'number'
          ? orderEntity.created_at
          : undefined,
      ...(notes ? { notes } : {}),
    };
  }

  if (refundEntity) {
    sanitized.refund = {
      id: asNonEmptyString(refundEntity.id),
      payment_id: asNonEmptyString(refundEntity.payment_id),
      status: asNonEmptyString(refundEntity.status),
      amount:
        typeof refundEntity.amount === 'number'
          ? refundEntity.amount
          : undefined,
      currency: asNonEmptyString(refundEntity.currency),
      created_at:
        typeof refundEntity.created_at === 'number'
          ? refundEntity.created_at
          : undefined,
    };
  }

  return sanitized;
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private readonly orgCheckoutMutexes = new Map<string, Promise<void>>();
  private readonly inFlightCheckouts = new Map<
    string,
    Promise<{
      transactionId: string;
      razorpayOrderId: string;
      amountPaise: number;
      currency: string;
      keyId: string;
      receipt: string;
      purpose: PaymentPurpose;
      status: PaymentTransactionStatus;
      deduplicated: boolean;
    }>
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptionsService: SubscriptionsService,
    private readonly razorpayClient: RazorpayClientService,
    private readonly auditService: AuditService,
  ) {}

  getPaymentGatewayStatus() {
    return this.razorpayClient.getGatewayStatus();
  }

  async getOrganizationBillingStatus(organizationId: string) {
    const subscription =
      await this.subscriptionsService.getOrganizationSubscription(
        organizationId,
      );

    return {
      organizationId,
      subscription,
      paymentGateway: this.getPaymentGatewayStatus(),
    };
  }

  private async withOrgCheckoutLock<T>(
    organizationId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const previous = this.orgCheckoutMutexes.get(organizationId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate, () => gate);
    this.orgCheckoutMutexes.set(organizationId, tail);

    await previous.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.orgCheckoutMutexes.get(organizationId) === tail) {
        this.orgCheckoutMutexes.delete(organizationId);
      }
    }
  }

  async createCheckoutOrder(params: {
    org: OrganizationContext;
    userId: string;
    dto: CreateCheckoutDto;
    idempotencyKeyHeader?: string;
  }) {
    const { org, userId, dto, idempotencyKeyHeader } = params;
    const keyId = this.razorpayClient.getPublicKeyId();

    const plan = await this.prisma.plan.findUnique({
      where: { id: dto.planId },
      select: {
        id: true,
        code: true,
        name: true,
        interval: true,
        amountPaise: true,
        currency: true,
        isActive: true,
      },
    });

    if (!plan) {
      throw new NotFoundException('Subscription plan not found');
    }

    if (!plan.isActive) {
      throw new BadRequestException(
        'Cannot initiate checkout for an inactive subscription plan',
      );
    }

    if (!Number.isInteger(plan.amountPaise) || plan.amountPaise <= 0) {
      throw new BadRequestException(
        'Checkout requires a plan with positive server-configured pricing',
      );
    }

    if (plan.amountPaise < MIN_RAZORPAY_AMOUNT_PAISE) {
      throw new BadRequestException(
        `Plan amount must be at least ${MIN_RAZORPAY_AMOUNT_PAISE} paise`,
      );
    }

    const currency = plan.currency.trim().toUpperCase();
    if (!SUPPORTED_CURRENCIES.has(currency)) {
      throw new BadRequestException(
        `Unsupported currency "${currency}" for Razorpay checkout`,
      );
    }

    const purpose = dto.purpose ?? PaymentPurpose.INITIAL_PURCHASE;
    const periodDays = resolvePeriodDays(plan.interval);
    const idempotencyKey =
      asNonEmptyString(dto.idempotencyKey) ??
      asNonEmptyString(idempotencyKeyHeader);

    // Scope receipt solely by (organizationId, idempotencyKey) so reusing the same key
    // with a different plan or purpose collides deterministically and triggers 409 Conflict.
    const deterministicReceipt = idempotencyKey
      ? `rcpt_${createHash('sha256')
          .update(`${org.organizationId}:${idempotencyKey}`)
          .digest('hex')
          .slice(0, 35)}`
      : null;

    const currentSubscription =
      purpose === PaymentPurpose.INITIAL_PURCHASE
        ? null
        : await this.subscriptionsService.getOrganizationSubscription(
            org.organizationId,
          );

    type ReservationOutcome =
      | {
          kind: 'existing';
          transaction: {
            id: string;
            organizationId: string;
            planId: string;
            purpose: PaymentPurpose;
            razorpayOrderId: string;
            amountPaise: number;
            currency: string;
            receipt: string;
            status: PaymentTransactionStatus;
            expiresAt: Date | null;
          };
        }
      | {
          kind: 'in_flight';
          transactionId: string;
          receipt: string;
        }
      | {
          kind: 'reserved';
          transactionId: string;
          receipt: string;
          pendingMarker: string;
        };

    // Short serialized reservation transaction: reserves intent row BEFORE external network call
    // and releases DB lock immediately so transactions are never held open during Razorpay HTTP I/O.
    const reservation = await this.withOrgCheckoutLock<ReservationOutcome>(
      org.organizationId,
      async () =>
        this.prisma.$transaction(async (tx) => {
          if (typeof (tx as PrismaService).$executeRaw === 'function') {
            await (tx as PrismaService).$executeRaw`
              SELECT pg_advisory_xact_lock(hashtext(${`billing:checkout:${org.organizationId}`}))
            `;
          }

          const now = new Date();

          if (deterministicReceipt) {
            const existingByReceipt = await tx.paymentTransaction.findUnique({
              where: { receipt: deterministicReceipt },
            });

            if (existingByReceipt) {
              if (existingByReceipt.organizationId !== org.organizationId) {
                throw new ForbiddenException(
                  'Transaction does not belong to organization',
                );
              }
              if (
                existingByReceipt.planId !== plan.id ||
                existingByReceipt.purpose !== purpose
              ) {
                throw new ConflictException(
                  'Idempotency key was already used for a different plan or purpose',
                );
              }
              if (existingByReceipt.razorpayOrderId.startsWith(PENDING_INTENT_PREFIX)) {
                return {
                  kind: 'in_flight',
                  transactionId: existingByReceipt.id,
                  receipt: existingByReceipt.receipt,
                };
              }
              return {
                kind: 'existing',
                transaction: existingByReceipt,
              };
            }
          } else {
            const openOrder = await tx.paymentTransaction.findFirst({
              where: {
                organizationId: org.organizationId,
                planId: plan.id,
                purpose,
                amountPaise: plan.amountPaise,
                currency,
                status: PaymentTransactionStatus.CREATED,
                expiresAt: { gt: now },
              },
              orderBy: { createdAt: 'desc' },
            });

            if (openOrder) {
              if (openOrder.razorpayOrderId.startsWith(PENDING_INTENT_PREFIX)) {
                return {
                  kind: 'in_flight',
                  transactionId: openOrder.id,
                  receipt: openOrder.receipt,
                };
              }
              return {
                kind: 'existing',
                transaction: openOrder,
              };
            }
          }

          const transactionId = randomUUID();
          const receipt =
            deterministicReceipt ??
            `rcpt_${transactionId.replace(/-/g, '').slice(0, 32)}`;
          const pendingMarker = `${PENDING_INTENT_PREFIX}${transactionId.replace(/-/g, '').slice(0, 24)}`;
          const expiresAt = new Date(now.getTime() + CHECKOUT_ORDER_TTL_MS);

          await tx.paymentTransaction.create({
            data: {
              id: transactionId,
              organizationId: org.organizationId,
              subscriptionId: currentSubscription?.id ?? null,
              planId: plan.id,
              initiatedByUserId: userId,
              provider: PaymentProvider.RAZORPAY,
              purpose,
              status: PaymentTransactionStatus.CREATED,
              receipt,
              razorpayOrderId: pendingMarker,
              amountPaise: plan.amountPaise,
              currency,
              periodDays,
              expiresAt,
            },
          });

          return {
            kind: 'reserved',
            transactionId,
            receipt,
            pendingMarker,
          };
        }),
    );

    if (reservation.kind === 'existing') {
      return this.formatDeduplicatedCheckoutResponse(
        reservation.transaction,
        keyId,
      );
    }

    if (reservation.kind === 'in_flight') {
      return this.awaitInFlightCheckout({
        transactionId: reservation.transactionId,
        expectedOrganizationId: org.organizationId,
        keyId,
      });
    }

    const flightPromise = this.completeReservedCheckout({
      reservationId: reservation.transactionId,
      receipt: reservation.receipt,
      pendingMarker: reservation.pendingMarker,
      organizationId: org.organizationId,
      userId,
      plan,
      purpose,
      currency,
      keyId,
    });

    this.inFlightCheckouts.set(reservation.transactionId, flightPromise);
    try {
      return await flightPromise;
    } finally {
      if (this.inFlightCheckouts.get(reservation.transactionId) === flightPromise) {
        this.inFlightCheckouts.delete(reservation.transactionId);
      }
    }
  }

  private async completeReservedCheckout(params: {
    reservationId: string;
    receipt: string;
    pendingMarker: string;
    organizationId: string;
    userId: string;
    plan: { id: string; code: string; amountPaise: number };
    purpose: PaymentPurpose;
    currency: string;
    keyId: string;
  }) {
    let razorpayOrderId: string;
    try {
      const razorpayOrder = await this.razorpayClient.createOrder({
        amount: params.plan.amountPaise,
        currency: params.currency,
        receipt: params.receipt,
        notes: {
          organizationId: params.organizationId,
          planId: params.plan.id,
          purpose: params.purpose,
          receipt: params.receipt,
          transactionId: params.reservationId,
        },
      });
      razorpayOrderId = razorpayOrder.id;
    } catch (providerError) {
      await this.prisma.paymentTransaction
        .deleteMany({
          where: {
            id: params.reservationId,
            razorpayOrderId: params.pendingMarker,
          },
        })
        .catch(() => undefined);
      throw providerError;
    }

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const record = await tx.paymentTransaction.update({
          where: { id: params.reservationId },
          data: {
            razorpayOrderId,
          },
        });

        await this.auditService.record(
          {
            actorType: AuditActorType.USER,
            userId: params.userId,
            organizationId: params.organizationId,
            action: 'PAYMENT_CHECKOUT_ORDER_CREATED',
            resourceType: 'PaymentTransaction',
            resourceId: record.id,
            metadata: {
              planId: params.plan.id,
              planCode: params.plan.code,
              purpose: params.purpose,
              amountPaise: record.amountPaise,
              currency: record.currency,
              razorpayOrderId: record.razorpayOrderId,
            },
          },
          tx,
        );

        return record;
      });

      return {
        transactionId: updated.id,
        razorpayOrderId: updated.razorpayOrderId,
        amountPaise: updated.amountPaise,
        currency: updated.currency,
        keyId: params.keyId,
        receipt: updated.receipt,
        purpose: updated.purpose,
        status: updated.status,
        deduplicated: false,
      };
    } catch {
      this.logger.error(
        `Created Razorpay test order [${razorpayOrderId}] for org [${params.organizationId}] transaction [${params.reservationId}] receipt [${params.receipt}] but failed to finalize local persistence; requires reconciliation`,
      );
      throw new ServiceUnavailableException(
        'Payment order was created with the provider but could not be saved locally. Retry with the same idempotency key or reconcile.',
      );
    }
  }

  private async awaitInFlightCheckout(params: {
    transactionId: string;
    expectedOrganizationId: string;
    keyId: string;
  }) {
    const activePromise = this.inFlightCheckouts.get(params.transactionId);
    if (activePromise) {
      const resolved = await activePromise;
      return {
        ...resolved,
        deduplicated: true,
      };
    }

    const deadline = Date.now() + PENDING_INTENT_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const row = await this.prisma.paymentTransaction.findUnique({
        where: { id: params.transactionId },
      });

      if (!row) {
        throw new ServiceUnavailableException(
          'Previous checkout order initialization failed; please retry.',
        );
      }

      if (row.organizationId !== params.expectedOrganizationId) {
        throw new ForbiddenException(
          'Transaction does not belong to organization',
        );
      }

      if (!row.razorpayOrderId.startsWith(PENDING_INTENT_PREFIX)) {
        return this.formatDeduplicatedCheckoutResponse(row, params.keyId);
      }

      await new Promise((resolve) =>
        setTimeout(resolve, PENDING_INTENT_POLL_INTERVAL_MS),
      );
    }

    throw new ConflictException(
      'Checkout order initialization is already in progress. Please retry shortly.',
    );
  }

  async verifyPayment(params: {
    org: OrganizationContext;
    userId: string;
    dto: VerifyPaymentDto;
  }) {
    const { org, userId, dto } = params;

    const existing = await this.prisma.paymentTransaction.findUnique({
      where: { razorpayOrderId: dto.razorpayOrderId },
    });

    if (!existing || existing.organizationId !== org.organizationId) {
      throw new NotFoundException(
        'Payment transaction not found for this organization',
      );
    }

    // Only CAPTURED transactions may short-circuit as settled & deduplicated.
    if (existing.status === PaymentTransactionStatus.CAPTURED) {
      if (existing.razorpayPaymentId === dto.razorpayPaymentId) {
        return {
          verified: true,
          captured: true,
          deduplicated: true,
          transactionId: existing.id,
          razorpayOrderId: existing.razorpayOrderId,
          razorpayPaymentId: existing.razorpayPaymentId,
          status: existing.status,
          amountPaise: existing.amountPaise,
          currency: existing.currency,
          capturedAt: existing.capturedAt,
        };
      }
      throw new ConflictException(
        'This order has already been settled with another payment',
      );
    }

    if (
      existing.status === PaymentTransactionStatus.REFUNDED ||
      existing.status === PaymentTransactionStatus.FAILED ||
      existing.status === PaymentTransactionStatus.EXPIRED
    ) {
      throw new ConflictException(
        `Payment transaction in status "${existing.status}" cannot be verified`,
      );
    }

    if (
      (existing.status === PaymentTransactionStatus.CREATED ||
        existing.status === PaymentTransactionStatus.ATTEMPTED) &&
      existing.expiresAt &&
      existing.expiresAt <= new Date()
    ) {
      await this.prisma.paymentTransaction.updateMany({
        where: {
          id: existing.id,
          status: {
            in: [
              PaymentTransactionStatus.CREATED,
              PaymentTransactionStatus.ATTEMPTED,
            ],
          },
        },
        data: { status: PaymentTransactionStatus.EXPIRED },
      });
      throw new ConflictException(
        'Checkout order has expired. Please create a new checkout order.',
      );
    }

    const signatureValid = this.razorpayClient.verifyCheckoutSignature({
      orderId: existing.razorpayOrderId,
      paymentId: dto.razorpayPaymentId,
      signature: dto.razorpaySignature,
    });

    if (!signatureValid) {
      throw new BadRequestException('Invalid Razorpay payment signature');
    }

    // Confirm authoritative state with Razorpay API outside DB transaction.
    const providerPayment = await this.razorpayClient.fetchPayment(
      dto.razorpayPaymentId,
    );

    if (
      providerPayment.id !== dto.razorpayPaymentId ||
      providerPayment.order_id !== existing.razorpayOrderId
    ) {
      throw new BadRequestException(
        'Provider payment does not match the expected Razorpay order',
      );
    }

    if (providerPayment.amount !== existing.amountPaise) {
      throw new ConflictException(
        'Provider payment amount does not match the expected plan order amount',
      );
    }

    const providerCurrency = (providerPayment.currency ?? '').trim().toUpperCase();
    if (providerCurrency !== existing.currency.trim().toUpperCase()) {
      throw new ConflictException(
        'Provider payment currency does not match the expected order currency',
      );
    }

    const providerStatus = (providerPayment.status ?? '').trim().toLowerCase();
    const now = new Date();

    if (providerStatus === 'failed') {
      await this.recordFailedAttempt(existing, providerPayment, now);
      throw new BadRequestException(
        'Provider reports that this payment attempt failed',
      );
    }

    if (providerStatus !== 'captured' && providerStatus !== 'authorized') {
      throw new ConflictException(
        `Payment is currently "${providerStatus || 'unknown'}" and cannot be verified yet`,
      );
    }

    const nextTxStatus =
      providerStatus === 'captured'
        ? PaymentTransactionStatus.CAPTURED
        : PaymentTransactionStatus.AUTHORIZED;
    const nextAttemptStatus =
      providerStatus === 'captured'
        ? PaymentAttemptStatus.CAPTURED
        : PaymentAttemptStatus.AUTHORIZED;

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as PrismaService).$queryRaw === 'function') {
        await (tx as PrismaService).$queryRaw`
          SELECT id FROM "PaymentTransaction" WHERE id = ${existing.id}::uuid FOR UPDATE
        `;
      }

      const locked = await tx.paymentTransaction.findUniqueOrThrow({
        where: { id: existing.id },
      });

      if (
        locked.status === PaymentTransactionStatus.REFUNDED ||
        locked.status === PaymentTransactionStatus.FAILED ||
        locked.status === PaymentTransactionStatus.EXPIRED
      ) {
        throw new ConflictException(
          `Payment transaction in status "${locked.status}" cannot be verified`,
        );
      }

      if (locked.status === PaymentTransactionStatus.CAPTURED) {
        if (locked.razorpayPaymentId === dto.razorpayPaymentId) {
          return { transaction: locked, deduplicated: true };
        }
        throw new ConflictException(
          'This order has already been settled with another payment',
        );
      }

      // If still AUTHORIZED with the same paymentId and provider is still authorized,
      // treat safely as idempotent authorized state (never implies captured/subscription eligibility).
      if (
        locked.status === PaymentTransactionStatus.AUTHORIZED &&
        nextTxStatus === PaymentTransactionStatus.AUTHORIZED &&
        locked.razorpayPaymentId === dto.razorpayPaymentId
      ) {
        return { transaction: locked, deduplicated: true };
      }

      const updatedTx = await tx.paymentTransaction.update({
        where: { id: locked.id },
        data: {
          status: nextTxStatus,
          razorpayPaymentId: dto.razorpayPaymentId,
          failureCode: null,
          failureReason: null,
          capturedAt:
            nextTxStatus === PaymentTransactionStatus.CAPTURED
              ? (locked.capturedAt ?? now)
              : locked.capturedAt,
        },
      });

      await tx.paymentAttempt.upsert({
        where: { razorpayPaymentId: dto.razorpayPaymentId },
        create: {
          paymentTransactionId: locked.id,
          organizationId: org.organizationId,
          provider: PaymentProvider.RAZORPAY,
          razorpayPaymentId: dto.razorpayPaymentId,
          status: nextAttemptStatus,
          method: asNonEmptyString(providerPayment.method),
          amountPaise: providerPayment.amount,
          currency: providerCurrency,
          authorizedAt: now,
          capturedAt:
            nextAttemptStatus === PaymentAttemptStatus.CAPTURED ? now : null,
        },
        update: {
          status: nextAttemptStatus,
          method: asNonEmptyString(providerPayment.method),
          failureCode: null,
          failureReason: null,
          capturedAt:
            nextAttemptStatus === PaymentAttemptStatus.CAPTURED ? now : undefined,
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.USER,
          userId,
          organizationId: org.organizationId,
          action:
            nextTxStatus === PaymentTransactionStatus.CAPTURED
              ? 'PAYMENT_CAPTURED_VERIFIED'
              : 'PAYMENT_AUTHORIZED_VERIFIED',
          resourceType: 'PaymentTransaction',
          resourceId: locked.id,
          metadata: {
            razorpayOrderId: locked.razorpayOrderId,
            razorpayPaymentId: dto.razorpayPaymentId,
            providerStatus,
            transactionStatus: nextTxStatus,
          },
        },
        tx,
      );

      return { transaction: updatedTx, deduplicated: false };
    });

    return {
      verified: true,
      captured:
        result.transaction.status === PaymentTransactionStatus.CAPTURED,
      deduplicated: result.deduplicated,
      transactionId: result.transaction.id,
      razorpayOrderId: result.transaction.razorpayOrderId,
      razorpayPaymentId: result.transaction.razorpayPaymentId,
      status: result.transaction.status,
      amountPaise: result.transaction.amountPaise,
      currency: result.transaction.currency,
      capturedAt: result.transaction.capturedAt,
    };
  }

  async ingestRazorpayWebhook(params: {
    rawBody: Buffer | undefined;
    signatureHeader: string | string[] | undefined;
    eventIdHeader: string | string[] | undefined;
  }) {
    const rawBody = params.rawBody;
    if (!rawBody || !Buffer.isBuffer(rawBody) || rawBody.byteLength === 0) {
      throw new BadRequestException('Missing raw webhook request body');
    }

    if (rawBody.byteLength > MAX_WEBHOOK_PAYLOAD_BYTES) {
      throw new PayloadTooLargeException(
        'Webhook payload exceeds maximum allowed size',
      );
    }

    const signature = Array.isArray(params.signatureHeader)
      ? params.signatureHeader[0]
      : params.signatureHeader;

    if (!asNonEmptyString(signature)) {
      throw new UnauthorizedException('Missing X-Razorpay-Signature header');
    }

    const signatureValid = this.razorpayClient.verifyWebhookSignature(
      rawBody,
      signature!.trim(),
    );
    if (!signatureValid) {
      throw new UnauthorizedException('Invalid X-Razorpay-Signature header');
    }

    const rawEventId = Array.isArray(params.eventIdHeader)
      ? params.eventIdHeader[0]
      : params.eventIdHeader;
    const externalEventId = asNonEmptyString(rawEventId);
    if (!externalEventId) {
      throw new BadRequestException('Missing X-Razorpay-Event-Id header');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Malformed JSON webhook payload');
    }

    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.payload)) {
      throw new BadRequestException('Invalid Razorpay webhook payload structure');
    }

    const eventType = asNonEmptyString(parsed.event);
    if (!eventType) {
      throw new BadRequestException('Missing Razorpay webhook event type');
    }

    const payload = parsed.payload;
    const paymentEntity =
      isPlainRecord(payload.payment) && isPlainRecord(payload.payment.entity)
        ? payload.payment.entity
        : null;
    const orderEntity =
      isPlainRecord(payload.order) && isPlainRecord(payload.order.entity)
        ? payload.order.entity
        : null;

    const razorpayPaymentId = paymentEntity
      ? asNonEmptyString(paymentEntity.id)
      : null;
    const razorpayOrderId =
      (orderEntity ? asNonEmptyString(orderEntity.id) : null) ??
      (paymentEntity ? asNonEmptyString(paymentEntity.order_id) : null);

    const payloadHash = createHash('sha256').update(rawBody).digest('hex');
    const sanitizedPayload = sanitizeRazorpayWebhookPayload(
      parsed,
    ) as Prisma.InputJsonValue;

    try {
      await this.prisma.paymentWebhookEvent.create({
        data: {
          provider: PaymentProvider.RAZORPAY,
          externalEventId,
          eventType,
          razorpayOrderId,
          razorpayPaymentId,
          signatureVerified: true,
          payloadHash,
          sanitizedPayload,
          status: WebhookProcessingStatus.RECEIVED,
        },
      });

      return {
        received: true,
        deduplicated: false,
        eventId: externalEventId,
        eventType,
        status: WebhookProcessingStatus.RECEIVED,
      };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return {
          received: true,
          deduplicated: true,
          eventId: externalEventId,
          eventType,
        };
      }
      throw error;
    }
  }

  private async recordFailedAttempt(
    transaction: {
      id: string;
      organizationId: string;
      status: PaymentTransactionStatus;
    },
    providerPayment: {
      id: string;
      amount: number;
      currency: string;
      method?: string | null;
      error_code?: string | null;
      error_description?: string | null;
      error_source?: string | null;
      error_step?: string | null;
    },
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as PrismaService).$queryRaw === 'function') {
        await (tx as PrismaService).$queryRaw`
          SELECT id FROM "PaymentTransaction" WHERE id = ${transaction.id}::uuid FOR UPDATE
        `;
      }

      const locked = await tx.paymentTransaction.findUniqueOrThrow({
        where: { id: transaction.id },
      });

      if (locked.status === PaymentTransactionStatus.CREATED) {
        await tx.paymentTransaction.update({
          where: { id: locked.id },
          data: {
            status: PaymentTransactionStatus.ATTEMPTED,
            failureCode: asNonEmptyString(providerPayment.error_code),
            failureReason: asNonEmptyString(providerPayment.error_description),
          },
        });
      }

      await tx.paymentAttempt.upsert({
        where: { razorpayPaymentId: providerPayment.id },
        create: {
          paymentTransactionId: locked.id,
          organizationId: locked.organizationId,
          provider: PaymentProvider.RAZORPAY,
          razorpayPaymentId: providerPayment.id,
          status: PaymentAttemptStatus.FAILED,
          method: asNonEmptyString(providerPayment.method),
          amountPaise: providerPayment.amount,
          currency: (providerPayment.currency ?? 'INR').trim().toUpperCase(),
          failureCode: asNonEmptyString(providerPayment.error_code),
          failureReason: asNonEmptyString(providerPayment.error_description),
          failureSource: asNonEmptyString(providerPayment.error_source),
          failureStep: asNonEmptyString(providerPayment.error_step),
          failedAt: now,
        },
        update: {
          status: PaymentAttemptStatus.FAILED,
          failureCode: asNonEmptyString(providerPayment.error_code),
          failureReason: asNonEmptyString(providerPayment.error_description),
          failedAt: now,
        },
      });
    });
  }

  private formatDeduplicatedCheckoutResponse(
    tx: {
      id: string;
      razorpayOrderId: string;
      amountPaise: number;
      currency: string;
      receipt: string;
      purpose: PaymentPurpose;
      status: PaymentTransactionStatus;
      expiresAt: Date | null;
    },
    keyId: string,
  ) {
    if (
      tx.status === PaymentTransactionStatus.CAPTURED ||
      tx.status === PaymentTransactionStatus.REFUNDED ||
      tx.status === PaymentTransactionStatus.EXPIRED ||
      tx.status === PaymentTransactionStatus.FAILED ||
      (tx.expiresAt && tx.expiresAt <= new Date())
    ) {
      throw new ConflictException(
        'Checkout idempotency key cannot be reused for a finalized or expired transaction',
      );
    }

    return {
      transactionId: tx.id,
      razorpayOrderId: tx.razorpayOrderId,
      amountPaise: tx.amountPaise,
      currency: tx.currency,
      keyId,
      receipt: tx.receipt,
      purpose: tx.purpose,
      status: tx.status,
      deduplicated: true,
    };
  }
}
