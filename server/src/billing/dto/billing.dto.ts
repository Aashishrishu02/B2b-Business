import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaymentPurpose } from '../../generated/prisma/enums.js';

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
