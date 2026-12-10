import type { RawBodyRequest } from '@nestjs/common';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { TenantPermissionsGuard } from '../permissions/permissions.guard.js';
import { Public } from '../common/decorators/public.decorator.js';
import { SkipResponseEnvelope } from '../common/decorators/skip-response-envelope.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import type {
  AuthenticatedUser,
  OrganizationContext,
} from '../common/types/auth.types.js';
import { BillingService } from './billing.service.js';
import { CreateCheckoutDto, VerifyPaymentDto } from './dto/billing.dto.js';

@ApiTags('Organization Billing')
@ApiBearerAuth()
@Controller('organizations/:organizationId/billing')
@UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
export class OrganizationBillingController {
  constructor(private readonly billingService: BillingService) {}

  @Get('status')
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Get organization subscription and payment gateway status',
  })
  async getBillingStatus(@CurrentOrganization() org: OrganizationContext) {
    return this.billingService.getOrganizationBillingStatus(
      org.organizationId,
    );
  }
}

@ApiTags('Billing & Razorpay Checkout')
@Controller('billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Throttle({ default: { ttl: 60_000, limit: 15 } })
  @Post('checkout')
  @ApiOperation({
    summary:
      'Create a server-priced Razorpay Test Mode Checkout order for an active paid plan',
  })
  async createCheckoutOrder(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCheckoutDto,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
  ) {
    return this.billingService.createCheckoutOrder({
      org,
      userId: user.id,
      dto,
      idempotencyKeyHeader,
    });
  }

  @ApiBearerAuth()
  @ApiHeader({ name: 'x-organization-id', required: true })
  @UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('verify-payment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Verify Razorpay Checkout HMAC signature and confirm payment status with provider',
  })
  async verifyPayment(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: VerifyPaymentDto,
  ) {
    return this.billingService.verifyPayment({
      org,
      userId: user.id,
      dto,
    });
  }

  @Public()
  @SkipResponseEnvelope()
  @Throttle({ default: { ttl: 60_000, limit: 120 } })
  @Post('webhooks/razorpay')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Receive, HMAC-verify, sanitize, and persist Razorpay webhook events',
  })
  async handleRazorpayWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signatureHeader?: string | string[],
    @Headers('x-razorpay-event-id') eventIdHeader?: string | string[],
  ) {
    const rawBody = Buffer.isBuffer(req.rawBody)
      ? req.rawBody
      : Buffer.isBuffer(req.body)
        ? req.body
        : undefined;

    return this.billingService.ingestRazorpayWebhook({
      rawBody,
      signatureHeader,
      eventIdHeader,
    });
  }
}
