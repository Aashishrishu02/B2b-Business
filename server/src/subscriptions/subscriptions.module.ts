import { Module } from '@nestjs/common';
import {
  OrganizationSubscriptionController,
  PlansController,
} from './subscriptions.controller.js';
import { SubscriptionsService } from './subscriptions.service.js';

@Module({
  controllers: [PlansController, OrganizationSubscriptionController],
  providers: [SubscriptionsService],
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
