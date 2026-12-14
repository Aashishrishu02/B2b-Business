import { Injectable, BadRequestException, NotFoundException, Optional } from '@nestjs/common';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { RedisService } from '../queue/redis.service.js';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { GeminiService } from '../ai/gemini.service.js';
import { ImageGenerationProvider } from './image-provider.js';
import { LocalAssetStorage } from './asset-storage.service.js';
import { nextGeneration } from './studio-clock.js';
import type { PermissionKey } from '../common/constants/permissions.constants.js';
import type { RequestWithContext } from '../common/types/auth.types.js';
import type { Prisma } from '../generated/prisma/client.js';

type Data=Record<string,any>;
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const cleanPost=(d:Data)=>({...d,image:typeof d.image==='string'&&d.image.startsWith('blob:')?'':d.image});
@Injectable()
export class PostsService {
 constructor(@InjectQueue('studio-clock') readonly clock:Queue,readonly policy:TenantAccessPolicyService,readonly db:PrismaService,readonly permissions:PermissionsService,readonly gemini:GeminiService,readonly storage:LocalAssetStorage,readonly images:ImageGenerationProvider,@Optional() readonly redis?:RedisService){}
 async access(req:RequestWithContext,org:string,loc:string,permission:string){
  const a=req.platformAdmin;
  if(a)await this.permissions.assertPlatformAccess(a.id,a.role,[permission as PermissionKey],org);
  else {const u=req.user,c=req.organizationContext;if(!u||!c||c.organizationId!==org)throw new BadRequestException('Workspace session required');await this.permissions.assertTenantPermissions(u.id,org,c.role,[permission as PermissionKey]);const scope=await this.policy.resolveLocationAccessScope(c,u.id);if(!scope.unrestricted&&!scope.allowedLocationIds?.includes(loc))throw new BadRequestException('Location is not assigned to this user');}
  if(!await this.db.location.findFirst({where:{id:loc,organizationId:org}}))throw new NotFoundException('Location not found');
 }
 async enqueuePost(id:string,at:Date){await this.clock.add('publish',{id,at:at.toISOString()},{jobId:'post-'+id+'-'+at.getTime(),delay:Math.max(0,at.getTime()-Date.now()),removeOnComplete:100});}
 async enqueueAuto(row:Data){const d=row.data; if(d.nextGenerationAt)await this.clock.add('generate',{id:row.id,at:d.nextGenerationAt},{jobId:'auto-'+row.id+'-'+Date.parse(d.nextGenerationAt),delay:Math.max(0,Date.parse(d.nextGenerationAt)-Date.now()),removeOnComplete:100});}
 async onModuleInit(){for(const p of await this.db.businessPost.findMany({where:{state:'SCHEDULED',scheduledAt:{not:null},organization:{status:'ACTIVE'}}}))await this.enqueuePost(p.id,p.scheduledAt!);const activeOrganizations = await this.db.organization.findMany({
  where: { status: 'ACTIVE' },
  select: { id: true }
});
for (const a of await this.db.postAutoSettings.findMany({
  where: {
    organizationId: {
      in: activeOrganizations.map(o => o.id)
    }
  }
})) await this.enqueueAuto(a);}
 async executePost(id:string,at:string){const post=await this.db.businessPost.findUnique({where:{id}});if(!post||!await this.db.organization.findFirst({where:{id:post.organizationId,status:'ACTIVE'}})||post.state!=='SCHEDULED'||post.scheduledAt?.toISOString()!==at)return;await this.notificationEvent(post.organizationId,post.locationId,'Scheduled publication blocked: Google publishing is disabled','WARNING');}
 async notificationEvent(org:string,loc:string,title:string,severity='INFO'){await this.db.auditLog.create({data:{actorType:'SYSTEM',organizationId:org,action:'NOTIFY_POSTS',resourceType:'BusinessPost',metadata:{category:'POSTS',locationId:loc,title,severity}}});}
 async generateAuto(id:string,expected?:string){const row=await this.db.postAutoSettings.findUnique({where:{id}});if(!row)return;if(!await this.db.organization.findFirst({where:{id:row.organizationId,status:'ACTIVE'}}))return;const d=row.data as Data;if(expected&&(!d.enabled||d.mode==='MANUAL'||d.nextGenerationAt!==expected))return;
 const claim=await this.db.postAutoSettings.updateMany({where:{id,updatedAt:row.updatedAt},data:{data:json({...d,nextGenerationAt:null,lastGenerationAt:new Date().toISOString()})}});if(!claim.count)return;
 let history=d.history||[];try{const brand=await this.db.businessBrandProfile.findUnique({where:{organizationId:row.organizationId}});const business=await this.db.organization.findUniqueOrThrow({where:{id:row.organizationId},select:{name:true}});const result=await this.gemini.generatePostContent({business,brand:brand?.data,...d,objective:d.categories?.[history.length%(d.categories?.length||1)],action:'Generate complete post'});const p=await this.create(row.organizationId,row.locationId,{type:'UPDATE',caption:result.caption,language:d.language,tone:d.tone,ai:result});if(d.mode!=='MANUAL')await this.db.businessPost.update({where:{id:p.id},data:{state:'PENDING_APPROVAL'}});history=[...history,{at:new Date().toISOString(),postId:p.id,status:d.mode==='MANUAL'?'DRAFT':'PENDING_APPROVAL'}];}
 catch(e){history=[...history,{at:new Date().toISOString(),status:'FAILED',message:e instanceof Error?e.message:'Generation failed'}];}
 await this.notificationEvent(row.organizationId,row.locationId,history.at(-1)?.status==='FAILED'?'Recurring AI post generation failed':'Recurring AI post generated; approval required',history.at(-1)?.status==='FAILED'?'WARNING':'INFO');
 const latest=await this.db.postAutoSettings.findUniqueOrThrow({where:{id}});const current=latest.data as Data;const next=nextGeneration(current);const updated=await this.db.postAutoSettings.update({where:{id},data:{data:json({...current,history:history.slice(-50),nextGenerationAt:next?.toISOString()||null})}});await this.enqueueAuto(updated);await invalidateAnalyticsCache(this.redis);
 }
 validate(d:Data){
  if(!['UPDATE','OFFER','EVENT'].includes(d.type))throw new BadRequestException('Choose Update, Offer or Event');
  if(typeof d.caption!=='string'||!d.caption.trim()||d.caption.length>1500)throw new BadRequestException('Content must contain 1–1500 characters');
  if(!['NONE','BOOK','ORDER','SHOP','LEARN_MORE','SIGN_UP','CALL'].includes(d.cta||'NONE'))throw new BadRequestException('Unsupported CTA');
  if(d.cta&& !['NONE','CALL'].includes(d.cta)){try{if(!['http:','https:'].includes(new URL(d.ctaUrl).protocol))throw Error();}catch{throw new BadRequestException('CTA requires a valid website URL');}}
  if(d.type!=='UPDATE'&&(!d.title||!d.startsAt||!d.endsAt||!Number.isFinite(Date.parse(d.startsAt))||Date.parse(d.endsAt)<=Date.parse(d.startsAt)))throw new BadRequestException('Event and offer require title and valid start/end dates');
 }
 async validateAsset(org:string,loc:string,d:Data){if(d.assetId&&!await this.db.mediaAsset.findFirst({where:{id:d.assetId,organizationId:org,locationId:loc}}))throw new BadRequestException('Select an image from this location');}
 async create(org:string,loc:string,d:Data){this.validate(d);await this.validateAsset(org,loc,d);return this.db.businessPost.create({data:{organizationId:org,locationId:loc,googlePostName:'local-draft/'+randomUUID(),topicType:d.type,state:'DRAFT',summary:d.caption,languageCode:d.language||'English',studioData:json({...cleanPost(d),history:[{action:'Created draft',at:new Date().toISOString()}]})}});}
 async item(org:string,loc:string,id:string){const p=await this.db.businessPost.findFirst({where:{id,organizationId:org,locationId:loc}});if(!p)throw new NotFoundException();return p;}
}
