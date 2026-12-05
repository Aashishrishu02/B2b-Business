import { Injectable } from '@nestjs/common';
import type { JobsOptions } from 'bullmq';
import { DEFAULT_JOB_OPTIONS } from './queue.constants.js';
import { RedisService } from './redis.service.js';

@Injectable()
export class QueueService {
  constructor(private readonly redisService: RedisService) {}

  getDefaultJobOptions(overrides?: Partial<JobsOptions>): JobsOptions {
    return {
      ...DEFAULT_JOB_OPTIONS,
      ...overrides,
    };
  }

  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    return this.redisService.checkHealth();
  }
}
