import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(configService: ConfigService) {
    const connectionString = configService.getOrThrow<string>('DATABASE_URL');

    const adapter = new PrismaPg({
      connectionString,
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 30_000,
      keepAlive: true,
    }, {
      onPoolError: (err) => {
        new Logger('PrismaService').warn(
          `PostgreSQL pool error: ${err.name}`,
        );
      },
      onConnectionError: (err) => {
        new Logger('PrismaService').warn(
          `PostgreSQL connection error: ${err.name}`,
        );
      },
    });

    super({ adapter });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    const startedAt = performance.now();
    try {
      await this.$queryRaw`SELECT 1`;
      return {
        status: 'up',
        latencyMs: Math.round(performance.now() - startedAt),
      };
    } catch {
      return {
        status: 'down',
        latencyMs: Math.round(performance.now() - startedAt),
      };
    }
  }
}
