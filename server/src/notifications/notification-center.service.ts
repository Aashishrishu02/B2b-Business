import { createHash } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { RedisService } from '../queue/redis.service.js';
import type { RequestWithContext } from '../common/types/auth.types.js';
import { PERMISSION_KEYS as P, type PermissionKey } from '../common/constants/permissions.constants.js';
import type { Prisma } from '../generated/prisma/client.js';
export const CATEGORIES = ['REVIEWS','AI','AUTOMATION','POSTS','MEDIA','GOOGLE','TEAM','SECURITY','REPORTS','ANALYTICS','SYSTEM'];
export interface NoticeEvent { id:string; category:string; title:string; severity?:'INFO'|'SUCCESS'|'WARNING'|'CRITICAL'; organizationId?:string|null; locationId?:string|null; entityId?:string; entityType?:string; userId?:string|null; platformAdminId?:string|null; }
type Settings = { inApp:boolean; email:boolean; importantOnly:boolean; categories:string[]; mutedBusinessIds:string[]; mutedLocationIds:string[] };
const defaults:Settings={inApp:true,email:false,importantOnly:false,categories:CATEGORIES,mutedBusinessIds:[],mutedLocationIds:[]};
@Injectable()
export class NotificationCenterService {
 private readonly logger=new Logger(NotificationCenterService.name);
 private readonly inFlightLists=new Map<string,Promise<{items:unknown[];total:number;page:number;limit:number;unreadCount:number}>>();
 constructor(readonly db:PrismaService,readonly permissions:PermissionsService,readonly policy:TenantAccessPolicyService,@Optional() readonly redis?:RedisService){}
 private isTransientDbError(err:unknown):boolean{
  const msg=err instanceof Error?err.message:'';
  const code=(err as {code?:string}|null)?.code;
  return code==='P1001'||code==='P1008'||code==='P1017'||code==='P2024'||/ECONNRESET|ETIMEDOUT|EPIPE|Connection terminated unexpectedly|timeout exceeded when trying to connect/i.test(msg);
 }
 private async withDbRetry<T>(fn:()=>Promise<T>):Promise<T>{
  try{return await fn();}catch(err){if(!this.isTransientDbError(err))throw err;this.logger.warn(`Transient database error on notification query; retrying once: ${err instanceof Error?err.message:'unknown'}`);await new Promise(resolve=>setTimeout(resolve,120));return fn();}
 }
 private async getOwnerEpoch(ownerKey:string):Promise<string>{
  const client=this.redis?.getClient();if(!client||client.status!=='ready')return '0';
  return (await client.get(`notif:epoch:${ownerKey}`).catch(()=>null))??'0';
 }
 private async bumpOwnerEpoch(ownerKey?:string):Promise<void>{
  const client=this.redis?.getClient();if(!client||client.status!=='ready'||!ownerKey)return;
  await client.incr(`notif:epoch:${ownerKey}`).catch(()=>undefined);
 }
 owner(r:RequestWithContext){return r.platformAdmin?'platform:'+r.platformAdmin.id:'user:'+r.user!.id;}
 async access(r:RequestWithContext,key:PermissionKey=P.NOTIFICATIONS_VIEW){
  if(r.platformAdmin)return (await this.permissions.assertPlatformAccess(r.platformAdmin.id,r.platformAdmin.role,[key])).effectivePermissions;
  const c=r.organizationContext;if(!r.user||!c)throw new ForbiddenException();
  return this.permissions.assertTenantPermissions(r.user.id,c.organizationId,c.role,[key]);
 }
 async scope(r:RequestWithContext):Promise<Prisma.NotificationWhereInput>{
  const keys=await this.access(r);const clauses:Prisma.NotificationWhereInput[]=[];
  if(r.platformAdmin){clauses.push({organizationId:null,locationId:null,category:{in:['SECURITY','TEAM','REPORTS']}});const a=r.platformAdmin;const s=await this.permissions.resolvePlatformAccessScope(a.id,a.role);
   if(keys.includes(P.NOTIFICATIONS_SYSTEM))clauses.push({organizationId:null,locationId:null});
   if(keys.includes(P.NOTIFICATIONS_BUSINESS)){
    if(s.unrestrictedBusinesses)clauses.push({organizationId:{not:null},organization:{status:'ACTIVE'}});
    else if(s.assignedBusinessIds?.length)clauses.push({organizationId:{in:s.assignedBusinessIds},organization:{status:'ACTIVE'}});
   }
   return {platformAdminId:a.id,OR:clauses};
  }
  const c=r.organizationContext!;
  // Personal security notices contain no business or location data.
  clauses.push({organizationId:null,locationId:null,category:{in:['SECURITY','TEAM','REPORTS']}});
  if(keys.includes(P.NOTIFICATIONS_BUSINESS)){const s=await this.policy.resolveLocationAccessScope(c,r.user!.id);
   clauses.push({organizationId:c.organizationId,...(s.unrestricted?{}:{locationId:{in:s.allowedLocationIds||[]}})});
  }
  return {userId:r.user!.id,OR:clauses};
 }
 async list(r:RequestWithContext,q:Record<string,string>){
  for(const key of ['organizationId','locationId'])if(q[key]&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q[key]))throw new BadRequestException('Invalid resource filter');
  const scope=await this.withDbRetry(()=>this.scope(r));const page=Math.max(1,Math.min(100000,Math.floor(Number(q.page))||1));const limit=Math.max(1,Math.min(50,Math.floor(Number(q.limit))||20));
  const ownerKey=this.owner(r);
  const client=this.redis?.getClient();
  const canCache=process.env.READ_CACHE_ENABLED!=='false'&&client&&client.status==='ready';
  let cacheKey:string|null=null;
  if(canCache){
   const epoch=await this.getOwnerEpoch(ownerKey);
   const queryDigest=createHash('sha256').update(JSON.stringify({q,page,limit,scope})).digest('hex');
   cacheKey=`notif:list:${ownerKey}:${epoch}:${queryDigest}`;
   const cached=await client.get(cacheKey).catch(()=>null);
   if(cached){try{return JSON.parse(cached);}catch{/* fallback to DB */}}
  }
  const dedupeKey=cacheKey??`${ownerKey}:${page}:${limit}:${JSON.stringify(q)}`;
  const existingFlight=this.inFlightLists.get(dedupeKey);
  if(existingFlight)return existingFlight;
  const work=(async()=>{
   const filters:Prisma.NotificationWhereInput={archivedAt:null,...(q.organizationId?{organizationId:q.organizationId}:{}),...(q.locationId?{locationId:q.locationId}:{}),...(q.category?{category:q.category}:{}),...(q.filter==='unread'?{readAt:null}:{}),...(q.filter==='important'?{severity:{in:['WARNING','CRITICAL']}}:{})};
   if(q.from||q.to){const from=q.from?new Date(q.from):undefined,to=q.to?new Date(q.to+'T23:59:59.999Z'):undefined;if(from&&!Number.isFinite(+from)||to&&!Number.isFinite(+to))throw new BadRequestException('Invalid date');filters.createdAt={gte:from,lte:to};}
   const where={AND:[scope,filters]};
   const items=await this.withDbRetry(()=>this.db.notification.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*limit,take:limit}));
   const hasExtraFilters=Boolean(q.organizationId||q.locationId||q.category||q.filter||q.from||q.to);
   const total=page===1&&items.length<limit?items.length:await this.withDbRetry(()=>this.db.notification.count({where}));
   const unreadCount=!hasExtraFilters&&page===1&&items.length===0?0:await this.withDbRetry(()=>this.db.notification.count({where:{AND:[scope,{readAt:null,archivedAt:null}]}}));
   const payload={items,total,page,limit,unreadCount};
   if(canCache&&cacheKey){await client.set(cacheKey,JSON.stringify(payload),'EX',10).catch(()=>undefined);}
   return payload;
  })();
  this.inFlightLists.set(dedupeKey,work);
  try{return await work;}finally{this.inFlightLists.delete(dedupeKey);}
 }
 async action(r:RequestWithContext,id:string){if(!/^[0-9a-f-]{36}$/i.test(id))throw new NotFoundException();
  const row=await this.db.notification.findFirst({where:{AND:[await this.scope(r),{id,archivedAt:null}]}});if(!row)throw new NotFoundException();
  const [path,key]=notificationActionRoute(row.category,Boolean(r.platformAdmin));
  if(r.platformAdmin)await this.permissions.assertPlatformAccess(r.platformAdmin.id,r.platformAdmin.role,[key as PermissionKey],row.organizationId||undefined);else await this.access(r,key as PermissionKey);
  const query=new URLSearchParams();if(row.organizationId)query.set('businessId',row.organizationId);if(row.locationId)query.set('locationId',row.locationId);return {url:'/'+path+(query.size?'?'+query:'') ,organizationId:row.organizationId,locationId:row.locationId};
 }
 async change(r:RequestWithContext,id:string,action:string){if(!/^[0-9a-f-]{36}$/i.test(id))throw new NotFoundException();const scope=await this.scope(r);const data=action==='archive'?{archivedAt:new Date()}:action==='read'?{readAt:new Date()}:action==='unread'?{readAt:null}:null;if(!data)throw new BadRequestException('Invalid action');const result=await this.db.notification.updateMany({where:{AND:[scope,{id,archivedAt:null}]},data});if(!result.count)throw new NotFoundException();await this.bumpOwnerEpoch(this.owner(r));return {updated:true};}
 async readAll(r:RequestWithContext){const res=await this.db.notification.updateMany({where:{AND:[await this.scope(r),{readAt:null,archivedAt:null}]},data:{readAt:new Date()}});await this.bumpOwnerEpoch(this.owner(r));return res;}
 async preferences(r:RequestWithContext){await this.access(r,P.NOTIFICATIONS_PREFERENCES);return {settings:await this.settings(this.owner(r)),email:{available:false,deliveryEnabled:false,reason:'External email delivery is disabled'}};}
 async settings(ownerKey:string):Promise<Settings>{const row=await this.db.notificationPreference.findUnique({where:{ownerKey}});return {...defaults,...(row?.settings as object||{})};}
 validateSettings(value:unknown):Settings{const d=value as Settings;if(!d||typeof d.inApp!=='boolean'||typeof d.email!=='boolean'||typeof d.importantOnly!=='boolean'||!Array.isArray(d.categories)||d.categories.some(c=>!CATEGORIES.includes(c))||!Array.isArray(d.mutedBusinessIds)||!Array.isArray(d.mutedLocationIds)||[...d.mutedBusinessIds,...d.mutedLocationIds].some(v=>typeof v!=='string'||! /^[0-9a-f-]{36}$/i.test(v)))throw new BadRequestException('Invalid preferences');return {inApp:d.inApp,email:d.email,importantOnly:d.importantOnly,categories:d.categories,mutedBusinessIds:d.mutedBusinessIds,mutedLocationIds:d.mutedLocationIds};}
 async savePreferences(r:RequestWithContext,value:unknown){await this.access(r,P.NOTIFICATIONS_PREFERENCES);const settings=this.validateSettings(value);return this.storeSettings(this.owner(r),settings);}
 storeSettings(ownerKey:string,settings:Settings){return this.db.notificationPreference.upsert({where:{ownerKey},create:{ownerKey,settings:settings as unknown as Prisma.InputJsonValue},update:{settings:settings as unknown as Prisma.InputJsonValue}});}
 async options(r:RequestWithContext){const keys=await this.access(r);let organizations:Array<{id:string;name:string}>=[],locations:Array<{id:string;name:string;organizationId:string}>=[];
  if(keys.includes(P.NOTIFICATIONS_BUSINESS)){if(r.platformAdmin){const s=await this.permissions.resolvePlatformAccessScope(r.platformAdmin.id,r.platformAdmin.role);organizations=await this.db.organization.findMany({where:{status:'ACTIVE',...(s.unrestrictedBusinesses?{}:{id:{in:s.assignedBusinessIds||[]}})},select:{id:true,name:true}});locations=await this.db.location.findMany({where:{organizationId:{in:organizations.map(o=>o.id)}},select:{id:true,name:true,organizationId:true}});}else{const c=r.organizationContext!,s=await this.policy.resolveLocationAccessScope(c,r.user!.id);organizations=await this.db.organization.findMany({where:{id:c.organizationId},select:{id:true,name:true}});locations=await this.db.location.findMany({where:{organizationId:c.organizationId,...(s.unrestricted?{}:{id:{in:s.allowedLocationIds||[]}})},select:{id:true,name:true,organizationId:true}});}}
  return {organizations,locations,categories:CATEGORIES,permissions:keys};
 }
 async teamPreferences(r:RequestWithContext,ownerKey:string,value?:unknown){await this.access(r,P.NOTIFICATIONS_TEAM);const [kind,id]=ownerKey.split(':');if(!['platform','user'].includes(kind)||!id||!/^[0-9a-f-]{36}$/i.test(id))throw new BadRequestException();if(kind==='platform'&&r.platformAdmin?.role!=='SUPER_ADMIN')throw new ForbiddenException();if(kind==='user'){const memberships=await this.db.organizationMembership.findMany({where:{userId:id,status:'ACTIVE'}});if(r.platformAdmin){for(const m of memberships)await this.permissions.assertPlatformAccess(r.platformAdmin.id,r.platformAdmin.role,[P.NOTIFICATIONS_TEAM],m.organizationId);if(!memberships.length)throw new ForbiddenException();}else if(!memberships.length||memberships.some(m=>m.organizationId!==r.organizationContext!.organizationId))throw new ForbiddenException();}return value===undefined?this.settings(ownerKey):this.storeSettings(ownerKey,this.validateSettings(value));}
 async policySettings(r:RequestWithContext,value?:unknown){await this.access(r,P.NOTIFICATIONS_POLICIES);if(r.platformAdmin?.role!=='SUPER_ADMIN')throw new ForbiddenException('Only Super Admin manages global policies');if(value===undefined)return (await this.db.notificationPreference.findUnique({where:{ownerKey:'policy'}}))?.settings||{unansweredThreshold:10,ratingDrop:0.5};const d=value as {unansweredThreshold:number;ratingDrop:number};if(!Number.isInteger(d.unansweredThreshold)||d.unansweredThreshold<1||d.unansweredThreshold>10000||!Number.isFinite(d.ratingDrop)||d.ratingDrop<0.1||d.ratingDrop>5)throw new BadRequestException();return this.db.notificationPreference.upsert({where:{ownerKey:'policy'},create:{ownerKey:'policy',settings:{unansweredThreshold:d.unansweredThreshold,ratingDrop:d.ratingDrop}},update:{settings:{unansweredThreshold:d.unansweredThreshold,ratingDrop:d.ratingDrop}}});}
 // Event titles are developer-defined; never copy credentials, comments, or provider errors.
 async emit(event:NoticeEvent){
  const recipients:Array<{userId?:string;platformAdminId?:string}>=[];
  if(event.userId)recipients.push({userId:event.userId});if(event.platformAdminId)recipients.push({platformAdminId:event.platformAdminId});
  if(event.organizationId&&!event.userId&&!event.platformAdminId){const [members,admins]=await Promise.all([this.db.organizationMembership.findMany({where:{organizationId:event.organizationId,status:'ACTIVE',user:{status:'ACTIVE'}},select:{userId:true}}),this.db.platformAdmin.findMany({where:{status:'ACTIVE',OR:[{role:'SUPER_ADMIN'},{businessAssignments:{some:{organizationId:event.organizationId}}}]},select:{id:true}})]);recipients.push(...members.map(m=>({userId:m.userId})),...admins.map(a=>({platformAdminId:a.id})));}
  for(const recipient of recipients){await this.deliver(event,recipient);}
 }
 async deliver(e:NoticeEvent,recipient:{userId?:string;platformAdminId?:string}){
  const org=e.organizationId?await this.db.organization.findFirst({where:{id:e.organizationId,status:'ACTIVE'}}):null;if(e.organizationId&&!org)return;
  let r:RequestWithContext;
  if(recipient.platformAdminId){const a=await this.db.platformAdmin.findFirst({where:{id:recipient.platformAdminId,status:'ACTIVE'}});if(!a)return;r={platformAdmin:a} as unknown as RequestWithContext;}
  else{const u=await this.db.user.findFirst({where:{id:recipient.userId,status:'ACTIVE'}});if(!u)return;const m=org?await this.db.organizationMembership.findFirst({where:{userId:u.id,organizationId:org.id,status:'ACTIVE'}}):await this.db.organizationMembership.findFirst({where:{userId:u.id,status:'ACTIVE',organization:{status:'ACTIVE'}}});if(!m)return;r={user:u,organizationContext:{organizationId:m.organizationId,membershipId:m.id,role:m.role,locationAccessMode:m.locationAccessMode,organizationType:org?.type}} as unknown as RequestWithContext;}
  let scope:Prisma.NotificationWhereInput;try{scope=await this.scope(r);}catch(err){if(err instanceof ForbiddenException)return;throw err;}
  // Reuse the exact read-time predicate for recipient selection, including agency location policy.
  const clauses=scope.OR as Prisma.NotificationWhereInput[];const location=e.locationId||null;
  const allowed=clauses.some(c=>{if(c.organizationId===null)return !e.organizationId&&!location&&(!c.category||c.category===e.category||typeof c.category==='object'&&(c.category as {in:string[]}).in.includes(e.category));if(!e.organizationId)return false;const ids=typeof c.organizationId==='object'?(c.organizationId as {in?:string[];not?:null}).in:undefined;const anyActiveOrg=typeof c.organizationId==='object'&&(c.organizationId as {not?:null}).not===null;const orgMatch=c.organizationId===e.organizationId||anyActiveOrg||ids?.includes(e.organizationId);const locs=(c.locationId as {in?:string[]}|undefined)?.in;return orgMatch&&(!locs||!!location&&locs.includes(location));});if(!allowed)return;
  if(location&&!await this.db.location.findFirst({where:{id:location,organizationId:e.organizationId!}}))return;
  const ownerKey=this.owner(r);
  const settings=await this.settings(ownerKey);const mandatory=e.category==='SECURITY';const severity=e.severity||'INFO';if(!mandatory&&(!settings.inApp||!settings.categories.includes(e.category)||settings.importantOnly&&!['WARNING','CRITICAL'].includes(severity)||!!e.organizationId&&settings.mutedBusinessIds.includes(e.organizationId)||!!location&&settings.mutedLocationIds.includes(location)))return;
  const deduplicationKey=e.id+':'+ownerKey;await this.db.notification.upsert({where:{deduplicationKey},update:{},create:{...recipient,organizationId:e.organizationId,locationId:location,type:e.category,category:e.category,severity,title:e.title,body:e.category==='SECURITY'?'Security activity recorded. Contact your administrator if unexpected.':'Open the related workspace to review this activity.',entityType:e.entityType,entityId:e.entityId,deduplicationKey}});
  await this.bumpOwnerEpoch(ownerKey);
 }
}

/**
 * Frontend route + required permission for a notification's "open" action.
 * Destinations must be routes the recipient's workspace actually renders:
 * `/google-accounts` and `/users` exist only in the Platform Admin workspace, so
 * business (tenant) users are sent to the equivalent tenant modules instead of an
 * access-denied page. Report notifications open the Reports module.
 */
export function notificationActionRoute(category:string,isPlatformAdmin:boolean):[string,string]{
 const shared:Record<string,[string,string]>={REVIEWS:['reviews','reviews.view'],AI:['ai-assistant','ai.view'],AUTOMATION:['automation-overview','automation.view'],POSTS:['posts','posts.view'],MEDIA:['media','media.view'],SECURITY:['settings','settings.view'],REPORTS:['reports','reports.view'],ANALYTICS:['analytics','analytics.view'],SYSTEM:['settings','settings.view']};
 const platform:Record<string,[string,string]>={GOOGLE:['google-accounts','locations.manage_connections'],TEAM:['users','team.view']};
 const tenant:Record<string,[string,string]>={GOOGLE:['locations','locations.manage_connections'],TEAM:['settings','settings.view']};
 return (isPlatformAdmin?platform:tenant)[category]??shared[category]??shared.SYSTEM;
}
