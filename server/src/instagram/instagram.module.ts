import { Module } from '@nestjs/common';
import { AgencyModule } from '../agency/agency.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { GoogleModule } from '../google/google.module.js';
import { PermissionsModule } from '../permissions/permissions.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { InstagramApiClientService } from './instagram-api-client.service.js';
import {
  InstagramController,
  InstagramOAuthCallbackController,
  PlatformInstagramController,
} from './instagram.controller.js';
import { InstagramService } from './instagram.service.js';

@Module({
  imports: [
    PrismaModule,
    QueueModule,
    GoogleModule,
    PermissionsModule,
    AgencyModule,
    AuditModule,
  ],
  controllers: [
    InstagramController,
    PlatformInstagramController,
    InstagramOAuthCallbackController,
  ],
  providers: [InstagramApiClientService, InstagramService],
  exports: [InstagramService],
})
export class InstagramModule {}
