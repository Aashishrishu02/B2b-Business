import { NotificationCenterService } from './notification-center.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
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
    private readonly prisma: PrismaService,
    private readonly center: NotificationCenterService,
    @Optional()
    @Inject(EMAIL_DELIVERY_PROVIDER)
    private readonly emailProvider?: EmailDeliveryProvider,
    @Optional()
    @Inject(SMS_DELIVERY_PROVIDER)
    private readonly smsProvider?: SmsDeliveryProvider,
  ) {}

  async createInApp(input: {
    userId: string; organizationId?: string; locationId?: string;
    category: string; severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
    title: string; body: string; deduplicationKey: string;
    entityType?: string; entityId?: string; actionUrl?: string;
  }) {
    await this.center.deliver({id:input.deduplicationKey,category:input.category,title:input.title,
      severity:input.severity,organizationId:input.organizationId,locationId:input.locationId,
      entityId:input.entityId,entityType:input.entityType}, {userId:input.userId});
    return this.prisma.notification.findUnique({where:{deduplicationKey:input.deduplicationKey+':user:'+input.userId}});
  }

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
