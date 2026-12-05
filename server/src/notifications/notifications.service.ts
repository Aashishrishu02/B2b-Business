import { Inject, Injectable, Optional } from '@nestjs/common';
import { DeliveryProviderNotConfiguredException } from '../common/exceptions/app.exceptions.js';
import {
  EMAIL_DELIVERY_PROVIDER,
  SMS_DELIVERY_PROVIDER,
  type EmailDeliveryProvider,
  type EmailMessage,
  type SmsDeliveryProvider,
  type SmsMessage,
} from './notification-provider.interface.js';

@Injectable()
export class NotificationsService {
  constructor(
    @Optional()
    @Inject(EMAIL_DELIVERY_PROVIDER)
    private readonly emailProvider?: EmailDeliveryProvider,
    @Optional()
    @Inject(SMS_DELIVERY_PROVIDER)
    private readonly smsProvider?: SmsDeliveryProvider,
  ) {}

  isEmailDeliveryConfigured(): boolean {
    return Boolean(this.emailProvider);
  }

  isSmsDeliveryConfigured(): boolean {
    return Boolean(this.smsProvider);
  }

  ensureEmailDeliveryConfigured(): void {
    if (!this.emailProvider) {
      throw new DeliveryProviderNotConfiguredException('email');
    }
  }

  ensureSmsDeliveryConfigured(): void {
    if (!this.smsProvider) {
      throw new DeliveryProviderNotConfiguredException('sms');
    }
  }

  async sendTransactionalEmail(message: EmailMessage): Promise<void> {
    if (!this.emailProvider) {
      throw new DeliveryProviderNotConfiguredException('email');
    }
    await this.emailProvider.sendEmail(message);
  }

  async sendTransactionalSms(message: SmsMessage): Promise<void> {
    if (!this.smsProvider) {
      throw new DeliveryProviderNotConfiguredException('sms');
    }
    await this.smsProvider.sendSms(message);
  }
}
