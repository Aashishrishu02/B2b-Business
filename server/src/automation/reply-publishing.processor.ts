import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { DelayedError, UnrecoverableError, type Job } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import {
  ReplyPublishingService,
  type ReplyPublishJobPayload,
} from './reply-publishing.service.js';

@Injectable()
@Processor(QUEUE_NAMES.REPLY_PUBLISHING, {
  concurrency: 2,
})
export class ReplyPublishingProcessor extends WorkerHost {
  private readonly logger = new Logger(ReplyPublishingProcessor.name);

  constructor(private readonly publishingService: ReplyPublishingService) {
    super();
  }

  @OnWorkerEvent('error')
  onWorkerError(error: Error): void {
    this.logger.error(
      `Publishing worker error: ${error.name}`,
    );
  }

  @OnWorkerEvent('failed')
  onWorkerFailed(
    job: Job<ReplyPublishJobPayload> | undefined,
    error: Error,
  ): void {
    this.logger.warn(
      `Publishing job ${job?.id ?? 'unknown'} failed; attempts=${job?.attemptsMade ?? 0}; type=${error.name}`,
    );
  }

  @OnWorkerEvent('stalled')
  onWorkerStalled(jobId: string): void {
    this.logger.warn(
      `Publishing job stalled: ${jobId}`,
    );
  }

  async process(
    job: Job<ReplyPublishJobPayload>,
    token?: string,
  ): Promise<unknown> {
    const payload = job.data;
    if (!payload || !payload.attemptId) {
      throw new UnrecoverableError('Invalid REPLY_PUBLISHING job payload');
    }

    const maxAttempts = job.opts?.attempts ?? 5;
    const result = await this.publishingService.executePublishJob(
      payload.attemptId,
      {
        attemptsMade: job.attemptsMade,
        maxAttempts,
      },
    );

    if (result.outcome === 'RETRY_DELAYED') {
      const delayMs = result.retryDelayMs ?? 10_000;
      await job.moveToDelayed(Date.now() + delayMs, token);
      throw new DelayedError();
    }

    if (result.outcome === 'PERMANENT_FAILURE') {
      throw new UnrecoverableError(
        result.reason ?? 'Permanent publishing failure',
      );
    }

    this.logger.log(
      `REPLY_PUBLISHING job ${job.id ?? 'unknown'} finished with outcome=${result.outcome}`,
    );
    return result;
  }
}
