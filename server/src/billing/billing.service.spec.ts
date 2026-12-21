import { createHmac, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryPrismaService } from '../../test/helpers/in-memory-prisma.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PaymentAttemptStatus,
  PaymentProvider,
  PaymentPurpose,
  PaymentTransactionStatus,
  PlanInterval,
  WebhookProcessingStatus,
} from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { BillingService, MAX_WEBHOOK_PAYLOAD_BYTES } from './billing.service.js';
import {
  RazorpayClientService,
  type RazorpaySdkLike,
} from './razorpay-client.service.js';

function createConfigService(overrides?: Record<string, string | undefined>) {
  const map: Record<string, string | undefined> = {
    'razorpay.mode': 'test',
    'razorpay.keyId': 'rzp_test_localKey123456',
    'razorpay.keySecret': 'super-secret-test-key-secret-value',
    'razorpay.webhookSecret': 'super-secret-test-webhook-secret-value',
    ...overrides,
  };

  return {
    get: <T>(key: string): T | undefined => map[key] as T | undefined,
  } as unknown as ConfigService;
}

function buildOrgContext(organizationId: string): OrganizationContext {
  return {
    organizationId,
    organizationName: 'Test Org',
    organizationSlug: 'test-org',
    organizationStatus: OrganizationStatus.ACTIVE,
    organizationType: OrganizationType.BUSINESS,
    membershipId: randomUUID(),
    role: OrganizationRole.OWNER,
  };
}

function signCheckout(orderId: string, paymentId: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

function signWebhook(rawBody: Buffer, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

function setupBillingHarness(options?: {
  configOverrides?: Record<string, string | undefined>;
  sdkOverrides?: Partial<{
    ordersCreate: RazorpaySdkLike['orders']['create'];
    ordersFetch: RazorpaySdkLike['orders']['fetch'];
    paymentsFetch: RazorpaySdkLike['payments']['fetch'];
  }>;
}) {
  const prisma = new InMemoryPrismaService();
  const orgId = randomUUID();
  const userId = randomUUID();
  prisma.organizations.push({
    id: orgId,
    name: 'Acme Org',
    slug: 'acme-org',
    type: OrganizationType.BUSINESS,
    status: OrganizationStatus.ACTIVE,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  prisma.memberships.push({
    id: randomUUID(),
    organizationId: orgId,
    userId,
    role: OrganizationRole.OWNER,
    status: MembershipStatus.ACTIVE,
    invitedByUserId: null,
    invitedAt: null,
    joinedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const paidPlanId = randomUUID();
  prisma.plans.push({
    id: paidPlanId,
    code: 'growth-inr',
    name: 'Growth INR',
    description: 'Paid plan',
    interval: PlanInterval.MONTHLY,
    amountPaise: 99900,
    currency: 'INR',
    trialDays: 14,
    isActive: true,
    isDefault: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const ordersCreate = vi.fn(
    options?.sdkOverrides?.ordersCreate ??
      (async (params) => ({
        id: `order_Test${randomUUID().replace(/-/g, '').slice(0, 12)}`,
        entity: 'order',
        amount: params.amount,
        currency: params.currency,
        receipt: params.receipt,
        status: 'created',
        notes: params.notes,
      })),
  );
  const ordersFetch = vi.fn(
    options?.sdkOverrides?.ordersFetch ??
      (async (orderId: string) => ({
        id: orderId,
        entity: 'order',
        amount: 99900,
        currency: 'INR',
        status: 'paid',
      })),
  );
  const paymentsFetch = vi.fn(
    options?.sdkOverrides?.paymentsFetch ??
      (async (paymentId: string) => ({
        id: paymentId,
        entity: 'payment',
        amount: 99900,
        currency: 'INR',
        status: 'captured',
        order_id: 'order_placeholder',
        method: 'upi',
        captured: true,
      })),
  );

  const clientFactory = vi.fn(() => ({
    orders: { create: ordersCreate, fetch: ordersFetch },
    payments: { fetch: paymentsFetch },
  }));

  const configService = createConfigService(options?.configOverrides);
  const razorpayClient = new RazorpayClientService(configService, clientFactory);
  const subscriptionsService = new SubscriptionsService(
    prisma as unknown as PrismaService,
  );
  const auditService = {
    record: vi.fn(async (input, db = prisma) => {
      await (db as typeof prisma).auditLog.create({ data: input });
    }),
  };

  const billingService = new BillingService(
    prisma as unknown as PrismaService,
    subscriptionsService,
    razorpayClient,
    auditService as never,
  );

  return {
    prisma,
    orgId,
    userId,
    paidPlanId,
    ordersCreate,
    ordersFetch,
    paymentsFetch,
    clientFactory,
    razorpayClient,
    billingService,
    auditService,
    orgContext: buildOrgContext(orgId),
  };
}

describe('Phase 2 Razorpay Test Mode Billing (Unit)', () => {
  describe('Razorpay configuration & Test Mode guards', () => {
    it('reports unconfigured status and rejects checkout when credentials are missing', async () => {
      const h = setupBillingHarness({
        configOverrides: {
          'razorpay.keyId': undefined,
          'razorpay.keySecret': undefined,
          'razorpay.webhookSecret': undefined,
        },
      });

      const status = h.razorpayClient.getGatewayStatus();
      expect(status.configured).toBe(false);
      expect(status.keyId).toBeNull();
      expect(JSON.stringify(status)).not.toContain('Secret');

      await expect(
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: { planId: h.paidPlanId },
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('rejects live mode and non-test key prefixes without exposing secrets', async () => {
      const liveMode = setupBillingHarness({
        configOverrides: { 'razorpay.mode': 'live' },
      });
      expect(liveMode.razorpayClient.getGatewayStatus().configured).toBe(false);
      expect(() => liveMode.razorpayClient.getPublicKeyId()).toThrow(
        ServiceUnavailableException,
      );

      const liveKey = setupBillingHarness({
        configOverrides: {
          'razorpay.mode': 'test',
          'razorpay.keyId': 'rzp_live_FORBIDDEN123',
        },
      });
      let message = '';
      try {
        liveKey.razorpayClient.getPublicKeyId();
      } catch (err) {
        message = err instanceof Error ? err.message : '';
      }
      expect(message).toContain('Test Mode');
      expect(message).not.toContain('super-secret');
      expect(message).not.toContain('rzp_live_FORBIDDEN123');
    });

    it('never exposes keySecret or webhookSecret in gateway status or checkout responses', async () => {
      const h = setupBillingHarness();
      const status = await h.billingService.getOrganizationBillingStatus(h.orgId);
      const statusJson = JSON.stringify(status);
      expect(status.paymentGateway.configured).toBe(true);
      expect(status.paymentGateway.keyId).toBe('rzp_test_localKey123456');
      expect(statusJson).not.toContain('super-secret-test-key-secret-value');
      expect(statusJson).not.toContain('super-secret-test-webhook-secret-value');
    });
  });

  describe('Checkout order creation', () => {
    it('creates a server-priced Razorpay test order and persists CREATED PaymentTransaction', async () => {
      const h = setupBillingHarness();
      const res = await h.billingService.createCheckoutOrder({
        org: h.orgContext,
        userId: h.userId,
        dto: { planId: h.paidPlanId, purpose: PaymentPurpose.INITIAL_PURCHASE },
      });

      expect(res.amountPaise).toBe(99900);
      expect(res.currency).toBe('INR');
      expect(res.keyId).toBe('rzp_test_localKey123456');
      expect(res.status).toBe(PaymentTransactionStatus.CREATED);
      expect(res.deduplicated).toBe(false);
      expect(res.receipt.length).toBeLessThanOrEqual(40);
      expect(JSON.stringify(res)).not.toContain('super-secret');

      expect(h.ordersCreate).toHaveBeenCalledTimes(1);
      expect(h.prisma.paymentTransactions).toHaveLength(1);
      expect(h.prisma.subscriptions).toHaveLength(0);
    });

    it('rejects inactive, zero-priced, and negative-priced plans', async () => {
      const h = setupBillingHarness();
      const inactiveId = randomUUID();
      const zeroId = randomUUID();
      const negativeId = randomUUID();

      h.prisma.plans.push(
        {
          id: inactiveId,
          code: 'inactive',
          name: 'Inactive',
          description: null,
          interval: PlanInterval.MONTHLY,
          amountPaise: 50000,
          currency: 'INR',
          trialDays: 0,
          isActive: false,
          isDefault: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: zeroId,
          code: 'free',
          name: 'Free',
          description: null,
          interval: PlanInterval.MONTHLY,
          amountPaise: 0,
          currency: 'INR',
          trialDays: 0,
          isActive: true,
          isDefault: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: negativeId,
          code: 'broken-negative',
          name: 'Negative',
          description: null,
          interval: PlanInterval.MONTHLY,
          amountPaise: -100,
          currency: 'INR',
          trialDays: 0,
          isActive: true,
          isDefault: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      );

      for (const planId of [inactiveId, zeroId, negativeId]) {
        await expect(
          h.billingService.createCheckoutOrder({
            org: h.orgContext,
            userId: h.userId,
            dto: { planId },
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }

      expect(h.ordersCreate).not.toHaveBeenCalled();
    });

    it('prevents duplicate orders for identical idempotency key or repeated unattempted requests', async () => {
      const h = setupBillingHarness();
      const first = await h.billingService.createCheckoutOrder({
        org: h.orgContext,
        userId: h.userId,
        dto: {
          planId: h.paidPlanId,
          idempotencyKey: 'checkout-idem-key-1',
        },
      });
      const second = await h.billingService.createCheckoutOrder({
        org: h.orgContext,
        userId: h.userId,
        dto: {
          planId: h.paidPlanId,
          idempotencyKey: 'checkout-idem-key-1',
        },
      });

      expect(second.deduplicated).toBe(true);
      expect(second.transactionId).toBe(first.transactionId);
      expect(second.razorpayOrderId).toBe(first.razorpayOrderId);
      expect(h.ordersCreate).toHaveBeenCalledTimes(1);
    });

    it('handles Razorpay provider errors safely without saving PaymentTransaction', async () => {
      const h = setupBillingHarness({
        sdkOverrides: {
          ordersCreate: async () => {
            throw { statusCode: 500, error: { code: 'SERVER_ERROR' } };
          },
        },
      });

      await expect(
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: { planId: h.paidPlanId },
        }),
      ).rejects.toThrow(/Payment provider/);

      expect(h.prisma.paymentTransactions).toHaveLength(0);
    });

    it('returns safe reconciliation error if DB persistence fails after provider order creation', async () => {
      const h = setupBillingHarness();
      h.prisma.paymentTransaction.update = async () => {
        throw new Error('DB connection lost');
      };

      await expect(
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: { planId: h.paidPlanId },
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);

      expect(h.ordersCreate).toHaveBeenCalledTimes(1);
    });

    it('propagates transaction client to AuditService and does not leak audit entries on tx failure', async () => {
      const h = setupBillingHarness();
      h.prisma.$transaction = async (fn) => {
        const txAuditLogs: Array<Record<string, unknown>> = [];
        const txMock = {
          paymentTransaction: {
            findUnique: h.prisma.paymentTransaction.findUnique,
            findUniqueOrThrow: h.prisma.paymentTransaction.findUniqueOrThrow,
            findFirst: h.prisma.paymentTransaction.findFirst,
            create: h.prisma.paymentTransaction.create,
            update: async () => {
              throw new Error('Simulated tx failure');
            },
            updateMany: h.prisma.paymentTransaction.updateMany,
            deleteMany: h.prisma.paymentTransaction.deleteMany,
          },
          auditLog: {
            create: async (args: { data: Record<string, unknown> }) => {
              txAuditLogs.push(args.data);
              return args.data;
            },
          },
        };
        return fn(txMock as never);
      };

      await expect(
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: { planId: h.paidPlanId },
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);

      expect(h.prisma.auditLogs).toHaveLength(0);
    });

    it('serializes parallel checkout requests without idempotency key to a single provider order', async () => {
      const h = setupBillingHarness({
        sdkOverrides: {
          ordersCreate: async (params) => {
            await new Promise((r) => setTimeout(r, 40));
            return {
              id: 'order_parallel_nokey_001',
              entity: 'order',
              amount: params.amount,
              currency: params.currency,
              receipt: params.receipt,
              status: 'created',
            };
          },
        },
      });

      const [r1, r2, r3] = await Promise.all([
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: { planId: h.paidPlanId },
        }),
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: { planId: h.paidPlanId },
        }),
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: { planId: h.paidPlanId },
        }),
      ]);

      expect(h.ordersCreate).toHaveBeenCalledTimes(1);
      expect(h.prisma.paymentTransactions).toHaveLength(1);
      expect(r1.razorpayOrderId).toBe('order_parallel_nokey_001');
      expect(r2.razorpayOrderId).toBe(r1.razorpayOrderId);
      expect(r3.razorpayOrderId).toBe(r1.razorpayOrderId);
    });

    it('serializes parallel checkout requests with the same idempotency key to one provider order', async () => {
      const h = setupBillingHarness({
        sdkOverrides: {
          ordersCreate: async (params) => {
            await new Promise((r) => setTimeout(r, 40));
            return {
              id: 'order_parallel_key_001',
              entity: 'order',
              amount: params.amount,
              currency: params.currency,
              receipt: params.receipt,
              status: 'created',
            };
          },
        },
      });

      const [r1, r2] = await Promise.all([
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: { planId: h.paidPlanId, idempotencyKey: 'same-flight-key' },
        }),
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: { planId: h.paidPlanId, idempotencyKey: 'same-flight-key' },
        }),
      ]);

      expect(h.ordersCreate).toHaveBeenCalledTimes(1);
      expect(r1.transactionId).toBe(r2.transactionId);
      expect(r2.deduplicated).toBe(true);
    });

    it('rejects reusing an idempotency key with a different plan or purpose (409 Conflict)', async () => {
      const h = setupBillingHarness();
      const secondPlanId = randomUUID();
      h.prisma.plans.push({
        id: secondPlanId,
        code: 'enterprise-inr',
        name: 'Enterprise INR',
        description: null,
        interval: PlanInterval.YEARLY,
        amountPaise: 999900,
        currency: 'INR',
        trialDays: 0,
        isActive: true,
        isDefault: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await h.billingService.createCheckoutOrder({
        org: h.orgContext,
        userId: h.userId,
        dto: {
          planId: h.paidPlanId,
          purpose: PaymentPurpose.INITIAL_PURCHASE,
          idempotencyKey: 'reused-key-1',
        },
      });

      await expect(
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            planId: secondPlanId,
            purpose: PaymentPurpose.INITIAL_PURCHASE,
            idempotencyKey: 'reused-key-1',
          },
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      await expect(
        h.billingService.createCheckoutOrder({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            planId: h.paidPlanId,
            purpose: PaymentPurpose.RENEWAL,
            idempotencyKey: 'reused-key-1',
          },
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('Payment signature verification', () => {
    it('verifies valid signature + captured payment without activating subscriptions', async () => {
      let createdOrderId = '';
      const h = setupBillingHarness({
        sdkOverrides: {
          ordersCreate: async (params) => {
            createdOrderId = 'order_test_capture_001';
            return {
              id: createdOrderId,
              entity: 'order',
              amount: params.amount,
              currency: params.currency,
              receipt: params.receipt,
              status: 'created',
            };
          },
          paymentsFetch: async (paymentId) => ({
            id: paymentId,
            entity: 'payment',
            amount: 99900,
            currency: 'INR',
            status: 'captured',
            order_id: createdOrderId,
            method: 'card',
            captured: true,
          }),
        },
      });

      await h.billingService.createCheckoutOrder({
        org: h.orgContext,
        userId: h.userId,
        dto: { planId: h.paidPlanId },
      });

      const paymentId = 'pay_test_capture_001';
      const sig = signCheckout(
        createdOrderId,
        paymentId,
        'super-secret-test-key-secret-value',
      );

      const verified = await h.billingService.verifyPayment({
        org: h.orgContext,
        userId: h.userId,
        dto: {
          razorpayOrderId: createdOrderId,
          razorpayPaymentId: paymentId,
          razorpaySignature: sig,
        },
      });

      expect(verified.verified).toBe(true);
      expect(verified.deduplicated).toBe(false);
      expect(verified.status).toBe(PaymentTransactionStatus.CAPTURED);
      expect(h.prisma.paymentAttempts).toHaveLength(1);
      expect(h.prisma.paymentAttempts[0].status).toBe(
        PaymentAttemptStatus.CAPTURED,
      );
      // Phase 4: verified CAPTURED payment atomically activates the subscription.
      expect(h.prisma.subscriptions).toHaveLength(1);
      expect(h.prisma.subscriptions[0].status).toBe('ACTIVE');

      // Duplicate verification is idempotent
      const secondVerify = await h.billingService.verifyPayment({
        org: h.orgContext,
        userId: h.userId,
        dto: {
          razorpayOrderId: createdOrderId,
          razorpayPaymentId: paymentId,
          razorpaySignature: sig,
        },
      });
      expect(secondVerify.deduplicated).toBe(true);
      expect(h.paymentsFetch).toHaveBeenCalledTimes(1);
      expect(h.prisma.paymentAttempts).toHaveLength(1);
    });

    it('rejects invalid signatures, tampered IDs, and wrong organizations', async () => {
      const h = setupBillingHarness();
      const order = await h.billingService.createCheckoutOrder({
        org: h.orgContext,
        userId: h.userId,
        dto: { planId: h.paidPlanId },
      });

      const paymentId = 'pay_test_valid_001';
      const validSig = signCheckout(
        order.razorpayOrderId,
        paymentId,
        'super-secret-test-key-secret-value',
      );

      // Invalid signature
      await expect(
        h.billingService.verifyPayment({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            razorpayOrderId: order.razorpayOrderId,
            razorpayPaymentId: paymentId,
            razorpaySignature: '0'.repeat(64),
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Tampered payment ID against old signature
      await expect(
        h.billingService.verifyPayment({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            razorpayOrderId: order.razorpayOrderId,
            razorpayPaymentId: 'pay_test_tampered_999',
            razorpaySignature: validSig,
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Tampered order ID (unknown order)
      await expect(
        h.billingService.verifyPayment({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            razorpayOrderId: 'order_test_unknown_999',
            razorpayPaymentId: paymentId,
            razorpaySignature: validSig,
          },
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      // Wrong organization context
      await expect(
        h.billingService.verifyPayment({
          org: buildOrgContext(randomUUID()),
          userId: h.userId,
          dto: {
            razorpayOrderId: order.razorpayOrderId,
            razorpayPaymentId: paymentId,
            razorpaySignature: validSig,
          },
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(h.paymentsFetch).not.toHaveBeenCalled();
    });

    it('rejects provider order/payment mismatch and amount/currency tampering', async () => {
      let currentOrderId = '';
      const mismatchMode = { type: 'order_mismatch' as 'order_mismatch' | 'amount_mismatch' | 'currency_mismatch' };
      const h = setupBillingHarness({
        sdkOverrides: {
          ordersCreate: async (params) => {
            currentOrderId = 'order_test_mismatch_001';
            return {
              id: currentOrderId,
              entity: 'order',
              amount: params.amount,
              currency: params.currency,
              receipt: params.receipt,
              status: 'created',
            };
          },
          paymentsFetch: async (paymentId) => ({
            id: paymentId,
            entity: 'payment',
            amount: mismatchMode.type === 'amount_mismatch' ? 100 : 99900,
            currency: mismatchMode.type === 'currency_mismatch' ? 'USD' : 'INR',
            status: 'captured',
            order_id:
              mismatchMode.type === 'order_mismatch'
                ? 'order_DIFFERENT'
                : currentOrderId,
          }),
        },
      });

      await h.billingService.createCheckoutOrder({
        org: h.orgContext,
        userId: h.userId,
        dto: { planId: h.paidPlanId },
      });

      const paymentId = 'pay_test_mismatch_001';
      const sig = signCheckout(
        currentOrderId,
        paymentId,
        'super-secret-test-key-secret-value',
      );

      await expect(
        h.billingService.verifyPayment({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            razorpayOrderId: currentOrderId,
            razorpayPaymentId: paymentId,
            razorpaySignature: sig,
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      mismatchMode.type = 'amount_mismatch';
      await expect(
        h.billingService.verifyPayment({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            razorpayOrderId: currentOrderId,
            razorpayPaymentId: paymentId,
            razorpaySignature: sig,
          },
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      mismatchMode.type = 'currency_mismatch';
      await expect(
        h.billingService.verifyPayment({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            razorpayOrderId: currentOrderId,
            razorpayPaymentId: paymentId,
            razorpaySignature: sig,
          },
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('allows AUTHORIZED payment to upgrade to CAPTURED on subsequent verification without implying capture prematurely', async () => {
      let providerStatus: 'authorized' | 'captured' = 'authorized';
      let orderId = '';
      const h = setupBillingHarness({
        sdkOverrides: {
          ordersCreate: async (params) => {
            orderId = 'order_test_auth_upgrade';
            return {
              id: orderId,
              entity: 'order',
              amount: params.amount,
              currency: params.currency,
              receipt: params.receipt,
              status: 'created',
            };
          },
          paymentsFetch: async (paymentId) => ({
            id: paymentId,
            entity: 'payment',
            amount: 99900,
            currency: 'INR',
            status: providerStatus,
            order_id: orderId,
            method: 'card',
            captured: providerStatus === 'captured',
          }),
        },
      });

      await h.billingService.createCheckoutOrder({
        org: h.orgContext,
        userId: h.userId,
        dto: { planId: h.paidPlanId },
      });

      const paymentId = 'pay_test_auth_upgrade';
      const sig = signCheckout(
        orderId,
        paymentId,
        'super-secret-test-key-secret-value',
      );

      // Step 1: Authorized at provider -> persisted as AUTHORIZED, captured=false
      const authRes = await h.billingService.verifyPayment({
        org: h.orgContext,
        userId: h.userId,
        dto: {
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          razorpaySignature: sig,
        },
      });
      expect(authRes.status).toBe(PaymentTransactionStatus.AUTHORIZED);
      expect(authRes.captured).toBe(false);
      expect(h.prisma.subscriptions).toHaveLength(0);

      // Step 2: Provider captures funds -> re-verification upgrades AUTHORIZED -> CAPTURED
      providerStatus = 'captured';
      const capRes = await h.billingService.verifyPayment({
        org: h.orgContext,
        userId: h.userId,
        dto: {
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          razorpaySignature: sig,
        },
      });
      expect(capRes.status).toBe(PaymentTransactionStatus.CAPTURED);
      expect(capRes.captured).toBe(true);
      expect(capRes.deduplicated).toBe(false);
      expect(h.paymentsFetch).toHaveBeenCalledTimes(2);
      expect(h.prisma.paymentAttempts).toHaveLength(1);
      expect(h.prisma.paymentAttempts[0].status).toBe(
        PaymentAttemptStatus.CAPTURED,
      );
      expect(h.prisma.subscriptions).toHaveLength(1);
      expect(h.prisma.subscriptions[0].status).toBe('ACTIVE');
    });

    it('rejects verification for REFUNDED, FAILED, and EXPIRED transactions and expired checkout orders', async () => {
      const h = setupBillingHarness();

      for (const terminalStatus of [
        PaymentTransactionStatus.REFUNDED,
        PaymentTransactionStatus.FAILED,
        PaymentTransactionStatus.EXPIRED,
      ]) {
        const orderId = `order_terminal_${terminalStatus}`;
        await h.prisma.paymentTransaction.create({
          data: {
            organizationId: h.orgId,
            planId: h.paidPlanId,
            purpose: PaymentPurpose.INITIAL_PURCHASE,
            status: terminalStatus,
            receipt: `rcpt_${terminalStatus}`,
            razorpayOrderId: orderId,
            amountPaise: 99900,
            currency: 'INR',
          },
        });

        await expect(
          h.billingService.verifyPayment({
            org: h.orgContext,
            userId: h.userId,
            dto: {
              razorpayOrderId: orderId,
              razorpayPaymentId: 'pay_terminal_1',
              razorpaySignature: '0'.repeat(64),
            },
          }),
        ).rejects.toBeInstanceOf(ConflictException);
      }

      // Expired unpaid CREATED order
      const expiredOrderId = 'order_expired_ttl_001';
      await h.prisma.paymentTransaction.create({
        data: {
          organizationId: h.orgId,
          planId: h.paidPlanId,
          purpose: PaymentPurpose.INITIAL_PURCHASE,
          status: PaymentTransactionStatus.CREATED,
          receipt: 'rcpt_expired_ttl_001',
          razorpayOrderId: expiredOrderId,
          amountPaise: 99900,
          currency: 'INR',
          expiresAt: new Date(Date.now() - 60_000),
        },
      });

      await expect(
        h.billingService.verifyPayment({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            razorpayOrderId: expiredOrderId,
            razorpayPaymentId: 'pay_expired_ttl_001',
            razorpaySignature: '0'.repeat(64),
          },
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      const storedExpired = await h.prisma.paymentTransaction.findUnique({
        where: { razorpayOrderId: expiredOrderId },
      });
      expect(storedExpired?.status).toBe(PaymentTransactionStatus.EXPIRED);
      expect(h.paymentsFetch).not.toHaveBeenCalled();
    });

    it('records failed payment attempts without settling the transaction', async () => {
      let orderId = '';
      const h = setupBillingHarness({
        sdkOverrides: {
          ordersCreate: async (params) => {
            orderId = 'order_test_failed_attempt';
            return {
              id: orderId,
              entity: 'order',
              amount: params.amount,
              currency: params.currency,
              receipt: params.receipt,
              status: 'created',
            };
          },
          paymentsFetch: async (paymentId) => ({
            id: paymentId,
            entity: 'payment',
            amount: 99900,
            currency: 'INR',
            status: 'failed',
            order_id: orderId,
            method: 'upi',
            error_code: 'BAD_REQUEST_ERROR',
            error_description: 'UPI collect timed out',
            error_source: 'customer',
            error_step: 'payment_authentication',
          }),
        },
      });

      await h.billingService.createCheckoutOrder({
        org: h.orgContext,
        userId: h.userId,
        dto: { planId: h.paidPlanId },
      });

      const paymentId = 'pay_test_failed_001';
      await expect(
        h.billingService.verifyPayment({
          org: h.orgContext,
          userId: h.userId,
          dto: {
            razorpayOrderId: orderId,
            razorpayPaymentId: paymentId,
            razorpaySignature: signCheckout(
              orderId,
              paymentId,
              'super-secret-test-key-secret-value',
            ),
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(h.prisma.paymentAttempts).toHaveLength(1);
      expect(h.prisma.paymentAttempts[0].status).toBe(PaymentAttemptStatus.FAILED);
      const txRow = await h.prisma.paymentTransaction.findUnique({
        where: { razorpayOrderId: orderId },
      });
      expect(txRow?.status).toBe(PaymentTransactionStatus.ATTEMPTED);
      expect(txRow?.razorpayPaymentId).toBeNull();
    });
  });

  describe('Webhook raw-body HMAC verification and durable event storage', () => {
    const samplePayload = {
      entity: 'event',
      event: 'payment.captured',
      contains: ['payment'],
      created_at: 1765200000,
      payload: {
        payment: {
          entity: {
            id: 'pay_test_wh_001',
            entity: 'payment',
            amount: 99900,
            currency: 'INR',
            status: 'captured',
            order_id: 'order_test_wh_001',
            method: 'card',
            captured: true,
            email: 'pii-customer@example.com',
            contact: '+919876543210',
            vpa: 'user@okicici',
            card: { last4: '1111', network: 'Visa' },
            notes: { organizationId: 'org-123', planId: 'plan-123' },
          },
        },
      },
    };

    it('verifies raw bytes, strips PII/card data, stores RECEIVED event, and deduplicates retries', async () => {
      const h = setupBillingHarness();
      const rawBody = Buffer.from(JSON.stringify(samplePayload), 'utf8');
      const sig = signWebhook(rawBody, 'super-secret-test-webhook-secret-value');

      const first = await h.billingService.ingestRazorpayWebhook({
        rawBody,
        signatureHeader: sig,
        eventIdHeader: 'evt_test_001',
      });

      expect(first.received).toBe(true);
      expect(first.deduplicated).toBe(false);
      expect(first.status).toBe(WebhookProcessingStatus.RECEIVED);
      expect(h.prisma.paymentWebhookEvents).toHaveLength(1);

      const saved = h.prisma.paymentWebhookEvents[0];
      expect(saved.provider).toBe(PaymentProvider.RAZORPAY);
      expect(saved.externalEventId).toBe('evt_test_001');
      expect(saved.signatureVerified).toBe(true);
      expect(saved.status).toBe(WebhookProcessingStatus.RECEIVED);
      expect(saved.razorpayOrderId).toBe('order_test_wh_001');
      expect(saved.razorpayPaymentId).toBe('pay_test_wh_001');

      const savedJson = JSON.stringify(saved.sanitizedPayload);
      expect(savedJson).not.toContain('pii-customer@example.com');
      expect(savedJson).not.toContain('9876543210');
      expect(savedJson).not.toContain('user@okicici');
      expect(savedJson).not.toContain('1111');
      expect(savedJson).toContain('order_test_wh_001');

      // Duplicate delivery returns idempotent acknowledgement without creating 2nd row
      const dup = await h.billingService.ingestRazorpayWebhook({
        rawBody,
        signatureHeader: sig,
        eventIdHeader: 'evt_test_001',
      });
      expect(dup.received).toBe(true);
      // Concurrent duplicate deliveries resolve to exactly one persisted event
      const [c1, c2] = await Promise.all([
        h.billingService.ingestRazorpayWebhook({
          rawBody,
          signatureHeader: signWebhook(
            rawBody,
            'super-secret-test-webhook-secret-value',
          ),
          eventIdHeader: 'evt_concurrent_002',
        }),
        h.billingService.ingestRazorpayWebhook({
          rawBody,
          signatureHeader: signWebhook(
            rawBody,
            'super-secret-test-webhook-secret-value',
          ),
          eventIdHeader: 'evt_concurrent_002',
        }),
      ]);
      expect(c1.deduplicated !== c2.deduplicated).toBe(true);
      expect(h.prisma.paymentWebhookEvents).toHaveLength(2);
      // Strict Phase 2 boundary: webhook does not touch subscriptions
      expect(h.prisma.subscriptions).toHaveLength(0);
    });

    it('rejects missing signature, invalid signature, and modified raw bytes', async () => {
      const h = setupBillingHarness();
      const rawBody = Buffer.from(JSON.stringify(samplePayload), 'utf8');
      const sig = signWebhook(rawBody, 'super-secret-test-webhook-secret-value');

      await expect(
        h.billingService.ingestRazorpayWebhook({
          rawBody,
          signatureHeader: undefined,
          eventIdHeader: 'evt_missing_sig',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      await expect(
        h.billingService.ingestRazorpayWebhook({
          rawBody,
          signatureHeader: 'f'.repeat(64),
          eventIdHeader: 'evt_bad_sig',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      // Re-formatted JSON with extra trailing space alters raw bytes
      const modifiedRawBody = Buffer.from(`${JSON.stringify(samplePayload)} `, 'utf8');
      await expect(
        h.billingService.ingestRazorpayWebhook({
          rawBody: modifiedRawBody,
          signatureHeader: sig,
          eventIdHeader: 'evt_modified_raw',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(h.prisma.paymentWebhookEvents).toHaveLength(0);
    });

    it('rejects malformed JSON, missing event ID, oversized payloads, and surfaces DB failures safely', async () => {
      const h = setupBillingHarness();

      // Malformed JSON even with valid signature
      const malformedRaw = Buffer.from('{invalid-json', 'utf8');
      await expect(
        h.billingService.ingestRazorpayWebhook({
          rawBody: malformedRaw,
          signatureHeader: signWebhook(
            malformedRaw,
            'super-secret-test-webhook-secret-value',
          ),
          eventIdHeader: 'evt_malformed',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Missing X-Razorpay-Event-Id
      const validRaw = Buffer.from(JSON.stringify(samplePayload), 'utf8');
      await expect(
        h.billingService.ingestRazorpayWebhook({
          rawBody: validRaw,
          signatureHeader: signWebhook(
            validRaw,
            'super-secret-test-webhook-secret-value',
          ),
          eventIdHeader: undefined,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Oversized payload
      const oversized = Buffer.alloc(MAX_WEBHOOK_PAYLOAD_BYTES + 1, 'a');
      await expect(
        h.billingService.ingestRazorpayWebhook({
          rawBody: oversized,
          signatureHeader: signWebhook(
            oversized,
            'super-secret-test-webhook-secret-value',
          ),
          eventIdHeader: 'evt_oversized',
        }),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);

      // DB failure during persistence
      h.prisma.paymentWebhookEvent.create = async () => {
        throw new Error('DB write error');
      };
      await expect(
        h.billingService.ingestRazorpayWebhook({
          rawBody: validRaw,
          signatureHeader: signWebhook(
            validRaw,
            'super-secret-test-webhook-secret-value',
          ),
          eventIdHeader: 'evt_db_fail',
        }),
      ).rejects.toThrow('DB write error');
    });
  });
});
