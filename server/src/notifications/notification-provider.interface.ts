export const EMAIL_DELIVERY_PROVIDER = Symbol('EMAIL_DELIVERY_PROVIDER');
export const SMS_DELIVERY_PROVIDER = Symbol('SMS_DELIVERY_PROVIDER');

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailDeliveryProvider {
  sendEmail(message: EmailMessage): Promise<void>;
}

export interface SmsMessage {
  to: string;
  body: string;
}

export interface SmsDeliveryProvider {
  sendSms(message: SmsMessage): Promise<void>;
}
