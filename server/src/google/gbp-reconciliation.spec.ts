import { ConflictException } from '@nestjs/common';
import { UnrecoverableError as BullUnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { OrganizationStatus, ReviewStatus, SyncJobType } from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { GbpSyncProcessor } from './gbp-sync.processor.js';
import { GbpSyncService } from './gbp-sync.service.js';

function createReviewSyncHarness(
  listReviews: (pageToken?: string) => Promise<any>,
  getReview: () => Promise<any>,
  review: Record<string, any>,
) {
  const locks = new Map<string, string>();
  const redisClient = {
    set: async (key: string, value: string) => {
      if (locks.has(key)) return null;
      locks.set(key, value);
      return 'OK';
    },
    eval: async (_script: string, _keyCount: number, key: string, value: string) => {
      if (locks.get(key) !== value) return 0;
      locks.delete(key);
      return 1;
    },
  };
  const location = {
    id: 'loc-1',
    organizationId: 'org-1',
    isActive: true,
    googleLocationId: 'google-loc-1',
    googleResourceName: 'locations/google-loc-1',
    googleAccount: {
      googleConnectionId: 'conn-1',
      accountResourceName: 'accounts/google-account-1',
    },
  };
  const reconcileRemoteReviewState = async ({
    verifyRemote,
  }: {
    verifyRemote: () => Promise<{ exists: boolean; hasReply: boolean }>;
  }) => {
    const state = await verifyRemote();
    if (!state.exists) return 'REMOTE_DELETED';
    return state.hasReply ? 'UNCHANGED' : 'REMOTE_REPLY_REMOVED';
  };
  const prisma: any = {
    location: {
      findFirst: async () => location,
      update: vi.fn(async () => ({})),
    },
    review: {
      findMany: async () => [review],
      findUnique: async () => review,
      update: async ({ data }: any) => Object.assign(review, data),
    },
    syncCheckpoint: { upsert: vi.fn(async () => ({})) },
    googleConnection: { update: async () => ({}) },
    $transaction: async (operations: any) =>
      typeof operations === 'function'
        ? operations(prisma)
        : Promise.all(operations),
  };
  const apiClient: any = {
    listReviews: vi.fn(listReviews),
    getReview: vi.fn(getReview),
  };
  const service = new GbpSyncService(
    prisma as PrismaService,
    {} as any,
    { getAuthorizedClient: async () => ({}) } as any,
    apiClient,
    {} as any,
    { incrementUsage: async () => undefined } as any,
    { getClient: () => redisClient } as any,
    undefined,
    undefined,
    undefined,
    { reconcileRemoteReviewState } as any,
  );
  return { service, apiClient, prisma, location };
}

describe('GBP review reconciliation', () => {
  it('marks a missing review deleted only after a complete listing and independent 404 verification', async () => {
    const review = {
      id: 'review-1',
      googleReviewId: 'google-review-1',
      publishedReply: null,
      status: ReviewStatus.NEW,
    };
    const { service, apiClient } = createReviewSyncHarness(
      async () => ({ reviews: [], totalReviewCount: 0 }),
      async () => {
        throw { response: { status: 404 } };
      },
      review,
    );

    const result = await service.syncLocationReviews('org-1', 'loc-1');

    expect(apiClient.getReview).toHaveBeenCalledOnce();
    expect(result.remoteDeleted).toBe(1);
  });

  it('marks a listed review reply removed only after an independent Google read', async () => {
    const review = {
      id: 'review-1',
      googleReviewId: 'google-review-1',
      publishedReply: 'Thank you',
      status: ReviewStatus.PUBLISHED,
      starRating: 5,
      comment: 'Great service',
      reviewRevision: 1,
      googleUpdatedAt: null,
    };
    const { service, apiClient } = createReviewSyncHarness(
      async () => ({
        reviews: [{ reviewId: 'google-review-1', starRating: 'FIVE' }],
      }),
      async () => ({ reviewReply: undefined }),
      review,
    );

    const result = await service.syncLocationReviews('org-1', 'loc-1');

    expect(apiClient.getReview).toHaveBeenCalledOnce();
    expect(result.remoteRepliesRemoved).toBe(1);
  });

  it('does not reconcile anything when a later pagination request fails', async () => {
    const review = {
      id: 'review-1',
      googleReviewId: 'google-review-1',
      publishedReply: 'Thank you',
      status: ReviewStatus.PUBLISHED,
    };
    const listReviews = vi
      .fn()
      .mockResolvedValueOnce({ reviews: [], nextPageToken: 'next-page' })
      .mockRejectedValueOnce({ response: { status: 403 } });
    const { service, apiClient, prisma } = createReviewSyncHarness(
      listReviews,
      async () => ({ reviewReply: null }),
      review,
    );

    await expect(
      service.syncLocationReviews('org-1', 'loc-1'),
    ).rejects.toBeDefined();

    expect(apiClient.getReview).not.toHaveBeenCalled();
    expect(prisma.syncCheckpoint.upsert).not.toHaveBeenCalled();
  });

  it('serializes overlapping background syncs for the same location', async () => {
    let unblock!: () => void;
    const waiting = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const listReviews = vi.fn(async () => {
      await waiting;
      return { reviews: [] };
    });
    const { service } = createReviewSyncHarness(
      listReviews,
      async () => ({ reviewReply: null }),
      {
        id: 'review-1',
        googleReviewId: 'google-review-1',
        publishedReply: null,
        status: ReviewStatus.NEW,
      },
    );
    const first = service.syncLocationReviews('org-1', 'loc-1', {
      isBackgroundJob: true,
    });
    await vi.waitFor(() => expect(listReviews).toHaveBeenCalledOnce());

    await expect(
      service.syncLocationReviews('org-1', 'loc-1', {
        isBackgroundJob: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    unblock();
    await first;
  });

  it('rejects a background job whose location is not authorized', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const syncReviews = vi.fn();
    const prisma: any = {
      organization: {
        findUnique: async () => ({ status: OrganizationStatus.ACTIVE }),
      },
      location: { findFirst: async () => null },
      syncJob: { updateMany },
    };
    const processor = new GbpSyncProcessor(
      prisma as PrismaService,
      { syncLocationReviews: syncReviews } as any,
    );

    await expect(
      processor.process({
        data: {
          syncJobId: 'job-1',
          organizationId: 'org-1',
          jobType: SyncJobType.REVIEWS_SYNC,
          locationId: 'loc-other-tenant',
        },
        opts: { attempts: 1 },
        attemptsMade: 0,
      } as any),
    ).rejects.toBeInstanceOf(BullUnrecoverableError);

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
    expect(syncReviews).not.toHaveBeenCalled();
  });
});
