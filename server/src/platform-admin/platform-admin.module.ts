import { Module, forwardRef } from '@nestjs/common';
import { GoogleModule } from '../google/google.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { UsageModule } from '../usage/usage.module.js';
import { PlatformAdminController } from './platform-admin.controller.js';
import { PlatformAdminService } from './platform-admin.service.js';
import { PlatformUsersController } from './platform-users.controller.js';
import { PlatformUsersService } from './platform-users.service.js';

@Module({
  imports: [SubscriptionsModule, UsageModule, forwardRef(() => GoogleModule)],
  controllers: [PlatformAdminController, PlatformUsersController],
  providers: [PlatformAdminService, PlatformUsersService],
  exports: [PlatformAdminService, PlatformUsersService],
})
export class PlatformAdminModule {}
