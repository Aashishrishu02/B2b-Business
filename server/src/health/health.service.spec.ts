import { InMemoryPrismaService } from '../../test/helpers/in-memory-prisma.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { QueueService } from '../queue/queue.service.js';
import { HealthService } from './health.service.js';

describe('HealthService', () => {
  it('reports ok when both PostgreSQL and Redis are up', async () => {
    const prisma = new InMemoryPrismaService();
    const queueService = {
      checkHealth: vi.fn().mockResolvedValue({ status: 'up', latencyMs: 2 }),
    } as unknown as QueueService;

    const health = new HealthService(
      prisma as unknown as PrismaService,
      queueService,
    );

    const report = await health.getHealth();
    expect(report.status).toBe('ok');
    expect(report.checks.application.status).toBe('up');
    expect(report.checks.postgres.status).toBe('up');
    expect(report.checks.redis.status).toBe('up');
  });

  it('reports degraded without exposing credentials or URLs when dependencies are down', async () => {
    const prisma = new InMemoryPrismaService();
    prisma.postgresHealthy = false;
    const queueService = {
      checkHealth: vi.fn().mockResolvedValue({ status: 'down', latencyMs: 5 }),
    } as unknown as QueueService;

    const health = new HealthService(
      prisma as unknown as PrismaService,
      queueService,
    );

    const report = await health.getHealth();
    expect(report.status).toBe('degraded');
    expect(report.checks.postgres.status).toBe('down');
    expect(report.checks.redis.status).toBe('down');

    const serialized = JSON.stringify(report);
    expect(serialized).not.toMatch(/postgresql:|redis:|secret|password/i);
  });
});
