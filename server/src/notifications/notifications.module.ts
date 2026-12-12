import { WorkflowNotificationInterceptor } from './workflow-notification.interceptor.js';
import { Global, Module } from '@nestjs/common';
import { AgencyModule } from '../agency/agency.module.js';
import { NotificationCenterService } from './notification-center.service.js';
import { TenantNotificationController, PlatformNotificationController } from './notification-center.controller.js';
import { NotificationProjector } from './notification-projector.js';
import { BullModule } from '@nestjs/bullmq';
import { NotificationsService } from './notifications.service.js';

@Global()
@Module({
  imports: [AgencyModule,BullModule.registerQueue({name:'notifications'})],
  controllers: [TenantNotificationController,PlatformNotificationController],
  providers: [NotificationsService,NotificationCenterService,NotificationProjector,WorkflowNotificationInterceptor],
  exports: [NotificationsService,NotificationCenterService,WorkflowNotificationInterceptor],
})
export class NotificationsModule {}
