import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import type { RequestWithContext } from '../common/types/auth.types.js';
import {
  QueryNotificationsDto,
  UpdateNotificationPoliciesDto,
  UpdateNotificationPreferencesDto,
  UpdateNotificationStateDto,
} from './dto/notifications.dto.js';
import { NotificationCenterService } from './notification-center.service.js';

class CenterController {
  constructor(protected readonly s: NotificationCenterService) {}

  @Get()
  list(@Req() r: RequestWithContext, @Query() q: QueryNotificationsDto) {
    return this.s.list(r, q as Record<string, string>);
  }

  @Get('unread-count')
  async count(@Req() r: RequestWithContext) {
    const d = await this.s.list(r, { limit: '1' });
    return { unreadCount: d.unreadCount };
  }

  @Get('options')
  options(@Req() r: RequestWithContext) {
    return this.s.options(r);
  }

  @Get('preferences')
  preferences(@Req() r: RequestWithContext) {
    return this.s.preferences(r);
  }

  @Patch('preferences')
  save(
    @Req() r: RequestWithContext,
    @Body() d: UpdateNotificationPreferencesDto,
  ) {
    return this.s.savePreferences(r, d);
  }

  @Get('team/:owner')
  team(@Req() r: RequestWithContext, @Param('owner') owner: string) {
    return this.s.teamPreferences(r, owner);
  }

  @Patch('team/:owner')
  saveTeam(
    @Req() r: RequestWithContext,
    @Param('owner') owner: string,
    @Body() d: UpdateNotificationPreferencesDto,
  ) {
    return this.s.teamPreferences(r, owner, d);
  }

  @Get('policies')
  policies(@Req() r: RequestWithContext) {
    return this.s.policySettings(r);
  }

  @Patch('policies')
  savePolicies(
    @Req() r: RequestWithContext,
    @Body() d: UpdateNotificationPoliciesDto,
  ) {
    return this.s.policySettings(r, d);
  }

  @Post('read-all')
  readAll(@Req() r: RequestWithContext) {
    return this.s.readAll(r);
  }

  @Patch(':id')
  change(
    @Req() r: RequestWithContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: UpdateNotificationStateDto,
  ) {
    return this.s.change(r, id, d.action);
  }

  @Get(':id/action')
  action(
    @Req() r: RequestWithContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.s.action(r, id);
  }
}

@UseGuards(OrganizationMemberGuard)
@Controller('notifications')
export class TenantNotificationController extends CenterController {
  constructor(s: NotificationCenterService) {
    super(s);
  }
}

@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/notifications')
export class PlatformNotificationController extends CenterController {
  constructor(s: NotificationCenterService) {
    super(s);
  }
}
