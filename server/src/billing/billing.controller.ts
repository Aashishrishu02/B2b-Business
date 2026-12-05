import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { OrgRoles } from '../common/decorators/org-roles.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { OrganizationRolesGuard } from '../common/guards/organization-roles.guard.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import { OrganizationRole } from '../generated/prisma/enums.js';
import { BillingService } from './billing.service.js';

@ApiTags('Organization Billing')
@ApiBearerAuth()
@Controller('organizations/:organizationId/billing')
@UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Get('status')
  @OrgRoles(OrganizationRole.OWNER, OrganizationRole.ADMIN)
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
