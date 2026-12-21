import { createHmac, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { AuditService } from '../audit/audit.service.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import {
  InvoiceStatus,
  OrganizationRole,
  PaymentAttemptStatus,
  PaymentProvider,
  PaymentPurpose,
  PaymentTransactionStatus,
  PlanInterval,
  SubscriptionStatus,
  WebhookProcessingStatus,
} from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { BillingService } from './billing.service.js';
import {
  buildInvoicePdfBuffer,
  generateInvoiceNumber,
} from './invoice-pdf.util.js';
import {
  RazorpayClientService,
  type RazorpayPaymentEntity,
  type RazorpaySdkLike,
} from './razorpay-client.service.js';

const TEST_KEY_ID = 'rzp_test_Phase4KeyId01';
const TEST_KEY_SECRET = 'phase4_test_key_secret_value_12345';
const TEST_WEBHOOK_SECRET = 'phase4_test_webhook_secret_value_67890';

function signWebhook(rawBody: Buffer, secret = TEST_WEBHOOK_SECRET): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

function makeHarness() {
  const plans = new Map<string, Record<string, any>>();
  const orgs = new Map<string, Record<string, any>>();
  const subscriptions: Record<string, any>[] = [];
  const transactions: Record<string, any>[] = [];
  const attempts: Record<string, any>[] = [];
  const invoices: Record<string, any>[] = [];
  const webhooks: Record<string, any>[] = [];
  const audits: Record<string, any>[] = [];
  const paymentsById = new Map<string, RazorpayPaymentEntity>();
  const paymentsByOrder = new Map<string, RazorpayPaymentEntity[]>();

  const makeTx = () => ({
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn(async () => 0),
    plan: {
      findUnique: vi.fn(async ({ where }: any) => plans.get(where.id) ?? plans.get(where.code) ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => {
        for (const p of plans.values()) {
          if (where.isDefault && p.isDefault && (!where.id?.not || p.id !== where.id.not)) {
            Object.assign(p, data);
          }
        }
        return { count: 1 };
      }),
      create: vi.fn(async ({ data }: any) => {
        const rec = { id: randomUUID(), limits: [], ...data, createdAt: new Date(), updatedAt: new Date() };
        plans.set(rec.id, rec);
        return rec;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const p = plans.get(where.id)!;
        Object.assign(p, data);
        return p;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: any) => plans.get(where.id)!),
    },
    planLimit: {
      createMany: vi.fn(async () => ({ count: 0 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    organization: {
      findUnique: vi.fn(async ({ where }: any) => orgs.get(where.id) ?? null),
    },
    subscription: {
      findFirst: vi.fn(async ({ where }: any) => {
        const statuses = where.status?.in ?? (where.status ? [where.status] : null);
        const found = [...subscriptions]
          .reverse()
          .find(
            (s) =>
              s.organizationId === where.organizationId &&
              (!statuses || statuses.includes(s.status)),
          );
        if (!found) return null;
        return {
          ...found,
          plan: plans.get(found.planId),
          scheduledPlan: found.scheduledPlanId ? plans.get(found.scheduledPlanId) ?? null : null,
        };
      }),
      findUnique: vi.fn(async ({ where }: any) => subscriptions.find((s) => s.id === where.id) ?? null),
      findMany: vi.fn(async ({ where }: any) => {
        return subscriptions.filter((s) => {
          if (where.status && s.status !== where.status) return false;
          if (where.currentPeriodEnd?.lte && !(s.currentPeriodEnd <= where.currentPeriodEnd.lte)) return false;
          return true;
        }).map((s) => ({
          ...s,
          scheduledPlan: s.scheduledPlanId ? plans.get(s.scheduledPlanId) ?? null : null,
          plan: plans.get(s.planId),
        }));
      }),
      create: vi.fn(async ({ data }: any) => {
        const rec = {
          id: randomUUID(),
          renewalCount: 0,
          cancelAtPeriodEnd: false,
          scheduledPlanId: null,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        subscriptions.push(rec);
        return { ...rec, plan: plans.get(rec.planId) };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const s = subscriptions.find((x) => x.id === where.id)!;
        Object.assign(s, data, { updatedAt: new Date() });
        return {
          ...s,
          plan: plans.get(s.planId),
          scheduledPlan: s.scheduledPlanId ? plans.get(s.scheduledPlanId) ?? null : null,
        };
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const s of subscriptions) {
          if (where.organizationId && s.organizationId !== where.organizationId) continue;
          if (where.status?.in && !where.status.in.includes(s.status)) continue;
          if (typeof where.status === 'string' && s.status !== where.status) continue;
          if (where.trialEndDate?.lte && (!s.trialEndDate || !(s.trialEndDate <= where.trialEndDate.lte))) continue;
          if (where.gracePeriodEndsAt?.lte && (!s.gracePeriodEndsAt || !(s.gracePeriodEndsAt <= where.gracePeriodEndsAt.lte))) continue;
          Object.assign(s, data);
          count += 1;
        }
        return { count };
      }),
    },
    paymentTransaction: {
      findUnique: vi.fn(async ({ where }: any) =>
        transactions.find(
          (t) =>
            (where.id && t.id === where.id) ||
            (where.razorpayOrderId && t.razorpayOrderId === where.razorpayOrderId) ||
            (where.razorpayPaymentId && t.razorpayPaymentId === where.razorpayPaymentId) ||
            (where.receipt && t.receipt === where.receipt),
        ) ?? null,
      ),
      findFirst: vi.fn(async ({ where }: any) =>
        transactions.find(
          (t) =>
            (where.id && t.id === where.id) ||
            (where.razorpayOrderId && t.razorpayOrderId === where.razorpayOrderId) ||
            (where.razorpayPaymentId && t.razorpayPaymentId === where.razorpayPaymentId),
        ) ?? null,
      ),
      findUniqueOrThrow: vi.fn(async ({ where }: any) => {
        const found = transactions.find((t) => t.id === where.id);
        if (!found) throw new Error('tx not found');
        return found;
      }),
      create: vi.fn(async ({ data }: any) => {
        const rec = { id: randomUUID(), ...data, createdAt: new Date(), updatedAt: new Date() };
        transactions.push(rec);
        return rec;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const t = transactions.find((x) => x.id === where.id)!;
        Object.assign(t, data, { updatedAt: new Date() });
        return t;
      }),
      updateMany: vi.fn(async () => ({ count: 0 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    paymentAttempt: {
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const found = attempts.find((a) => a.razorpayPaymentId === where.razorpayPaymentId);
        if (found) {
          Object.assign(found, update);
          return found;
        }
        const rec = { id: randomUUID(), ...create };
        attempts.push(rec);
        return rec;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const a of attempts) {
          if (a.razorpayPaymentId === where.razorpayPaymentId) {
            Object.assign(a, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    invoice: {
      findUnique: vi.fn(async ({ where }: any) =>
        invoices.find(
          (i) =>
            (where.id && i.id === where.id) ||
            (where.paymentTransactionId && i.paymentTransactionId === where.paymentTransactionId),
        ) ?? null,
      ),
      findFirst: vi.fn(async ({ where }: any) => {
        const inv = invoices.find(
          (i) => i.id === where.id && i.organizationId === where.organizationId,
        );
        if (!inv) return null;
        return {
          ...inv,
          organization: orgs.get(inv.organizationId),
          plan: plans.get(inv.planId),
        };
      }),
      create: vi.fn(async ({ data }: any) => {
        const rec = { id: randomUUID(), ...data, createdAt: new Date(), updatedAt: new Date() };
        invoices.push(rec);
        return rec;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const i of invoices) {
          if (i.paymentTransactionId === where.paymentTransactionId) {
            Object.assign(i, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    paymentWebhookEvent: {
      create: vi.fn(async ({ data }: any) => {
        const dup = webhooks.find(
          (w) => w.provider === data.provider && w.externalEventId === data.externalEventId,
        );
        if (dup) {
          const err: any = new Error('Unique constraint');
          err.code = 'P2002';
          throw err;
        }
        const rec = { id: randomUUID(), processingAttempts: 0, ...data, receivedAt: new Date() };
        webhooks.push(rec);
        return rec;
      }),
      findUnique: vi.fn(async ({ where }: any) => webhooks.find((w) => w.id === where.id) ?? null),
      update: vi.fn(async ({ where, data }: any) => {
        const w = webhooks.find((x) => x.id === where.id)!;
        if (data.processingAttempts?.increment) {
          w.processingAttempts += data.processingAttempts.increment;
          const rest = { ...data };
          delete rest.processingAttempts;
          Object.assign(w, rest);
        } else {
          Object.assign(w, data);
        }
        return w;
      }),
    },
  });

  const prisma = {
    ...makeTx(),
    $transaction: async (fn: (tx: any) => Promise<any>) => fn(prisma),
  } as unknown as PrismaService;

  const config = {
    get: (k: string) =>
      ({
        'razorpay.mode': 'test',
        'razorpay.keyId': TEST_KEY_ID,
        'razorpay.keySecret': TEST_KEY_SECRET,
        'razorpay.webhookSecret': TEST_WEBHOOK_SECRET,
      })[k],
  } as unknown as ConfigService;

  const sdk: RazorpaySdkLike = {
    orders: {
      create: vi.fn(async (p) => ({
        id: `order_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
        entity: 'order',
        amount: p.amount,
        currency: p.currency,
        receipt: p.receipt,
        status: 'created',
      })),
      fetch: vi.fn(),
      fetchPayments: vi.fn(async (orderId) => ({
        items: paymentsByOrder.get(orderId) ?? [],
      })),
    },
    payments: {
      fetch: vi.fn(async (id) => {
        const p = paymentsById.get(id);
        if (!p) throw new Error('Payment not found');
        return p;
      }),
    },
  };

  const razorpayClient = new RazorpayClientService(config, () => sdk);
  const subscriptionsService = new SubscriptionsService(prisma);
  const auditService = {
    record: vi.fn(async (entry: any) => {
      audits.push(entry);
    }),
  } as unknown as AuditService;

  const billingService = new BillingService(
    prisma,
    subscriptionsService,
    razorpayClient,
    auditService,
  );

  const seedOrg = (id = randomUUID(), name = 'Acme Local') => {
    orgs.set(id, { id, name, slug: name.toLowerCase().replace(/\s+/g, '-'), contactName: 'Owner', contactEmail: 'owner@acme.test' });
    return {
      organizationId: id,
      membershipId: randomUUID(),
      role: OrganizationRole.OWNER,
    } satisfies OrganizationContext;
  };

  const seedPlan = (opts: {
    id?: string;
    code: string;
    name: string;
    amountPaise: number;
    interval?: PlanInterval;
    trialDays?: number;
  }) => {
    const id = opts.id ?? randomUUID();
    const rec = {
      id,
      code: opts.code,
      name: opts.name,
      description: null,
      interval: opts.interval ?? PlanInterval.MONTHLY,
      amountPaise: opts.amountPaise,
      currency: 'INR',
      trialDays: opts.trialDays ?? 0,
      features: ['AI Replies'],
      allowedModules: [],
      isActive: true,
      isDefault: false,
      limits: [],
    };
    plans.set(id, rec);
    return rec;
  };

  return {
    billingService,
    subscriptionsService,
    plans,
    orgs,
    subscriptions,
    transactions,
    attempts,
    invoices,
    webhooks,
    audits,
    paymentsById,
    paymentsByOrder,
    seedOrg,
    seedPlan,
  };
}

describe('Phase 4 — Razorpay Billing Completion', () => {
  it('activates subscription and issues invoice on verified captured webhook (idempotent replay)', async () => {
    const h = makeHarness();
    const org = h.seedOrg();
    const plan = h.seedPlan({ code: 'growth', name: 'Growth', amountPaise: 99900 });

    const order = await h.billingService.createCheckoutOrder({
      org,
      userId: randomUUID(),
      dto: { planId: plan.id, purpose: PaymentPurpose.INITIAL_PURCHASE },
    });

    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_WhCap001',
            order_id: order.razorpayOrderId,
            status: 'captured',
            amount: 99900,
            currency: 'INR',
            method: 'upi',
            captured: true,
          },
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
    const sig = signWebhook(rawBody);

    const first = await h.billingService.ingestRazorpayWebhook({
      rawBody,
      signatureHeader: sig,
      eventIdHeader: 'evt_cap_001',
    });
    expect(first.received).toBe(true);
    expect(first.status).toBe(WebhookProcessingStatus.PROCESSED);
    expect(h.subscriptions).toHaveLength(1);
    expect(h.subscriptions[0].status).toBe(SubscriptionStatus.ACTIVE);
    expect(h.invoices).toHaveLength(1);
    expect(h.invoices[0].status).toBe(InvoiceStatus.PAID);

    // Replay exact webhook event -> deduplicated, no second sub or invoice
    const replay = await h.billingService.ingestRazorpayWebhook({
      rawBody,
      signatureHeader: sig,
      eventIdHeader: 'evt_cap_001',
    });
    expect(replay.deduplicated).toBe(true);
    expect(h.subscriptions).toHaveLength(1);
    expect(h.invoices).toHaveLength(1);
  });

  it('rejects amount-mismatched webhook and marks event FAILED without activating subscription', async () => {
    const h = makeHarness();
    const org = h.seedOrg();
    const plan = h.seedPlan({ code: 'pro', name: 'Pro', amountPaise: 199900 });
    const order = await h.billingService.createCheckoutOrder({
      org,
      userId: randomUUID(),
      dto: { planId: plan.id },
    });

    const rawBody = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_BadAmt',
              order_id: order.razorpayOrderId,
              status: 'captured',
              amount: 100, // tampered!
              currency: 'INR',
            },
          },
        },
      }),
      'utf8',
    );
    const res = await h.billingService.ingestRazorpayWebhook({
      rawBody,
      signatureHeader: signWebhook(rawBody),
      eventIdHeader: 'evt_bad_amt',
    });
    expect(res.received).toBe(true);
    expect(h.subscriptions).toHaveLength(0);
    expect(h.webhooks[0].status).toBe(WebhookProcessingStatus.FAILED);
  });

  it('marks payment and invoice REFUNDED on refund.processed webhook', async () => {
    const h = makeHarness();
    const org = h.seedOrg();
    const plan = h.seedPlan({ code: 'growth', name: 'Growth', amountPaise: 99900 });
    const order = await h.billingService.createCheckoutOrder({
      org,
      userId: randomUUID(),
      dto: { planId: plan.id },
    });

    const capRaw = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_Ref001',
              order_id: order.razorpayOrderId,
              status: 'captured',
              amount: 99900,
              currency: 'INR',
            },
          },
        },
      }),
      'utf8',
    );
    await h.billingService.ingestRazorpayWebhook({
      rawBody: capRaw,
      signatureHeader: signWebhook(capRaw),
      eventIdHeader: 'evt_ref_cap',
    });

    const refRaw = Buffer.from(
      JSON.stringify({
        event: 'refund.processed',
        payload: {
          refund: {
            entity: {
              id: 'rfnd_001',
              payment_id: 'pay_Ref001',
              status: 'processed',
              amount: 99900,
              currency: 'INR',
            },
          },
        },
      }),
      'utf8',
    );
    await h.billingService.ingestRazorpayWebhook({
      rawBody: refRaw,
      signatureHeader: signWebhook(refRaw),
      eventIdHeader: 'evt_ref_001',
    });

    expect(h.transactions[0].status).toBe(PaymentTransactionStatus.REFUNDED);
    expect(h.invoices[0].status).toBe(InvoiceStatus.REFUNDED);
    expect(h.attempts[0].status).toBe(PaymentAttemptStatus.REFUNDED);
  });

  it('reconciles delayed captured payment via Razorpay orders.fetchPayments', async () => {
    const h = makeHarness();
    const org = h.seedOrg();
    const plan = h.seedPlan({ code: 'growth', name: 'Growth', amountPaise: 99900 });
    const order = await h.billingService.createCheckoutOrder({
      org,
      userId: randomUUID(),
      dto: { planId: plan.id },
    });

    h.paymentsByOrder.set(order.razorpayOrderId, [
      {
        id: 'pay_Delayed1',
        entity: 'payment',
        order_id: order.razorpayOrderId,
        amount: 99900,
        currency: 'INR',
        status: 'captured',
        method: 'card',
      },
    ]);

    const res = await h.billingService.reconcileOrganizationPayment({
      org,
      userId: randomUUID(),
      dto: { transactionId: order.transactionId },
    });

    expect(res.reconciled).toBe(true);
    expect(res.changed).toBe(true);
    expect(res.status).toBe(PaymentTransactionStatus.CAPTURED);
    expect(h.subscriptions).toHaveLength(1);
    expect(h.invoices).toHaveLength(1);
  });

  it('supports downgrade scheduling, cancel at period end, resume, and immediate cancel', async () => {
    const h = makeHarness();
    const org = h.seedOrg();
    const pro = h.seedPlan({ code: 'pro', name: 'Pro', amountPaise: 199900 });
    const starter = h.seedPlan({ code: 'starter', name: 'Starter', amountPaise: 0 });
    const userId = randomUUID();

    await h.subscriptionsService.assignSubscription(org.organizationId, {
      planId: pro.id,
      status: SubscriptionStatus.ACTIVE,
      periodDays: 30,
    });

    const change = await h.billingService.requestPlanChange({
      org,
      userId,
      dto: { planId: starter.id, mode: 'auto' },
    });
    expect(change.action).toBe('DOWNGRADE_SCHEDULED');
    expect(h.subscriptions[0].scheduledPlanId).toBe(starter.id);

    const canceled = await h.billingService.cancelOrganizationSubscription({
      org,
      userId,
      dto: { reason: 'Testing', immediate: false },
    });
    expect(canceled.cancelAtPeriodEnd).toBe(true);
    expect(canceled.scheduledPlanId).toBeNull();

    const resumed = await h.billingService.resumeOrganizationSubscription({
      org,
      userId,
    });
    expect(resumed.cancelAtPeriodEnd).toBe(false);

    const immediate = await h.billingService.cancelOrganizationSubscription({
      org,
      userId,
      dto: { immediate: true },
    });
    expect(immediate.status).toBe(SubscriptionStatus.CANCELED);
  });

  it('handles lifecycle sweep: trial expiry, ACTIVE -> PAST_DUE -> EXPIRED, cancel-at-period-end, and free downgrade', async () => {
    const h = makeHarness();
    const past = new Date(Date.now() - 86_400_000);
    const future = new Date(Date.now() + 86_400_000);
    const orgTrial = h.seedOrg();
    const orgPastDue = h.seedOrg();
    const orgGraceExp = h.seedOrg();
    const orgCancelEnd = h.seedOrg();
    const orgDowngrade = h.seedOrg();
    const pro = h.seedPlan({ code: 'pro', name: 'Pro', amountPaise: 199900 });
    const free = h.seedPlan({ code: 'free', name: 'Free', amountPaise: 0 });

    h.subscriptions.push(
      {
        id: randomUUID(),
        organizationId: orgTrial.organizationId,
        planId: pro.id,
        status: SubscriptionStatus.TRIALING,
        trialEndDate: past,
        currentPeriodEnd: future,
      },
      {
        id: randomUUID(),
        organizationId: orgPastDue.organizationId,
        planId: pro.id,
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: past,
        cancelAtPeriodEnd: false,
        scheduledPlanId: null,
      },
      {
        id: randomUUID(),
        organizationId: orgGraceExp.organizationId,
        planId: pro.id,
        status: SubscriptionStatus.PAST_DUE,
        gracePeriodEndsAt: past,
        currentPeriodEnd: past,
      },
      {
        id: randomUUID(),
        organizationId: orgCancelEnd.organizationId,
        planId: pro.id,
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: past,
        cancelAtPeriodEnd: true,
        scheduledPlanId: null,
      },
      {
        id: randomUUID(),
        organizationId: orgDowngrade.organizationId,
        planId: pro.id,
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: past,
        cancelAtPeriodEnd: false,
        scheduledPlanId: free.id,
      },
    );

    const summary = await h.billingService.runSubscriptionLifecycleSweep();
    expect(summary.trialsExpired).toBe(1);
    expect(summary.movedToPastDue).toBe(1);
    expect(summary.gracePeriodsExpired).toBe(1);
    expect(summary.canceledAtPeriodEnd).toBe(1);
    expect(summary.downgradedToFree).toBe(1);
  });

  it('enforces cross-org invoice isolation and builds valid downloadable PDF', async () => {
    const h = makeHarness();
    const orgA = h.seedOrg(randomUUID(), 'Org Alpha');
    const orgB = h.seedOrg(randomUUID(), 'Org Beta');
    const plan = h.seedPlan({ code: 'growth', name: 'Growth', amountPaise: 99900 });

    const invId = randomUUID();
    h.invoices.push({
      id: invId,
      invoiceNumber: generateInvoiceNumber(),
      organizationId: orgA.organizationId,
      subscriptionId: null,
      paymentTransactionId: randomUUID(),
      planId: plan.id,
      status: InvoiceStatus.PAID,
      amountPaise: 99900,
      subtotalPaise: 99900,
      taxPaise: 0,
      currency: 'INR',
      description: 'Growth Monthly',
      billingName: 'Owner',
      billingEmail: 'owner@alpha.test',
      periodStart: new Date(),
      periodEnd: new Date(Date.now() + 30 * 86_400_000),
      razorpayOrderId: 'order_Pdf001',
      razorpayPaymentId: 'pay_Pdf001',
      issuedAt: new Date(),
      refundedAt: null,
    });

    await expect(
      h.billingService.downloadOrganizationInvoicePdf(orgB.organizationId, invId),
    ).rejects.toThrow(NotFoundException);

    const pdf = await h.billingService.downloadOrganizationInvoicePdf(
      orgA.organizationId,
      invId,
    );
    expect(pdf.mimeType).toBe('application/pdf');
    const text = pdf.buffer.toString('utf8');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.endsWith('%%EOF')).toBe(true);
    expect(text).toContain('order_Pdf001');

    // Direct helper check
    const rawPdf = buildInvoicePdfBuffer({
      invoiceNumber: 'INV-202612-ABCDEF',
      status: 'PAID',
      issuedAt: new Date(),
      organizationName: 'Org Alpha',
      planName: 'Growth',
      planCode: 'growth',
      description: 'Test',
      amountPaise: 99900,
      subtotalPaise: 99900,
      taxPaise: 0,
      currency: 'INR',
      periodStart: new Date(),
      periodEnd: new Date(),
      razorpayOrderId: 'order_123',
    });
    expect(rawPdf.toString('utf8').startsWith('%PDF-1.4')).toBe(true);
  });

  it('rejects duplicate webhook replay on conflicting payment ID and validates plan pricing', async () => {
    const h = makeHarness();
    await expect(
      h.subscriptionsService.createPlan({
        code: 'bad-paid',
        name: 'Bad Paid',
        interval: PlanInterval.MONTHLY,
        amountPaise: 50,
      }),
    ).rejects.toThrow(BadRequestException);

    const org = h.seedOrg();
    const plan = h.seedPlan({ code: 'growth', name: 'Growth', amountPaise: 99900 });
    const order = await h.billingService.createCheckoutOrder({
      org,
      userId: randomUUID(),
      dto: { planId: plan.id },
    });

    const p1 = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: { entity: { id: 'pay_First', order_id: order.razorpayOrderId, status: 'captured', amount: 99900, currency: 'INR' } },
        },
      }),
      'utf8',
    );
    await h.billingService.ingestRazorpayWebhook({ rawBody: p1, signatureHeader: signWebhook(p1), eventIdHeader: 'evt_p1' });

    const p2 = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: { entity: { id: 'pay_Second', order_id: order.razorpayOrderId, status: 'captured', amount: 99900, currency: 'INR' } },
        },
      }),
      'utf8',
    );
    await h.billingService.ingestRazorpayWebhook({ rawBody: p2, signatureHeader: signWebhook(p2), eventIdHeader: 'evt_p2' });

    expect(h.webhooks[1].status).toBe(WebhookProcessingStatus.FAILED);
    expect(h.subscriptions).toHaveLength(1);
    expect(h.invoices).toHaveLength(1);
  });
});
