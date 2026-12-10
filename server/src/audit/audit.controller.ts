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
import { PERMISSION_KEYS } from '../common/constants/permissions.constants.js';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { TenantPermissionsGuard } from '../permissions/permissions.guard.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import { AuditService } from './audit.service.js';
import { QueryAuditLogsDto } from './dto/query-audit-logs.dto.js';

@ApiTags('Organization Audit Logs')
@ApiBearerAuth()
@Controller('organizations/:organizationId/audit-logs')
@UseGuards(OrganizationMemberGuard, TenantPermissionsGuard)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermissions(PERMISSION_KEYS.SETTINGS_VIEW)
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
