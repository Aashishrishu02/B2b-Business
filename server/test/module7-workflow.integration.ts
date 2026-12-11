import {it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ConfigService} from '@nestjs/config';
import {Queue,Worker,QueueEvents} from 'bullmq';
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

it('ingests, processes, independently approves and publishes with real PostgreSQL and BullMQ',async()=>{
 assertIsolatedQaEnvironment(process.env);
 expect(process.env.LIVE_GBP_PUBLISH_ENABLED).toBe('false');
 const prisma=new PrismaService(new ConfigService(process.env));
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
 const publishing=new ReplyPublishingService(prisma,audit,permissions,access,settings,emergency,api as any,oauth as any,new ConfigService({LIVE_GBP_PUBLISH_ENABLED:'true'}),undefined,queues[1]);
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
 await approval.approveReview({kind:'PLATFORM_ADMIN',adminId:admins[0],role:'PLATFORM_MANAGER'},review.id,versions);
 review=await prisma.review.findUniqueOrThrow({where:{id:review.id}});expect(review.approvedByAdminId).toBe(admins[0]);expect(review.approvedReviewRevision).toBe(versions.expectedReviewRevision);expect(review.approvedDraftVersion).toBe(versions.expectedDraftVersion);
 await publishing.requestPublish({kind:'PLATFORM_ADMIN',adminId:admins[1],role:'PLATFORM_MANAGER'},review.id,{...versions,expectedAutomationVersion:review.automationVersion,confirmed:true});
 await publishing.dispatchPendingPublishOutboxEvents();const pubJobs=await queues[1].getJobs(['paused','waiting']);expect(pubJobs).toHaveLength(1);
 await queues[1].resume();await pubJobs[0].waitUntilFinished(events[1],15000);expect(await pubJobs[0].getState()).toBe('completed');
 review=await prisma.review.findUniqueOrThrow({where:{id:review.id}});expect(review.status).toBe('PUBLISHED');expect(review.publishedReply).toBe(text);expect(api.replyToReview).toHaveBeenCalledTimes(1);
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
 await prisma.platformAdmin.deleteMany({where:{id:{in:admins}}});await prisma.$disconnect();
 }
},45000);
