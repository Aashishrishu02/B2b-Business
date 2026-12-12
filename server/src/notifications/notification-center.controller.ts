import {Body,Controller,Get,Post,Patch,Param,Query,Req,UseGuards} from '@nestjs/common';
import {NotificationCenterService} from './notification-center.service.js';
import type {RequestWithContext} from '../common/types/auth.types.js';
import {PlatformRoute} from '../common/decorators/platform-route.decorator.js';
import {PlatformAdminAuthGuard} from '../common/guards/platform-admin-auth.guard.js';
import {OrganizationMemberGuard} from '../common/guards/organization-member.guard.js';
class CenterController {
 constructor(protected readonly s:NotificationCenterService){}
 @Get()list(@Req()r:RequestWithContext,@Query()q:Record<string,string>){return this.s.list(r,q);}
 @Get('unread-count')async count(@Req()r:RequestWithContext){const d=await this.s.list(r,{limit:'1'});return {unreadCount:d.unreadCount};}
 @Get('options')options(@Req()r:RequestWithContext){return this.s.options(r);}
 @Get('preferences')preferences(@Req()r:RequestWithContext){return this.s.preferences(r);}
 @Patch('preferences')save(@Req()r:RequestWithContext,@Body()d:unknown){return this.s.savePreferences(r,d);}
 @Get('team/:owner')team(@Req()r:RequestWithContext,@Param('owner')owner:string){return this.s.teamPreferences(r,owner);}
 @Patch('team/:owner')saveTeam(@Req()r:RequestWithContext,@Param('owner')owner:string,@Body()d:unknown){return this.s.teamPreferences(r,owner,d);}
 @Get('policies')policies(@Req()r:RequestWithContext){return this.s.policySettings(r);}
 @Patch('policies')savePolicies(@Req()r:RequestWithContext,@Body()d:unknown){return this.s.policySettings(r,d);}
 @Post('read-all')readAll(@Req()r:RequestWithContext){return this.s.readAll(r);}
 @Patch(':id')change(@Req()r:RequestWithContext,@Param('id')id:string,@Body()d:{action:string}){return this.s.change(r,id,d.action);}
 @Get(':id/action')action(@Req()r:RequestWithContext,@Param('id')id:string){return this.s.action(r,id);}
}
@UseGuards(OrganizationMemberGuard)
@Controller('notifications')
export class TenantNotificationController extends CenterController {constructor(s:NotificationCenterService){super(s);}}
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/notifications')
export class PlatformNotificationController extends CenterController {constructor(s:NotificationCenterService){super(s);}}
