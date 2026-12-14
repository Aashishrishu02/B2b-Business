import {
  BadGatewayException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import {
  ReplyMode,
  ReviewStatus,
  Sentiment,
} from '../generated/prisma/enums.js';
import {
  ReviewProcessingService,
  buildReviewProcessingJobId,
  deterministicUuidFromSeed,
} from './review-processing.service.js';

describe('Module 7 Phase 2 — ReviewProcessingService', () => {
  let reviewRow: any;
  let emergencyState: any;
  let effectivePolicy: any;
  let prismaMock: any;
  let geminiMock: any;
  let usageMock: any;
  let settingsMock: any;
  let emergencyMock: any;
  let service: ReviewProcessingService;

  beforeEach(() => {
    reviewRow = {
      id: 'rev-1',
      organizationId: 'org-1',
      locationId: 'loc-1',
      starRating: 5,
      comment: 'Amazing food and great service!',
      reviewerName: 'Alice',
      publishedReply: null,
      status: ReviewStatus.NEW,
      reviewRevision: 1,
      lastProcessedRevision: null,
      autoPublishEligible: false,
      autoProcessedAt: null,
      location: {
        id: 'loc-1',
        name: 'Meridian Bistro',
        primaryCategory: 'Restaurant',
        phoneNumber: '+1-555-0100',
        websiteUri: 'https://bistro.example',
      },
    };

    emergencyState = {
      active: false,
      reason: null,
      verified: true,
    };

    effectivePolicy = {
      organizationId: 'org-1',
      locationId: 'loc-1',
      locationName: 'Meridian Bistro',
      useOrganizationDefaults: true,
      emergencyStop: emergencyState,
      organizationPolicy: { policyVersion: 1 },
      locationPolicy: { policyVersion: 2 },
      effective: {
        replyMode: ReplyMode.AUTO_PILOT,
        autoPilotEnabled: true,
        minAutoPublishRating: 4,
        maxAutoPublishRating: 5,
        defaultTone: 'WARM',
        matchReviewerLanguage: true,
        customInstructions: 'Thank guests warmly.',
        autoPublishConsent: true,
        autoPublishEligible: true,
        eligibilityBlockReason: null,
      },
    };

    prismaMock = {
      organization: {
        findUnique: vi.fn(async ({ where }: any) =>
          reviewRow && where.id === reviewRow.organizationId
            ? { id: where.id, status: 'ACTIVE' }
            : null,
        ),
      },
      review: {
        findFirst: vi.fn(async () => (reviewRow ? { ...reviewRow } : null)),
        findUnique: vi.fn(async () => (reviewRow ? { ...reviewRow } : null)),
        updateMany: vi.fn(async ({ where, data }: any) => {
          if (!reviewRow || where.reviewRevision !== reviewRow.reviewRevision) {
            return { count: 0 };
          }
          if (where.publishedReply === null && reviewRow.publishedReply !== null) {
            return { count: 0 };
          }
          Object.assign(reviewRow, data);
          if (data.automationVersion?.increment) {
            reviewRow.automationVersion = (reviewRow.automationVersion ?? 0) + 1;
          }
          return { count: 1 };
        }),
      },
      reviewAudit: { create: vi.fn(async () => ({})) },
      outboxEvent: {
        findMany: vi.fn(async () => []),
        updateMany: vi.fn(async () => ({ count: 0 })),
        update: vi.fn(async () => ({})),
      },
      $transaction: vi.fn(async (fn: any) => fn(prismaMock)),
    };

    geminiMock = {
      generateReplyDraft: vi.fn(async () => ({
        sentiment: Sentiment.POSITIVE,
        topics: ['food', 'service'],
        language: 'English',
        customerIntent: 'Praise experience',
        urgency: 'LOW',
        escalationIndicators: [],
        riskLevel: 'LOW',
        safetyWarnings: [],
        model: 'gemini-2.5-flash',
        analyzedAt: new Date().toISOString(),
        replyDraft: 'Thank you so much for dining with us at Meridian Bistro!',
      })),
    };

    usageMock = {
      reserveQuota: vi.fn(async () => ({ reserved: true, deduplicated: false })),
      settleOrChargeReservation: vi.fn(async () => ({ settled: true, alreadySettled: false })),
      releaseQuotaReservation: vi.fn(async () => ({ released: true, refundedQuantity: 1 })),
    };

    settingsMock = {
      resolveEffectiveLocationPolicy: vi.fn(async () => effectivePolicy),
    };

    emergencyMock = {
      getStatus: vi.fn(async () => emergencyState),
    };

    service = new ReviewProcessingService(
      prismaMock,
      geminiMock,
      usageMock,
      settingsMock,
      emergencyMock,
    );
  });

  const basePayload = {
    outboxEventId: 'outbox-1',
    organizationId: 'org-1',
    locationId: 'loc-1',
    reviewId: 'rev-1',
    reviewRevision: 1,
    trigger: 'NEW_REVIEW' as const,
  };

  it('produces deterministic UUIDs and colon-free BullMQ job IDs', () => {
    expect(deterministicUuidFromSeed('a')).toBe(deterministicUuidFromSeed('a'));
    expect(buildReviewProcessingJobId('rev-1', 2)).toBe('review-proc-rev-1-rev-2');
    expect(buildReviewProcessingJobId('rev-1', 2)).not.toContain(':');
  });

  it('skips AI generation in DISABLED and MANUAL modes', async () => {
    effectivePolicy.effective.replyMode = ReplyMode.DISABLED;
    const resDisabled = await service.processReviewJob(basePayload);
    expect(resDisabled.outcome).toBe('SKIPPED_DISABLED');
    expect(geminiMock.generateReplyDraft).not.toHaveBeenCalled();

    reviewRow.lastProcessedRevision = null;
    reviewRow.autoProcessedAt = null;
    effectivePolicy.effective.replyMode = ReplyMode.MANUAL;
    const resManual = await service.processReviewJob(basePayload);
    expect(resManual.outcome).toBe('SKIPPED_MANUAL');
    expect(geminiMock.generateReplyDraft).not.toHaveBeenCalled();
  });

  it('marks 4-5 star low-risk reviews as autoPublishEligible in consented AUTO_PILOT without publishing', async () => {
    const res = await service.processReviewJob(basePayload);
    expect(res.outcome).toBe('PROCESSED');
    expect(res.status).toBe(ReviewStatus.PENDING_APPROVAL);
    expect(res.autoPublishEligible).toBe(true);
    expect(reviewRow.status).toBe(ReviewStatus.PENDING_APPROVAL);
    expect(usageMock.settleOrChargeReservation).toHaveBeenCalledTimes(1);
  });

  it('routes 1-3 star reviews and unconsented AUTO_PILOT reviews to manual approval', async () => {
    reviewRow.starRating = 3;
    const res3Star = await service.processReviewJob(basePayload);
    expect(res3Star.autoPublishEligible).toBe(false);
    expect(res3Star.status).toBe(ReviewStatus.PENDING_APPROVAL);

    reviewRow.starRating = 5;
    reviewRow.lastProcessedRevision = null;
    reviewRow.autoProcessedAt = null;
    effectivePolicy.effective.autoPublishEligible = false;
    effectivePolicy.effective.autoPublishConsent = false;
    const resUnconsented = await service.processReviewJob(basePayload);
    expect(resUnconsented.autoPublishEligible).toBe(false);
    expect(resUnconsented.status).toBe(ReviewStatus.PENDING_APPROVAL);
  });

  it('escalates HIGH-risk, safety-flagged, or malformed Gemini outputs and releases quota on safety blocks', async () => {
    geminiMock.generateReplyDraft.mockResolvedValueOnce({
      sentiment: Sentiment.NEGATIVE,
      topics: ['safety'],
      language: 'English',
      customerIntent: 'Legal complaint',
      urgency: 'HIGH',
      escalationIndicators: ['legal threat'],
      riskLevel: 'HIGH',
      safetyWarnings: [],
      model: 'gemini-2.5-flash',
      analyzedAt: new Date().toISOString(),
      replyDraft: 'We take your feedback seriously.',
    });
    const resHighRisk = await service.processReviewJob(basePayload);
    expect(resHighRisk.status).toBe(ReviewStatus.ESCALATED);
    expect(resHighRisk.autoPublishEligible).toBe(false);

    reviewRow.lastProcessedRevision = null;
    reviewRow.autoProcessedAt = null;
    geminiMock.generateReplyDraft.mockRejectedValueOnce(
      new UnprocessableEntityException('Blocked fabricated refund offer'),
    );
    const resBlocked = await service.processReviewJob(basePayload);
    expect(resBlocked.outcome).toBe('ESCALATED_SAFETY_OR_PARSE');
    expect(usageMock.releaseQuotaReservation).toHaveBeenCalledTimes(1);

    reviewRow.lastProcessedRevision = null;
    reviewRow.autoProcessedAt = null;
    geminiMock.generateReplyDraft.mockRejectedValueOnce(
      new BadGatewayException('Malformed JSON'),
    );
    const resMalformed = await service.processReviewJob(basePayload);
    expect(resMalformed.outcome).toBe('ESCALATED_SAFETY_OR_PARSE');
    expect(usageMock.releaseQuotaReservation).toHaveBeenCalledTimes(2);
  });

  it('protects existing published replies, handles Emergency Stop, stale revisions, and quota exhaustion', async () => {
    // 1. Existing published reply is never overwritten
    reviewRow.publishedReply = 'Already replied on Google';
    reviewRow.status = ReviewStatus.PUBLISHED;
    const resPublished = await service.processReviewJob(basePayload);
    expect(resPublished.outcome).toBe('SKIPPED_ALREADY_PUBLISHED');
    expect(geminiMock.generateReplyDraft).not.toHaveBeenCalled();

    // 2. Emergency stop pauses processing
    reviewRow.publishedReply = null;
    reviewRow.status = ReviewStatus.NEW;
    emergencyState.active = true;
    const resStop = await service.processReviewJob(basePayload);
    expect(resStop.outcome).toBe('PAUSED_EMERGENCY_STOP');
    expect(geminiMock.generateReplyDraft).not.toHaveBeenCalled();

    // 3. Stale revision discovered after Gemini completes discards result & releases quota
    emergencyState.active = false;
    geminiMock.generateReplyDraft.mockImplementationOnce(async () => {
      reviewRow.reviewRevision = 2; // review edited mid-flight
      return {
        sentiment: Sentiment.POSITIVE,
        topics: ['food'],
        language: 'English',
        customerIntent: 'Praise',
        urgency: 'LOW',
        escalationIndicators: [],
        riskLevel: 'LOW',
        safetyWarnings: [],
        model: 'gemini-2.5-flash',
        analyzedAt: new Date().toISOString(),
        replyDraft: 'Thanks!',
      };
    });
    const resStale = await service.processReviewJob(basePayload);
    expect(resStale.outcome).toBe('DISCARDED_STALE_OR_PUBLISHED');
    expect(usageMock.releaseQuotaReservation).toHaveBeenCalledTimes(1);

    // 4. Quota exhaustion marks FAILED gracefully
    reviewRow.reviewRevision = 1;
    usageMock.reserveQuota.mockRejectedValueOnce(
      new QuotaExceededException('AI_RESPONSES_GENERATED', 100, 100),
    );
    const resQuota = await service.processReviewJob(basePayload);
    expect(resQuota.outcome).toBe('FAILED_QUOTA_EXHAUSTED');
    expect(reviewRow.status).toBe(ReviewStatus.FAILED);
  });
});
