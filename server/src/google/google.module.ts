import { BullModule } from '@nestjs/bullmq';
import { Module, forwardRef } from '@nestjs/common';
import { AgencyModule } from '../agency/agency.module.js';
import { AutomationModule } from '../automation/automation.module.js';
import { PlatformAdminModule } from '../platform-admin/platform-admin.module.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { UsageModule } from '../usage/usage.module.js';
import { GbpApiClientService } from './gbp-api-client.service.js';
import { GbpRetentionService } from './gbp-retention.service.js';
import { GbpSyncProcessor, GbpSyncQueueService } from './gbp-sync.processor.js';
import { GbpAutoSyncService } from './gbp-auto-sync.service.js';
import { GbpSyncService } from './gbp-sync.service.js';
import { GoogleOAuthService } from './google-oauth.service.js';
import { GoogleController } from './google.controller.js';
import {
  LocationGroupsController,
  PlatformLocationGroupsController,
} from './location-groups.controller.js';
import { TokenEncryptionService } from './token-encryption.service.js';

@Module({
  imports: [
    BullModule.registerQueue({
      name: QUEUE_NAMES.GBP_SYNC,
    }),
    UsageModule,
    forwardRef(() => AgencyModule),
    forwardRef(() => PlatformAdminModule),
    forwardRef(() => AutomationModule),
  ],
  controllers: [
    GoogleController,
    LocationGroupsController,
    PlatformLocationGroupsController,
  ],
  providers: [
    TokenEncryptionService,
    GoogleOAuthService,
    GbpApiClientService,
    GbpRetentionService,
    GbpSyncService,
    GbpSyncQueueService,
    GbpSyncProcessor,
    GbpAutoSyncService,
  ],
  exports: [
    TokenEncryptionService,
    GoogleOAuthService,
    GbpApiClientService,
    GbpRetentionService,
    GbpSyncService,
    GbpSyncQueueService,
  ],
})
export class GoogleModule {}
