import {it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ConfigService} from '@nestjs/config';
import {Queue,Worker,QueueEvents} from 'bullmq';
import {RedisService} from '../src/queue/redis.service.js';
import {PrismaService} from '../src/prisma/prisma.service.js';
import {PermissionsService} from '../src/permissions/permissions.service.js';
import {TenantAccessPolicyService} from '../src/agency/tenant-access-policy.service.js';
import {AuditService} from '../src/audit/audit.service.js';
import {UsageService} from '../src/usage/usage.service.js';
import {EmergencyStopService} from '../src/automation/emergency-stop.service.js';
import {AutomationSettingsService} from '../src/automation/automation-settings.service.js';
import {ReviewProcessingService} from '../src/automation/review-processing.service.js';
import {ReviewProcessingProcessor} from '../src/automation/review-processing.processor.js';
import {ReplyPublishingService} from '../src/automation/reply-publishing.service.js';
import {ReplyPublishingProcessor} from '../src/automation/reply-publishing.processor.js';
import {ApprovalQueueService} from '../src/automation/approval-queue.service.js';
import {assertIsolatedQaEnvironment} from '../src/common/utils/qa-isolation.guard.js';
import {GbpSyncService} from '../src/google/gbp-sync.service.js';

it.each(['PUBLISH','REVOKE','SUSPEND','CONCURRENT_APPROVAL','CONCURRENT_PUBLISH','CANCEL','STALE_IN_FLIGHT','MISSING_DRAFT_VERSION','BULK_MISSING','BULK_WARNING'] as const)('human workflow with actual processors: %s',async(scenario)=>{
 assertIsolatedQaEnvironment(process.env);
 expect(process.env.LIVE_GBP_PUBLISH_ENABLED).toBe('false');
 const prisma=new PrismaService(new ConfigService(process.env));
 const redis=new RedisService(new ConfigService({redis:{url:process.env.REDIS_URL}}));await redis.onModuleInit();
 const tag=randomUUID(); const connection={host:'127.0.0.1',port:16379,db:15};
 const queues=[new Queue('m7-process-'+tag,{connection}),new Queue('m7-publish-'+tag,{connection})];
 const events=queues.map(q=>new QueueEvents(q.name,{connection})); const workers:Worker[]=[]; const admins:string[]=[];
 let orgId:string|undefined; let gateCreated=false;
 const text='Thank you for your kind review! We look forward to welcoming you again.';
 const api={listReviews:vi.fn(async()=>({reviews:[{reviewId:tag,name:'accounts/qa/locations/qa/reviews/'+tag,starRating:'FIVE',comment:'Wonderful service!',reviewer:{displayName:'Synthetic reviewer'},createTime:new Date().toISOString(),updateTime:new Date().toISOString()}],averageRating:5,totalReviewCount:1})),getReview:vi.fn(async()=>({})),replyToReview:vi.fn(async()=>({comment:text,updateTime:new Date().toISOString()}))};
 const oauth={getAuthorizedClient:vi.fn(async()=>({}))};
 const gemini={generateReplyDraft:vi.fn(async()=>({sentiment:'POSITIVE',topics:['service'],language:'English',customerIntent:'Praise',urgency:'LOW',escalationIndicators:[],riskLevel:'LOW',safetyWarnings:[],model:'mock-gemini',analyzedAt:new Date().toISOString(),replyDraft:text}))};
 try{
 await prisma.$connect(); await Promise.all(events.map(e=>e.waitUntilReady()));
 const org=await prisma.organization.create({data:{name:'Workflow QA',slug:'workflow-'+tag,automationReplyMode:'APPROVAL_QUEUE'}});orgId=org.id;
 const conn=await prisma.googleConnection.create({data:{organizationId:org.id,googleSubjectId:tag,scopes:[]}});
 const account=await prisma.googleAccount.create({data:{organizationId:org.id,googleConnectionId:conn.id,accountResourceName:'accounts/qa',scopes:[]}});
 const loc=await prisma.location.create({data:{organizationId:org.id,googleAccountId:account.id,googleLocationId:'qa',googleResourceName:'accounts/qa/locations/qa',name:'Synthetic QA',additionalPhones:[]}});
 for(const role of ['approver','publisher']){
 const a=await prisma.platformAdmin.create({data:{email:role+'-'+tag+'@example.test',name:role,passwordHash:'not-a-login-credential',role:'PLATFORM_MANAGER'}});admins.push(a.id);
 await prisma.platformManagerBusinessAssignment.create({data:{platformAdminId:a.id,organizationId:org.id}});
 for(const key of ['reviews.approve','reviews.publish'])await prisma.platformPermissionGrant.create({data:{platformAdminId:a.id,permissionKey:key,granted:key===(role==='approver'?'reviews.approve':'reviews.publish')}});
 }
 const permissions=new PermissionsService(prisma);const access=new TenantAccessPolicyService(prisma,permissions);const audit=new AuditService(prisma,{} as any);const usage=new UsageService(prisma);const emergency=new EmergencyStopService(prisma,audit);const settings=new AutomationSettingsService(prisma,audit,permissions,access,emergency);
 // Instance-local gate permits only mocked transport; process live gate remains false.
 expect(await prisma.platformConfig.findUnique({where:{key:'automation.live_publishing_enabled'}})).toBeNull();
 await prisma.platformConfig.create({data:{key:'automation.live_publishing_enabled',value:JSON.stringify({enabled:true})}});gateCreated=true;
 const publishing=new ReplyPublishingService(prisma,audit,permissions,access,settings,emergency,api as any,oauth as any,new ConfigService({LIVE_GBP_PUBLISH_ENABLED:'true'}),redis,queues[1]);
 const processing=new ReviewProcessingService(prisma,gemini as any,usage,settings,emergency,undefined,queues[0],publishing);
 const approval=new ApprovalQueueService(prisma,audit,permissions,access,settings,gemini as any,usage);
 const sync=new GbpSyncService(prisma,{} as any,oauth as any,api as any,audit,usage,undefined,access,processing,emergency,publishing);
 // Pause queues so persisted ingestion/outbox can be inspected before processors execute.
 await queues[0].pause();await queues[1].pause();
 await sync.syncLocationReviews(org.id,loc.id);
 let review=await prisma.review.findFirstOrThrow({where:{organizationId:org.id,googleReviewId:tag}});
 expect(review.starRating).toBe(5);expect(review.status).toBe('NEW');
 expect(await prisma.outboxEvent.count({where:{reviewId:review.id,eventType:'REVIEW_PROCESSING_REQUESTED'}})).toBe(1);
 const rp=new ReviewProcessingProcessor(processing); const pp=new ReplyPublishingProcessor(publishing);
 workers.push(new Worker(queues[0].name,job=>rp.process(job),{connection}),new Worker(queues[1].name,(job,token)=>pp.process(job,token),{connection}));
 await processing.dispatchPendingOutboxEvents(org.id,loc.id);
 const processJobs=await queues[0].getJobs(['paused','waiting']);expect(processJobs).toHaveLength(1);
 await queues[0].resume();await processJobs[0].waitUntilFinished(events[0],15000);
 expect(await processJobs[0].getState()).toBe('completed');
 review=await prisma.review.findUniqueOrThrow({where:{id:review.id}});expect(review.status).toBe('PENDING_APPROVAL');expect(review.aiDraft).toBe(text);expect(gemini.generateReplyDraft).toHaveBeenCalledTimes(1);
 const versions={expectedAutomationVersion:review.automationVersion,expectedReviewRevision:review.reviewRevision,expectedDraftVersion:review.draftVersion};
 const approver={kind:'PLATFORM_ADMIN' as const,adminId:admins[0],role:'PLATFORM_MANAGER' as const};
 const publisher={kind:'PLATFORM_ADMIN' as const,adminId:admins[1],role:'PLATFORM_MANAGER' as const};
 await expect(approval.approveReview(publisher,review.id,versions)).rejects.toThrow();
 if(scenario==='MISSING_DRAFT_VERSION'){
  await expect(approval.approveReview(approver,review.id,{expectedAutomationVersion:review.automationVersion,expectedReviewRevision:review.reviewRevision} as any)).rejects.toThrow('Draft version');expect(api.replyToReview).not.toHaveBeenCalled();return;
 }
 if(scenario==='BULK_MISSING'||scenario==='BULK_WARNING'){
  if(scenario==='BULK_MISSING')await prisma.reviewAudit.deleteMany({where:{reviewId:review.id,action:'AI_DRAFT_CREATED'}});
  else {const auditRow=await prisma.reviewAudit.findFirstOrThrow({where:{reviewId:review.id,action:'AI_DRAFT_CREATED'}});await prisma.reviewAudit.update({where:{id:auditRow.id},data:{details:{...(auditRow.details as any),safetyWarnings:['Uncertain compensation request']}}});}
  const result=await approval.bulkApprove(approver,{confirmed:true,items:[{reviewId:review.id,...versions}]});expect(result.approvedCount).toBe(0);expect(result.failedCount).toBe(1);expect((await prisma.review.findUniqueOrThrow({where:{id:review.id}})).status).toBe('PENDING_APPROVAL');expect(api.replyToReview).not.toHaveBeenCalled();return;
 }

 if(scenario==='CONCURRENT_APPROVAL'){
  const result=await Promise.allSettled([approval.approveReview(approver,review.id,versions),approval.approveReview(approver,review.id,versions)]);
  expect(result.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(result.filter(r=>r.status==='rejected')).toHaveLength(1);
 }else await approval.approveReview(approver,review.id,versions);
 review=await prisma.review.findUniqueOrThrow({where:{id:review.id}});expect(review.approvedByAdminId).toBe(admins[0]);expect(review.approvedReviewRevision).toBe(versions.expectedReviewRevision);expect(review.approvedDraftVersion).toBe(versions.expectedDraftVersion);
 const publishDto={...versions,expectedAutomationVersion:review.automationVersion,confirmed:true};
 await expect(publishing.requestPublish(approver,review.id,publishDto)).rejects.toThrow('Missing reviews.publish');
 if(scenario==='CONCURRENT_PUBLISH'){
  const result=await Promise.allSettled([publishing.requestPublish(publisher,review.id,publishDto),publishing.requestPublish(publisher,review.id,publishDto)]);
  expect(result.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(result.filter(r=>r.status==='rejected')).toHaveLength(1);
 }else await publishing.requestPublish(publisher,review.id,publishDto);
 if(scenario==='REVOKE')await prisma.platformPermissionGrant.updateMany({where:{platformAdminId:admins[1],permissionKey:'reviews.publish'},data:{granted:false}});
 if(scenario==='SUSPEND')await prisma.platformAdmin.update({where:{id:admins[1]},data:{status:'SUSPENDED'}});
 if(scenario==='CANCEL')await publishing.cancelAttempt(publisher,(await prisma.replyPublishAttempt.findFirstOrThrow({where:{reviewId:review.id}})).id);

 await publishing.dispatchPendingPublishOutboxEvents();const pubJobs=await queues[1].getJobs(['paused','waiting']);expect(pubJobs).toHaveLength(1);
 if(scenario==='STALE_IN_FLIGHT')api.replyToReview.mockImplementation(async()=>{
  await prisma.review.update({where:{id:review.id},data:{status:'REJECTED',draftVersion:{increment:1},finalReply:'A newer local draft'}});
  return {comment:text,updateTime:new Date().toISOString()};
 });
 await queues[1].resume();
 if(scenario==='STALE_IN_FLIGHT'){
  await expect(pubJobs[0].waitUntilFinished(events[1],15000)).rejects.toThrow('LOCAL_STATE_CHANGED_AFTER_REMOTE_WRITE');
  const preserved=await prisma.review.findUniqueOrThrow({where:{id:review.id}});expect(preserved.status).toBe('REJECTED');expect(preserved.finalReply).toBe('A newer local draft');expect(preserved.publishedReply).toBeNull();
  expect((await prisma.replyPublishAttempt.findFirstOrThrow({where:{reviewId:review.id}})).status).toBe('RECONCILIATION_REQUIRED');expect(await prisma.reviewReply.count({where:{reviewId:review.id}})).toBe(0);expect(api.replyToReview).toHaveBeenCalledTimes(1);return;
 }
 await pubJobs[0].waitUntilFinished(events[1],15000);expect(await pubJobs[0].getState()).toBe('completed');
 review=await prisma.review.findUniqueOrThrow({where:{id:review.id}});
 if(['REVOKE','SUSPEND','CANCEL'].includes(scenario)){
  const attempt=await prisma.replyPublishAttempt.findFirstOrThrow({where:{reviewId:review.id}});
  expect(attempt.status).toBe(scenario==='CANCEL'?'CANCELLED':'BLOCKED');
  expect(api.replyToReview).not.toHaveBeenCalled();expect(await prisma.reviewReply.count({where:{reviewId:review.id}})).toBe(0);
  expect(review.approvedByAdminId).toBe(admins[0]);expect(attempt.requestedByAdminId).toBe(admins[1]);return;
 }
 expect(review.status).toBe('PUBLISHED');expect(review.publishedReply).toBe(text);expect(api.replyToReview).toHaveBeenCalledTimes(1);
 const reply=await prisma.reviewReply.findFirstOrThrow({where:{reviewId:review.id}});expect(reply.authorPlatformAdminId).toBe(admins[1]);expect(reply.comment).toBe(text);
 const attempt=await prisma.replyPublishAttempt.findFirstOrThrow({where:{reviewId:review.id}});expect(attempt.status).toBe('PUBLISHED');expect(attempt.requestedByAdminId).toBe(admins[1]);expect(attempt.replyTextSnapshot).toBe(text);
 const outbox=await prisma.outboxEvent.findMany({where:{reviewId:review.id,eventType:{in:['REVIEW_PROCESSING_REQUESTED','REPLY_PUBLISHING_REQUESTED']}}});expect(outbox).toHaveLength(2);expect(outbox.every(e=>e.status==='COMPLETED')).toBe(true);
 const history=await prisma.reviewAudit.findMany({where:{reviewId:review.id}});expect(history.some(a=>a.action==='APPROVED'&&a.actorPlatformAdminId===admins[0])).toBe(true);expect(history.some(a=>a.action==='PUBLISHED'&&a.actorPlatformAdminId===admins[1])).toBe(true);
 expect(await prisma.usageRecord.count({where:{organizationId:org.id,metricType:'AI_RESPONSES_GENERATED'}})).toBe(1);
 console.log(JSON.stringify({reviewId:review.id,status:review.status,attemptId:attempt.id,audits:history.length,geminiCalls:gemini.generateReplyDraft.mock.calls.length,googleWrites:api.replyToReview.mock.calls.length,queues:'both completed'}));
 }finally{
 await Promise.all(workers.map(w=>w.close()));await Promise.all(events.map(e=>e.close()));for(const q of queues){await q.obliterate({force:true});await q.close();}
 if(gateCreated) await prisma.platformConfig.deleteMany({where:{key:'automation.live_publishing_enabled'}});
 if(orgId){await prisma.outboxEvent.deleteMany({where:{review:{organizationId:orgId}}});await prisma.organization.delete({where:{id:orgId}});}
 await prisma.platformAdmin.deleteMany({where:{id:{in:admins}}});await prisma.$disconnect();await redis.onModuleDestroy();
 }
},45000);
