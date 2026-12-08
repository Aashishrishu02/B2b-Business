import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import {
  buildRedisConnectionOptions,
  describeRedisTarget,
  redactRedisCredentials,
} from './redis-config.util.js';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;
  private readonly targetDescription: string;

  constructor(private readonly configService: ConfigService) {
    const options = buildRedisConnectionOptions(this.configService, 'client');
    this.targetDescription = describeRedisTarget(options);

    this.client = new Redis(options);

    this.client.on('error', (error: Error) => {
      this.logger.error(
        `Redis connection error (${this.targetDescription}): ${redactRedisCredentials(error.message)}`,
      );
    });
  }

  getClient(): Redis {
    return this.client;
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.client.connect();
      await this.client.ping();
      this.logger.log(`Redis connection established (${this.targetDescription})`);
    } catch (error) {
      const message =
        error instanceof Error
          ? redactRedisCredentials(error.message)
          : 'Unknown error';
      this.logger.error(
        `Failed to connect to Redis on startup (${this.targetDescription}): ${message}`,
      );
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status !== 'end') {
      await this.client.quit().catch((error: Error) => {
        this.logger.warn(
          `Error closing Redis connection (${this.targetDescription}): ${redactRedisCredentials(error.message)}`,
        );
        this.client.disconnect();
      });
    }
  }

  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    const startedAt = performance.now();
    try {
      const pong = await this.client.ping();
      return {
        status: pong === 'PONG' ? 'up' : 'down',
        latencyMs: Math.round(performance.now() - startedAt),
      };
    } catch (error) {
      const message =
        error instanceof Error
          ? redactRedisCredentials(error.message)
          : 'Unknown error';
      this.logger.warn(
        `Redis health check failed (${this.targetDescription}): ${message}`,
      );
      return {
        status: 'down',
        latencyMs: Math.round(performance.now() - startedAt),
      };
    }
  }
}
