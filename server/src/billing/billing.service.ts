import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';

@Injectable()
export class BillingService {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  getPaymentGatewayStatus() {
    return {
      configured: false,
      provider: null,
      message:
        'Payment gateway integration is not configured in this foundation phase.',
    };
  }

  ensurePaymentGatewayConfigured(): never {
    throw new ServiceUnavailableException(
      'Payment gateway is not configured yet.',
    );
  }

  async getOrganizationBillingStatus(organizationId: string) {
    const subscription =
      await this.subscriptionsService.getOrganizationSubscription(
        organizationId,
      );

    return {
      organizationId,
      subscription,
      paymentGateway: this.getPaymentGatewayStatus(),
    };
  }
}
