import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { BillingService } from './billing.service.js';

const SWEEP_INTERVAL_MS = 15 * 60 * 1000;

@Injectable()
export class BillingLifecycleService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingLifecycleService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly billingService: BillingService) {}

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.BILLING_LIFECYCLE_ENABLED === 'false'
    ) {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, SWEEP_INTERVAL_MS);
    this.timer.unref?.();
    this.logger.log('Billing lifecycle expiry/grace-period sweep enabled');
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.billingService.runSubscriptionLifecycleSweep();
      const total =
        result.trialsExpired +
        result.movedToPastDue +
        result.canceledAtPeriodEnd +
        result.downgradedToFree +
        result.gracePeriodsExpired;
      if (total > 0) {
        this.logger.log(`Billing lifecycle sweep updated ${total} subscriptions`);
      }
    } catch (error) {
      this.logger.warn(
        `Billing lifecycle sweep failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      this.running = false;
    }
  }
}
