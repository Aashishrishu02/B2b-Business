import type { JobsOptions } from 'bullmq';

export const QUEUE_NAMES = {
  GBP_SYNC: 'gbp-sync',
  REVIEW_PROCESSING: 'review-processing',
  AI_REPLY_GENERATION: 'ai-reply-generation',
  REPLY_PUBLISHING: 'reply-publishing',
  NOTIFICATIONS: 'notifications',
  REPORTS_GENERATION: 'reports-generation',
  RANKING_CHECKS: 'ranking-checks',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const GBP_SYNC_BACKOFF_STRATEGY = 'gbpRetryAfter';

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: 'exponential',
    delay: 2000,
  },
  removeOnComplete: {
    count: 1000,
    age: 86400,
  },
  removeOnFail: {
    count: 5000,
    age: 604800,
  },
};

export const GBP_SYNC_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: GBP_SYNC_BACKOFF_STRATEGY,
    delay: 5000,
  },
  removeOnComplete: {
    count: 1000,
    age: 86400,
  },
  removeOnFail: {
    count: 5000,
    age: 604800,
  },
};
