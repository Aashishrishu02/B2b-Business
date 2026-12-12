import {Injectable,OnModuleInit} from '@nestjs/common';
import {InjectQueue,Processor,WorkerHost} from '@nestjs/bullmq';
import {Queue} from 'bullmq';
import {NotificationCenterService, type NoticeEvent} from './notification-center.service.js';
import type {Prisma} from '../generated/prisma/client.js';

type D=Record<string,any>;
// This projection only reads persisted application outcomes. It never invokes Google or AI.
@Processor('notifications',{concurrency:1})
@Injectable()
export class NotificationProjector extends WorkerHost implements OnModuleInit {
 constructor(readonly center:NotificationCenterService,@InjectQueue('notifications')readonly queue:Queue){super();}
 async onModuleInit(){for(const source of ['audit','review','sync','connection','failure'])await this.center.db.notificationProjectionCursor.upsert({where:{source},update:{},create:{source}});await this.queue.upsertJobScheduler('notification-projection',{every:15000},{name:'project',data:{},opts:{removeOnComplete:10,removeOnFail:20}});}
 async process(){await this.project();}
 async project(){const db=this.center.db;
  for(const source of ['audit','review','sync','connection','failure']){
   const cursor=await db.notificationProjectionCursor.findUniqueOrThrow({where:{source}});const field=['sync','connection','failure'].includes(source)?'updatedAt':'createdAt';const end=new Date(Date.now()-2000);
   const where={OR:[{[field]:{gt:cursor.since}},{[field]:cursor.since,id:{gt:cursor.lastId||'00000000-0000-0000-0000-000000000000'}}],[field]:{lte:end}};
   const orderBy=[{[field]:'asc'},{id:'asc'}];let rows:D[]=[];
   if(source==='audit')rows=await db.auditLog.findMany({where,orderBy:orderBy as Prisma.AuditLogOrderByWithRelationInput[],take:100});
   if(source==='review')rows=await db.reviewAudit.findMany({where,orderBy:orderBy as Prisma.ReviewAuditOrderByWithRelationInput[],take:100,include:{review:true}});
   if(source==='sync')rows=await db.syncJob.findMany({where,orderBy:orderBy as Prisma.SyncJobOrderByWithRelationInput[],take:100});
   if(source==='connection')rows=await db.googleConnection.findMany({where,orderBy:orderBy as Prisma.GoogleConnectionOrderByWithRelationInput[],take:100});
   if(source==='failure')rows=await db.review.findMany({where,orderBy:orderBy as Prisma.ReviewOrderByWithRelationInput[],take:100});
   for(const row of rows){await this.projectRow(source,row);await db.notificationProjectionCursor.update({where:{source},data:{since:row[field],lastId:row.id}});}
  }
  await this.alerts();
 }
 async projectRow(source:string,row:D){
  const base={id:source+':'+row.id,organizationId:row.organizationId,locationId:row.locationId,entityId:row.id,entityType:source};
  if(source==='audit'){
   const a=row.action as string;let category='',title='',severity:NoticeEvent['severity']='INFO';
   if(a.startsWith('NOTIFY_')){const d=row.metadata||{};if(!['POSTS','MEDIA','REPORTS','AI','AUTOMATION'].includes(d.category))return;category=d.category;title=d.title;severity=d.severity||'INFO';base.locationId=d.locationId;}
   else if(/GOOGLE_CONNECTION_(ESTABLISHED|RECONNECTED)/.test(a)){category='GOOGLE';title='Google account authorized; synchronization is separate';}
   else if(a==='GOOGLE_CONNECTION_DISCONNECTED'){category='GOOGLE';title='Google account disconnected';severity='WARNING';}
   else if(/EMERGENCY_STOP/.test(a)){category='AUTOMATION';title=/DISABLED|DEACTIVATED/.test(a)?'Emergency stop disabled':'Emergency stop activated';severity='CRITICAL';}
   else if(/REVIEW_(REPLY_|DRAFT_|BULK_|ASSIGN|UNASSIGN)|REPLY_AUTO/.test(a)){return;} // ReviewAudit is the canonical review event source.
   else if(/PASSWORD|SUSPEND|REACTIVAT|ACCESS_REVOKED/.test(a)){category='SECURITY';title=/PASSWORD/.test(a)?'Account password updated by administrator':a.includes('REVOKED')?'Account access removed':'Account security status updated';severity='WARNING';}
   else if(/MANAGED_USER|PLATFORM_MANAGER_UPDATED|PLATFORM_MANAGER_CREATED|ORGANIZATION_MEMBER|PERMISSION|BUSINESS_ACCESS/.test(a)){category='TEAM';title=a.includes('CREATED')||a.includes('ADDED')?'Team account or business access added':'Team access or permissions updated';}
   if(!category)return;
   const e:NoticeEvent={...base,category,title,severity};
   if(category==='MEDIA'&&/upload completed/.test(title)){e.id='media-upload:'+base.organizationId+':'+base.locationId+':'+Math.floor(+row.createdAt/60000);e.title='Media uploads completed';}
   if(a.startsWith('NOTIFY_')&&row.metadata?.eventKey)e.id=row.metadata.eventKey;
   if(a.startsWith('NOTIFY_')&&row.metadata){e.userId=row.metadata.recipientUserId;e.platformAdminId=row.metadata.recipientAdminId;}
   if(['User','PlatformAdmin'].includes(row.resourceType)&&['TEAM','SECURITY'].includes(category)){e.organizationId=null;if(row.resourceType==='User')e.userId=row.resourceId;else e.platformAdminId=row.resourceId;}
   if(!e.organizationId&&!e.userId&&!e.platformAdminId){const admins=await this.center.db.platformAdmin.findMany({where:{role:'SUPER_ADMIN',status:'ACTIVE'}});for(const a of admins)await this.center.emit({...e,platformAdminId:a.id});return;}
   await this.center.emit(e);return;
  }
  if(source==='review'){
   const r=row.review,d=row.details||{};if(!r.organizationId)return;const b={...base,organizationId:r.organizationId,locationId:r.locationId,entityId:r.id,entityType:'Review'};
   const titles:Record<string,string>={REVIEW_INGESTED:d.trigger==='REVIEW_UPDATED'?'Google review updated':'New Google review received',AI_DRAFT_CREATED:'AI reply generated',APPROVED:'Review reply approved',REJECTED:'Review reply rejected',AUTO_APPROVED:'Auto-Pilot approved a reply',PUBLISH_QUEUED:'Reply queued for publishing',PUBLISH_FAILED:'Reply publishing failed or blocked',ESCALATED:'High-risk review requires attention'};
   if(row.action==='POLICY_UPDATED'&&d.assignmentAction==='ASSIGNED'){const latest=await this.center.db.review.findUnique({where:{id:r.id}});if(latest?.assignedReviewerUserId||latest?.assignedReviewerAdminId)await this.center.emit({...b,category:'REVIEWS',title:'Review assigned to you',userId:d.assigneeKind==='USER'?d.assigneeId:null,platformAdminId:d.assigneeKind==='PLATFORM_ADMIN'?d.assigneeId:null});return;}
   // PUBLISHED alone cannot prove a real Google publication; never claim success from this audit.
   if(!titles[row.action])return;
   await this.center.emit({...b,category:row.action==='AI_DRAFT_CREATED'?'AI':row.action==='AUTO_APPROVED'?'AUTOMATION':'REVIEWS',title:titles[row.action],severity:['ESCALATED','PUBLISH_FAILED'].includes(row.action)?'WARNING':'INFO'});
   if(row.action==='REVIEW_INGESTED'&&r.starRating<=2)await this.center.emit({...b,id:b.id+':negative',category:'REVIEWS',title:'Negative review received',severity:'WARNING'});
   if(row.action==='AI_DRAFT_CREATED'&&row.toStatus==='PENDING_APPROVAL')await this.center.emit({...b,id:b.id+':approval',category:'REVIEWS',title:'Review reply requires approval'});return;
  }
  if(source==='sync'&&['COMPLETED','FAILED','PARTIAL'].includes(row.status)){const code=row.metadata?.category||'';if(/QUOTA|RATE_LIMIT/.test(code))await this.center.emit({...base,id:base.id+':quota',category:'GOOGLE',title:'Google API quota exhausted',severity:'WARNING'});if(/API_DISABLED|ACCESS|PERMISSION|SERVICE_DISABLED/.test(code))await this.center.emit({...base,id:base.id+':unavailable',category:'GOOGLE',title:'Google API access unavailable',severity:'WARNING'});await this.center.emit({...base,id:base.id+':'+row.status,category:row.jobType==='MEDIA_SYNC'?'MEDIA':'GOOGLE',title:row.status==='COMPLETED'?'Google data synchronization completed':row.status==='PARTIAL'?'Google synchronization partially completed':'Google synchronization failed',severity:row.status==='COMPLETED'?'SUCCESS':'WARNING'});return;}
  if(source==='connection'&&row.status==='REAUTH_REQUIRED'){await this.center.emit({...base,id:base.id+':'+row.updatedAt.toISOString(),category:'GOOGLE',title:'Google account reauthorization required',severity:'WARNING'});return;}
  if(source==='failure'&&row.status==='FAILED'&&!row.lastPublishError){await this.center.emit({...base,id:base.id+':'+row.reviewRevision,category:'AI',title:'Review AI generation failed or requires attention',severity:'WARNING'});}
 }
 async alerts(){
  const db=this.center.db,day=new Date().toISOString().slice(0,10);const cursor=await db.notificationProjectionCursor.findUnique({where:{source:'alerts'}});if(cursor&&Date.now()-+cursor.since<3600000)return;
  const config=(await db.notificationPreference.findUnique({where:{ownerKey:'policy'}}))?.settings as D||{};
  const locations=await db.location.findMany({where:{organization:{status:'ACTIVE'}},select:{id:true,organizationId:true}});
  for(const loc of locations){const reviews=await db.review.findMany({where:{locationId:loc.id},select:{starRating:true,publishedReply:true,createdAt:true,googleCreatedAt:true}});const unanswered=reviews.filter(r=>!r.publishedReply&&Date.now()-+(r.googleCreatedAt||r.createdAt)>86400000);const base={organizationId:loc.organizationId,locationId:loc.id,category:'ANALYTICS',severity:'WARNING' as const};
   if(unanswered.length)await this.center.emit({...base,id:'unanswered:'+loc.id+':'+day,title:unanswered.length>=(config.unansweredThreshold||10)?'Unanswered review threshold reached':'Unanswered reviews need attention'});
   const cutoff=Date.now()-7*86400000,previous=cutoff-7*86400000;const recent=reviews.filter(r=>+(r.googleCreatedAt||r.createdAt)>=cutoff),prior=reviews.filter(r=>+(r.googleCreatedAt||r.createdAt)>=previous&&+(r.googleCreatedAt||r.createdAt)<cutoff);const mean=(rr:typeof reviews)=>rr.reduce((s,r)=>s+r.starRating,0)/rr.length;
   if(recent.length&&prior.length&&mean(prior)-mean(recent)>=(config.ratingDrop||0.5))await this.center.emit({...base,id:'rating:'+loc.id+':'+day,title:'Average review rating declined significantly'});
  }await db.notificationProjectionCursor.upsert({where:{source:'alerts'},create:{source:'alerts',since:new Date()},update:{since:new Date()}});
 }
}
