import type { RawBodyRequest } from '@nestjs/common';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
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
import type { Request, Response } from 'express';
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
import {
  CancelSubscriptionDto,
  ChangePlanDto,
  CreateCheckoutDto,
  QueryBillingListDto,
  ReconcilePaymentDto,
  VerifyPaymentDto,
} from './dto/billing.dto.js';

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

  @Get('payments')
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_INVOICES)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'List organization payment history' })
  async listPayments(
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: QueryBillingListDto,
  ) {
    return this.billingService.listOrganizationPayments(
      org.organizationId,
      query,
    );
  }

  @Get('invoices')
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_INVOICES)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'List organization billing invoices' })
  async listInvoices(
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: QueryBillingListDto,
  ) {
    return this.billingService.listOrganizationInvoices(
      org.organizationId,
      query,
    );
  }

  @Get('invoices/:invoiceId')
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_INVOICES)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiParam({ name: 'invoiceId', format: 'uuid' })
  @ApiOperation({ summary: 'Get organization invoice details' })
  async getInvoice(
    @CurrentOrganization() org: OrganizationContext,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
  ) {
    return this.billingService.getOrganizationInvoice(
      org.organizationId,
      invoiceId,
    );
  }

  @Get('invoices/:invoiceId/download')
  @SkipResponseEnvelope()
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_INVOICES)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiParam({ name: 'invoiceId', format: 'uuid' })
  @ApiOperation({ summary: 'Download organization invoice PDF' })
  async downloadInvoice(
    @CurrentOrganization() org: OrganizationContext,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Res() res: Response,
  ) {
    const file = await this.billingService.downloadOrganizationInvoicePdf(
      org.organizationId,
      invoiceId,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.buffer);
  }

  @Post('cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Cancel organization subscription (immediate or at period end)',
  })
  async cancelSubscription(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CancelSubscriptionDto,
  ) {
    return this.billingService.cancelOrganizationSubscription({
      org,
      userId: user.id,
      dto,
    });
  }

  @Post('resume')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({ summary: 'Resume a subscription scheduled for cancellation' })
  async resumeSubscription(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.billingService.resumeOrganizationSubscription({
      org,
      userId: user.id,
    });
  }

  @Post('change-plan')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Request plan upgrade, renewal, or scheduled downgrade',
  })
  async changePlan(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePlanDto,
  ) {
    return this.billingService.requestPlanChange({
      org,
      userId: user.id,
      dto,
    });
  }

  @Post('reconcile')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION)
  @Throttle({ default: { ttl: 60_000, limit: 15 } })
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Reconcile a pending/delayed payment transaction against Razorpay Test Mode API',
  })
  async reconcilePayment(
    @CurrentOrganization() org: OrganizationContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReconcilePaymentDto,
  ) {
    return this.billingService.reconcileOrganizationPayment({
      org,
      userId: user.id,
      dto,
    });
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
      'Verify Razorpay Checkout HMAC signature, confirm captured payment, activate subscription, and issue invoice',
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
      'Receive, HMAC-verify, sanitize, persist, and process Razorpay webhook events',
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
