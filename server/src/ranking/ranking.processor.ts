import { SchedulerReadiness } from '../common/utils/module-errors.js';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { type Job } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { RedisService } from '../queue/redis.service.js';
import { RankingService, type RankingCheckJobData } from './ranking.service.js';

@Injectable()
@Processor(QUEUE_NAMES.RANKING_CHECKS, { concurrency: 3 })
export class RankingProcessor
  extends WorkerHost
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RankingProcessor.name);
  private schedulerTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly rankingService: RankingService,
    @Optional() private readonly redisService?: RedisService,
  ) {
    super();
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.schedulerTimer = setInterval(() => {
      void this.tickScheduler();
    }, 60_000);
    this.schedulerTimer.unref();
  }

  onModuleDestroy() {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private readonly readiness = new SchedulerReadiness();

  async tickScheduler() {
    if (!this.readiness.ready()) return;
    const redis = this.redisService?.getClient();
    if (redis?.status === 'ready') {
      const acquired = await redis
        .set('ranking:scheduler:leader-lock', '1', 'EX', 50, 'NX')
        .catch(() => null);
      if (!acquired) return;
    }

    try {
      const count = await this.rankingService.processDueScheduledChecks();
      if (count > 0) {
        this.logger.log(`Enqueued ${count} scheduled ranking check task(s)`);
      }
    } catch (err) {
      this.logger.warn(
        `Scheduled ranking scan failed: ${this.readiness.failure(err)}`,
      );
    }
  }

  async process(job: Job<RankingCheckJobData>): Promise<void> {
    if (job.name !== 'check-project-rankings') return;
    await this.rankingService.executeCheckTask(job.data.taskId);
  }
}
