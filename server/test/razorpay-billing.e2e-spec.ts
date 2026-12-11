import { createHmac, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { RAZORPAY_CLIENT_FACTORY } from '../src/billing/razorpay-client.service.js';
import {
  OrganizationRole,
  PaymentTransactionStatus,
  PlanInterval,
  WebhookProcessingStatus,
} from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { RedisService } from '../src/queue/redis.service.js';
import { InMemoryPrismaService } from './helpers/in-memory-prisma.js';

process.env.NODE_ENV ??= 'test';
process.env.PORT ??= '3000';
process.env.FRONTEND_URL ??= 'http://localhost:3001';
process.env.DATABASE_URL ??=
  'postgresql://postgres:postgres@localhost:5432/b2b_test';
process.env.JWT_ACCESS_SECRET ??=
  'e2e-test-access-secret-at-least-32-characters!';
process.env.JWT_REFRESH_SECRET ??=
  'e2e-test-refresh-secret-at-least-32-characters!';
process.env.REDIS_HOST ??= '127.0.0.1';
process.env.REDIS_PORT ??= '6379';
process.env.ALLOW_PUBLIC_REGISTRATION ??= 'true';
process.env.RAZORPAY_MODE = 'test';
process.env.RAZORPAY_KEY_ID = 'rzp_test_e2eKey123456';
process.env.RAZORPAY_KEY_SECRET = 'e2e-razorpay-test-key-secret-value';
process.env.RAZORPAY_WEBHOOK_SECRET = 'e2e-razorpay-test-webhook-secret';

const { AppModule } = await import('../src/app.module.js');
const { configureApp } = await import('../src/app-setup.js');

class StubRedisService {
  async onModuleInit(): Promise<void> {}
  async onModuleDestroy(): Promise<void> {}
  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    return { status: 'up', latencyMs: 1 };
  }
}

describe('Phase 2 Razorpay Billing HTTP & Raw-Body Webhooks (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: InMemoryPrismaService;
  let lastOrderId = '';

  const ordersCreateMock = vi.fn(
    async (params: {
      amount: number;
      currency: string;
      receipt: string;
      notes?: Record<string, string>;
    }) => {
      lastOrderId = `order_e2e_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      return {
        id: lastOrderId,
        entity: 'order',
        amount: params.amount,
        currency: params.currency,
        receipt: params.receipt,
        status: 'created',
        notes: params.notes,
      };
    },
  );

  const paymentsFetchMock = vi.fn(async (paymentId: string) => ({
    id: paymentId,
    entity: 'payment',
    amount: 149900,
    currency: 'INR',
    status: 'captured',
    order_id: lastOrderId,
    method: 'upi',
    captured: true,
  }));

  beforeEach(async () => {
    prisma = new InMemoryPrismaService();
    ordersCreateMock.mockClear();
    paymentsFetchMock.mockClear();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(new StubRedisService())
      .overrideProvider(RAZORPAY_CLIENT_FACTORY)
      .useValue(() => ({
        orders: {
          create: ordersCreateMock,
          fetch: async (id: string) => ({
            id,
            entity: 'order',
            amount: 149900,
            currency: 'INR',
            status: 'paid',
          }),
        },
        payments: {
          fetch: paymentsFetchMock,
        },
      }))
      .compile();

    app = moduleFixture.createNestApplication({ bodyParser: false });
    // Legacy registration-enabled coverage is confined to this in-memory app.
    app.get(ConfigService).set('allowPublicRegistration', true);
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('enforces tenant RBAC, rejects frontend price tampering, verifies payment HMAC, and ingests raw webhooks safely', async () => {
    // 1. Register Org A Owner, Org B Owner, and Org A Staff member
    const ownerAReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Owner A',
        email: 'owner-a@billing-e2e.test',
        password: 'StrongPassword#2026!',
      })
      .expect(201);
    const ownerAToken = ownerAReg.body.data.tokens.accessToken as string;

    const orgARes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ name: 'Org A' })
      .expect(201);
    const orgAId = orgARes.body.data.organization.id as string;

    const ownerBReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Owner B',
        email: 'owner-b@billing-e2e.test',
        password: 'StrongPassword#2026!',
      })
      .expect(201);
    const ownerBToken = ownerBReg.body.data.tokens.accessToken as string;

    await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerBToken}`)
      .send({ name: 'Org B' })
      .expect(201);

    const staffReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Staff A',
        email: 'staff-a@billing-e2e.test',
        password: 'StrongPassword#2026!',
      })
      .expect(201);
    const staffToken = staffReg.body.data.tokens.accessToken as string;
    const staffUserId = staffReg.body.data.user.id as string;
    await prisma.organizationMembership.create({
      data: {
        organizationId: orgAId,
        userId: staffUserId,
        role: OrganizationRole.STAFF,
      },
    });

    // Seed paid plan in DB
    const planId = randomUUID();
    prisma.plans.push({
      id: planId,
      code: 'pro-inr',
      name: 'Pro INR',
      description: 'Paid tier',
      interval: PlanInterval.MONTHLY,
      amountPaise: 149900,
      currency: 'INR',
      trialDays: 0,
      isActive: true,
      isDefault: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 2. Rejects unauthorized role (STAFF) and cross-tenant org header (Owner B on Org A)
    await request(app.getHttpServer())
      .post('/api/v1/billing/checkout')
      .set('Authorization', `Bearer ${staffToken}`)
      .set('x-organization-id', orgAId)
      .send({ planId })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/billing/checkout')
      .set('Authorization', `Bearer ${ownerBToken}`)
      .set('x-organization-id', orgAId)
      .send({ planId })
      .expect(403);

    // 3. Rejects frontend price / orgId tampering via ValidationPipe forbidNonWhitelisted
    await request(app.getHttpServer())
      .post('/api/v1/billing/checkout')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('x-organization-id', orgAId)
      .send({ planId, amountPaise: 1, organizationId: orgAId })
      .expect(400);

    // 4. Creates checkout order cleanly for Owner A
    const checkoutRes = await request(app.getHttpServer())
      .post('/api/v1/billing/checkout')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('x-organization-id', orgAId)
      .set('Idempotency-Key', 'e2e-idem-001')
      .send({ planId })
      .expect(201);

    const checkout = checkoutRes.body.data;
    expect(ordersCreateMock).toHaveBeenCalledTimes(1);
    expect(checkout.amountPaise).toBe(149900);
    expect(checkout.currency).toBe('INR');
    expect(checkout.keyId).toBe('rzp_test_e2eKey123456');
    expect(JSON.stringify(checkoutRes.body)).not.toContain(
      'e2e-razorpay-test-key-secret-value',
    );

    // 5. Verify payment with HMAC-SHA256
    const paymentId = 'pay_e2e_captured_001';
    const validSig = createHmac(
      'sha256',
      process.env.RAZORPAY_KEY_SECRET!,
    )
      .update(`${checkout.razorpayOrderId}|${paymentId}`)
      .digest('hex');

    // Cross-tenant verify attempt must be rejected
    await request(app.getHttpServer())
      .post('/api/v1/billing/verify-payment')
      .set('Authorization', `Bearer ${ownerBToken}`)
      .set('x-organization-id', prisma.organizations[1].id)
      .send({
        razorpayOrderId: checkout.razorpayOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: validSig,
      })
      .expect(404);

    const verifyRes = await request(app.getHttpServer())
      .post('/api/v1/billing/verify-payment')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('x-organization-id', orgAId)
      .send({
        razorpayOrderId: checkout.razorpayOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: validSig,
      })
      .expect(200);

    expect(verifyRes.body.data.verified).toBe(true);
    expect(verifyRes.body.data.status).toBe(PaymentTransactionStatus.CAPTURED);
    // Strict Phase 2 rule: verify must not activate subscription
    expect(prisma.subscriptions).toHaveLength(0);

    // 6. Webhook HTTP tests with raw bytes
    const rawWebhookPayload = JSON.stringify({
      entity: 'event',
      event: 'order.paid',
      created_at: 1765200100,
      payload: {
        order: {
          entity: {
            id: checkout.razorpayOrderId,
            status: 'paid',
            amount: 149900,
            currency: 'INR',
          },
        },
        payment: {
          entity: {
            id: paymentId,
            order_id: checkout.razorpayOrderId,
            status: 'captured',
            amount: 149900,
            currency: 'INR',
            email: 'secret-email@example.com',
            contact: '+919999999999',
          },
        },
      },
    });

    const webhookSig = createHmac(
      'sha256',
      process.env.RAZORPAY_WEBHOOK_SECRET!,
    )
      .update(Buffer.from(rawWebhookPayload, 'utf8'))
      .digest('hex');

    // Modified raw body (added space after valid JSON) fails HMAC check
    await request(app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', webhookSig)
      .set('X-Razorpay-Event-Id', 'evt_e2e_modified')
      .send(`${rawWebhookPayload} `)
      .expect(401);

    // Invalid/missing signature WITH malformed JSON must fail signature check (401) BEFORE JSON.parse!
    await request(app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Event-Id', 'evt_e2e_unsigned_bad_json')
      .send('{malformed-unsigned-json')
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', 'f'.repeat(64))
      .set('X-Razorpay-Event-Id', 'evt_e2e_invalid_sig_bad_json')
      .send('{malformed-bad-sig-json')
      .expect(401);

    // Malformed JSON WITH valid signature reaches JSON.parse and returns 400
    const badJsonBody = '{malformed-json';
    const badJsonSig = createHmac(
      'sha256',
      process.env.RAZORPAY_WEBHOOK_SECRET!,
    )
      .update(Buffer.from(badJsonBody, 'utf8'))
      .digest('hex');

    await request(app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', badJsonSig)
      .set('X-Razorpay-Event-Id', 'evt_e2e_bad_json')
      .send(badJsonBody)
      .expect(400);

    // Missing X-Razorpay-Event-Id returns 400 after valid signature
    await request(app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', webhookSig)
      .send(rawWebhookPayload)
      .expect(400);

    // Oversized payload (> 100kb) returns 413
    const hugeBody = JSON.stringify({ pad: 'x'.repeat(110 * 1024) });
    await request(app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', webhookSig)
      .set('X-Razorpay-Event-Id', 'evt_e2e_huge')
      .send(hugeBody)
      .expect(413);

    // Valid webhook succeeds and persists sanitized RECEIVED event
    const okWebhook = await request(app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', webhookSig)
      .set('X-Razorpay-Event-Id', 'evt_e2e_valid_001')
      .send(rawWebhookPayload)
      .expect(200);

    expect(okWebhook.body).toMatchObject({
      received: true,
      deduplicated: false,
      eventId: 'evt_e2e_valid_001',
      status: WebhookProcessingStatus.RECEIVED,
    });

    // Duplicate event ID returns deduplicated 200
    const dupWebhook = await request(app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', webhookSig)
      .set('X-Razorpay-Event-Id', 'evt_e2e_valid_001')
      .send(rawWebhookPayload)
      .expect(200);

    expect(dupWebhook.body.deduplicated).toBe(true);
    expect(prisma.paymentWebhookEvents).toHaveLength(1);
    expect(
      JSON.stringify(prisma.paymentWebhookEvents[0].sanitizedPayload),
    ).not.toContain('secret-email@example.com');
    // Subscriptions remain untouched
    expect(prisma.subscriptions).toHaveLength(0);
  });
});
