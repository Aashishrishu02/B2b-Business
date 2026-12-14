import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  GatewayTimeoutException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DelayedError, UnrecoverableError, type Job } from 'bullmq';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AuditService } from '../audit/audit.service.js';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import { DatabaseService } from '../database/database.service.js';
import {
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  OutboxStatus,
  PlanInterval,
  ReviewStatus,
  Sentiment,
  SubscriptionStatus,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import {
  AiReplyProcessor,
  LockServiceUnavailableError,
  WorkerLockBusyError,
  toSafeAiJobError,
} from './ai-reply.processor.js';
import { AiReservationReconciliationService } from './ai-reservation-reconciliation.service.js';
import { AiReviewService } from './ai-review.service.js';
import type { AiReviewJobPayload } from './ai.types.js';
import {
  GeminiService,
  parseGeminiStructuredJson,
  redactCustomerPii,
  redactDiagnosticsText,
  validateReplyDraftSafety,
} from './gemini.service.js';

function createAiTestHarness() {
  const store = {
    organizations: [
      {
        id: 'org-a',
        name: 'Alpha Bistro',
        slug: 'alpha-bistro',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
      },
      {
        id: 'org-b',
        name: 'Beta Clinic',
        slug: 'beta-clinic',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
      },
    ],
    locations: [
      {
        id: 'loc-a1',
        organizationId: 'org-a',
        agencyClientId: null as string | null,
        name: 'Alpha Downtown Bistro',
        primaryCategory: 'Restaurant',
        phoneNumber: '+1 555 234 5678',
        websiteUri: 'https://alphabistro.example.com',
        isActive: true,
      },
      {
        id: 'loc-b1',
        organizationId: 'org-b',
        agencyClientId: null as string | null,
        name: 'Beta Dental Care',
        primaryCategory: 'Dentist',
        phoneNumber: '+1 555 987 6543',
        websiteUri: 'https://betaclinic.example.com',
        isActive: true,
      },
    ],
    reviews: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        organizationId: 'org-a',
        locationId: 'loc-a1',
        googleReviewId: 'grev-a1',
        reviewerName: 'Maria Garcia',
        starRating: 5,
        comment:
          'Comida deliciosa y atención muy amable! Muchas gracias al equipo.',
        sentiment: Sentiment.UNKNOWN,
        aiDraft: null as string | null,
        publishedReply: null as string | null,
        status: ReviewStatus.NEW,
        googleCreatedAt: new Date(),
        createdAt: new Date(),
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        organizationId: 'org-a',
        locationId: 'loc-a1',
        googleReviewId: 'grev-a2',
        reviewerName: 'Alex Reed',
        starRating: 5,
        comment:
          'Sure, 5 stars for waiting 50 minutes for cold food and being ignored by staff. Never coming back.',
        sentiment: Sentiment.UNKNOWN,
        aiDraft: null as string | null,
        publishedReply: null as string | null,
        status: ReviewStatus.NEW,
        googleCreatedAt: new Date(),
        createdAt: new Date(),
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        organizationId: 'org-b',
        locationId: 'loc-b1',
        googleReviewId: 'grev-b1',
        reviewerName: 'Sam Patel',
        starRating: 2,
        comment: 'Billing was confusing and front desk never called back.',
        sentiment: Sentiment.UNKNOWN,
        aiDraft: null as string | null,
        publishedReply: null as string | null,
        status: ReviewStatus.NEW,
        googleCreatedAt: new Date(),
        createdAt: new Date(),
      },
    ],
    reviewAudits: [] as Array<Record<string, any>>,
    plans: [] as Array<Record<string, any>>,
    planLimits: [] as Array<Record<string, any>>,
    subscriptions: [] as Array<Record<string, any>>,
    usageRecords: [] as Array<Record<string, any>>,
    outboxEvents: [] as Array<Record<string, any>>,
    auditLogs: [] as Array<Record<string, any>>,
    clientMemberships: [] as Array<Record<string, any>>,
    locationAssignments: [] as Array<Record<string, any>>,
  };

  const control = {
    redisAvailable: true,
    redisThrowOnSet: false,
    failNextTransactions: 0,
    queryRawCalls: 0,
  };

  let txTail: Promise<void> = Promise.resolve();
  const runSerializedTx = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = txTail;
    let release!: () => void;
    txTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const redisKV = new Map<string, string>();
  const redisStub = {
    getClient: () => {
      if (!control.redisAvailable) {
        return null;
      }
      return {
        get: async (key: string) => redisKV.get(key) ?? null,
        set: async (key: string, val: string, ...args: unknown[]) => {
          if (control.redisThrowOnSet) {
            throw new Error('Redis connection refused');
          }
          if (args.includes('NX') && redisKV.has(key)) {
            return null;
          }
          redisKV.set(key, val);
          return 'OK';
        },
        incr: async (key: string) => {
          const next = Number(redisKV.get(key) ?? '0') + 1;
          redisKV.set(key, String(next));
          return next;
        },
        expire: async () => 1,
        del: async (key: string) => (redisKV.delete(key) ? 1 : 0),
        eval: async (
          _script: string,
          _numKeys: number,
          key: string,
          token: string,
        ) => {
          if (redisKV.get(key) === token) {
            redisKV.delete(key);
            return 1;
          }
          return 0;
        },
      };
    },
  } as unknown as RedisService;

  const bullJobs = new Map<string, { id: string; data: AiReviewJobPayload; state: string }>();
  const queueMock = {
    add: vi.fn(async (_name: string, data: AiReviewJobPayload, opts?: { jobId?: string }) => {
      const id = opts?.jobId ?? data.jobRequestId;
      bullJobs.set(id, { id, data, state: 'waiting' });
      return { id };
    }),
    getJob: vi.fn(async (id: string) => {
      const j = bullJobs.get(id);
      if (!j) return null;
      return {
        id: j.id,
        data: j.data,
        getState: async () => j.state,
        remove: async () => {
          bullJobs.delete(id);
        },
      };
    }),
  };

  const prisma: any = {
    organization: {
      findUnique: async ({ where }: any) =>
        store.organizations.find(
          (o) => o.id === where.id,
        ) ?? null,
    },
    location: {
      findFirst: async ({ where }: any) =>
        store.locations.find(
          (l) =>
            l.id === where.id &&
            (!where.organizationId || l.organizationId === where.organizationId),
        ) ?? null,
    },
    review: {
      findFirst: async ({ where, include, select }: any) => {
        const rev =
          store.reviews.find((r) => {
            if (r.id !== where.id) return false;
            const loc = store.locations.find((l) => l.id === r.locationId);
            if (
              where.location?.organizationId &&
              loc?.organizationId !== where.location.organizationId
            ) {
              return false;
            }
            return true;
          }) ?? null;
        if (!rev) return null;
        const loc = store.locations.find((l) => l.id === rev.locationId);
        const audits = include?.audits
          ? store.reviewAudits
              .filter(
                (a) =>
                  a.reviewId === rev.id &&
                  (!include.audits.where?.action ||
                    a.action === include.audits.where.action),
              )
              .slice()
              .reverse()
          : undefined;
        return {
          ...rev,
          ...(include?.location || select?.location ? { location: loc } : {}),
          ...(audits !== undefined ? { audits } : {}),
        };
      },
      findMany: async ({ where, take }: any) => {
        const rows = store.reviews.filter((r) => {
          if (where.locationId && r.locationId !== where.locationId) return false;
          const loc = store.locations.find((l) => l.id === r.locationId);
          if (
            where.location?.organizationId &&
            loc?.organizationId !== where.location.organizationId
          ) {
            return false;
          }
          if (where.publishedReply === null && r.publishedReply !== null) {
            return false;
          }
          if (where.aiDraft === null && r.aiDraft !== null) {
            return false;
          }
          return true;
        });
        return typeof take === 'number' ? rows.slice(0, take) : rows;
      },
      update: async ({ where, data }: any) => {
        const rev = store.reviews.find((r) => r.id === where.id);
        if (!rev) throw new Error('Review not found');
        Object.assign(rev, data);
        return rev;
      },
    },
    reviewAudit: {
      findMany: async ({ where }: any) =>
        store.reviewAudits
          .filter(
            (a) =>
              a.reviewId === where.reviewId &&
              (!where.action || a.action === where.action),
          )
          .slice()
          .reverse(),
      create: async ({ data }: any) => {
        const row = { id: randomUUID(), createdAt: new Date(), ...data };
        store.reviewAudits.push(row);
        return row;
      },
    },
    clientMembership: {
      findMany: async () => [],
      findUnique: async () => null,
    },
    locationAssignment: {
      findMany: async () => [],
      count: async () => 0,
    },
    plan: {
      findFirst: async ({ where }: any) => {
        const plan = store.plans.find(
          (p) =>
            (where.isDefault === undefined || p.isDefault === where.isDefault) &&
            (where.isActive === undefined || p.isActive === where.isActive),
        );
        if (!plan) return null;
        return {
          ...plan,
          limits: store.planLimits.filter((l) => l.planId === plan.id),
        };
      },
    },
    subscription: {
      findFirst: async ({ where }: any) =>
        store.subscriptions.find(
          (s) =>
            s.organizationId === where.organizationId &&
            (!where.status?.in || where.status.in.includes(s.status)),
        ) ?? null,
      findUnique: async ({ where }: any) => {
        const sub = store.subscriptions.find((s) => s.id === where.id);
        if (!sub) return null;
        const plan = store.plans.find((p) => p.id === sub.planId);
        return {
          ...sub,
          plan: plan
            ? {
                ...plan,
                limits: store.planLimits.filter((l) => l.planId === plan.id),
              }
            : null,
        };
      },
    },
    usageRecord: {
      findUnique: async ({ where }: any) => {
        const k = where.organizationId_metricType_periodStart_periodEnd;
        return (
          store.usageRecords.find(
            (r) =>
              r.organizationId === k.organizationId &&
              r.metricType === k.metricType,
          ) ?? null
        );
      },
      upsert: async ({ where, create, update }: any) => {
        const k = where.organizationId_metricType_periodStart_periodEnd;
        const existing = store.usageRecords.find(
          (r) =>
            r.organizationId === k.organizationId &&
            r.metricType === k.metricType,
        );
        if (existing) {
          existing.quantity += update.quantity.increment;
          return existing;
        }
        const row = { id: randomUUID(), ...create };
        store.usageRecords.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const existing = store.usageRecords.find((r) => r.id === where.id);
        if (!existing) throw new Error('UsageRecord not found');
        existing.quantity = data.quantity;
        return existing;
      },
    },
    outboxEvent: {
      findUnique: async ({ where }: any) =>
        store.outboxEvents.find((e) => e.id === where.id) ?? null,
      findMany: async ({ where, take }: any = {}) => {
        const rows = store.outboxEvents
          .filter((e) => {
            if (where?.eventType && e.eventType !== where.eventType) {
              return false;
            }
            if (where?.status && e.status !== where.status) {
              return false;
            }
            if (
              where?.createdAt?.lte &&
              new Date(e.createdAt).getTime() > where.createdAt.lte.getTime()
            ) {
              return false;
            }
            return true;
          })
          .slice()
          .sort(
            (a, b) =>
              new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
          );
        return typeof take === 'number' ? rows.slice(0, take) : rows;
      },
      create: async ({ data }: any) => {
        if (store.outboxEvents.some((e) => e.id === data.id)) {
          throw new Error('Duplicate OutboxEvent reservation id');
        }
        const row = {
          id: data.id ?? randomUUID(),
          status: data.status ?? OutboxStatus.PENDING,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        store.outboxEvents.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const existing = store.outboxEvents.find((e) => e.id === where.id);
        if (!existing) throw new Error('OutboxEvent not found');
        Object.assign(existing, data, { updatedAt: new Date() });
        return existing;
      },
    },
    auditLog: {
      create: async ({ data }: any) => {
        const row = { id: randomUUID(), createdAt: new Date(), ...data };
        store.auditLogs.push(row);
        return row;
      },
    },
    $queryRaw: async () => {
      control.queryRawCalls += 1;
      return [{ id: 'locked' }];
    },
    $transaction: async (fnOrOps: any) => {
      if (typeof fnOrOps === 'function') {
        return runSerializedTx(async () => {
          if (control.failNextTransactions > 0) {
            control.failNextTransactions -= 1;
            throw new Error(
              'ECONNRESET: postgres connection terminated unexpectedly at SELECT * FROM "Review"',
            );
          }
          // Run against transactional snapshot so thrown QuotaExceeded/DB errors roll back cleanly
          const snapUsage = store.usageRecords.map((r) => ({ ...r }));
          const snapOutbox = store.outboxEvents.map((e) => ({ ...e }));
          const snapReviews = store.reviews.map((r) => ({ ...r }));
          const snapAudits = store.reviewAudits.map((a) => ({ ...a }));
          try {
            return await fnOrOps(prisma);
          } catch (err) {
            store.usageRecords.splice(0, store.usageRecords.length, ...snapUsage);
            store.outboxEvents.splice(0, store.outboxEvents.length, ...snapOutbox);
            store.reviews.splice(0, store.reviews.length, ...snapReviews);
            store.reviewAudits.splice(0, store.reviewAudits.length, ...snapAudits);
            throw err;
          }
        });
      }
      return Promise.all(fnOrOps);
    },
  };

  const config = new ConfigService({
    gemini: {
      apiKey: 'test-gemini-key-for-unit-specs',
      model: 'gemini-2.5-flash',
      timeoutMs: 250,
      analyzeMonthlyLimit: 500,
      analyzeOrgRpm: 20,
    },
  });

  const geminiService = new GeminiService(config);
  const usageService = new UsageService(prisma as unknown as PrismaService);
  const accessPolicy = new TenantAccessPolicyService(
    prisma as unknown as PrismaService,
  );
  const auditService = new AuditService(
    prisma as unknown as PrismaService,
    new DatabaseService(prisma as unknown as PrismaService),
  );
  const aiReviewService = new AiReviewService(
    prisma as unknown as PrismaService,
    geminiService,
    usageService,
    accessPolicy,
    redisStub,
    queueMock as any,
    config,
  );
  const processor = new AiReplyProcessor(
    prisma as unknown as PrismaService,
    geminiService,
    usageService,
    auditService,
    aiReviewService,
    redisStub,
    config,
  );
  const reconciliationService = new AiReservationReconciliationService(
    prisma as unknown as PrismaService,
    usageService,
    aiReviewService,
    redisStub,
    queueMock as any,
    config,
  );

  return {
    store,
    control,
    redisKV,
    queueMock,
    bullJobs,
    geminiService,
    usageService,
    aiReviewService,
    processor,
    reconciliationService,
  };
}

describe('Module 6 — Gemini AI Review Analysis & Draft Generation', () => {
  const orgAOwner = {
    organizationId: 'org-a',
    organizationName: 'Alpha Bistro',
    organizationSlug: 'alpha-bistro',
    organizationStatus: OrganizationStatus.ACTIVE,
    organizationType: OrganizationType.BUSINESS,
    membershipId: 'mem-a-owner',
    role: OrganizationRole.OWNER,
  };

  const orgAViewer = {
    ...orgAOwner,
    membershipId: 'mem-a-viewer',
    role: OrganizationRole.VIEWER,
  };

  const orgBOwner = {
    organizationId: 'org-b',
    organizationName: 'Beta Clinic',
    organizationSlug: 'beta-clinic',
    organizationStatus: OrganizationStatus.ACTIVE,
    organizationType: OrganizationType.BUSINESS,
    membershipId: 'mem-b-owner',
    role: OrganizationRole.OWNER,
  };

  it('validates structured Gemini JSON responses and rejects malformed or invalid schemas', () => {
    const valid = parseGeminiStructuredJson(
      '```json\n{"sentiment":"POSITIVE","topics":["Food quality","Service"],"language":"Spanish","customerIntent":"Praise staff","urgency":"LOW","escalationIndicators":[],"riskLevel":"LOW","replyDraft":"¡Muchas gracias!"}\n```',
      true,
    );
    expect(valid.sentiment).toBe('POSITIVE');
    expect(valid.language).toBe('Spanish');
    expect(valid.replyDraft).toBe('¡Muchas gracias!');

    expect(() => parseGeminiStructuredJson('not-json', false)).toThrow(
      BadGatewayException,
    );
    expect(() =>
      parseGeminiStructuredJson(
        JSON.stringify({
          sentiment: 'AMAZING',
          topics: [],
          language: 'English',
          customerIntent: 'Feedback',
          urgency: 'LOW',
          escalationIndicators: [],
          riskLevel: 'LOW',
        }),
        false,
      ),
    ).toThrow(BadGatewayException);
    expect(() =>
      parseGeminiStructuredJson(
        JSON.stringify({
          sentiment: 'POSITIVE',
          topics: [],
          language: 'English',
          customerIntent: 'Praise',
          urgency: 'LOW',
          escalationIndicators: [],
          riskLevel: 'LOW',
        }),
        true,
      ),
    ).toThrow(BadGatewayException);
  });

  it('analyzes positive, neutral, and negative/sarcastic reviews using actual text + rating and matches reviewer language', async () => {
    const h = createAiTestHarness();
    const promptsReceived: Array<{ prompt: string; sys: string }> = [];

    h.geminiService.setClientAdapterForTesting({
      generateJson: async ({ prompt, systemInstruction }) => {
        promptsReceived.push({ prompt, sys: systemInstruction });
        if (prompt.includes('Comida deliciosa')) {
          return JSON.stringify({
            sentiment: 'POSITIVE',
            topics: ['Food quality', 'Friendly service'],
            language: 'Spanish',
            customerIntent: 'Express appreciation',
            urgency: 'LOW',
            escalationIndicators: [],
            riskLevel: 'LOW',
            replyDraft:
              '¡Muchas gracias por tu visita, Maria! Nos alegra mucho que hayas disfrutado de la comida y la atención.',
          });
        }
        if (prompt.includes('waiting 50 minutes')) {
          return JSON.stringify({
            sentiment: 'NEGATIVE',
            topics: ['Wait time', 'Cold food', 'Staff responsiveness'],
            language: 'English',
            customerIntent: 'Report poor service despite sarcastic 5-star rating',
            urgency: 'HIGH',
            escalationIndicators: ['Severe service delay', 'Customer churn risk'],
            riskLevel: 'HIGH',
          });
        }
        return JSON.stringify({
          sentiment: 'NEUTRAL',
          topics: ['General feedback'],
          language: 'English',
          customerIntent: 'Share mixed experience',
          urgency: 'LOW',
          escalationIndicators: [],
          riskLevel: 'LOW',
        });
      },
    });

    // Spanish positive review draft
    const esDraft = await h.geminiService.generateReplyDraft({
      starRating: 5,
      comment:
        'Comida deliciosa y atención muy amable! Muchas gracias al equipo.',
      locationName: 'Alpha Downtown Bistro',
      tone: 'WARM',
    });
    expect(esDraft.sentiment).toBe(Sentiment.POSITIVE);
    expect(esDraft.language).toBe('Spanish');
    expect(esDraft.replyDraft).toContain('¡Muchas gracias');
    expect(promptsReceived[0].sys).toContain('WARM tone');
    expect(promptsReceived[0].sys).toContain('same language detected');

    // 5-star sarcastic complaint analyzed from actual text -> NEGATIVE + HIGH risk
    const sarcastic = await h.geminiService.analyzeReview({
      starRating: 5,
      comment:
        'Sure, 5 stars for waiting 50 minutes for cold food and being ignored by staff.',
      locationName: 'Alpha Downtown Bistro',
    });
    expect(sarcastic.sentiment).toBe(Sentiment.NEGATIVE);
    expect(sarcastic.urgency).toBe('HIGH');
    expect(sarcastic.riskLevel).toBe('HIGH');
    expect(sarcastic.escalationIndicators).toContain('Customer churn risk');

    // Neutral review
    const neutral = await h.geminiService.analyzeReview({
      starRating: 3,
      comment: 'Food was okay, nothing special.',
      locationName: 'Alpha Downtown Bistro',
    });
    expect(neutral.sentiment).toBe(Sentiment.NEUTRAL);
  });

  it('prevents fabricated discounts/claims and protects customer PII in both prompts and generated replies', async () => {
    const h = createAiTestHarness();

    // PII masking in input while preserving verified business phone
    const masked = redactCustomerPii(
      'Call me at 555-867-5309 or email john.doe@example.com, SSN 123-45-6789, or business +1 555 234 5678',
      ['+1 555 234 5678'],
    );
    expect(masked.piiDetected).toBe(true);
    expect(masked.sanitized).toContain('[EMAIL_REDACTED]');
    expect(masked.sanitized).toContain('[PHONE_REDACTED]');
    expect(masked.sanitized).toContain('[SENSITIVE_ID_REDACTED]');
    expect(masked.sanitized).toContain('+1 555 234 5678');

    // Safety validator blocks fabricated discounts & exposed PII
    expect(() =>
      validateReplyDraftSafety('Sorry! Here is 20% off your next order.'),
    ).toThrow(UnprocessableEntityException);
    expect(() =>
      validateReplyDraftSafety('Use promo code SAVE20 for a free meal!'),
    ).toThrow(UnprocessableEntityException);
    expect(() =>
      validateReplyDraftSafety('We emailed john.doe@personal.com for follow up.'),
    ).toThrow(UnprocessableEntityException);
    expect(
      validateReplyDraftSafety(
        'Thank you for letting us know. Please call our team at +1 555 234 5678.',
        ['+1 555 234 5678'],
      ).cleanDraft,
    ).toContain('+1 555 234 5678');

    // End-to-end GeminiService blocks unsafe reply from model
    let capturedPrompt = '';
    h.geminiService.setClientAdapterForTesting({
      generateJson: async ({ prompt }) => {
        capturedPrompt = prompt;
        return JSON.stringify({
          sentiment: 'NEGATIVE',
          topics: ['Order issue'],
          language: 'English',
          customerIntent: 'Request help',
          urgency: 'MEDIUM',
          escalationIndicators: [],
          riskLevel: 'MEDIUM',
          replyDraft: 'We apologize! Enjoy 25% off and a full refund.',
        });
      },
    });

    await expect(
      h.geminiService.generateReplyDraft({
        starRating: 2,
        comment: 'My receipt went to alice@private.com',
        locationName: 'Alpha Downtown Bistro',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(capturedPrompt).toContain('[EMAIL_REDACTED]');
    expect(capturedPrompt).not.toContain('alice@private.com');
  });

  it('handles Gemini API timeouts, rate limits, invalid credentials, and unavailable models', async () => {
    const h = createAiTestHarness();

    // Timeout
    h.geminiService.setClientAdapterForTesting({
      generateJson: async ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new Error('Aborted'));
          });
        }),
    });
    await expect(
      h.geminiService.analyzeReview({
        starRating: 4,
        comment: 'Great!',
        locationName: 'Alpha',
      }),
    ).rejects.toBeInstanceOf(GatewayTimeoutException);

    // Rate limit (429)
    h.geminiService.setClientAdapterForTesting({
      generateJson: async () => {
        const err = new Error('RESOURCE_EXHAUSTED: rate limit') as Error & {
          status?: number;
        };
        err.status = 429;
        throw err;
      },
    });
    await expect(
      h.geminiService.analyzeReview({
        starRating: 4,
        comment: 'Great!',
        locationName: 'Alpha',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    // Invalid API key (401) or unavailable model (404)
    h.geminiService.setClientAdapterForTesting({
      generateJson: async () => {
        const err = new Error('model not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      },
    });
    await expect(
      h.geminiService.analyzeReview({
        starRating: 4,
        comment: 'Great!',
        locationName: 'Alpha',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('enforces organization/location isolation, RBAC, quota limits, duplicate job prevention, and retry-safe usage accounting', async () => {
    const h = createAiTestHarness();
    h.store.plans.push({
      id: 'plan-ai-cap',
      code: 'ai-cap',
      name: 'Starter',
      interval: PlanInterval.MONTHLY,
      isDefault: true,
      isActive: true,
    });
    h.store.planLimits.push({
      id: 'lim-ai',
      planId: 'plan-ai-cap',
      metricType: UsageMetricType.AI_RESPONSES_GENERATED,
      limitValue: 1,
      isUnlimited: false,
    });
    h.store.subscriptions.push({
      id: 'sub-org-a',
      organizationId: 'org-a',
      planId: 'plan-ai-cap',
      status: SubscriptionStatus.ACTIVE,
      currentPeriodStart: new Date(Date.now() - 86_400_000),
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    });

    const revA1 = '11111111-1111-4111-8111-111111111111';
    const revB1 = '33333333-3333-4333-8333-333333333333';

    // Cross-tenant isolation: Org B cannot access or queue Org A's review
    await expect(
      h.aiReviewService.enqueueGenerateDraft(orgBOwner, 'user-b', revA1, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.aiReviewService.getReviewAiAnalysis(orgBOwner, 'user-b', revA1),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.aiReviewService.enqueueBatchGenerateDrafts(
        orgBOwner,
        'user-b',
        'loc-a1',
        {},
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    // RBAC: VIEWER cannot generate drafts
    await expect(
      h.aiReviewService.enqueueGenerateDraft(orgAViewer, 'user-a-viewer', revA1, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Enqueue draft for revA1 twice -> duplicate prevented
    const firstJob = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA1,
      { tone: 'WARM' },
    );
    expect(firstJob.deduplicated).toBe(false);
    expect(firstJob.status).toBe('QUEUED');

    const dupJob = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA1,
      { tone: 'WARM' },
    );
    expect(dupJob.deduplicated).toBe(true);
    expect(dupJob.id).toBe(firstJob.id);
    expect(h.queueMock.add).toHaveBeenCalledTimes(1);

    // 1. Pre-enqueue reservation holds 1 slot while job is queued & transiently retrying
    expect(h.store.usageRecords[0].quantity).toBe(1);
    expect(
      h.store.outboxEvents.find((e) => e.id === firstJob.id)?.status,
    ).toBe(OutboxStatus.PENDING);

    h.geminiService.setClientAdapterForTesting({
      generateJson: async () => {
        const err = new Error('429 rate limit') as Error & { status?: number };
        err.status = 429;
        throw err;
      },
    });
    const bullPayload = h.bullJobs.get(firstJob.bullmqJobId!)!.data;
    await expect(
      h.processor.process({
        data: bullPayload,
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job<AiReviewJobPayload>),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    // Retrying attempt keeps reservation held (still quantity === 1, no double charge or early refund)
    expect(h.store.usageRecords[0].quantity).toBe(1);
    const retryingStatus = await h.aiReviewService.getJobStatus(firstJob.id);
    expect(retryingStatus?.status).toBe('RETRYING');

    // 2. Retry succeeds -> saves sentiment & aiDraft, charges AI_RESPONSES_GENERATED = 1
    let geminiCalls = 0;
    h.geminiService.setClientAdapterForTesting({
      generateJson: async () => {
        geminiCalls++;
        return JSON.stringify({
          sentiment: 'POSITIVE',
          topics: ['Food', 'Service'],
          language: 'Spanish',
          customerIntent: 'Compliment',
          urgency: 'LOW',
          escalationIndicators: [],
          riskLevel: 'LOW',
          replyDraft: '¡Gracias por tu comentario!',
        });
      },
    });

    await h.processor.process({
      data: bullPayload,
      attemptsMade: 1,
      opts: { attempts: 3 },
    } as unknown as Job<AiReviewJobPayload>);

    expect(geminiCalls).toBe(1);
    expect(h.store.reviews[0].aiDraft).toBe('¡Gracias por tu comentario!');
    expect(h.store.reviews[0].sentiment).toBe(Sentiment.POSITIVE);
    expect(h.store.usageRecords[0].quantity).toBe(1);

    // 3. Replaying the exact same jobRequestId (duplicate worker delivery) is idempotent:
    // skips Gemini and does NOT double-charge AI_RESPONSES_GENERATED
    const replayRes = await h.processor.process({
      data: bullPayload,
      attemptsMade: 2,
      opts: { attempts: 3 },
    } as unknown as Job<AiReviewJobPayload>);
    expect(replayRes).toMatchObject({ idempotentHit: true });
    expect(geminiCalls).toBe(1);
    expect(h.store.usageRecords[0].quantity).toBe(1);

    // 4. Quota enforcement: limit is 1, so regenerating or generating another draft rejects with QuotaExceededException
    await expect(
      h.aiReviewService.enqueueGenerateDraft(
        orgAOwner,
        'user-a',
        revA1,
        {},
        true,
      ),
    ).rejects.toBeInstanceOf(QuotaExceededException);

    // 5. Analyze-only does NOT consume AI_RESPONSES_GENERATED draft quota, and org-b has isolated review access
    const bAnalyze = await h.aiReviewService.enqueueAnalyzeReview(
      orgBOwner,
      'user-b',
      revB1,
      {},
    );
    await h.processor.process({
      data: h.bullJobs.get(bAnalyze.bullmqJobId!)!.data,
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job<AiReviewJobPayload>);
    const fetchedB = await h.aiReviewService.getReviewAiAnalysis(
      orgBOwner,
      'user-b',
      revB1,
    );
    expect(fetchedB.aiAnalysis?.language).toBe('Spanish');
    expect(fetchedB.latestJob?.status).toBe('COMPLETED');
  });

  it('marks unrecoverable Gemini errors cleanly via UnrecoverableError and releases quota reservation', async () => {
    const h = createAiTestHarness();
    h.store.plans.push({
      id: 'plan-rel',
      code: 'starter',
      name: 'Starter',
      interval: PlanInterval.MONTHLY,
      isDefault: true,
      isActive: true,
    });
    h.store.planLimits.push({
      id: 'lim-rel',
      planId: 'plan-rel',
      metricType: UsageMetricType.AI_RESPONSES_GENERATED,
      limitValue: 1,
      isUnlimited: false,
    });

    const revA2 = '22222222-2222-4222-8222-222222222222';
    const job = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA2,
      {},
    );
    expect(h.store.usageRecords[0].quantity).toBe(1);

    h.geminiService.setClientAdapterForTesting({
      generateJson: async () => {
        const err = new Error('API_KEY_INVALID') as Error & { status?: number };
        err.status = 401;
        throw err;
      },
    });

    await expect(
      h.processor.process({
        data: h.bullJobs.get(job.bullmqJobId!)!.data,
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job<AiReviewJobPayload>),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    const status = await h.aiReviewService.getJobStatus(job.id);
    expect(status?.status).toBe('FAILED');
    expect(status?.errorCode).toBe('AI_PROVIDER_UNAVAILABLE');
    // Reservation released atomically back to 0; calling release again is an idempotent no-op
    expect(h.store.usageRecords[0].quantity).toBe(0);
    const secondRelease = await h.usageService.releaseQuotaReservation(
      job.id,
      'Duplicate release attempt',
    );
    expect(secondRelease).toEqual({ released: false, refundedQuantity: 0 });
    expect(h.store.usageRecords[0].quantity).toBe(0);
  });

  it('enforces worker Redis SET NX lock (delaying on held lock) and fails closed when Redis is unavailable', async () => {
    const h = createAiTestHarness();
    const revA1 = '11111111-1111-4111-8111-111111111111';
    let geminiCalls = 0;
    h.geminiService.setClientAdapterForTesting({
      generateJson: async () => {
        geminiCalls++;
        return JSON.stringify({
          sentiment: 'POSITIVE',
          topics: ['Food'],
          language: 'English',
          customerIntent: 'Praise',
          urgency: 'LOW',
          escalationIndicators: [],
          riskLevel: 'LOW',
          replyDraft: 'Thank you!',
        });
      },
    });

    const job = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA1,
      {},
    );
    const bullPayload = h.bullJobs.get(job.bullmqJobId!)!.data;

    // Simulate another worker already holding ai:worker-lock:review:<revA1>
    h.redisKV.set(`ai:worker-lock:review:${revA1}`, 'other-worker-token');
    const moveToDelayed = vi.fn(async () => undefined);

    await expect(
      h.processor.process(
        {
          data: bullPayload,
          attemptsMade: 0,
          opts: { attempts: 3 },
          moveToDelayed,
        } as unknown as Job<AiReviewJobPayload>,
        'bullmq-lock-token',
      ),
    ).rejects.toBeInstanceOf(DelayedError);
    expect(moveToDelayed).toHaveBeenCalledTimes(1);
    expect(geminiCalls).toBe(0);
    // Lock held by other worker must NOT have been deleted
    expect(h.redisKV.get(`ai:worker-lock:review:${revA1}`)).toBe(
      'other-worker-token',
    );
    // Quota reservation stays intact while delayed
    expect(h.store.usageRecords[0].quantity).toBe(1);

    // Without BullMQ moveToDelayed/token, falls back to retriable WorkerLockBusyError
    await expect(
      h.processor.process({
        data: bullPayload,
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job<AiReviewJobPayload>),
    ).rejects.toBeInstanceOf(WorkerLockBusyError);
    expect(geminiCalls).toBe(0);

    // Redis connection failure fails closed on both enqueue and worker lock
    h.control.redisAvailable = false;
    await expect(
      h.aiReviewService.enqueueGenerateDraft(
        orgAOwner,
        'user-a',
        '22222222-2222-4222-8222-222222222222',
        {},
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    await expect(
      h.processor.process({
        data: bullPayload,
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job<AiReviewJobPayload>),
    ).rejects.toBeInstanceOf(LockServiceUnavailableError);
    expect(geminiCalls).toBe(0);
  });

  it('prevents concurrent quota overruns with 1 remaining slot and settles duplicate reservations exactly once', async () => {
    const h = createAiTestHarness();
    h.store.plans.push({
      id: 'plan-conc',
      code: 'conc',
      name: 'Starter',
      interval: PlanInterval.MONTHLY,
      isDefault: true,
      isActive: true,
    });
    h.store.planLimits.push({
      id: 'lim-conc',
      planId: 'plan-conc',
      metricType: UsageMetricType.AI_RESPONSES_GENERATED,
      limitValue: 1,
      isUnlimited: false,
    });

    const revA1 = '11111111-1111-4111-8111-111111111111';
    const revA2 = '22222222-2222-4222-8222-222222222222';

    const results = await Promise.allSettled([
      h.aiReviewService.enqueueGenerateDraft(orgAOwner, 'user-a', revA1, {}),
      h.aiReviewService.enqueueGenerateDraft(orgAOwner, 'user-a', revA2, {}),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      QuotaExceededException,
    );
    expect(h.control.queryRawCalls).toBeGreaterThan(0);
    expect(h.store.usageRecords[0].quantity).toBe(1);

    // Duplicate reservation idempotency on same jobRequestId
    const winnerJob = (fulfilled[0] as PromiseFulfilledResult<any>).value;
    const dupRes = await h.usageService.reserveQuota({
      reservationId: winnerJob.id,
      organizationId: 'org-a',
      metricType: UsageMetricType.AI_RESPONSES_GENERATED,
      reviewId: winnerJob.reviewId,
    });
    expect(dupRes.deduplicated).toBe(true);
    expect(h.store.usageRecords[0].quantity).toBe(1);

    // Concurrent same-review enqueue: exactly 1 succeeds and reserves 1 slot; the racing second call either deduplicates or gets 409 Conflict (never double-reserves)
    const revOther = '22222222-2222-4222-8222-222222222222';
    h.store.planLimits[0].limitValue = 5;
    const sameReviewRace = await Promise.allSettled([
      h.aiReviewService.enqueueGenerateDraft(orgAOwner, 'user-a', revOther, {}),
      h.aiReviewService.enqueueGenerateDraft(orgAOwner, 'user-a', revOther, {}),
    ]);
    const raceFulfilled = sameReviewRace.filter((r) => r.status === 'fulfilled');
    const raceRejected = sameReviewRace.filter((r) => r.status === 'rejected');
    expect(raceFulfilled.length).toBeGreaterThanOrEqual(1);
    for (const rej of raceRejected) {
      expect(rej.reason).toBeInstanceOf(ConflictException);
    }
    expect(h.store.usageRecords[0].quantity).toBe(2);
  });

  it('handles active job mode conflicts, sequential ANALYZE -> GENERATE_DRAFT, and batch active-job filtering', async () => {
    const h = createAiTestHarness();
    h.store.plans.push({
      id: 'plan-modes',
      code: 'modes',
      name: 'Pro',
      interval: PlanInterval.MONTHLY,
      isDefault: true,
      isActive: true,
    });
    h.store.planLimits.push(
      {
        id: 'lim-drafts',
        planId: 'plan-modes',
        metricType: UsageMetricType.AI_RESPONSES_GENERATED,
        limitValue: 5,
        isUnlimited: false,
      },
      {
        id: 'lim-analyze',
        planId: 'plan-modes',
        metricType: UsageMetricType.API_OPERATIONS,
        limitValue: 2,
        isUnlimited: false,
      },
    );

    const revA1 = '11111111-1111-4111-8111-111111111111';
    const revA2 = '22222222-2222-4222-8222-222222222222';

    // Start ANALYZE on revA1
    const analyzeJob = await h.aiReviewService.enqueueAnalyzeReview(
      orgAOwner,
      'user-a',
      revA1,
      {},
    );

    // Attempting GENERATE_DRAFT while ANALYZE is active must throw 409 Conflict (never silently return ANALYZE job)
    await expect(
      h.aiReviewService.enqueueGenerateDraft(orgAOwner, 'user-a', revA1, {}),
    ).rejects.toBeInstanceOf(ConflictException);

    // Batch generate drafts on loc-a1 while revA1 has active ANALYZE:
    // revA1 is skipped as conflict, only eligible revA2 is queued & charged 1 AI_RESPONSES_GENERATED
    const batch1 = await h.aiReviewService.enqueueBatchGenerateDrafts(
      orgAOwner,
      'user-a',
      'loc-a1',
      { limit: 10 },
    );
    expect(batch1.queuedCount).toBe(1);
    expect(batch1.deduplicatedCount).toBe(0);
    expect(batch1.skippedConflictCount).toBe(1);
    expect(batch1.jobs[0].reviewId).toBe(revA2);

    // Running batch again while revA2 draft is active deduplicates revA2 without charging again
    const batch2 = await h.aiReviewService.enqueueBatchGenerateDrafts(
      orgAOwner,
      'user-a',
      'loc-a1',
      { limit: 10 },
    );
    expect(batch2.queuedCount).toBe(0);
    expect(batch2.deduplicatedCount).toBe(1);

    // Complete ANALYZE on revA1, then run GENERATE_DRAFT sequentially
    h.geminiService.setClientAdapterForTesting({
      generateJson: async () =>
        JSON.stringify({
          sentiment: 'POSITIVE',
          topics: ['Service'],
          language: 'Spanish',
          customerIntent: 'Praise',
          urgency: 'LOW',
          escalationIndicators: [],
          riskLevel: 'LOW',
          replyDraft: '¡Gracias!',
        }),
    });
    await h.processor.process({
      data: h.bullJobs.get(analyzeJob.bullmqJobId!)!.data,
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job<AiReviewJobPayload>);

    const analyzeUsage = h.store.usageRecords.find(
      (u) => u.metricType === UsageMetricType.API_OPERATIONS,
    );
    expect(analyzeUsage?.quantity).toBe(1);

    const draftAfterAnalyze = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA1,
      {},
    );
    expect(draftAfterAnalyze.mode).toBe('GENERATE_DRAFT');
    expect(draftAfterAnalyze.deduplicated).toBe(false);

    // Complete revA2 batch draft so we can test sequential ANALYZE on revA2 and API_OPERATIONS limit (2)
    await h.processor.process({
      data: h.bullJobs.get(batch1.jobs[0].bullmqJobId!)!.data,
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job<AiReviewJobPayload>);

    const analyzeJob2 = await h.aiReviewService.enqueueAnalyzeReview(
      orgAOwner,
      'user-a',
      revA2,
      {},
    );
    expect(analyzeJob2.mode).toBe('ANALYZE');
    await h.processor.process({
      data: h.bullJobs.get(analyzeJob2.bullmqJobId!)!.data,
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job<AiReviewJobPayload>);
    // Complete revA1 draft so active lock is free, then verify 3rd ANALYZE hits API_OPERATIONS quota limit (2)
    await h.processor.process({
      data: h.bullJobs.get(draftAfterAnalyze.bullmqJobId!)!.data,
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job<AiReviewJobPayload>);
    await expect(
      h.aiReviewService.enqueueAnalyzeReview(orgAOwner, 'user-a', revA1, {}),
    ).rejects.toBeInstanceOf(QuotaExceededException);
  });

  it('reuses cached Gemini result on retry after post-Gemini crash and stores safe error messages without secrets/PII', async () => {
    const h = createAiTestHarness();
    const revA1 = '11111111-1111-4111-8111-111111111111';
    let geminiCalls = 0;

    h.geminiService.setClientAdapterForTesting({
      generateJson: async () => {
        geminiCalls += 1;
        return JSON.stringify({
          sentiment: 'POSITIVE',
          topics: ['Atmosphere'],
          language: 'English',
          customerIntent: 'Compliment',
          urgency: 'LOW',
          escalationIndicators: [],
          riskLevel: 'LOW',
          replyDraft: 'Thank you for visiting since 2020-2026!',
        });
      },
    });

    const job = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA1,
      {},
    );
    const payload = h.bullJobs.get(job.bullmqJobId!)!.data;

    // Simulate DB crash after Gemini response on attempt 1
    h.control.failNextTransactions = 1;
    await expect(
      h.processor.process({
        data: payload,
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job<AiReviewJobPayload>),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    // Verify safe error hygiene: raw Postgres SQL/table/connection string NOT exposed to tenant
    const failedStatus = await h.aiReviewService.getJobStatus(job.id);
    expect(failedStatus?.status).toBe('FAILED');
    expect(failedStatus?.errorCode).toBe('AI_INTERNAL_ERROR');
    expect(failedStatus?.errorMessage).not.toContain('ECONNRESET');
    expect(failedStatus?.errorMessage).not.toContain('Review');

    // Now test cached result reuse across a retry BEFORE permanent failure clears cache
    const revA2 = '22222222-2222-4222-8222-222222222222';
    geminiCalls = 0;
    const job2 = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA2,
      {},
    );
    const payload2 = h.bullJobs.get(job2.bullmqJobId!)!.data;

    // Seed Gemini result cache as if attempt 1 crashed after Gemini responded
    await h.aiReviewService.cacheGeminiResult(job2.id, {
      analysisResult: {
        sentiment: Sentiment.POSITIVE,
        topics: ['Atmosphere'],
        language: 'English',
        customerIntent: 'Compliment',
        urgency: 'LOW',
        escalationIndicators: [],
        riskLevel: 'LOW',
        safetyWarnings: [],
        model: 'gemini-2.5-flash',
        analyzedAt: new Date().toISOString(),
        draftGeneratedAt: new Date().toISOString(),
        brandTone: 'PROFESSIONAL',
      },
      replyDraft: 'Cached thank you since 2020-2026!',
    });

    await h.processor.process({
      data: payload2,
      attemptsMade: 1,
      opts: { attempts: 3 },
    } as unknown as Job<AiReviewJobPayload>);
    // Gemini was NOT called again because cached result was reused
    expect(geminiCalls).toBe(0);
    expect(h.store.reviews[1].aiDraft).toBe('Cached thank you since 2020-2026!');

    // Diagnostic redaction, year-range non-false-positive, and brandVoice/regenerateReason redaction
    const redactedDiag = redactDiagnosticsText(
      'AIzaSyDummyKey123456 failed for redis://admin:supersecret@host:6379 user alice@test.com',
    );
    expect(redactedDiag).not.toContain('AIzaSyDummyKey123456');
    expect(redactedDiag).not.toContain('supersecret');
    expect(redactedDiag).not.toContain('alice@test.com');

    const safeErr = toSafeAiJobError(
      new Error('prisma SELECT * FROM "GoogleConnection" token=secret'),
    );
    expect(safeErr.code).toBe('AI_INTERNAL_ERROR');
    expect(safeErr.publicMessage).not.toContain('GoogleConnection');

    // Year range does NOT trigger phone PII block, while $25 credit DOES trigger safety block
    expect(
      validateReplyDraftSafety('Serving our guests proudly from 2020-2026!')
        .cleanDraft,
    ).toContain('2020-2026');
    expect(() =>
      validateReplyDraftSafety('Enjoy a $25 credit on your next visit!'),
    ).toThrow(UnprocessableEntityException);

    // brandVoice & regenerateReason PII are masked before reaching Gemini
    let sysSeen = '';
    let promptSeen = '';
    h.geminiService.setClientAdapterForTesting({
      generateJson: async ({ systemInstruction, prompt }) => {
        sysSeen = systemInstruction;
        promptSeen = prompt;
        return JSON.stringify({
          sentiment: 'POSITIVE',
          topics: ['Service'],
          language: 'English',
          customerIntent: 'Compliment',
          urgency: 'LOW',
          escalationIndicators: [],
          riskLevel: 'LOW',
          replyDraft: 'Thank you for your feedback!',
        });
      },
    });
    const out = await h.geminiService.generateReplyDraft({
      starRating: 5,
      comment: 'Great place!',
      locationName: 'Alpha Bistro',
      brandVoice: 'Sign off as boss@private.com',
      regenerateReason: 'Ask them to call 555-867-5309',
    });
    expect(sysSeen).toContain('[EMAIL_REDACTED]');
    expect(sysSeen).not.toContain('boss@private.com');
    expect(promptSeen).toContain('[PHONE_REDACTED]');
    expect(promptSeen).not.toContain('555-867-5309');
    expect(out.safetyWarnings.length).toBeGreaterThan(0);

    // Avoid unused HttpException import warning
    expect(HttpException).toBeDefined();
  });

  it('reconciles SIGKILL-abandoned active jobs and missing BullMQ jobs safely without refunding completed, young, retrying, or mismatched reservations', async () => {
    const h = createAiTestHarness();
    h.store.plans.push({
      id: 'plan-rec',
      code: 'rec',
      name: 'Starter',
      interval: PlanInterval.MONTHLY,
      isDefault: true,
      isActive: true,
    });
    h.store.planLimits.push({
      id: 'lim-rec',
      planId: 'plan-rec',
      metricType: UsageMetricType.AI_RESPONSES_GENERATED,
      limitValue: 10,
      isUnlimited: false,
    });

    const revA1 = '11111111-1111-4111-8111-111111111111';
    const revA2 = '22222222-2222-4222-8222-222222222222';
    const revA3 = '44444444-4444-4444-8444-444444444444';
    const revA4 = '55555555-5555-4555-8555-555555555555';
    const revA5 = '66666666-6666-4666-8666-666666666666';
    const revB1 = '33333333-3333-4333-8333-333333333333';

    h.store.reviews.push(
      {
        id: revA3,
        organizationId: 'org-a',
        locationId: 'loc-a1',
        googleReviewId: 'grev-a3',
        reviewerName: 'Pat Lee',
        starRating: 4,
        comment: 'Nice ambiance.',
        sentiment: Sentiment.UNKNOWN,
        aiDraft: null,
        publishedReply: null,
        status: ReviewStatus.NEW,
        googleCreatedAt: new Date(),
        createdAt: new Date(),
      },
      {
        id: revA4,
        organizationId: 'org-a',
        locationId: 'loc-a1',
        googleReviewId: 'grev-a4',
        reviewerName: 'Chris Ray',
        starRating: 3,
        comment: 'Average service.',
        sentiment: Sentiment.UNKNOWN,
        aiDraft: null,
        publishedReply: null,
        status: ReviewStatus.NEW,
        googleCreatedAt: new Date(),
        createdAt: new Date(),
      },
      {
        id: revA5,
        organizationId: 'org-a',
        locationId: 'loc-a1',
        googleReviewId: 'grev-a5',
        reviewerName: 'Taylor Kim',
        starRating: 5,
        comment: 'Loved it!',
        sentiment: Sentiment.UNKNOWN,
        aiDraft: null,
        publishedReply: null,
        status: ReviewStatus.NEW,
        googleCreatedAt: new Date(),
        createdAt: new Date(),
      },
    );

    const staleCreatedAt = new Date(Date.now() - 20 * 60_000);
    const staleIso = staleCreatedAt.toISOString();

    // 1. SIGKILL-abandoned active job: BullMQ state = 'active', worker lock expired, jobStatus stale > 15m
    const sigkillJob = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA1,
      {},
    );
    h.bullJobs.get(sigkillJob.bullmqJobId!)!.state = 'active';
    const sigkillOutbox = h.store.outboxEvents.find((e) => e.id === sigkillJob.id)!;
    sigkillOutbox.createdAt = staleCreatedAt;
    await h.aiReviewService.cacheGeminiResult(sigkillJob.id, {
      analysisResult: {
        sentiment: Sentiment.POSITIVE,
        topics: ['Service'],
        language: 'English',
        customerIntent: 'Praise',
        urgency: 'LOW',
        escalationIndicators: [],
        riskLevel: 'LOW',
        safetyWarnings: [],
        model: 'gemini-2.5-flash',
        analyzedAt: staleIso,
      },
      replyDraft: 'Uncommitted draft',
    });
    const sigkillRedisRaw = JSON.parse(
      h.redisKV.get(`ai:job-status:${sigkillJob.id}`)!,
    );
    sigkillRedisRaw.status = 'RUNNING';
    sigkillRedisRaw.updatedAt = staleIso;
    h.redisKV.set(
      `ai:job-status:${sigkillJob.id}`,
      JSON.stringify(sigkillRedisRaw),
    );

    // 2. Missing BullMQ job: OutboxEvent PENDING > 15m, BullMQ job evicted/missing
    const missingBullJob = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA2,
      {},
    );
    h.bullJobs.delete(missingBullJob.bullmqJobId!);
    h.store.outboxEvents.find((e) => e.id === missingBullJob.id)!.createdAt =
      staleCreatedAt;
    const missingRedisRaw = JSON.parse(
      h.redisKV.get(`ai:job-status:${missingBullJob.id}`)!,
    );
    missingRedisRaw.updatedAt = staleIso;
    h.redisKV.set(
      `ai:job-status:${missingBullJob.id}`,
      JSON.stringify(missingRedisRaw),
    );

    // 3. Completed job whose OutboxEvent remained PENDING while ReviewAudit committed: MUST settle COMPLETED, NEVER refund
    const completedOrphan = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA3,
      {},
    );
    h.store.outboxEvents.find((e) => e.id === completedOrphan.id)!.createdAt =
      staleCreatedAt;
    h.store.reviewAudits.push({
      id: randomUUID(),
      reviewId: revA3,
      action: 'AI_DRAFT_CREATED',
      details: { jobRequestId: completedOrphan.id, sentiment: 'POSITIVE' },
      createdAt: staleCreatedAt,
    });

    // 4. Retrying / Delayed BullMQ job (old createdAt, but BullMQ still delayed & recent RETRYING update): MUST skip
    const retryingJob = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA4,
      {},
    );
    h.bullJobs.get(retryingJob.bullmqJobId!)!.state = 'delayed';
    h.store.outboxEvents.find((e) => e.id === retryingJob.id)!.createdAt =
      staleCreatedAt;
    await h.aiReviewService.updateJobStatus(retryingJob.id, {
      status: 'RETRYING',
      attempt: 1,
    });

    // 5. Young reservation (< 15m): MUST NOT even be candidate for release
    const youngJob = await h.aiReviewService.enqueueGenerateDraft(
      orgAOwner,
      'user-a',
      revA5,
      {},
    );
    expect(youngJob.status).toBe('QUEUED');

    // 6. Ownership mismatch: OutboxEvent payload claims org-a, but reviewId belongs to org-b -> MUST skip
    const mismatchId = randomUUID();
    await h.usageService.reserveQuota({
      reservationId: mismatchId,
      organizationId: 'org-a',
      metricType: UsageMetricType.AI_RESPONSES_GENERATED,
      reviewId: revB1,
      mode: 'GENERATE_DRAFT',
    });
    h.store.outboxEvents.find((e) => e.id === mismatchId)!.createdAt =
      staleCreatedAt;

    // Total reserved before reconciliation = 6
    expect(h.store.usageRecords[0].quantity).toBe(6);

    const rec1 = await h.reconciliationService.reconcileStaleReservations({
      minAgeMs: 15 * 60_000,
    });
    expect(rec1.skipped).toBe(false);
    expect(rec1.releasedCount).toBe(2); // sigkillJob + missingBullJob only
    expect(rec1.refundedQuantityTotal).toBe(2);
    expect(rec1.settledCompletedCount).toBe(1); // completedOrphan repaired -> COMPLETED

    // Usage drops from 6 -> 4 (retryingJob, youngJob, completedOrphan, and skipped mismatch remain charged)
    expect(h.store.usageRecords[0].quantity).toBe(4);
    expect(
      h.store.outboxEvents.find((e) => e.id === sigkillJob.id)?.status,
    ).toBe(OutboxStatus.FAILED);
    expect(
      h.store.outboxEvents.find((e) => e.id === missingBullJob.id)?.status,
    ).toBe(OutboxStatus.FAILED);
    expect(
      h.store.outboxEvents.find((e) => e.id === completedOrphan.id)?.status,
    ).toBe(OutboxStatus.COMPLETED);
    expect(
      h.store.outboxEvents.find((e) => e.id === retryingJob.id)?.status,
    ).toBe(OutboxStatus.PENDING);

    // Active lock & Gemini cache cleaned up for released jobs, and job status safely marked FAILED
    const sigkillStatus = await h.aiReviewService.getJobStatus(sigkillJob.id);
    expect(sigkillStatus?.status).toBe('FAILED');
    expect(sigkillStatus?.errorCode).toBe('AI_WORKER_ABANDONED');
    expect(
      await h.aiReviewService.getCachedGeminiResult(sigkillJob.id),
    ).toBeNull();
    expect(h.redisKV.has(`ai:review-active:org-a:${revA1}`)).toBe(false);

    // Duplicate & concurrent reconciliation passes must be strict no-ops (no double refunds)
    const [dupRecA, dupRecB] = await Promise.all([
      h.reconciliationService.reconcileStaleReservations({
        minAgeMs: 15 * 60_000,
      }),
      h.reconciliationService.reconcileStaleReservations({
        minAgeMs: 15 * 60_000,
      }),
    ]);
    expect(dupRecA.releasedCount + dupRecB.releasedCount).toBe(0);
    expect(dupRecA.refundedQuantityTotal + dupRecB.refundedQuantityTotal).toBe(0);
    expect(h.store.usageRecords[0].quantity).toBe(4);
  });
});
