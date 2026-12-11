import { BullModule } from '@nestjs/bullmq';
import { Module, forwardRef } from '@nestjs/common';
import { AgencyModule } from '../agency/agency.module.js';
import { AiModule } from '../ai/ai.module.js';
import { GoogleModule } from '../google/google.module.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { UsageModule } from '../usage/usage.module.js';
import {
  PlatformApprovalQueueController,
  TenantApprovalQueueController,
} from './approval-queue.controller.js';
import { ApprovalQueueService } from './approval-queue.service.js';
import { AutomationOverviewService } from './automation-overview.service.js';
import { AutomationSettingsService } from './automation-settings.service.js';
import {
  PlatformAutomationController,
  TenantAutomationController,
} from './automation.controller.js';
import { EmergencyStopService } from './emergency-stop.service.js';
import {
  PlatformPublishingController,
  TenantPublishingController,
} from './reply-publishing.controller.js';
import { ReplyPublishingProcessor } from './reply-publishing.processor.js';
import { ReplyPublishingService } from './reply-publishing.service.js';
import { ReviewProcessingProcessor } from './review-processing.processor.js';
import { ReviewProcessingService } from './review-processing.service.js';

@Module({
  imports: [
    BullModule.registerQueue(
      { name: QUEUE_NAMES.REVIEW_PROCESSING },
      { name: QUEUE_NAMES.REPLY_PUBLISHING },
    ),
    forwardRef(() => AgencyModule),
    forwardRef(() => AiModule),
    forwardRef(() => GoogleModule),
    UsageModule,
  ],
  controllers: [
    PlatformAutomationController,
    TenantAutomationController,
    PlatformApprovalQueueController,
    TenantApprovalQueueController,
    PlatformPublishingController,
    TenantPublishingController,
  ],
  providers: [
    EmergencyStopService,
    AutomationSettingsService,
    AutomationOverviewService,
    ReviewProcessingService,
    ReviewProcessingProcessor,
    ApprovalQueueService,
    ReplyPublishingService,
    ReplyPublishingProcessor,
  ],
  exports: [
    EmergencyStopService,
    AutomationSettingsService,
    AutomationOverviewService,
    ReviewProcessingService,
    ApprovalQueueService,
    ReplyPublishingService,
  ],
})
export class AutomationModule {}
