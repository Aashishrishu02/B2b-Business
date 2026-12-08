import { Module, forwardRef } from '@nestjs/common';
import { GoogleModule } from '../google/google.module.js';
import { UsageModule } from '../usage/usage.module.js';
import { AgencyClientsService } from './agency-clients.service.js';
import { AgencyController } from './agency.controller.js';
import { LocationAssignmentsService } from './location-assignments.service.js';
import { TenantAccessPolicyService } from './tenant-access-policy.service.js';

@Module({
  imports: [UsageModule, forwardRef(() => GoogleModule)],
  controllers: [AgencyController],
  providers: [
    TenantAccessPolicyService,
    AgencyClientsService,
    LocationAssignmentsService,
  ],
  exports: [
    TenantAccessPolicyService,
    AgencyClientsService,
    LocationAssignmentsService,
  ],
})
export class AgencyModule {}
