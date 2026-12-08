import assert from 'node:assert/strict';
import test from 'node:test';
import {
  reconcileBatchPollStep,
  shouldApplyCompletedJobDraft,
  type BatchPendingJob,
} from '../src/lib/ai-polling.ts';

test('shouldApplyCompletedJobDraft preserves user edits during ANALYZE and applies only draft jobs', () => {
  assert.equal(
    shouldApplyCompletedJobDraft(
      { mode: 'ANALYZE', status: 'COMPLETED' },
      'Existing saved draft from earlier',
    ),
    false,
  );

  assert.equal(
    shouldApplyCompletedJobDraft(
      { mode: 'GENERATE_DRAFT', status: 'RUNNING' },
      'Draft',
    ),
    false,
  );

  assert.equal(
    shouldApplyCompletedJobDraft(
      { mode: 'GENERATE_DRAFT', status: 'COMPLETED' },
      'Thank you for the wonderful review!',
    ),
    true,
  );

  assert.equal(
    shouldApplyCompletedJobDraft(
      { mode: 'REGENERATE_DRAFT', status: 'COMPLETED' },
      'Updated thank you reply!',
    ),
    true,
  );
});

test('reconcileBatchPollStep tracks pending jobs until all complete or fail without hanging on errors', () => {
  const pending: BatchPendingJob[] = [
    { jobId: 'job-1', reviewId: 'rev-1' },
    { jobId: 'job-2', reviewId: 'rev-2' },
    { jobId: 'job-3', reviewId: 'rev-3' },
  ];

  // Tick 1: rev-1 completes, rev-2 still RUNNING, rev-3 has transient poll error
  const tick1 = reconcileBatchPollStep(pending, [
    {
      reviewId: 'rev-1',
      ok: true,
      response: {
        reviewId: 'rev-1',
        locationId: 'loc-1',
        sentiment: 'POSITIVE',
        aiDraft: 'Draft 1',
        aiAnalysis: null,
        latestJob: {
          id: 'job-1',
          organizationId: 'org-1',
          reviewId: 'rev-1',
          locationId: 'loc-1',
          mode: 'GENERATE_DRAFT',
          status: 'COMPLETED',
          attempt: 1,
          maxAttempts: 3,
          createdAt: '2026-12-08T00:00:00Z',
          updatedAt: '2026-12-08T00:00:02Z',
        },
      },
    },
    {
      reviewId: 'rev-2',
      ok: true,
      response: {
        reviewId: 'rev-2',
        locationId: 'loc-1',
        sentiment: 'UNKNOWN',
        aiDraft: null,
        aiAnalysis: null,
        latestJob: {
          id: 'job-2',
          organizationId: 'org-1',
          reviewId: 'rev-2',
          locationId: 'loc-1',
          mode: 'GENERATE_DRAFT',
          status: 'RUNNING',
          attempt: 1,
          maxAttempts: 3,
          createdAt: '2026-12-08T00:00:00Z',
          updatedAt: '2026-12-08T00:00:02Z',
        },
      },
    },
    {
      reviewId: 'rev-3',
      ok: false,
      errorMessage: 'Temporary timeout',
    },
  ]);

  assert.equal(tick1.hadAnySuccess, true);
  assert.equal(tick1.newlyCompleted.length, 1);
  assert.equal(tick1.newlyCompleted[0].reviewId, 'rev-1');
  assert.equal(tick1.newlyFailed.length, 0);
  assert.deepEqual(
    tick1.remainingPending.map((p) => p.reviewId),
    ['rev-2', 'rev-3'],
  );

  // Tick 2: rev-2 completes, rev-3 fails permanently -> batch settles completely
  const tick2 = reconcileBatchPollStep(tick1.remainingPending, [
    {
      reviewId: 'rev-2',
      ok: true,
      response: {
        reviewId: 'rev-2',
        locationId: 'loc-1',
        sentiment: 'NEUTRAL',
        aiDraft: 'Draft 2',
        aiAnalysis: null,
        latestJob: {
          id: 'job-2',
          organizationId: 'org-1',
          reviewId: 'rev-2',
          locationId: 'loc-1',
          mode: 'GENERATE_DRAFT',
          status: 'COMPLETED',
          attempt: 1,
          maxAttempts: 3,
          createdAt: '2026-12-08T00:00:00Z',
          updatedAt: '2026-12-08T00:00:05Z',
        },
      },
    },
    {
      reviewId: 'rev-3',
      ok: true,
      response: {
        reviewId: 'rev-3',
        locationId: 'loc-1',
        sentiment: 'UNKNOWN',
        aiDraft: null,
        aiAnalysis: null,
        latestJob: {
          id: 'job-3',
          organizationId: 'org-1',
          reviewId: 'rev-3',
          locationId: 'loc-1',
          mode: 'GENERATE_DRAFT',
          status: 'FAILED',
          attempt: 3,
          maxAttempts: 3,
          errorCode: 'AI_TIMEOUT',
          errorMessage: 'Gemini AI request timed out. Please retry shortly.',
          createdAt: '2026-12-08T00:00:00Z',
          updatedAt: '2026-12-08T00:00:05Z',
        },
      },
    },
  ]);

  assert.equal(tick2.remainingPending.length, 0);
  assert.equal(tick2.newlyCompleted.length, 1);
  assert.equal(tick2.newlyFailed.length, 1);
  assert.equal(
    tick2.newlyFailed[0].errorMessage,
    'Gemini AI request timed out. Please retry shortly.',
  );
});
