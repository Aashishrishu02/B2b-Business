import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import { UsageService } from './usage.service.js';

@ApiTags('Organization Usage')
@ApiBearerAuth()
@Controller('organizations/:organizationId/usage')
@UseGuards(OrganizationMemberGuard)
export class UsageController {
  constructor(private readonly usageService: UsageService) {}

  @Get()
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'Get current period usage metrics and configured limits',
  })
  async getUsage(@CurrentOrganization() org: OrganizationContext) {
    return this.usageService.getOrganizationUsageSummary(org.organizationId);
  }
}
