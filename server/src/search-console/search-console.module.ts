import { Module } from '@nestjs/common';
import { AgencyModule } from '../agency/agency.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { GoogleModule } from '../google/google.module.js';
import { PermissionsModule } from '../permissions/permissions.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { SearchConsoleApiClientService } from './search-console-api-client.service.js';
import {
  PlatformSearchConsoleController,
  SearchConsoleController,
} from './search-console.controller.js';
import { SearchConsoleService } from './search-console.service.js';

@Module({
  imports: [
    PrismaModule,
    QueueModule,
    GoogleModule,
    PermissionsModule,
    AgencyModule,
    AuditModule,
  ],
  controllers: [SearchConsoleController, PlatformSearchConsoleController],
  providers: [SearchConsoleApiClientService, SearchConsoleService],
  exports: [SearchConsoleService],
})
export class SearchConsoleModule {}
