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
  AddRankingKeywordsDto,
  CreateRankingProjectDto,
  ListRankingProjectsQueryDto,
  RankingProjectDetailQueryDto,
  UpdateRankingProjectDto,
} from './dto/ranking.dto.js';
import { RankingService, type RankingActor } from './ranking.service.js';

@ApiTags('Local Search Ranking')
@ApiBearerAuth()
@ApiHeader({ name: 'x-organization-id', required: true })
@UseGuards(OrganizationMemberGuard)
@Controller('ranking')
export class RankingController {
  constructor(private readonly rankingService: RankingService) {}

  private toActor(
    user: AuthenticatedUser,
    orgContext: OrganizationContext,
    req: RequestWithContext,
  ): RankingActor {
    return {
      kind: 'USER',
      userId: user.id,
      orgContext,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get('projects')
  listProjects(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Query() query: ListRankingProjectsQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.listProjects(this.toActor(user, org, req), query);
  }

  @Post('projects')
  createProject(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Body() dto: CreateRankingProjectDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.createProject(this.toActor(user, org, req), dto);
  }

  @Get('projects/:projectId')
  getProjectDetail(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: RankingProjectDetailQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.getProjectDetail(
      this.toActor(user, org, req),
      projectId,
      query,
    );
  }

  @Patch('projects/:projectId')
  updateProject(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpdateRankingProjectDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.updateProject(
      this.toActor(user, org, req),
      projectId,
      dto,
    );
  }

  @Delete('projects/:projectId')
  deleteProject(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.deleteProject(
      this.toActor(user, org, req),
      projectId,
    );
  }

  @Post('projects/:projectId/keywords')
  addKeywords(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AddRankingKeywordsDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.addKeywords(
      this.toActor(user, org, req),
      projectId,
      dto,
    );
  }

  @Delete('projects/:projectId/keywords/:keywordId')
  removeKeyword(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('keywordId', ParseUUIDPipe) keywordId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.removeKeyword(
      this.toActor(user, org, req),
      projectId,
      keywordId,
    );
  }

  @Post('projects/:projectId/check')
  triggerCheck(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.triggerProjectCheck(
      this.toActor(user, org, req),
      projectId,
    );
  }

  @Get('projects/:projectId/export')
  async exportCsv(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentOrganization() org: OrganizationContext,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const file = await this.rankingService.exportProjectCsv(
      this.toActor(user, org, req),
      projectId,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }
}

@ApiTags('Platform Local Search Ranking')
@ApiBearerAuth()
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/ranking/:organizationId')
export class PlatformRankingController {
  constructor(private readonly rankingService: RankingService) {}

  private toActor(
    admin: AuthenticatedPlatformAdmin,
    organizationId: string,
    req: RequestWithContext,
  ): RankingActor {
    return {
      kind: 'PLATFORM_ADMIN',
      adminId: admin.id,
      role: admin.role,
      organizationId,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get('projects')
  listProjects(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: ListRankingProjectsQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.listProjects(
      this.toActor(admin, organizationId, req),
      query,
    );
  }

  @Post('projects')
  createProject(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: CreateRankingProjectDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.createProject(
      this.toActor(admin, organizationId, req),
      dto,
    );
  }

  @Get('projects/:projectId')
  getProjectDetail(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: RankingProjectDetailQueryDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.getProjectDetail(
      this.toActor(admin, organizationId, req),
      projectId,
      query,
    );
  }

  @Patch('projects/:projectId')
  updateProject(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpdateRankingProjectDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.updateProject(
      this.toActor(admin, organizationId, req),
      projectId,
      dto,
    );
  }

  @Delete('projects/:projectId')
  deleteProject(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.deleteProject(
      this.toActor(admin, organizationId, req),
      projectId,
    );
  }

  @Post('projects/:projectId/keywords')
  addKeywords(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AddRankingKeywordsDto,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.addKeywords(
      this.toActor(admin, organizationId, req),
      projectId,
      dto,
    );
  }

  @Delete('projects/:projectId/keywords/:keywordId')
  removeKeyword(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('keywordId', ParseUUIDPipe) keywordId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.removeKeyword(
      this.toActor(admin, organizationId, req),
      projectId,
      keywordId,
    );
  }

  @Post('projects/:projectId/check')
  triggerCheck(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.rankingService.triggerProjectCheck(
      this.toActor(admin, organizationId, req),
      projectId,
    );
  }

  @Get('projects/:projectId/export')
  async exportCsv(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Req() req: RequestWithContext,
    @Res() res: Response,
  ) {
    const file = await this.rankingService.exportProjectCsv(
      this.toActor(admin, organizationId, req),
      projectId,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }
}
