import { PostsService } from './posts.service.js';
import { LocalAssetStorage } from './asset-storage.service.js';

export { PostsService } from './posts.service.js';
export { AssetStorage, LocalAssetStorage } from './asset-storage.service.js';

import {ImageGenerationProvider} from './image-provider.js';
export {ImageGenerationProvider} from './image-provider.js';
import {PlatformMediaController,TenantMediaController} from './media.controller.js';
import {BullModule,Processor,WorkerHost} from '@nestjs/bullmq';
import type {Job} from 'bullmq';
import {OrganizationMemberGuard} from '../common/guards/organization-member.guard.js';
import {AgencyModule} from '../agency/agency.module.js';
import {nextGeneration,localInstant,zone,days} from './studio-clock.js';
import {Module,Controller,Get,Post,Patch,Delete,Param,Body,Req,UseGuards,BadRequestException,NotFoundException,Res} from '@nestjs/common';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import type {Response} from 'express';
import {randomUUID} from 'node:crypto';
import type {RequestWithContext} from '../common/types/auth.types.js';
import {PlatformRoute} from '../common/decorators/platform-route.decorator.js';
import {PlatformAdminAuthGuard} from '../common/guards/platform-admin-auth.guard.js';
import {AiModule} from '../ai/ai.module.js';
import type {Prisma} from '../generated/prisma/client.js';

type Data=Record<string,any>;
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const cleanPost=(d:Data)=>({...d,image:typeof d.image==='string'&&d.image.startsWith('blob:')?'':d.image});
export class StudioControllerBase {
 constructor(protected s:PostsService){}
 @Get('permissions') async effective(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string){await this.s.access(r,o,l,'posts.view');return r.platformAdmin?(await this.s.permissions.resolvePlatformAccessScope(r.platformAdmin.id,r.platformAdmin.role)).effectivePermissions:(await this.s.permissions.resolveTenantPermissions(r.user!.id,o,r.organizationContext!.role)).effectivePermissions;}
 @Get() async list(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string){await this.s.access(r,o,l,'posts.view');return this.s.db.businessPost.findMany({where:{organizationId:o,locationId:l},orderBy:{createdAt:'desc'}});}
 @Post() async create(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string,@Body()d:Data){await this.s.access(r,o,l,'posts.create');const res=await this.s.create(o,l,d);await invalidateAnalyticsCache(this.s.redis);return res;}
 @Patch(':id') async edit(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string,@Param('id')id:string,@Body()d:Data){await this.s.access(r,o,l,'posts.edit');const p=await this.s.item(o,l,id);if(p.state!=='DRAFT')throw new BadRequestException('Only drafts can be edited');this.s.validate(d);await this.s.validateAsset(o,l,d);const res=await this.s.db.businessPost.update({where:{id},data:{summary:d.caption,topicType:d.type,studioData:json({...cleanPost(d),history:[...((p.studioData as Data)?.history||[]),{action:'Edited',at:new Date().toISOString()}]})}});await invalidateAnalyticsCache(this.s.redis);return res;}
 @Delete(':id') async remove(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string,@Param('id')id:string){await this.s.access(r,o,l,'posts.delete');const p=await this.s.item(o,l,id);if(p.state!=='DRAFT')throw new BadRequestException('Only drafts can be deleted');const res=await this.s.db.businessPost.delete({where:{id}});await invalidateAnalyticsCache(this.s.redis);return res;}
 @Post(':id/action') async action(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string,@Param('id')id:string,@Body()d:Data){
 const key:Data={duplicate:'create',submit:'edit',approve:'approve',reject:'approve',schedule:'schedule',publish:'publish',cancel:'edit'};
 if(!key[d.action])throw new BadRequestException('Unknown action');await this.s.access(r,o,l,'posts.'+key[d.action]);const p=await this.s.item(o,l,id);if(d.action==='publish')throw new BadRequestException('Google publishing is not available yet. The post remains saved.');const data=(p.studioData||{}) as Data;
 if(d.action==='duplicate')return this.s.create(o,l,{...data,type:p.topicType||'UPDATE',caption:p.summary});
 const allowed:Data={submit:['DRAFT'],approve:['PENDING_APPROVAL'],reject:['PENDING_APPROVAL'],schedule:['APPROVED','SCHEDULED'],publish:['APPROVED','SCHEDULED'],cancel:['DRAFT','PENDING_APPROVAL','APPROVED','SCHEDULED','FAILED']};
 if(!allowed[d.action].includes(p.state))throw new BadRequestException('Invalid status transition');
 const brand=await this.s.db.businessBrandProfile.findUnique({where:{organizationId:o}});const timezone=zone(d.timezone||data.timezone||(brand?.data as Data)?.timezone);const scheduled=d.action==='schedule'?localInstant(d.scheduledAt,timezone):null;
 if(d.action==='schedule'&&(!d.scheduledAt||scheduled!.getTime()<=Date.now()||!Number.isFinite(Date.parse(d.scheduledAt))))throw new BadRequestException('Choose a future schedule');
 const state=({submit:'PENDING_APPROVAL',approve:'APPROVED',reject:'DRAFT',schedule:'SCHEDULED',publish:'PUBLISHED',cancel:'CANCELLED'} as Data)[d.action];
 const updated=await this.s.db.businessPost.update({where:{id},data:{state,...(d.action==='schedule'?{scheduledAt:scheduled!}:{}),...(d.action==='publish'?{demoPublished:true}:{}),studioData:json({...data,timezone,history:[...(data.history||[]),{action:d.action==='publish'?'Demo published — not sent to Google':d.action,at:new Date().toISOString()}]})}});
 if(scheduled)await this.s.enqueuePost(id,scheduled);await invalidateAnalyticsCache(this.s.redis);return updated;
 }
 @Get('settings/brand') async brand(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string){await this.s.access(r,o,l,'posts.view');return this.s.db.businessBrandProfile.findUnique({where:{organizationId:o}});}
 @Post('settings/brand') async saveBrand(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string,@Body()d:Data){await this.s.access(r,o,l,'posts.manage_auto');return this.s.db.businessBrandProfile.upsert({where:{organizationId:o},create:{organizationId:o,data:json(d)},update:{data:json(d)}});}
 @Get('settings/auto') async auto(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string){await this.s.access(r,o,l,'posts.view');return this.s.db.postAutoSettings.findUnique({where:{locationId:l}});}
 @Post('settings/auto') async saveAuto(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string,@Body()d:Data){await this.s.access(r,o,l,'posts.manage_auto');if(d.enabled){await this.s.access(r,o,l,'posts.generate_ai');await this.s.access(r,o,l,'posts.create');}if(!['MANUAL','APPROVAL','AUTO_PILOT'].includes(d.mode)||Number(d.postsPerWeek)<1||Number(d.postsPerWeek)>7)throw new BadRequestException('Invalid mode or weekly frequency');if(!Array.isArray(d.days)||d.days.some((v:string)=>!days.includes(v))||!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time)||!Array.isArray(d.categories)||!d.categories.length||!Number.isInteger(Number(d.postsPerWeek))||d.days.length<Number(d.postsPerWeek))throw new BadRequestException('Choose enough preferred days, categories and valid posting time');const old=await this.s.db.postAutoSettings.findUnique({where:{locationId:l}});const previous=(old?.data||{}) as Data;const next=nextGeneration({...d,timezone:zone(d.timezone)});const data=json({...d,timezone:zone(d.timezone),livePublishing:false,history:previous.history||[],lastGenerationAt:previous.lastGenerationAt||null,nextGenerationAt:next?.toISOString()||null});const row=await this.s.db.postAutoSettings.upsert({where:{locationId:l},create:{organizationId:o,locationId:l,data},update:{data}});await this.s.enqueueAuto(row);return row;}

 @Post('ai/text') async ai(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string,@Body()d:Data){await this.s.access(r,o,l,'posts.generate_ai');const brand=await this.s.db.businessBrandProfile.findUnique({where:{organizationId:o}});const business=await this.s.db.organization.findUniqueOrThrow({where:{id:o},select:{name:true}});return this.s.gemini.generatePostContent({...d,business,brand:brand?.data});}
 @Post('ai/now') async now(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string){await this.s.access(r,o,l,'posts.manage_auto');await this.s.access(r,o,l,'posts.create');await this.s.access(r,o,l,'posts.generate_ai');const settings=await this.s.db.postAutoSettings.findUnique({where:{locationId:l}});if(!settings)throw new BadRequestException('Save Auto-Post settings first');await this.s.generateAuto(settings.id);return this.s.db.postAutoSettings.findUnique({where:{id:settings.id}});}
 @Get('ai/images') async imageStatus(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string){await this.s.access(r,o,l,'posts.view');return this.s.images.status();}
 @Post('ai/images') async image(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string){await this.s.access(r,o,l,'posts.generate_images');return this.s.images.generate();}
 @Get('assets/list') async assets(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string){await this.s.access(r,o,l,'media.view');return {assets:await this.s.db.mediaAsset.findMany({where:{organizationId:o,locationId:l}}),synced:await this.s.db.businessMedia.findMany({where:{organizationId:o,locationId:l}})};}
 @Post('assets/upload') async upload(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string,@Body()d:Data){await this.s.access(r,o,l,'media.upload');const b=Buffer.from(String(d.base64||''),'base64');const mime=b[0]===255&&b[1]===216?'image/jpeg':b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'?'image/webp':null;if(!mime||b.length>5*1024*1024)throw new BadRequestException('Upload PNG, JPEG or WebP up to 5 MB');const key=randomUUID();await this.s.storage.put(key,b);const asset=await this.s.db.mediaAsset.create({data:{organizationId:o,locationId:l,filename:String(d.filename||'image').slice(0,200),mimeType:mime,size:b.length,storageKey:key}});await invalidateAnalyticsCache(this.s.redis);return asset;}
 @Get('assets/:id/file') async file(@Req()r:RequestWithContext,@Param('org')o:string,@Param('loc')l:string,@Param('id')id:string,@Res()res:Response){await this.s.access(r,o,l,'media.view');const a=await this.s.db.mediaAsset.findFirst({where:{id,organizationId:o,locationId:l}});if(!a)throw new NotFoundException();res.type(a.mimeType).send(await this.s.storage.get(a.storageKey));}
}
@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/studio/:org/:loc')
export class PostsController extends StudioControllerBase {constructor(s:PostsService){super(s);}}
@UseGuards(OrganizationMemberGuard)
@Controller('studio/:org/:loc')
export class TenantPostsController extends StudioControllerBase {constructor(s:PostsService){super(s);}}
@Processor('studio-clock')
export class StudioClockProcessor extends WorkerHost {constructor(private s:PostsService){super();}async process(job:Job){if(job.name==='publish')return this.s.executePost(job.data.id,job.data.at);if(job.name==='generate')return this.s.generateAuto(job.data.id,job.data.at);}}
@Module({imports:[AiModule,AgencyModule,BullModule.registerQueue({name:'studio-clock'})],controllers:[PostsController,TenantPostsController,PlatformMediaController,TenantMediaController],providers:[PostsService,LocalAssetStorage,ImageGenerationProvider,StudioClockProcessor]})
export class PostsModule{}
