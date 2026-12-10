import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { TenantPermissionsGuard } from '../permissions/permissions.guard.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import { SubscriptionsService } from './subscriptions.service.js';

@ApiTags('Plans & Subscriptions')
@ApiBearerAuth()
@Controller('plans')
export class PlansController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  @Get()
  @ApiOperation({ summary: 'List active SaaS subscription plans' })
  async listActivePlans() {
    return this.subscriptionsService.listPlans(true);
  }
}

@ApiTags('Plans & Subscriptions')
@ApiBearerAuth()
@Controller('organizations/:organizationId/subscription')
@UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
export class OrganizationSubscriptionController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  @Get()
  @RequirePermissions(PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Get active or trialing subscription for the organization',
  })
  async getSubscription(@CurrentOrganization() org: OrganizationContext) {
    return this.subscriptionsService.getOrganizationSubscription(
      org.organizationId,
    );
  }
}
