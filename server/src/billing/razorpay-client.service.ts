import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Razorpay from 'razorpay';

export const RAZORPAY_CLIENT_FACTORY = Symbol('RAZORPAY_CLIENT_FACTORY');

export interface RazorpayOrderCreateParams {
  amount: number;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface RazorpayOrderEntity {
  id: string;
  entity: string;
  amount: number;
  amount_paid?: number;
  amount_due?: number;
  currency: string;
  receipt?: string | null;
  status: string;
  attempts?: number;
  notes?: Record<string, string>;
  created_at?: number;
}

export interface RazorpayPaymentEntity {
  id: string;
  entity: string;
  amount: number;
  currency: string;
  status: string;
  order_id: string | null;
  method?: string | null;
  captured?: boolean;
  error_code?: string | null;
  error_description?: string | null;
  error_source?: string | null;
  error_step?: string | null;
  error_reason?: string | null;
  created_at?: number;
}

export interface RazorpaySdkLike {
  orders: {
    create(params: RazorpayOrderCreateParams): Promise<RazorpayOrderEntity>;
    fetch(orderId: string): Promise<RazorpayOrderEntity>;
    fetchPayments?(
      orderId: string,
    ): Promise<{ items?: RazorpayPaymentEntity[] }>;
  };
  payments: {
    fetch(paymentId: string): Promise<RazorpayPaymentEntity>;
  };
}

export type RazorpayClientFactory = (credentials: {
  keyId: string;
  keySecret: string;
}) => RazorpaySdkLike;

const HEX_SHA256_PATTERN = /^[a-fA-F0-9]{64}$/;
const DEFAULT_PROVIDER_TIMEOUT_MS = 15_000;

@Injectable()
export class RazorpayClientService {
  private readonly logger = new Logger(RazorpayClientService.name);
  private cachedClientKeyId: string | null = null;
  private cachedClient: RazorpaySdkLike | null = null;

  constructor(
    private readonly configService: ConfigService,
    @Optional()
    @Inject(RAZORPAY_CLIENT_FACTORY)
    private readonly clientFactory?: RazorpayClientFactory,
  ) {}

  private readConfig(): {
    mode: string;
    keyId: string | null;
    keySecret: string | null;
    webhookSecret: string | null;
  } {
    const mode = (
      this.configService.get<string>('razorpay.mode') ?? 'test'
    )
      .trim()
      .toLowerCase();
    const keyId =
      this.configService.get<string>('razorpay.keyId')?.trim() || null;
    const keySecret =
      this.configService.get<string>('razorpay.keySecret')?.trim() || null;
    const webhookSecret =
      this.configService.get<string>('razorpay.webhookSecret')?.trim() || null;

    return { mode, keyId, keySecret, webhookSecret };
  }

  private assertTestModeAndApiCredentials(): {
    keyId: string;
    keySecret: string;
  } {
    const { mode, keyId, keySecret } = this.readConfig();

    if (mode !== 'test') {
      throw new ServiceUnavailableException(
        'Razorpay integration only allows test mode in this phase.',
      );
    }

    if (!keyId || !keySecret) {
      throw new ServiceUnavailableException(
        'Razorpay test credentials are not configured.',
      );
    }

    if (!keyId.startsWith('rzp_test_')) {
      throw new ServiceUnavailableException(
        'Razorpay Key ID must be a Test Mode credential (rzp_test_*).',
      );
    }

    return { keyId, keySecret };
  }

  private assertTestModeAndWebhookSecret(): string {
    const { mode, keyId, webhookSecret } = this.readConfig();

    if (mode !== 'test') {
      throw new ServiceUnavailableException(
        'Razorpay integration only allows test mode in this phase.',
      );
    }

    if (keyId && !keyId.startsWith('rzp_test_')) {
      throw new ServiceUnavailableException(
        'Razorpay Key ID must be a Test Mode credential (rzp_test_*).',
      );
    }

    if (!webhookSecret) {
      throw new ServiceUnavailableException(
        'Razorpay webhook secret is not configured.',
      );
    }

    return webhookSecret;
  }

  private getClient(): { client: RazorpaySdkLike; keyId: string } {
    const { keyId, keySecret } = this.assertTestModeAndApiCredentials();

    if (this.cachedClient && this.cachedClientKeyId === keyId) {
      return { client: this.cachedClient, keyId };
    }

    const client = this.clientFactory
      ? this.clientFactory({ keyId, keySecret })
      : (new Razorpay({
          key_id: keyId,
          key_secret: keySecret,
        }) as unknown as RazorpaySdkLike);

    this.cachedClient = client;
    this.cachedClientKeyId = keyId;

    return { client, keyId };
  }

  getGatewayStatus(): {
    configured: boolean;
    provider: 'RAZORPAY' | null;
    mode: 'test';
    keyId: string | null;
    message: string;
  } {
    const { mode, keyId, keySecret } = this.readConfig();

    if (mode !== 'test') {
      return {
        configured: false,
        provider: null,
        mode: 'test',
        keyId: null,
        message: 'Razorpay payment gateway is restricted to test mode.',
      };
    }

    if (!keyId || !keySecret) {
      return {
        configured: false,
        provider: null,
        mode: 'test',
        keyId: null,
        message: 'Razorpay test credentials are not configured.',
      };
    }

    if (!keyId.startsWith('rzp_test_')) {
      return {
        configured: false,
        provider: null,
        mode: 'test',
        keyId: null,
        message: 'Razorpay configuration requires a Test Mode key identifier.',
      };
    }

    return {
      configured: true,
      provider: 'RAZORPAY',
      mode: 'test',
      keyId,
      message: 'Razorpay Test Mode checkout and verification are configured.',
    };
  }

  getPublicKeyId(): string {
    const { keyId } = this.assertTestModeAndApiCredentials();
    return keyId;
  }

  async createOrder(
    params: RazorpayOrderCreateParams,
  ): Promise<RazorpayOrderEntity> {
    if (!Number.isInteger(params.amount) || params.amount < 100) {
      throw new BadGatewayException(
        'Razorpay order amount must be an integer >= 100 paise.',
      );
    }

    if (!params.receipt || params.receipt.length > 40) {
      throw new BadGatewayException(
        'Razorpay order receipt must be 1 to 40 characters.',
      );
    }

    const { client } = this.getClient();

    return this.executeWithTimeout('orders.create', () =>
      client.orders.create({
        amount: params.amount,
        currency: params.currency,
        receipt: params.receipt,
        notes: params.notes,
      }),
    );
  }

  async fetchOrder(orderId: string): Promise<RazorpayOrderEntity> {
    const { client } = this.getClient();
    return this.executeWithTimeout('orders.fetch', () =>
      client.orders.fetch(orderId),
    );
  }

  async fetchPayment(paymentId: string): Promise<RazorpayPaymentEntity> {
    const { client } = this.getClient();
    return this.executeWithTimeout('payments.fetch', () =>
      client.payments.fetch(paymentId),
    );
  }

  async fetchOrderPayments(orderId: string): Promise<RazorpayPaymentEntity[]> {
    const { client } = this.getClient();
    if (typeof client.orders.fetchPayments !== 'function') {
      return [];
    }
    const res = await this.executeWithTimeout('orders.fetchPayments', () =>
      client.orders.fetchPayments!(orderId),
    );
    return Array.isArray(res?.items) ? res.items : [];
  }

  verifyCheckoutSignature(params: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean {
    const { keySecret } = this.assertTestModeAndApiCredentials();

    if (!HEX_SHA256_PATTERN.test(params.signature.trim())) {
      return false;
    }

    const expectedHex = createHmac('sha256', keySecret)
      .update(`${params.orderId}|${params.paymentId}`)
      .digest('hex');

    return timingSafeEqual(
      Buffer.from(expectedHex, 'hex'),
      Buffer.from(params.signature.trim().toLowerCase(), 'hex'),
    );
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    const webhookSecret = this.assertTestModeAndWebhookSecret();

    if (!HEX_SHA256_PATTERN.test(signature.trim())) {
      return false;
    }

    const expectedHex = createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');

    return timingSafeEqual(
      Buffer.from(expectedHex, 'hex'),
      Buffer.from(signature.trim().toLowerCase(), 'hex'),
    );
  }

  private async executeWithTimeout<T>(
    operation: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error('RAZORPAY_PROVIDER_TIMEOUT'));
          }, DEFAULT_PROVIDER_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      const code = this.extractSafeProviderErrorCode(error);
      this.logger.warn(`Razorpay ${operation} failed [code=${code}]`);
      if (code === 'RAZORPAY_PROVIDER_TIMEOUT') {
        throw new ServiceUnavailableException(
          'Payment provider timed out while processing the request.',
        );
      }
      throw new BadGatewayException(
        'Payment provider rejected or failed the request.',
      );
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private extractSafeProviderErrorCode(error: unknown): string {
    if (error instanceof Error && error.message === 'RAZORPAY_PROVIDER_TIMEOUT') {
      return 'RAZORPAY_PROVIDER_TIMEOUT';
    }
    if (typeof error === 'object' && error !== null) {
      const maybeObj = error as {
        statusCode?: unknown;
        error?: { code?: unknown };
        code?: unknown;
      };
      if (typeof maybeObj.error?.code === 'string') {
        return maybeObj.error.code;
      }
      if (typeof maybeObj.code === 'string') {
        return maybeObj.code;
      }
      if (typeof maybeObj.statusCode === 'number') {
        return `HTTP_${maybeObj.statusCode}`;
      }
    }
    return 'PROVIDER_ERROR';
  }
}
