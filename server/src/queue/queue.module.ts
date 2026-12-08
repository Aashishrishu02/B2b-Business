import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ConnectionOptions } from 'bullmq';
import { DEFAULT_JOB_OPTIONS } from './queue.constants.js';
import { QueueService } from './queue.service.js';
import { buildRedisConnectionOptions } from './redis-config.util.js';
import { RedisService } from './redis.service.js';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: buildRedisConnectionOptions(
          configService,
          'bullmq',
        ) as ConnectionOptions,
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      }),
    }),
  ],
  providers: [RedisService, QueueService],
  exports: [BullModule, RedisService, QueueService],
})
export class QueueModule {}
