import {
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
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
import { AuditService } from './audit.service.js';
import { QueryAuditLogsDto } from './dto/query-audit-logs.dto.js';

@ApiTags('Organization Audit Logs')
@ApiBearerAuth()
@Controller('organizations/:organizationId/audit-logs')
@UseGuards(OrganizationMemberGuard, OrganizationRolesGuard)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @OrgRoles(OrganizationRole.OWNER, OrganizationRole.ADMIN)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @ApiOperation({
    summary: 'List audit logs scoped to the current organization',
  })
  async listOrganizationAuditLogs(
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: QueryAuditLogsDto,
  ) {
    return this.auditService.listOrganizationLogs(org.organizationId, query);
  }
}
