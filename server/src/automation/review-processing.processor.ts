import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import {
  ReviewProcessingService,
  type ReviewProcessingJobPayload,
} from './review-processing.service.js';

@Injectable()
@Processor(QUEUE_NAMES.REVIEW_PROCESSING, {
  concurrency: 3,
})
export class ReviewProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(ReviewProcessingProcessor.name);

  constructor(private readonly reviewProcessingService: ReviewProcessingService) {
    super();
  }

  async process(job: Job<ReviewProcessingJobPayload>): Promise<unknown> {
    const payload = job.data;
    if (
      !payload ||
      !payload.organizationId ||
      !payload.locationId ||
      !payload.reviewId ||
      typeof payload.reviewRevision !== 'number'
    ) {
      throw new UnrecoverableError('Invalid REVIEW_PROCESSING job payload');
    }

    const maxAttempts = job.opts?.attempts ?? 3;
    try {
      return await this.reviewProcessingService.processReviewJob(payload, {
        attemptsMade: job.attemptsMade,
        maxAttempts,
        bullmqJobId: job.id ?? undefined,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        `REVIEW_PROCESSING job ${job.id ?? 'unknown'} (review=${payload.reviewId}, rev=${payload.reviewRevision}, attempt=${job.attemptsMade + 1}/${maxAttempts}) failed: ${msg}`,
      );
      throw error;
    }
  }
}
