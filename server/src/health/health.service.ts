import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueueService } from '../queue/queue.service.js';

export interface DependencyHealth {
  status: 'up' | 'down';
  latencyMs?: number;
}

export interface HealthReport {
  status: 'ok' | 'degraded';
  timestamp: string;
  uptimeSeconds: number;
  checks: {
    application: { status: 'up' };
    postgres: DependencyHealth;
    redis: DependencyHealth;
  };
}

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queueService: QueueService,
  ) {}

  async getHealth(): Promise<HealthReport> {
    const [postgres, redis] = await Promise.all([
      this.prisma.checkHealth(),
      this.queueService.checkHealth(),
    ]);

    const allHealthy = postgres.status === 'up' && redis.status === 'up';

    return {
      status: allHealthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      checks: {
        application: { status: 'up' },
        postgres,
        redis,
      },
    };
  }
}
