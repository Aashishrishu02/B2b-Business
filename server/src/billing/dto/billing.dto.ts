import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  PaymentPurpose,
  PaymentTransactionStatus,
  SubscriptionStatus,
  WebhookProcessingStatus,
} from '../../generated/prisma/enums.js';

export class CreateCheckoutDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  planId!: string;

  @ApiPropertyOptional({
    enum: PaymentPurpose,
    default: PaymentPurpose.INITIAL_PURCHASE,
  })
  @IsOptional()
  @IsEnum(PaymentPurpose)
  purpose?: PaymentPurpose;

  @ApiPropertyOptional({
    maxLength: 64,
    description:
      'Optional client-supplied idempotency key to prevent duplicate checkout orders on retries',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  idempotencyKey?: string;
}

export class VerifyPaymentDto {
  @ApiProperty({ example: 'order_TestOrder12345' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(/^order_[A-Za-z0-9_-]+$/)
  razorpayOrderId!: string;

  @ApiProperty({ example: 'pay_TestPayment12345' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(/^pay_[A-Za-z0-9_-]+$/)
  razorpayPaymentId!: string;

  @ApiProperty({ description: 'HMAC-SHA256 hex digest from Razorpay Checkout' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  razorpaySignature!: string;
}

export class CancelSubscriptionDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'If true, cancels immediately; otherwise schedules cancellation at currentPeriodEnd.',
  })
  @IsOptional()
  @IsBoolean()
  immediate?: boolean = false;
}

export class ChangePlanDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  planId!: string;

  @ApiPropertyOptional({
    enum: ['auto', 'immediate', 'period_end'],
    default: 'auto',
  })
  @IsOptional()
  @IsIn(['auto', 'immediate', 'period_end'])
  mode?: 'auto' | 'immediate' | 'period_end' = 'auto';
}

export class ReconcilePaymentDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  transactionId?: string;

  @ApiPropertyOptional({ example: 'order_TestOrder12345' })
  @IsOptional()
  @IsString()
  @Matches(/^order_[A-Za-z0-9_-]+$/)
  razorpayOrderId?: string;

  @ApiPropertyOptional({ example: 'pay_TestPayment12345' })
  @IsOptional()
  @IsString()
  @Matches(/^pay_[A-Za-z0-9_-]+$/)
  razorpayPaymentId?: string;
}

export class QueryBillingListDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: PaymentTransactionStatus })
  @IsOptional()
  @IsEnum(PaymentTransactionStatus)
  status?: PaymentTransactionStatus;
}

export class QueryAdminSubscriptionsDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: SubscriptionStatus })
  @IsOptional()
  @IsEnum(SubscriptionStatus)
  status?: SubscriptionStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

export class QueryAdminWebhooksDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: WebhookProcessingStatus })
  @IsOptional()
  @IsEnum(WebhookProcessingStatus)
  status?: WebhookProcessingStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  eventType?: string;
}
