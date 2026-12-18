import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AgencyModule } from '../agency/agency.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { Ga4Module } from '../ga4/ga4.module.js';
import { PermissionsModule } from '../permissions/permissions.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { QUEUE_NAMES } from '../queue/queue.constants.js';
import { QueueModule } from '../queue/queue.module.js';
import { SearchConsoleModule } from '../search-console/search-console.module.js';
import {
  PlatformReportsController,
  ReportsController,
} from './reports.controller.js';
import { ReportsProcessor } from './reports.processor.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.REPORTS_GENERATION }),
    PrismaModule,
    QueueModule,
    PermissionsModule,
    AgencyModule,
    AuditModule,
    Ga4Module,
    SearchConsoleModule,
  ],
  controllers: [ReportsController, PlatformReportsController],
  providers: [ReportsService, ReportsProcessor],
  exports: [ReportsService],
})
export class ReportsModule {}
