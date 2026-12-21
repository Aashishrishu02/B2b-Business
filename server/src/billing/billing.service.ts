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
  InvoiceStatus,
  PaymentAttemptStatus,
  PaymentProvider,
  PaymentPurpose,
  PaymentTransactionStatus,
  PlanInterval,
  SubscriptionStatus,
  WebhookProcessingStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import {
  CancelSubscriptionDto,
  ChangePlanDto,
  CreateCheckoutDto,
  QueryAdminSubscriptionsDto,
  QueryAdminWebhooksDto,
  QueryBillingListDto,
  ReconcilePaymentDto,
  VerifyPaymentDto,
} from './dto/billing.dto.js';
import {
  buildInvoicePdfBuffer,
  generateInvoiceNumber,
} from './invoice-pdf.util.js';
import { RazorpayClientService } from './razorpay-client.service.js';

export const MAX_WEBHOOK_PAYLOAD_BYTES = 100 * 1024;
export const BILLING_GRACE_PERIOD_DAYS = 7;
export const BILLING_MODE = 'MANUAL_ORDER' as const;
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
      billingMode: BILLING_MODE,
      gracePeriodDays: BILLING_GRACE_PERIOD_DAYS,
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

      let settledSubscription: { id: string; status: SubscriptionStatus } | null =
        null;
      let issuedInvoice: { id: string; invoiceNumber: string } | null = null;

      if (nextTxStatus === PaymentTransactionStatus.CAPTURED) {
        const settlement = await this.settleCapturedSubscriptionAndInvoice(
          tx,
          updatedTx,
          dto.razorpayPaymentId,
          now,
        );
        settledSubscription = settlement.subscription;
        issuedInvoice = settlement.invoice;
      }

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
            ...(settledSubscription
              ? { subscriptionId: settledSubscription.id }
              : {}),
            ...(issuedInvoice ? { invoiceNumber: issuedInvoice.invoiceNumber } : {}),
          },
        },
        tx,
      );

      return {
        transaction: settledSubscription
          ? { ...updatedTx, subscriptionId: settledSubscription.id }
          : updatedTx,
        subscription: settledSubscription,
        invoice: issuedInvoice,
        deduplicated: false,
      };
    });

    return {
      verified: true,
      captured:
        result.transaction.status === PaymentTransactionStatus.CAPTURED,
      deduplicated: result.deduplicated,
      transactionId: result.transaction.id,
      subscriptionId: result.transaction.subscriptionId ?? null,
      invoiceId: result.invoice?.id ?? null,
      invoiceNumber: result.invoice?.invoiceNumber ?? null,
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
      const created = await this.prisma.paymentWebhookEvent.create({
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

      // Immediately process webhook event after durable persistence.
      // If processing fails, keep status=FAILED with lastError for retry without dropping the event.
      let finalStatus: WebhookProcessingStatus =
        WebhookProcessingStatus.RECEIVED;
      if (created?.id) {
        const processed = await this.processWebhookEvent(created.id).catch(
          (err) => {
            this.logger.warn(
              `Webhook event ${externalEventId} persisted but processing failed: ${err instanceof Error ? err.message : 'unknown error'}`,
            );
            return null;
          },
        );
        if (processed) {
          finalStatus = processed.status;
        }
      }

      return {
        received: true,
        deduplicated: false,
        eventId: externalEventId,
        eventType,
        status: finalStatus,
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

  private async settleCapturedSubscriptionAndInvoice(
    tx: Prisma.TransactionClient,
    paymentTx: {
      id: string;
      organizationId: string;
      subscriptionId: string | null;
      planId: string;
      purpose: PaymentPurpose;
      razorpayOrderId: string;
      amountPaise: number;
      currency: string;
      periodDays: number;
    },
    razorpayPaymentId: string,
    now: Date,
  ): Promise<{
    subscription: { id: string; status: SubscriptionStatus } | null;
    invoice: { id: string; invoiceNumber: string } | null;
  }> {
    if (
      typeof tx.subscription?.findFirst !== 'function' ||
      typeof tx.subscription?.create !== 'function'
    ) {
      return { subscription: null, invoice: null };
    }

    const [plan, organization] = await Promise.all([
      typeof tx.plan?.findUnique === 'function'
        ? tx.plan.findUnique({
            where: { id: paymentTx.planId },
            select: { id: true, name: true, code: true, interval: true },
          })
        : Promise.resolve(null),
      typeof tx.organization?.findUnique === 'function'
        ? tx.organization.findUnique({
            where: { id: paymentTx.organizationId },
            select: { name: true, contactName: true, contactEmail: true },
          })
        : Promise.resolve(null),
    ]);

    const periodMs = Math.max(1, paymentTx.periodDays) * 86400 * 1000;
    const currentSub = await tx.subscription.findFirst({
      where: {
        organizationId: paymentTx.organizationId,
        status: {
          in: [
            SubscriptionStatus.ACTIVE,
            SubscriptionStatus.TRIALING,
            SubscriptionStatus.PAST_DUE,
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    let settledSub: {
      id: string;
      status: SubscriptionStatus;
      currentPeriodStart: Date;
      currentPeriodEnd: Date;
    };

    if (
      paymentTx.purpose === PaymentPurpose.RENEWAL &&
      currentSub &&
      currentSub.planId === paymentTx.planId
    ) {
      const anchorStart =
        currentSub.currentPeriodEnd && currentSub.currentPeriodEnd > now
          ? currentSub.currentPeriodEnd
          : now;
      const nextPeriodEnd = new Date(anchorStart.getTime() + periodMs);
      settledSub = await tx.subscription.update({
        where: { id: currentSub.id },
        data: {
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart:
            currentSub.currentPeriodEnd && currentSub.currentPeriodEnd > now
              ? currentSub.currentPeriodStart
              : now,
          currentPeriodEnd: nextPeriodEnd,
          endDate: null,
          pastDueAt: null,
          gracePeriodEndsAt: null,
          expiredAt: null,
          canceledAt: null,
          cancelAtPeriodEnd: false,
          cancellationReason: null,
          scheduledPlanId: null,
          lastRenewedAt: now,
          renewalCount: (currentSub.renewalCount ?? 0) + 1,
        },
      });
    } else {
      if (currentSub) {
        const cancelReason =
          paymentTx.purpose === PaymentPurpose.PLAN_UPGRADE
            ? `Upgraded to ${plan?.name ?? paymentTx.planId}`
            : paymentTx.purpose === PaymentPurpose.RENEWAL
              ? `Renewed on ${plan?.name ?? paymentTx.planId}`
              : `Replaced by paid subscription (${plan?.name ?? paymentTx.planId})`;

        await tx.subscription.updateMany({
          where: {
            organizationId: paymentTx.organizationId,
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
            cancelAtPeriodEnd: false,
            scheduledPlanId: null,
            cancellationReason: cancelReason,
          },
        });
      }

      settledSub = await tx.subscription.create({
        data: {
          organizationId: paymentTx.organizationId,
          planId: paymentTx.planId,
          status: SubscriptionStatus.ACTIVE,
          startDate: now,
          currentPeriodStart: now,
          currentPeriodEnd: new Date(now.getTime() + periodMs),
          lastRenewedAt: now,
          renewalCount: paymentTx.purpose === PaymentPurpose.RENEWAL ? 1 : 0,
        },
      });
    }

    await tx.paymentTransaction.update({
      where: { id: paymentTx.id },
      data: { subscriptionId: settledSub.id },
    });

    let invoiceRecord: { id: string; invoiceNumber: string } | null = null;
    if (typeof tx.invoice?.findUnique === 'function') {
      const existingInv = await tx.invoice.findUnique({
        where: { paymentTransactionId: paymentTx.id },
        select: { id: true, invoiceNumber: true },
      });

      if (existingInv) {
        invoiceRecord = existingInv;
      } else {
        const purposeLabel =
          paymentTx.purpose === PaymentPurpose.PLAN_UPGRADE
            ? 'Plan upgrade'
            : paymentTx.purpose === PaymentPurpose.RENEWAL
              ? 'Manual renewal'
              : 'Subscription activation';
        invoiceRecord = await tx.invoice.create({
          data: {
            invoiceNumber: generateInvoiceNumber(now),
            organizationId: paymentTx.organizationId,
            subscriptionId: settledSub.id,
            paymentTransactionId: paymentTx.id,
            planId: paymentTx.planId,
            status: InvoiceStatus.PAID,
            amountPaise: paymentTx.amountPaise,
            subtotalPaise: paymentTx.amountPaise,
            taxPaise: 0,
            currency: paymentTx.currency,
            description: `${plan?.name ?? 'Subscription'} — ${purposeLabel} (${paymentTx.periodDays} days)`,
            billingName: organization?.contactName ?? organization?.name ?? null,
            billingEmail: organization?.contactEmail ?? null,
            periodStart: settledSub.currentPeriodStart,
            periodEnd: settledSub.currentPeriodEnd,
            razorpayOrderId: paymentTx.razorpayOrderId,
            razorpayPaymentId,
            issuedAt: now,
          },
          select: { id: true, invoiceNumber: true },
        });
      }
    }

    return {
      subscription: { id: settledSub.id, status: settledSub.status },
      invoice: invoiceRecord,
    };
  }

  async processWebhookEvent(webhookEventId: string) {
    const event = await this.prisma.paymentWebhookEvent.findUnique({
      where: { id: webhookEventId },
    });
    if (!event) {
      throw new NotFoundException('Webhook event not found');
    }
    if (
      event.status === WebhookProcessingStatus.PROCESSED ||
      event.status === WebhookProcessingStatus.IGNORED
    ) {
      return { eventId: event.id, status: event.status, deduplicated: true };
    }
    if (!event.signatureVerified) {
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: {
          status: WebhookProcessingStatus.FAILED,
          lastError: 'Signature not verified',
          processingAttempts: { increment: 1 },
        },
      });
      throw new UnauthorizedException('Cannot process unverified webhook event');
    }

    const payload = isPlainRecord(event.sanitizedPayload)
      ? event.sanitizedPayload
      : {};
    const payment = isPlainRecord(payload.payment) ? payload.payment : null;
    const order = isPlainRecord(payload.order) ? payload.order : null;
    const refund = isPlainRecord(payload.refund) ? payload.refund : null;
    const now = new Date();

    await this.prisma.paymentWebhookEvent.update({
      where: { id: event.id },
      data: {
        status: WebhookProcessingStatus.PROCESSING,
        processingAttempts: { increment: 1 },
      },
    });

    try {
      const eventType = event.eventType.trim().toLowerCase();

      if (eventType === 'payment.authorized') {
        const orderId =
          event.razorpayOrderId ?? asNonEmptyString(payment?.order_id);
        const paymentId =
          event.razorpayPaymentId ?? asNonEmptyString(payment?.id);
        if (!orderId || !paymentId) {
          return this.finalizeWebhook(
            event.id,
            WebhookProcessingStatus.IGNORED,
            'Missing order/payment identifier',
          );
        }
        await this.prisma.$transaction(async (tx) => {
          const row = await tx.paymentTransaction.findUnique({
            where: { razorpayOrderId: orderId },
          });
          if (!row) return;
          if (
            row.status === PaymentTransactionStatus.CAPTURED ||
            row.status === PaymentTransactionStatus.REFUNDED
          ) {
            return;
          }
          await tx.paymentTransaction.update({
            where: { id: row.id },
            data: {
              status: PaymentTransactionStatus.AUTHORIZED,
              razorpayPaymentId: paymentId,
            },
          });
          await tx.paymentAttempt.upsert({
            where: { razorpayPaymentId: paymentId },
            create: {
              paymentTransactionId: row.id,
              organizationId: row.organizationId,
              provider: PaymentProvider.RAZORPAY,
              razorpayPaymentId: paymentId,
              status: PaymentAttemptStatus.AUTHORIZED,
              method: asNonEmptyString(payment?.method),
              amountPaise:
                typeof payment?.amount === 'number'
                  ? payment.amount
                  : row.amountPaise,
              currency:
                asNonEmptyString(payment?.currency)?.toUpperCase() ??
                row.currency,
              authorizedAt: now,
            },
            update: {
              status: PaymentAttemptStatus.AUTHORIZED,
              method: asNonEmptyString(payment?.method),
            },
          });
        });
        return this.finalizeWebhook(event.id, WebhookProcessingStatus.PROCESSED);
      }

      if (eventType === 'payment.captured' || eventType === 'order.paid') {
        const orderId =
          event.razorpayOrderId ??
          asNonEmptyString(payment?.order_id) ??
          asNonEmptyString(order?.id);
        const paymentId =
          event.razorpayPaymentId ?? asNonEmptyString(payment?.id);

        if (!orderId) {
          return this.finalizeWebhook(
            event.id,
            WebhookProcessingStatus.IGNORED,
            'Missing order identifier',
          );
        }

        const outcome = await this.prisma.$transaction(async (tx) => {
          const row = await tx.paymentTransaction.findUnique({
            where: { razorpayOrderId: orderId },
          });
          if (!row) {
            return { status: WebhookProcessingStatus.IGNORED, reason: 'Order not found locally' };
          }

          if (typeof (tx as PrismaService).$queryRaw === 'function') {
            await (tx as PrismaService).$queryRaw`
              SELECT id FROM "PaymentTransaction" WHERE id = ${row.id}::uuid FOR UPDATE
            `;
          }

          const locked = await tx.paymentTransaction.findUniqueOrThrow({
            where: { id: row.id },
          });

          const expectedAmount =
            typeof payment?.amount === 'number'
              ? payment.amount
              : typeof order?.amount_paid === 'number'
                ? order.amount_paid
                : typeof order?.amount === 'number'
                  ? order.amount
                  : locked.amountPaise;
          const expectedCurrency = (
            asNonEmptyString(payment?.currency) ??
            asNonEmptyString(order?.currency) ??
            locked.currency
          ).toUpperCase();

          if (expectedAmount !== locked.amountPaise) {
            throw new ConflictException(
              `Webhook amount mismatch for order ${orderId}: expected ${locked.amountPaise}, got ${expectedAmount}`,
            );
          }
          if (expectedCurrency !== locked.currency.toUpperCase()) {
            throw new ConflictException(
              `Webhook currency mismatch for order ${orderId}: expected ${locked.currency}, got ${expectedCurrency}`,
            );
          }

          if (locked.status === PaymentTransactionStatus.REFUNDED) {
            return { status: WebhookProcessingStatus.IGNORED, reason: 'Transaction already refunded' };
          }

          const effectivePaymentId = paymentId ?? locked.razorpayPaymentId;
          if (!effectivePaymentId) {
            throw new BadRequestException(
              `Webhook ${eventType} missing paymentId for order ${orderId}`,
            );
          }

          if (
            locked.status === PaymentTransactionStatus.CAPTURED &&
            locked.subscriptionId
          ) {
            if (
              locked.razorpayPaymentId &&
              locked.razorpayPaymentId !== effectivePaymentId
            ) {
              throw new ConflictException(
                'Order already settled with another payment ID',
              );
            }
            return { status: WebhookProcessingStatus.PROCESSED };
          }

          const updatedTx = await tx.paymentTransaction.update({
            where: { id: locked.id },
            data: {
              status: PaymentTransactionStatus.CAPTURED,
              razorpayPaymentId: effectivePaymentId,
              failureCode: null,
              failureReason: null,
              capturedAt: locked.capturedAt ?? now,
            },
          });

          await tx.paymentAttempt.upsert({
            where: { razorpayPaymentId: effectivePaymentId },
            create: {
              paymentTransactionId: locked.id,
              organizationId: locked.organizationId,
              provider: PaymentProvider.RAZORPAY,
              razorpayPaymentId: effectivePaymentId,
              status: PaymentAttemptStatus.CAPTURED,
              method: asNonEmptyString(payment?.method),
              amountPaise: locked.amountPaise,
              currency: locked.currency,
              authorizedAt: now,
              capturedAt: now,
            },
            update: {
              status: PaymentAttemptStatus.CAPTURED,
              method: asNonEmptyString(payment?.method),
              failureCode: null,
              failureReason: null,
              capturedAt: now,
            },
          });

          const settlement = await this.settleCapturedSubscriptionAndInvoice(
            tx,
            updatedTx,
            effectivePaymentId,
            now,
          );

          await this.auditService.record(
            {
              actorType: AuditActorType.SYSTEM,
              organizationId: locked.organizationId,
              action: 'PAYMENT_WEBHOOK_CAPTURED_SETTLED',
              resourceType: 'PaymentTransaction',
              resourceId: locked.id,
              metadata: {
                eventType,
                externalEventId: event.externalEventId,
                razorpayOrderId: orderId,
                razorpayPaymentId: effectivePaymentId,
                subscriptionId: settlement.subscription?.id ?? null,
                invoiceNumber: settlement.invoice?.invoiceNumber ?? null,
              },
            },
            tx,
          );

          return { status: WebhookProcessingStatus.PROCESSED };
        });

        return this.finalizeWebhook(event.id, outcome.status, outcome.reason);
      }

      if (eventType === 'payment.failed') {
        const orderId =
          event.razorpayOrderId ?? asNonEmptyString(payment?.order_id);
        const paymentId =
          event.razorpayPaymentId ?? asNonEmptyString(payment?.id);
        if (!orderId || !paymentId) {
          return this.finalizeWebhook(
            event.id,
            WebhookProcessingStatus.IGNORED,
            'Missing order/payment identifier',
          );
        }

        const row = await this.prisma.paymentTransaction.findUnique({
          where: { razorpayOrderId: orderId },
        });
        if (!row) {
          return this.finalizeWebhook(
            event.id,
            WebhookProcessingStatus.IGNORED,
            'Order not found locally',
          );
        }
        await this.recordFailedAttempt(
          row,
          {
            id: paymentId,
            amount:
              typeof payment?.amount === 'number'
                ? payment.amount
                : row.amountPaise,
            currency:
              asNonEmptyString(payment?.currency)?.toUpperCase() ??
              row.currency,
            method: asNonEmptyString(payment?.method),
            error_code: asNonEmptyString(payment?.error_code),
            error_description: asNonEmptyString(payment?.error_description),
            error_source: asNonEmptyString(payment?.error_source),
            error_step: asNonEmptyString(payment?.error_step),
          },
          now,
        );
        return this.finalizeWebhook(event.id, WebhookProcessingStatus.PROCESSED);
      }

      if (eventType === 'refund.created' || eventType === 'refund.processed') {
        const paymentId =
          asNonEmptyString(refund?.payment_id) ??
          event.razorpayPaymentId ??
          asNonEmptyString(payment?.id);
        if (!paymentId) {
          return this.finalizeWebhook(
            event.id,
            WebhookProcessingStatus.IGNORED,
            'Missing payment_id for refund',
          );
        }

        await this.prisma.$transaction(async (tx) => {
          const row = await tx.paymentTransaction.findUnique({
            where: { razorpayPaymentId: paymentId },
          });
          if (!row) return;
          if (row.status === PaymentTransactionStatus.REFUNDED) return;

          await tx.paymentTransaction.update({
            where: { id: row.id },
            data: { status: PaymentTransactionStatus.REFUNDED },
          });
          await tx.paymentAttempt.updateMany({
            where: { razorpayPaymentId: paymentId },
            data: { status: PaymentAttemptStatus.REFUNDED },
          });
          if (typeof tx.invoice?.updateMany === 'function') {
            await tx.invoice.updateMany({
              where: { paymentTransactionId: row.id },
              data: { status: InvoiceStatus.REFUNDED, refundedAt: now },
            });
          }
          await this.auditService.record(
            {
              actorType: AuditActorType.SYSTEM,
              organizationId: row.organizationId,
              action: 'PAYMENT_WEBHOOK_REFUNDED',
              resourceType: 'PaymentTransaction',
              resourceId: row.id,
              metadata: {
                eventType,
                externalEventId: event.externalEventId,
                razorpayPaymentId: paymentId,
                refundId: asNonEmptyString(refund?.id),
                refundAmountPaise:
                  typeof refund?.amount === 'number' ? refund.amount : null,
              },
            },
            tx,
          );
        });
        return this.finalizeWebhook(event.id, WebhookProcessingStatus.PROCESSED);
      }

      return this.finalizeWebhook(
        event.id,
        WebhookProcessingStatus.IGNORED,
        `Unhandled event type: ${eventType}`,
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message.slice(0, 500) : 'Processing failed';
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: {
          status: WebhookProcessingStatus.FAILED,
          lastError: message,
        },
      });
      throw error;
    }
  }

  private async finalizeWebhook(
    id: string,
    status: WebhookProcessingStatus,
    note?: string,
  ) {
    await this.prisma.paymentWebhookEvent.update({
      where: { id },
      data: {
        status,
        lastError: note ?? null,
        processedAt: new Date(),
      },
    });
    return { eventId: id, status, deduplicated: false };
  }

  async cancelOrganizationSubscription(params: {
    org: OrganizationContext;
    userId: string;
    dto: CancelSubscriptionDto;
  }) {
    const sub = await this.subscriptionsService.getOrganizationSubscription(
      params.org.organizationId,
    );
    if (!sub) {
      throw new NotFoundException('No active subscription found to cancel');
    }

    const now = new Date();
    const immediate = Boolean(params.dto.immediate);
    const reason = asNonEmptyString(params.dto.reason);

    const updated = await this.prisma.$transaction(async (tx) => {
      const rec = await tx.subscription.update({
        where: { id: sub.id },
        data: immediate
          ? {
              status: SubscriptionStatus.CANCELED,
              canceledAt: now,
              endDate: now,
              cancelAtPeriodEnd: false,
              scheduledPlanId: null,
              cancellationReason: reason ?? 'Canceled immediately by organization',
            }
          : {
              cancelAtPeriodEnd: true,
              canceledAt: now,
              scheduledPlanId: null,
              cancellationReason:
                reason ?? 'Scheduled to cancel at end of billing period',
            },
        include: {
          plan: { include: { limits: { orderBy: { metricType: 'asc' } } } },
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.USER,
          userId: params.userId,
          organizationId: params.org.organizationId,
          action: immediate
            ? 'SUBSCRIPTION_CANCELED_IMMEDIATELY'
            : 'SUBSCRIPTION_CANCEL_SCHEDULED',
          resourceType: 'Subscription',
          resourceId: rec.id,
          metadata: { immediate, reason },
        },
        tx,
      );
      return rec;
    });

    return updated;
  }

  async resumeOrganizationSubscription(params: {
    org: OrganizationContext;
    userId: string;
  }) {
    const sub = await this.subscriptionsService.getOrganizationSubscription(
      params.org.organizationId,
    );
    if (!sub) {
      throw new NotFoundException('No active subscription found');
    }
    if (sub.status !== SubscriptionStatus.ACTIVE || !sub.cancelAtPeriodEnd) {
      throw new BadRequestException(
        'Subscription is not scheduled for cancellation',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const rec = await tx.subscription.update({
        where: { id: sub.id },
        data: {
          cancelAtPeriodEnd: false,
          canceledAt: null,
          cancellationReason: null,
        },
        include: {
          plan: { include: { limits: { orderBy: { metricType: 'asc' } } } },
        },
      });

      await this.auditService.record(
        {
          actorType: AuditActorType.USER,
          userId: params.userId,
          organizationId: params.org.organizationId,
          action: 'SUBSCRIPTION_CANCELLATION_RESUMED',
          resourceType: 'Subscription',
          resourceId: rec.id,
        },
        tx,
      );
      return rec;
    });

    return updated;
  }

  async requestPlanChange(params: {
    org: OrganizationContext;
    userId: string;
    dto: ChangePlanDto;
  }) {
    const targetPlan = await this.prisma.plan.findUnique({
      where: { id: params.dto.planId },
      include: { limits: { orderBy: { metricType: 'asc' } } },
    });
    if (!targetPlan || !targetPlan.isActive) {
      throw new NotFoundException('Target active plan not found');
    }

    const currentSub =
      await this.subscriptionsService.getOrganizationSubscription(
        params.org.organizationId,
      );

    // No active sub -> free plan activates directly, paid plan requires checkout.
    if (!currentSub) {
      if (targetPlan.amountPaise === 0) {
        const sub = await this.subscriptionsService.assignSubscription(
          params.org.organizationId,
          { planId: targetPlan.id, status: SubscriptionStatus.ACTIVE },
        );
        return { action: 'ACTIVATED_FREE', subscription: sub };
      }
      return {
        action: 'CHECKOUT_REQUIRED',
        purpose: PaymentPurpose.INITIAL_PURCHASE,
        planId: targetPlan.id,
        amountPaise: targetPlan.amountPaise,
        currency: targetPlan.currency,
        billingRule:
          'Paid plans activate only after verified Razorpay Test Mode payment.',
      };
    }

    // Same plan -> renewal checkout if paid, else already active.
    if (currentSub.planId === targetPlan.id) {
      if (targetPlan.amountPaise === 0) {
        return {
          action: 'NO_CHANGE',
          subscription: currentSub,
          message: 'Organization is already on this free plan.',
        };
      }
      return {
        action: 'CHECKOUT_REQUIRED',
        purpose: PaymentPurpose.RENEWAL,
        planId: targetPlan.id,
        amountPaise: targetPlan.amountPaise,
        currency: targetPlan.currency,
        billingRule:
          'Manual renewal extends your current billing period from the later of today or currentPeriodEnd.',
      };
    }

    const currentDaily =
      currentSub.plan.amountPaise / resolvePeriodDays(currentSub.plan.interval);
    const targetDaily =
      targetPlan.amountPaise / resolvePeriodDays(targetPlan.interval);
    const isDowngrade =
      params.dto.mode === 'period_end' ||
      (params.dto.mode !== 'immediate' && targetDaily < currentDaily);

    if (isDowngrade) {
      const updated = await this.prisma.$transaction(async (tx) => {
        const rec = await tx.subscription.update({
          where: { id: currentSub.id },
          data: {
            scheduledPlanId: targetPlan.id,
            cancelAtPeriodEnd: false,
            canceledAt: null,
          },
          include: {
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

        await this.auditService.record(
          {
            actorType: AuditActorType.USER,
            userId: params.userId,
            organizationId: params.org.organizationId,
            action: 'SUBSCRIPTION_DOWNGRADE_SCHEDULED',
            resourceType: 'Subscription',
            resourceId: rec.id,
            metadata: {
              fromPlanId: currentSub.planId,
              toPlanId: targetPlan.id,
              effectiveAt: currentSub.currentPeriodEnd.toISOString(),
            },
          },
          tx,
        );
        return rec;
      });

      return {
        action: 'DOWNGRADE_SCHEDULED',
        subscription: updated,
        effectiveAt: currentSub.currentPeriodEnd,
        billingRule:
          'Downgrades take effect at the end of the current paid period so existing entitlements remain intact.',
      };
    }

    if (targetPlan.amountPaise === 0) {
      const sub = await this.subscriptionsService.assignSubscription(
        params.org.organizationId,
        { planId: targetPlan.id, status: SubscriptionStatus.ACTIVE },
      );
      return { action: 'ACTIVATED_FREE', subscription: sub };
    }

    return {
      action: 'CHECKOUT_REQUIRED',
      purpose: PaymentPurpose.PLAN_UPGRADE,
      planId: targetPlan.id,
      amountPaise: targetPlan.amountPaise,
      currency: targetPlan.currency,
      billingRule:
        'Upgrades take effect immediately upon verified payment capture with a new full billing cycle (no automatic proration).',
    };
  }

  async reconcileOrganizationPayment(params: {
    org: OrganizationContext;
    userId: string;
    dto: ReconcilePaymentDto;
  }) {
    const where = params.dto.transactionId
      ? { id: params.dto.transactionId }
      : params.dto.razorpayOrderId
        ? { razorpayOrderId: params.dto.razorpayOrderId }
        : params.dto.razorpayPaymentId
          ? { razorpayPaymentId: params.dto.razorpayPaymentId }
          : null;

    if (!where) {
      throw new BadRequestException(
        'Provide transactionId, razorpayOrderId, or razorpayPaymentId to reconcile',
      );
    }

    const row = await this.prisma.paymentTransaction.findFirst({ where });
    if (!row || row.organizationId !== params.org.organizationId) {
      throw new NotFoundException(
        'Payment transaction not found for this organization',
      );
    }

    return this.reconcileTransactionInternal(row.id, {
      actorType: AuditActorType.USER,
      userId: params.userId,
    });
  }

  async reconcileTransactionByAdmin(transactionId: string, adminId: string) {
    return this.reconcileTransactionInternal(transactionId, {
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: adminId,
    });
  }

  private async reconcileTransactionInternal(
    transactionId: string,
    actor: {
      actorType: AuditActorType;
      userId?: string;
      platformAdminId?: string;
    },
  ) {
    const existing = await this.prisma.paymentTransaction.findUnique({
      where: { id: transactionId },
    });
    if (!existing) {
      throw new NotFoundException('Payment transaction not found');
    }

    if (
      existing.status === PaymentTransactionStatus.CAPTURED &&
      existing.subscriptionId
    ) {
      return {
        reconciled: true,
        changed: false,
        status: existing.status,
        transactionId: existing.id,
        subscriptionId: existing.subscriptionId,
      };
    }

    if (existing.razorpayOrderId.startsWith(PENDING_INTENT_PREFIX)) {
      return {
        reconciled: false,
        changed: false,
        status: existing.status,
        transactionId: existing.id,
        message: 'Order initialization was interrupted before Razorpay returned an order ID.',
      };
    }

    const payments = existing.razorpayPaymentId
      ? [await this.razorpayClient.fetchPayment(existing.razorpayPaymentId)]
      : await this.razorpayClient.fetchOrderPayments(existing.razorpayOrderId);

    const captured = payments.find(
      (p) =>
        p.order_id === existing.razorpayOrderId &&
        (p.status ?? '').toLowerCase() === 'captured',
    );
    const now = new Date();

    if (captured) {
      if (
        captured.amount !== existing.amountPaise ||
        (captured.currency ?? '').toUpperCase() !==
          existing.currency.toUpperCase()
      ) {
        throw new ConflictException(
          'Reconciled provider payment amount or currency does not match local order',
        );
      }

      const settled = await this.prisma.$transaction(async (tx) => {
        if (typeof (tx as PrismaService).$queryRaw === 'function') {
          await (tx as PrismaService).$queryRaw`
            SELECT id FROM "PaymentTransaction" WHERE id = ${existing.id}::uuid FOR UPDATE
          `;
        }
        const locked = await tx.paymentTransaction.findUniqueOrThrow({
          where: { id: existing.id },
        });
        const updatedTx = await tx.paymentTransaction.update({
          where: { id: locked.id },
          data: {
            status: PaymentTransactionStatus.CAPTURED,
            razorpayPaymentId: captured.id,
            failureCode: null,
            failureReason: null,
            capturedAt: locked.capturedAt ?? now,
          },
        });
        await tx.paymentAttempt.upsert({
          where: { razorpayPaymentId: captured.id },
          create: {
            paymentTransactionId: locked.id,
            organizationId: locked.organizationId,
            provider: PaymentProvider.RAZORPAY,
            razorpayPaymentId: captured.id,
            status: PaymentAttemptStatus.CAPTURED,
            method: asNonEmptyString(captured.method),
            amountPaise: captured.amount,
            currency: existing.currency,
            authorizedAt: now,
            capturedAt: now,
          },
          update: {
            status: PaymentAttemptStatus.CAPTURED,
            capturedAt: now,
            failureCode: null,
            failureReason: null,
          },
        });
        const settlement = await this.settleCapturedSubscriptionAndInvoice(
          tx,
          updatedTx,
          captured.id,
          now,
        );
        await this.auditService.record(
          {
            actorType: actor.actorType,
            userId: actor.userId,
            platformAdminId: actor.platformAdminId,
            organizationId: locked.organizationId,
            action: 'PAYMENT_RECONCILED_CAPTURED',
            resourceType: 'PaymentTransaction',
            resourceId: locked.id,
            metadata: {
              razorpayOrderId: locked.razorpayOrderId,
              razorpayPaymentId: captured.id,
              subscriptionId: settlement.subscription?.id ?? null,
              invoiceNumber: settlement.invoice?.invoiceNumber ?? null,
            },
          },
          tx,
        );
        return settlement;
      });

      return {
        reconciled: true,
        changed: true,
        status: PaymentTransactionStatus.CAPTURED,
        transactionId: existing.id,
        subscriptionId: settled.subscription?.id ?? null,
        invoiceNumber: settled.invoice?.invoiceNumber ?? null,
      };
    }

    const failed = payments.find(
      (p) => (p.status ?? '').toLowerCase() === 'failed',
    );
    if (failed) {
      await this.recordFailedAttempt(existing, failed, now);
    }

    if (
      (existing.status === PaymentTransactionStatus.CREATED ||
        existing.status === PaymentTransactionStatus.ATTEMPTED) &&
      existing.expiresAt &&
      existing.expiresAt <= now
    ) {
      await this.prisma.paymentTransaction.update({
        where: { id: existing.id },
        data: { status: PaymentTransactionStatus.EXPIRED },
      });
      return {
        reconciled: true,
        changed: true,
        status: PaymentTransactionStatus.EXPIRED,
        transactionId: existing.id,
      };
    }

    return {
      reconciled: true,
      changed: Boolean(failed),
      status: failed ? PaymentTransactionStatus.ATTEMPTED : existing.status,
      transactionId: existing.id,
      message: failed
        ? 'Latest payment attempt failed; you can retry checkout.'
        : 'No captured payment found on Razorpay yet.',
    };
  }

  async runSubscriptionLifecycleSweep(now = new Date()) {
    const expiredTrials = await this.prisma.subscription.updateMany({
      where: {
        status: SubscriptionStatus.TRIALING,
        trialEndDate: { lte: now },
      },
      data: {
        status: SubscriptionStatus.EXPIRED,
        expiredAt: now,
        endDate: now,
      },
    });

    const dueActive = await this.prisma.subscription.findMany({
      where: {
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: { lte: now },
      },
      include: {
        scheduledPlan: {
          select: { id: true, name: true, interval: true, amountPaise: true },
        },
      },
      take: 200,
    });

    let canceledAtPeriodEnd = 0;
    let movedToPastDue = 0;
    let downgradedToFree = 0;

    for (const sub of dueActive) {
      if (sub.cancelAtPeriodEnd) {
        await this.prisma.subscription.update({
          where: { id: sub.id },
          data: {
            status: SubscriptionStatus.CANCELED,
            endDate: now,
            canceledAt: sub.canceledAt ?? now,
          },
        });
        canceledAtPeriodEnd += 1;
        continue;
      }

      if (sub.scheduledPlan && sub.scheduledPlan.amountPaise === 0) {
        const nextPeriodDays = resolvePeriodDays(sub.scheduledPlan.interval);
        await this.prisma.$transaction(async (tx) => {
          await tx.subscription.update({
            where: { id: sub.id },
            data: {
              status: SubscriptionStatus.CANCELED,
              endDate: now,
              canceledAt: now,
              scheduledPlanId: null,
              cancellationReason: `Downgraded to ${sub.scheduledPlan!.name}`,
            },
          });
          await tx.subscription.create({
            data: {
              organizationId: sub.organizationId,
              planId: sub.scheduledPlan!.id,
              status: SubscriptionStatus.ACTIVE,
              startDate: now,
              currentPeriodStart: now,
              currentPeriodEnd: new Date(
                now.getTime() + nextPeriodDays * 86400 * 1000,
              ),
            },
          });
        });
        downgradedToFree += 1;
        continue;
      }

      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: {
          status: SubscriptionStatus.PAST_DUE,
          pastDueAt: now,
          gracePeriodEndsAt: new Date(
            now.getTime() + BILLING_GRACE_PERIOD_DAYS * 86400 * 1000,
          ),
        },
      });
      movedToPastDue += 1;
    }

    const graceExpired = await this.prisma.subscription.updateMany({
      where: {
        status: SubscriptionStatus.PAST_DUE,
        gracePeriodEndsAt: { lte: now },
      },
      data: {
        status: SubscriptionStatus.EXPIRED,
        expiredAt: now,
        endDate: now,
      },
    });

    return {
      runAt: now.toISOString(),
      trialsExpired: expiredTrials.count,
      canceledAtPeriodEnd,
      downgradedToFree,
      movedToPastDue,
      gracePeriodsExpired: graceExpired.count,
    };
  }

  async listOrganizationPayments(
    organizationId: string,
    query: QueryBillingListDto,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.PaymentTransactionWhereInput = {
      organizationId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.paymentTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          plan: { select: { id: true, code: true, name: true, interval: true } },
          invoice: { select: { id: true, invoiceNumber: true, status: true } },
        },
      }),
      this.prisma.paymentTransaction.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async listOrganizationInvoices(
    organizationId: string,
    query: QueryBillingListDto,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.InvoiceWhereInput = { organizationId };

    const [items, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          plan: { select: { id: true, code: true, name: true, interval: true } },
        },
      }),
      this.prisma.invoice.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getOrganizationInvoice(organizationId: string, invoiceId: string) {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, organizationId },
      include: {
        organization: { select: { name: true, contactName: true, contactEmail: true } },
        plan: { select: { id: true, code: true, name: true, interval: true } },
      },
    });
    if (!invoice) {
      throw new NotFoundException('Invoice not found for this organization');
    }
    return invoice;
  }

  async downloadOrganizationInvoicePdf(organizationId: string, invoiceId: string) {
    const invoice = await this.getOrganizationInvoice(organizationId, invoiceId);
    const buffer = buildInvoicePdfBuffer({
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      issuedAt: invoice.issuedAt,
      refundedAt: invoice.refundedAt,
      billingName: invoice.billingName,
      billingEmail: invoice.billingEmail,
      organizationName: invoice.organization.name,
      planName: invoice.plan.name,
      planCode: invoice.plan.code,
      description: invoice.description,
      amountPaise: invoice.amountPaise,
      subtotalPaise: invoice.subtotalPaise,
      taxPaise: invoice.taxPaise,
      currency: invoice.currency,
      periodStart: invoice.periodStart,
      periodEnd: invoice.periodEnd,
      razorpayOrderId: invoice.razorpayOrderId,
      razorpayPaymentId: invoice.razorpayPaymentId,
    });
    return {
      filename: `${invoice.invoiceNumber}.pdf`,
      mimeType: 'application/pdf',
      buffer,
    };
  }

  async getAdminBillingOverview() {
    const [
      activeSubs,
      trialingSubs,
      pastDueSubs,
      canceledSubs,
      expiredSubs,
      capturedAgg,
      failedPayments,
      pendingWebhooks,
      failedWebhooks,
    ] = await Promise.all([
      this.prisma.subscription.count({ where: { status: SubscriptionStatus.ACTIVE } }),
      this.prisma.subscription.count({ where: { status: SubscriptionStatus.TRIALING } }),
      this.prisma.subscription.count({ where: { status: SubscriptionStatus.PAST_DUE } }),
      this.prisma.subscription.count({ where: { status: SubscriptionStatus.CANCELED } }),
      this.prisma.subscription.count({ where: { status: SubscriptionStatus.EXPIRED } }),
      this.prisma.paymentTransaction.aggregate({
        where: { status: PaymentTransactionStatus.CAPTURED },
        _sum: { amountPaise: true },
        _count: { _all: true },
      }),
      this.prisma.paymentTransaction.count({
        where: {
          status: {
            in: [PaymentTransactionStatus.FAILED, PaymentTransactionStatus.ATTEMPTED],
          },
        },
      }),
      this.prisma.paymentWebhookEvent.count({
        where: { status: WebhookProcessingStatus.RECEIVED },
      }),
      this.prisma.paymentWebhookEvent.count({
        where: { status: WebhookProcessingStatus.FAILED },
      }),
    ]);

    return {
      billingMode: BILLING_MODE,
      gateway: this.getPaymentGatewayStatus(),
      subscriptions: {
        active: activeSubs,
        trialing: trialingSubs,
        pastDue: pastDueSubs,
        canceled: canceledSubs,
        expired: expiredSubs,
      },
      payments: {
        capturedCount: capturedAgg._count._all,
        capturedRevenuePaise: capturedAgg._sum.amountPaise ?? 0,
        currency: 'INR',
        failedOrAttemptedCount: failedPayments,
      },
      webhooks: {
        pendingCount: pendingWebhooks,
        failedCount: failedWebhooks,
      },
    };
  }

  async listAdminSubscriptions(query: QueryAdminSubscriptionsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.SubscriptionWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.organizationId ? { organizationId: query.organizationId } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.subscription.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          organization: { select: { id: true, name: true, slug: true, status: true } },
          plan: {
            select: {
              id: true,
              code: true,
              name: true,
              interval: true,
              amountPaise: true,
              currency: true,
            },
          },
          scheduledPlan: {
            select: {
              id: true,
              code: true,
              name: true,
              interval: true,
              amountPaise: true,
            },
          },
        },
      }),
      this.prisma.subscription.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async listAdminPayments(query: QueryBillingListDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.PaymentTransactionWhereInput = {
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.paymentTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          organization: { select: { id: true, name: true, slug: true } },
          plan: { select: { id: true, code: true, name: true, interval: true } },
          invoice: { select: { id: true, invoiceNumber: true, status: true } },
        },
      }),
      this.prisma.paymentTransaction.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async listAdminInvoices(query: QueryBillingListDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const [items, total] = await Promise.all([
      this.prisma.invoice.findMany({
        orderBy: { issuedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          organization: { select: { id: true, name: true, slug: true } },
          plan: { select: { id: true, code: true, name: true, interval: true } },
        },
      }),
      this.prisma.invoice.count(),
    ]);

    return { items, total, page, limit };
  }

  async downloadAdminInvoicePdf(invoiceId: string) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        organization: { select: { name: true, contactName: true, contactEmail: true } },
        plan: { select: { id: true, code: true, name: true, interval: true } },
      },
    });
    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }
    const buffer = buildInvoicePdfBuffer({
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      issuedAt: invoice.issuedAt,
      refundedAt: invoice.refundedAt,
      billingName: invoice.billingName,
      billingEmail: invoice.billingEmail,
      organizationName: invoice.organization.name,
      planName: invoice.plan.name,
      planCode: invoice.plan.code,
      description: invoice.description,
      amountPaise: invoice.amountPaise,
      subtotalPaise: invoice.subtotalPaise,
      taxPaise: invoice.taxPaise,
      currency: invoice.currency,
      periodStart: invoice.periodStart,
      periodEnd: invoice.periodEnd,
      razorpayOrderId: invoice.razorpayOrderId,
      razorpayPaymentId: invoice.razorpayPaymentId,
    });
    return {
      filename: `${invoice.invoiceNumber}.pdf`,
      mimeType: 'application/pdf',
      buffer,
    };
  }

  async listAdminWebhooks(query: QueryAdminWebhooksDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.PaymentWebhookEventWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.eventType ? { eventType: query.eventType } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.paymentWebhookEvent.findMany({
        where,
        orderBy: { receivedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.paymentWebhookEvent.count({ where }),
    ]);

    return { items, total, page, limit };
  }
}
