import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { BillingLifecycleService } from './billing-lifecycle.service.js';
import {
  BillingController,
  OrganizationBillingController,
} from './billing.controller.js';
import { BillingService } from './billing.service.js';
import {
  RAZORPAY_CLIENT_FACTORY,
  RazorpayClientService,
} from './razorpay-client.service.js';

@Module({
  imports: [SubscriptionsModule, AuditModule],
  controllers: [OrganizationBillingController, BillingController],
  providers: [
    {
      provide: RAZORPAY_CLIENT_FACTORY,
      useValue: undefined,
    },
    RazorpayClientService,
    BillingService,
    BillingLifecycleService,
  ],
  exports: [RazorpayClientService, BillingService],
})
export class BillingModule {}
