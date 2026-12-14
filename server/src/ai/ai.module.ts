import { BullModule } from '@nestjs/bullmq';
import { Module, forwardRef } from '@nestjs/common';
import { AgencyModule } from '../agency/agency.module.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { UsageModule } from '../usage/usage.module.js';
import { AiReplyProcessor } from './ai-reply.processor.js';
import { AiReservationReconciliationService } from './ai-reservation-reconciliation.service.js';
import {
  AiReviewController,
  PlatformAiReviewController,
} from './ai-review.controller.js';
import { AiReviewService } from './ai-review.service.js';
import { GeminiService } from './gemini.service.js';

@Module({
  imports: [
    BullModule.registerQueue({
      name: QUEUE_NAMES.AI_REPLY_GENERATION,
    }),
    UsageModule,
    forwardRef(() => AgencyModule),
  ],
  controllers: [AiReviewController, PlatformAiReviewController],
  providers: [
    GeminiService,
    AiReviewService,
    AiReplyProcessor,
    AiReservationReconciliationService,
  ],
  exports: [
    GeminiService,
    AiReviewService,
    AiReplyProcessor,
    AiReservationReconciliationService,
  ],
})
export class AiModule {}
