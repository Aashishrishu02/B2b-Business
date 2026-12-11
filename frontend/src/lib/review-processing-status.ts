import type { BadgeTone } from '../components/ui/Badge';
import { ReviewStatus, type BusinessReviewItem } from '../types/api';

export interface ReviewProcessingBadgeInfo {
  label: string;
  tone: BadgeTone;
  detail?: string | null;
}

export function getReviewProcessingBadge(
  review: Pick<
    BusinessReviewItem,
    | 'status'
    | 'publishedReply'
    | 'aiDraft'
    | 'autoPublishEligible'
    | 'processingReason'
  > & { lastPublishError?: string | null },
): ReviewProcessingBadgeInfo {
  if (review.publishedReply || review.status === ReviewStatus.PUBLISHED) {
    return { label: 'Replied', tone: 'success' };
  }

  const reason = (review.processingReason ?? '').toLowerCase();

  if (review.status === ReviewStatus.AI_PROCESSING) {
    return {
      label: 'AI processing',
      tone: 'info',
      detail: review.processingReason,
    };
  }

  if (review.status === ReviewStatus.APPROVED) {
    return {
      label: 'Approved (not published)',
      tone: 'success',
      detail: review.processingReason,
    };
  }

  if (review.status === ReviewStatus.REJECTED) {
    return {
      label: 'Rejected',
      tone: 'danger',
      detail: review.processingReason,
    };
  }

  if (review.status === ReviewStatus.ESCALATED) {
    return {
      label: 'Escalated',
      tone: 'danger',
      detail: review.processingReason,
    };
  }

  if (review.status === ReviewStatus.FAILED) {
    if (reason.includes('quota')) {
      return {
        label: 'Quota exhausted',
        tone: 'warning',
        detail: review.processingReason,
      };
    }
    return {
      label: 'Processing failed',
      tone: 'danger',
      detail: review.processingReason ?? review.lastPublishError,
    };
  }

  if (review.autoPublishEligible) {
    return {
      label: 'Auto-Pilot eligible',
      tone: 'success',
      detail: review.processingReason,
    };
  }

  if (review.status === ReviewStatus.PENDING_APPROVAL) {
    return {
      label: 'Pending approval',
      tone: 'warning',
      detail: review.processingReason,
    };
  }

  if (reason.includes('emergency stop') || reason.includes('paused')) {
    return {
      label: 'Automation paused',
      tone: 'warning',
      detail: review.processingReason,
    };
  }

  if (reason.includes('disabled')) {
    return {
      label: 'Automation disabled',
      tone: 'neutral',
      detail: review.processingReason,
    };
  }

  if (review.aiDraft) {
    return {
      label: 'AI draft ready',
      tone: 'info',
      detail: review.processingReason,
    };
  }

  return {
    label: 'New review',
    tone: 'neutral',
    detail: review.processingReason,
  };
}
