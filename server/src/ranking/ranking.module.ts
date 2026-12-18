import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AgencyModule } from '../agency/agency.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { PermissionsModule } from '../permissions/permissions.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { QueueModule } from '../queue/queue.module.js';
import { DataForSeoRankingAdapter } from './providers/dataforseo-ranking.adapter.js';
import { RankingProviderRegistry } from './providers/ranking-provider.registry.js';
import { SerpApiRankingAdapter } from './providers/serpapi-ranking.adapter.js';
import {
  PlatformRankingController,
  RankingController,
} from './ranking.controller.js';
import { RankingProcessor } from './ranking.processor.js';
import { RankingService } from './ranking.service.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.RANKING_CHECKS }),
    PrismaModule,
    QueueModule,
    PermissionsModule,
    AgencyModule,
    AuditModule,
  ],
  controllers: [RankingController, PlatformRankingController],
  providers: [
    DataForSeoRankingAdapter,
    SerpApiRankingAdapter,
    RankingProviderRegistry,
    RankingService,
    RankingProcessor,
  ],
  exports: [RankingService],
})
export class RankingModule {}
