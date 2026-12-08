import type { AiJobStatusItem, ReviewAiAnalysisResponse } from '../types/api';

export interface BatchPendingJob {
  jobId: string;
  reviewId: string;
}

export interface BatchPollItemOutcome {
  reviewId: string;
  ok: boolean;
  response?: ReviewAiAnalysisResponse;
  errorMessage?: string;
}

export interface BatchPollReconcileResult {
  remainingPending: BatchPendingJob[];
  newlyCompleted: Array<{
    jobId: string;
    reviewId: string;
    response: ReviewAiAnalysisResponse;
  }>;
  newlyFailed: Array<{
    jobId: string;
    reviewId: string;
    errorMessage: string;
  }>;
  hadAnySuccess: boolean;
}

export const AI_SINGLE_POLL_INTERVAL_MS = 2000;
export const AI_BATCH_POLL_INTERVAL_MS = 2500;
export const AI_MAX_POLL_ITERATIONS = 60;
export const AI_MAX_CONSECUTIVE_POLL_ERRORS = 5;

export function isAiJobActiveStatus(
  status: AiJobStatusItem['status'] | undefined | null,
): boolean {
  return status === 'QUEUED' || status === 'RUNNING' || status === 'RETRYING';
}

/**
 * Only draft-generation jobs should overwrite the editable reply textarea upon completion.
 * ANALYZE completion must preserve any unsaved edits the user typed in the draft box.
 */
export function shouldApplyCompletedJobDraft(
  job: Pick<AiJobStatusItem, 'status' | 'mode'> | null | undefined,
  aiDraft: string | null | undefined,
): boolean {
  if (!job || job.status !== 'COMPLETED') {
    return false;
  }
  if (job.mode === 'ANALYZE') {
    return false;
  }
  return Boolean(aiDraft);
}

export function reconcileBatchPollStep(
  pendingJobs: BatchPendingJob[],
  outcomes: BatchPollItemOutcome[],
): BatchPollReconcileResult {
  const outcomeByReviewId = new Map(outcomes.map((o) => [o.reviewId, o]));
  const remainingPending: BatchPendingJob[] = [];
  const newlyCompleted: BatchPollReconcileResult['newlyCompleted'] = [];
  const newlyFailed: BatchPollReconcileResult['newlyFailed'] = [];
  let hadAnySuccess = false;

  for (const pending of pendingJobs) {
    const outcome = outcomeByReviewId.get(pending.reviewId);
    if (!outcome || !outcome.ok || !outcome.response) {
      remainingPending.push(pending);
      continue;
    }

    hadAnySuccess = true;
    const latestJob = outcome.response.latestJob;

    if (!latestJob) {
      // No active job record remains; treat as settled so polling cannot hang indefinitely.
      newlyCompleted.push({
        jobId: pending.jobId,
        reviewId: pending.reviewId,
        response: outcome.response,
      });
      continue;
    }

    if (latestJob.id === pending.jobId || !isAiJobActiveStatus(latestJob.status)) {
      if (latestJob.status === 'FAILED') {
        newlyFailed.push({
          jobId: pending.jobId,
          reviewId: pending.reviewId,
          errorMessage:
            latestJob.errorMessage ?? 'Gemini AI background task failed.',
        });
        continue;
      }
      if (latestJob.status === 'COMPLETED' || !isAiJobActiveStatus(latestJob.status)) {
        newlyCompleted.push({
          jobId: pending.jobId,
          reviewId: pending.reviewId,
          response: outcome.response,
        });
        continue;
      }
    }

    remainingPending.push(pending);
  }

  return {
    remainingPending,
    newlyCompleted,
    newlyFailed,
    hadAnySuccess,
  };
}
