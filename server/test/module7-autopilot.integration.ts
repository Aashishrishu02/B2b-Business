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
import {assertIsolatedQaEnvironment} from '../src/common/utils/qa-isolation.guard.js';
import {RedisService} from '../src/queue/redis.service.js';
import {GbpSyncService} from '../src/google/gbp-sync.service.js';

it.each([
 ['DISABLED',5,'LOW',false,'NEW'],
 ['MANUAL',5,'LOW',false,'NEW'],
 ['APPROVAL_QUEUE',5,'LOW',false,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'LOW',true,'PUBLISHED'],
 ['AUTO_PILOT',4,'LOW',true,'PUBLISHED'],
 ['AUTO_PILOT',3,'LOW',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',2,'LOW',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',1,'LOW',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'WARN',true,'ESCALATED'],
 ['AUTO_PILOT',5,'MISSING',true,'ESCALATED'],
 ['AUTO_PILOT',5,'DUPLICATE',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'UPDATE',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'DUPLICATE_DISPATCH',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'DUPLICATE_JOB',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'DUPLICATE_PUBLISH',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'WORKER_RESTART',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'EXPIRED_LOCK',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'REMOTE_MATCH',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'REMOTE_OTHER',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'QUOTA_ZERO',true,'FAILED'],
 ['AUTO_PILOT',5,'API_DISABLED',true,'FAILED'],
 ['AUTO_PILOT',5,'AUTH_REVOKED',true,'FAILED'],
 ['AUTO_PILOT',5,'RATE_RECOVERY',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'TIMEOUT_RECONCILE',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'RATE_EXHAUSTED',true,'FAILED'],
 ['AUTO_PILOT',5,'HIGH',true,'ESCALATED'],
 ['AUTO_PILOT',5,'UNKNOWN',true,'ESCALATED'],
 ['AUTO_PILOT',5,'LOW',false,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'STOP',true,'APPROVED'],
 ['AUTO_PILOT',5,'GATE',true,'APPROVED'],
 ['AUTO_PILOT',5,'PARENT_CHANGE',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'REVOKE',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'STALE_REVIEW',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'STALE_DRAFT',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'OVERRIDE_PARENT',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'OVERRIDE_LOCAL',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'TO_OVERRIDE',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'TO_INHERIT',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'OVERRIDE_STOP',true,'APPROVED'],
 ['AUTO_PILOT',5,'ORG_TONE',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'ORG_LANG',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'ORG_RATING',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'ORG_INSTRUCTIONS',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'LOC_TONE',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'LOC_LANG',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'LOC_RATING',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'LOC_INSTRUCTIONS',true,'PENDING_APPROVAL'],
] as const)('runtime mode=%s rating=%i risk=%s consent=%s',async(mode,rating,risk,consent,expected)=>{
 assertIsolatedQaEnvironment(process.env);
 expect(process.env.LIVE_GBP_PUBLISH_ENABLED).toBe('false');
 const prisma=new PrismaService(new ConfigService(process.env));
 const redis=new RedisService(new ConfigService({redis:{url:process.env.REDIS_URL}}));
 await redis.onModuleInit();
 const tag=randomUUID(); const connection={host:'127.0.0.1',port:16379,db:15};
 const queues=[new Queue('m7-process-'+tag,{connection}),new Queue('m7-publish-'+tag,{connection})];
 const events=queues.map(q=>new QueueEvents(q.name,{connection})); const workers:Worker[]=[]; const admins:string[]=[];
 let orgId:string|undefined; let gateCreated=false;
 const text='Thank you for your kind review! We look forward to welcoming you again.';
 const googleReview={reviewId:tag,name:'accounts/qa/locations/qa/reviews/'+tag,starRating:({1:'ONE',2:'TWO',3:'THREE',4:'FOUR',5:'FIVE'} as const)[rating],comment:'Wonderful service!',reviewer:{displayName:'Synthetic reviewer'},createTime:'2026-12-01T10:00:00.000Z',updateTime:'2026-12-01T10:00:00.000Z'};
 const api={listReviews:vi.fn(async()=>({reviews:[{...googleReview}],averageRating:5,totalReviewCount:1})),getReview:vi.fn(async()=>({})),replyToReview:vi.fn(async()=>({comment:text,updateTime:new Date().toISOString()}))};
 const googleError=(status:number,message:string)=>({response:{status,headers:{'retry-after':'1'},data:{error:{message}}}});
 const recovery=['REMOTE_MATCH','REMOTE_OTHER','QUOTA_ZERO','API_DISABLED','AUTH_REVOKED','RATE_RECOVERY','TIMEOUT_RECONCILE','RATE_EXHAUSTED'].includes(risk);
 let remoteReads=0;
 if(recovery)api.getReview.mockImplementation(async()=>{
  remoteReads++;
  if(risk==='QUOTA_ZERO')throw googleError(403,'quota limit is 0');
  if(risk==='API_DISABLED')throw googleError(403,'API is disabled');
  if(risk==='AUTH_REVOKED')throw googleError(401,'unauthorized');
  if(risk==='REMOTE_MATCH'||(risk==='TIMEOUT_RECONCILE'&&remoteReads>1))return {reviewReply:{comment:text,updateTime:'2026-12-02T10:00:00.000Z'}};
  if(risk==='REMOTE_OTHER')return {reviewReply:{comment:'Existing owner reply',updateTime:'2026-12-02T10:00:00.000Z'}};
  return {};
 });
 let writes=0;
 if(['RATE_RECOVERY','TIMEOUT_RECONCILE','RATE_EXHAUSTED'].includes(risk))api.replyToReview.mockImplementation(async()=>{
  writes++;
  if(risk==='TIMEOUT_RECONCILE')throw {code:'ETIMEDOUT',message:'Synthetic timeout after remote write',response:{headers:{'retry-after':'1'}}};
  if(risk==='RATE_EXHAUSTED'||writes===1)throw googleError(429,'too many requests');
  return {comment:text,updateTime:'2026-12-02T10:00:00.000Z'};
 });
 const oauth={getAuthorizedClient:vi.fn(async()=>({})),markReauthRequired:vi.fn(async(id:string)=>{await prisma.googleConnection.update({where:{id},data:{status:'REAUTH_REQUIRED'}});})};
 const gemini={generateReplyDraft:vi.fn(async()=>({sentiment:'POSITIVE',topics:['service'],language:'English',customerIntent:'Praise',urgency:'LOW',escalationIndicators:[],riskLevel:risk==='MISSING'?undefined:['HIGH','UNKNOWN'].includes(risk)?risk:'LOW',safetyWarnings:risk==='WARN'?['Uncertain request']:[],model:'mock-gemini',analyzedAt:new Date().toISOString(),replyDraft:text}))};
 try{
 await prisma.$connect(); await Promise.all(events.map(e=>e.waitUntilReady()));
 const org=await prisma.organization.create({data:{name:'Workflow QA',slug:'workflow-'+tag,automationReplyMode:mode,automationAutoPilotEnabled:mode==='AUTO_PILOT',automationAutoPublishConsent:consent,automationConsentGrantedAt:consent?new Date():null}});orgId=org.id;
 const conn=await prisma.googleConnection.create({data:{organizationId:org.id,googleSubjectId:tag,scopes:[]}});
 const account=await prisma.googleAccount.create({data:{organizationId:org.id,googleConnectionId:conn.id,accountResourceName:'accounts/qa',scopes:[]}});
 const loc=await prisma.location.create({data:{organizationId:org.id,googleAccountId:account.id,googleLocationId:'qa',googleResourceName:'accounts/qa/locations/qa',name:'Synthetic QA',additionalPhones:[]}});
 for(const role of ['approver','publisher']){
 const a=await prisma.platformAdmin.create({data:{email:role+'-'+tag+'@example.test',name:role,passwordHash:'not-a-login-credential',role:'PLATFORM_MANAGER'}});admins.push(a.id);
 await prisma.platformManagerBusinessAssignment.create({data:{platformAdminId:a.id,organizationId:org.id}});
 for(const key of ['reviews.approve','reviews.publish'])await prisma.platformPermissionGrant.create({data:{platformAdminId:a.id,permissionKey:key,granted:key===(role==='approver'?'reviews.approve':'reviews.publish')}});
 }
 const superAdmin=await prisma.platformAdmin.create({data:{email:'super-'+tag+'@example.test',name:'QA super',passwordHash:'not-a-login-credential',role:'SUPER_ADMIN'}});admins.push(superAdmin.id);
 const policyActor={kind:'PLATFORM_ADMIN' as const,adminId:superAdmin.id,role:'SUPER_ADMIN' as const};
 const independent=risk.startsWith('OVERRIDE_')||risk.startsWith('LOC_')||risk==='TO_INHERIT';
 if(independent)await prisma.location.update({where:{id:loc.id},data:{useOrganizationDefaults:false,replyMode:'AUTO_PILOT',autoPilotEnabled:true,autoPublishConsent:true,autoPublishConsentAt:new Date()}});
 const permissions=new PermissionsService(prisma);const access=new TenantAccessPolicyService(prisma,permissions);const audit=new AuditService(prisma,{} as any);const usage=new UsageService(prisma);const emergency=new EmergencyStopService(prisma,audit);const settings=new AutomationSettingsService(prisma,audit,permissions,access,emergency);
 // Instance-local gate permits only mocked transport; process live gate remains false.
 expect(await prisma.platformConfig.findUnique({where:{key:'automation.live_publishing_enabled'}})).toBeNull();
 await prisma.platformConfig.create({data:{key:'automation.live_publishing_enabled',value:JSON.stringify({enabled:true})}});gateCreated=true;
 const publishing=new ReplyPublishingService(prisma,audit,permissions,access,settings,emergency,api as any,oauth as any,new ConfigService({LIVE_GBP_PUBLISH_ENABLED:'true'}),redis,queues[1]);
 const processing=new ReviewProcessingService(prisma,gemini as any,usage,settings,emergency,redis,queues[0],publishing);
 const sync=new GbpSyncService(prisma,{} as any,oauth as any,api as any,audit,usage,undefined,access,processing,emergency,publishing);
 // Pause queues so persisted ingestion/outbox can be inspected before processors execute.
 await queues[0].pause();await queues[1].pause();
 await sync.syncLocationReviews(org.id,loc.id);
 if(risk==='DUPLICATE')await sync.syncLocationReviews(org.id,loc.id);
 if(risk==='UPDATE'){
  googleReview.comment='Wonderful service! The team also resolved my booking promptly.';
  googleReview.updateTime='2026-12-02T10:00:00.000Z';
  await sync.syncLocationReviews(org.id,loc.id);
 }
 let review=await prisma.review.findFirstOrThrow({where:{organizationId:org.id,googleReviewId:tag}});
 expect(review.starRating).toBe(rating);expect(review.status).toBe('NEW');
 expect(await prisma.review.count({where:{organizationId:org.id,googleReviewId:tag}})).toBe(1);
 expect(review.reviewRevision).toBe(risk==='UPDATE'?2:1);
 if(risk==='UPDATE')expect(review.comment).toBe(googleReview.comment);
 expect(await prisma.outboxEvent.count({where:{reviewId:review.id,eventType:'REVIEW_PROCESSING_REQUESTED'}})).toBe(risk==='UPDATE'?2:1);
 const rp=new ReviewProcessingProcessor(processing); const pp=new ReplyPublishingProcessor(publishing);
 workers.push(new Worker(queues[0].name,job=>rp.process(job),{connection}),new Worker(queues[1].name,(job,token)=>pp.process(job,token),{connection}));
 await processing.dispatchPendingOutboxEvents(org.id,loc.id);
 if(risk==='DUPLICATE_DISPATCH')await Promise.all([processing.dispatchPendingOutboxEvents(org.id,loc.id),processing.dispatchPendingOutboxEvents(org.id,loc.id)]);
 const processJobs=await queues[0].getJobs(['paused','waiting']);expect(processJobs).toHaveLength(risk==='UPDATE'?2:1);
 await queues[0].resume();
 for(const job of processJobs){await job.waitUntilFinished(events[0],15000);expect(await job.getState()).toBe('completed');}
 review=await prisma.review.findUniqueOrThrow({where:{id:review.id}});
 if(risk==='DUPLICATE_JOB'){
  const duplicate=await queues[0].add('duplicate-review-job',processJobs[0].data,{jobId:'duplicate-'+tag});
  await duplicate.waitUntilFinished(events[0],15000);expect(await duplicate.getState()).toBe('completed');
 }
 if(risk==='DUPLICATE_PUBLISH'){
  const duplicate=await publishing.enqueueAutoPilotPublish({reviewId:review.id,organizationId:org.id,locationId:loc.id,reviewRevision:review.reviewRevision,draftVersion:review.draftVersion,automationVersion:review.automationVersion,replyText:text});
  expect(duplicate.enqueued).toBe(false);expect(await prisma.replyPublishAttempt.count({where:{reviewId:review.id}})).toBe(1);
 }
 const blocked=!recovery&&!['LOW','HIGH','UNKNOWN','WARN','MISSING','DUPLICATE','UPDATE','DUPLICATE_DISPATCH','DUPLICATE_JOB','DUPLICATE_PUBLISH','WORKER_RESTART','EXPIRED_LOCK','OVERRIDE_PARENT'].includes(risk);
 if(expected==='PUBLISHED'||blocked||recovery){
  if(risk==='OVERRIDE_PARENT')await prisma.organization.update({where:{id:org.id},data:{automationPolicyVersion:{increment:1},automationDefaultTone:'WARM'}});
  if(risk==='OVERRIDE_LOCAL')await prisma.location.update({where:{id:loc.id},data:{automationPolicyVersion:{increment:1},defaultTone:'WARM'}});
  if(risk==='TO_OVERRIDE')await settings.updateLocationSettings(policyActor,org.id,loc.id,{useOrganizationDefaults:false,replyMode:'AUTO_PILOT',autoPilotEnabled:true});
  if(risk==='TO_INHERIT')await settings.updateLocationSettings(policyActor,org.id,loc.id,{useOrganizationDefaults:true});
  if(risk.startsWith('ORG_')||risk.startsWith('LOC_')){
   const change=risk.endsWith('TONE')?{defaultTone:'WARM' as const}:risk.endsWith('LANG')?{matchReviewerLanguage:false}:risk.endsWith('RATING')?{minAutoPublishRating:5}:{customInstructions:'Thank visitors briefly.'};
   if(risk.startsWith('ORG_')){await settings.updateOrganizationSettings(policyActor,org.id,change);expect((await prisma.organization.findUniqueOrThrow({where:{id:org.id}})).automationAutoPublishConsent).toBe(false);}
   else {await settings.updateLocationSettings(policyActor,org.id,loc.id,change);expect((await prisma.location.findUniqueOrThrow({where:{id:loc.id}})).autoPublishConsent).toBe(false);}
  }
  if(risk==='OVERRIDE_STOP')await prisma.platformConfig.create({data:{key:'automation.global_emergency_stop',value:JSON.stringify({active:true})}});
  if(risk==='STOP') await prisma.platformConfig.create({data:{key:'automation.global_emergency_stop',value:JSON.stringify({active:true})}});
  if(risk==='GATE') await prisma.platformConfig.update({where:{key:'automation.live_publishing_enabled'},data:{value:JSON.stringify({enabled:false})}});
  if(risk==='PARENT_CHANGE') await prisma.organization.update({where:{id:org.id},data:{automationPolicyVersion:{increment:1},automationDefaultTone:'WARM'}});
  if(risk==='REVOKE') await prisma.organization.update({where:{id:org.id},data:{automationAutoPublishConsent:false}});
  if(risk==='STALE_REVIEW') await prisma.review.update({where:{id:review.id},data:{reviewRevision:{increment:1}}});
  if(risk==='STALE_DRAFT') await prisma.review.update({where:{id:review.id},data:{draftVersion:{increment:1}}});
  await publishing.dispatchPendingPublishOutboxEvents();
  const jobs=await queues[1].getJobs(['paused','waiting']);expect(jobs).toHaveLength(1);
  if(risk==='WORKER_RESTART'){
   await workers[1].close();workers[1]=new Worker(queues[1].name,(job,token)=>pp.process(job,token),{connection});
  }
  if(risk==='EXPIRED_LOCK'){
   await redis.getClient().set('review:pub-lock:'+review.id,'expired-owner','PX',1);
   await new Promise(resolve=>setTimeout(resolve,10));
   expect(await redis.getClient().get('review:pub-lock:'+review.id)).toBeNull();
  }
  await queues[1].resume();if(risk==='RATE_EXHAUSTED')await expect(jobs[0].waitUntilFinished(events[1],25000)).rejects.toThrow('RATE_LIMITED');
  else await jobs[0].waitUntilFinished(events[1],15000);
  expect(await jobs[0].getState()).toBe(risk==='RATE_EXHAUSTED'?'failed':'completed');
  review=await prisma.review.findUniqueOrThrow({where:{id:review.id}});
  expect(review.approvalSource).toBe('AUTOMATION');
  const noReply=blocked||expected==='FAILED'||risk==='REMOTE_OTHER';
  expect(await prisma.reviewReply.count({where:{reviewId:review.id}})).toBe(noReply?0:1);
  const attempt=await prisma.replyPublishAttempt.findFirstOrThrow({where:{reviewId:review.id}});
  expect(attempt.status).toBe(blocked||risk==='REMOTE_OTHER'||['QUOTA_ZERO','API_DISABLED','AUTH_REVOKED'].includes(risk)?'BLOCKED':expected==='FAILED'?'FAILED':'PUBLISHED');
  if(risk==='RATE_EXHAUSTED')expect(attempt.attemptCount).toBe(5);
  if(['RATE_RECOVERY','TIMEOUT_RECONCILE'].includes(risk))expect(attempt.attemptCount).toBe(2);
  if(risk==='AUTH_REVOKED')expect(oauth.markReauthRequired).toHaveBeenCalledTimes(1);
  if(risk==='REMOTE_OTHER')expect(review.publishedReply).toBe('Existing owner reply');
 }
 if(risk==='DUPLICATE'||risk==='UPDATE'){
  expect(await prisma.replyPublishAttempt.count({where:{reviewId:review.id}})).toBe(1);
  expect(await prisma.outboxEvent.count({where:{reviewId:review.id,eventType:'REVIEW_PROCESSING_REQUESTED'}})).toBe(risk==='UPDATE'?2:1);
  expect(await prisma.outboxEvent.count({where:{reviewId:review.id,eventType:'REPLY_PUBLISHING_REQUESTED'}})).toBe(1);
 }
 expect(review.status).toBe(expected);
 expect(api.replyToReview).toHaveBeenCalledTimes(risk==='RATE_EXHAUSTED'?5:risk==='RATE_RECOVERY'?2:risk==='TIMEOUT_RECONCILE'?1:recovery?0:expected==='PUBLISHED'?1:0);
 expect(gemini.generateReplyDraft).toHaveBeenCalledTimes(mode==='DISABLED'||mode==='MANUAL'?0:1);
 expect(await prisma.usageRecord.count({where:{organizationId:org.id,metricType:'AI_RESPONSES_GENERATED'}})).toBe(mode==='DISABLED'||mode==='MANUAL'?0:1);
 expect(await prisma.reviewAudit.count({where:{reviewId:review.id}})).toBeGreaterThan(0);
 console.log(JSON.stringify({mode,rating,risk,consent,status:review.status,googleWrites:api.replyToReview.mock.calls.length}));
 }finally{
 await Promise.all(workers.map(w=>w.close()));await Promise.all(events.map(e=>e.close()));for(const q of queues){await q.obliterate({force:true});await q.close();}
 if(risk==='STOP'||risk==='OVERRIDE_STOP') await prisma.platformConfig.deleteMany({where:{key:'automation.global_emergency_stop'}});
 if(gateCreated) await prisma.platformConfig.deleteMany({where:{key:'automation.live_publishing_enabled'}});
 if(orgId){await prisma.outboxEvent.deleteMany({where:{review:{organizationId:orgId}}});await prisma.organization.delete({where:{id:orgId}});}
 await redis.onModuleDestroy();
 await prisma.platformAdmin.deleteMany({where:{id:{in:admins}}});await prisma.$disconnect();
 }
},45000);
