import { Module } from '@nestjs/common';
import { AgencyModule } from '../agency/agency.module.js';
import { GoogleModule } from '../google/google.module.js';
import { Ga4ApiClientService } from './ga4-api-client.service.js';
import { Ga4Controller, PlatformGa4Controller } from './ga4.controller.js';
import { Ga4Service } from './ga4.service.js';

@Module({
  imports: [GoogleModule, AgencyModule],
  controllers: [Ga4Controller, PlatformGa4Controller],
  providers: [Ga4ApiClientService, Ga4Service],
  exports: [Ga4ApiClientService, Ga4Service],
})
export class Ga4Module {}
