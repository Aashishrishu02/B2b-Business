import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentOrganization } from '../common/decorators/current-organization.decorator.js';
import { CurrentPlatformAdmin } from '../common/decorators/current-platform-admin.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import type {
  AuthenticatedPlatformAdmin,
  AuthenticatedUser,
  OrganizationContext,
  RequestWithContext,
} from '../common/types/auth.types.js';
import {
  CreateReportDto,
  ExportReportQueryDto,
  KeywordsQueryDto,
  ListReportsQueryDto,
  UpdateReportDto,
} from './dto/reports.dto.js';
import { ReportsService, type ReportsActor } from './reports.service.js';

@ApiTags('Reports & Scheduled Reporting')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  private toActor(
    user: AuthenticatedUser,
    orgContext: OrganizationContext,
    req: RequestWithContext,
  ): ReportsActor {
    return {
      kind: 'USER',
      userId: user.id,
      orgContext,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get()
  listReports(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: ListReportsQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.listReports(this.toActor(user, org, req), query);
  }

  @Get('keywords')
  getSearchKeywords(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: KeywordsQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.getSearchKeywords(
      this.toActor(user, org, req),
      query,
    );
  }

  @Post()
  createReport(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Body() dto: CreateReportDto,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.createReport(this.toActor(user, org, req), dto);
  }

  @Get(':reportId')
  getReportDetail(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.getReportDetail(
      this.toActor(user, org, req),
      reportId,
    );
  }

  @Patch(':reportId')
  updateReport(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() dto: UpdateReportDto,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.updateReport(
      this.toActor(user, org, req),
      reportId,
      dto,
    );
  }

  @Post(':reportId/duplicate')
  duplicateReport(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.duplicateReport(
      this.toActor(user, org, req),
      reportId,
    );
  }

  @Delete(':reportId')
  deleteReport(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.deleteReport(
      this.toActor(user, org, req),
      reportId,
    );
  }

  @Post(':reportId/generate')
  generateReport(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.enqueueReportRun(
      this.toActor(user, org, req),
      reportId,
      'MANUAL',
    );
  }

  @Get(':reportId/export')
  async exportReport(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Query() query: ExportReportQueryDto,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const file = await this.reportsService.exportReport(
      this.toActor(user, org, req),
      reportId,
      query,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }
}

@ApiTags('Platform Reports & Scheduled Reporting')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/reports/:organizationId')
export class PlatformReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  private toActor(
    admin: AuthenticatedPlatformAdmin,
    organizationId: string,
    req: RequestWithContext,
  ): ReportsActor {
    return {
      kind: 'PLATFORM_ADMIN',
      adminId: admin.id,
      role: admin.role,
      organizationId,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get()
  listReports(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: ListReportsQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.listReports(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Get('keywords')
  getSearchKeywords(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: KeywordsQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.getSearchKeywords(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Post()
  createReport(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: CreateReportDto,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.createReport(
      this.toActor(admin, organizationId, req),
      dto,
    );
  }

  @Get(':reportId')
  getReportDetail(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.getReportDetail(
      this.toActor(admin, organizationId, req),
      reportId,
    );
  }

  @Patch(':reportId')
  updateReport(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() dto: UpdateReportDto,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.updateReport(
      this.toActor(admin, organizationId, req),
      reportId,
      dto,
    );
  }

  @Post(':reportId/duplicate')
  duplicateReport(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.duplicateReport(
      this.toActor(admin, organizationId, req),
      reportId,
    );
  }

  @Delete(':reportId')
  deleteReport(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.deleteReport(
      this.toActor(admin, organizationId, req),
      reportId,
    );
  }

  @Post(':reportId/generate')
  generateReport(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.reportsService.enqueueReportRun(
      this.toActor(admin, organizationId, req),
      reportId,
      'MANUAL',
    );
  }

  @Get(':reportId/export')
  async exportReport(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Query() query: ExportReportQueryDto,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const file = await this.reportsService.exportReport(
      this.toActor(admin, organizationId, req),
      reportId,
      query,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }
}
