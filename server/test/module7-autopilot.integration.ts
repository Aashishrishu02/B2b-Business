import {createQaPostgresProxy} from './module7-postgres-proxy.js';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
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
 ['AUTO_PILOT',5,'PROCESS_DRAIN',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'FORCED_PROCESS',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'FORCED_PUBLISH',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'POSTGRES_PROCESS',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'POSTGRES_GET',true,'PUBLISH_QUEUED'],
 ['AUTO_PILOT',5,'POSTGRES_PERSIST',true,'PUBLISH_QUEUED'],
 ['AUTO_PILOT',5,'PUBLISH_DRAIN',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'LOCK_DURING_GET',true,'PUBLISH_QUEUED'],
 ['AUTO_PILOT',5,'LOCK_DURING_PUT',true,'PUBLISH_QUEUED'],
 ['AUTO_PILOT',5,'EXPIRED_LOCK',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'CONCURRENT_WORKERS',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'REDIS_INTERRUPTION',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'PROCESS_GATE',true,'APPROVED'],
 ['AUTO_PILOT',5,'HISTORICAL',true,'NEW'],
 ['AUTO_PILOT',5,'REMOTE_MATCH',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'REMOTE_OTHER',true,'PUBLISHED'],
 ['AUTO_PILOT',5,'RACE_REVISION',true,'REJECTED'],
 ['AUTO_PILOT',5,'RACE_DRAFT',true,'REJECTED'],
 ['AUTO_PILOT',5,'RACE_ERROR',true,'REJECTED'],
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
 ['AUTO_PILOT',5,'MALFORMED_GATE',true,'APPROVED'],
 ['AUTO_PILOT',5,'MALFORMED_STOP',true,'APPROVED'],
 ['AUTO_PILOT',5,'STALE_APPROVAL',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'CONSENT_DURING_GET',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'POLICY_DURING_GET',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'STOP_DURING_GET',true,'PENDING_APPROVAL'],
 ['AUTO_PILOT',5,'DRAFT_DURING_GET',true,'PENDING_APPROVAL'],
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
 const faultProxy=risk.startsWith('POSTGRES_')?await createQaPostgresProxy():undefined;
 const prisma=new PrismaService(new ConfigService({...process.env,...(faultProxy?{DATABASE_URL:faultProxy.url}:{})}));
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
 const race=risk.startsWith('RACE_');
 const recovery=race||['REMOTE_MATCH','REMOTE_OTHER','QUOTA_ZERO','API_DISABLED','AUTH_REVOKED','RATE_RECOVERY','TIMEOUT_RECONCILE','RATE_EXHAUSTED'].includes(risk);
 let remoteReads=0;
 if(recovery)api.getReview.mockImplementation(async()=>{
  remoteReads++;
  if(race){
   await prisma.review.updateMany({where:{organizationId:orgId,googleReviewId:tag},data:{status:'REJECTED',...(risk==='RACE_REVISION'?{reviewRevision:{increment:1}}:{draftVersion:{increment:1}})}});
   if(risk==='RACE_ERROR')throw googleError(503,'Synthetic verification unavailable');
   return {reviewReply:{comment:'Newer external reply',updateTime:'2026-12-02T10:00:00.000Z'}};
  }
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
 if(risk.endsWith('_DURING_GET'))api.getReview.mockImplementation(async()=>{
  if(risk==='CONSENT_DURING_GET')await prisma.organization.update({where:{id:orgId!},data:{automationAutoPublishConsent:false}});
  if(risk==='POLICY_DURING_GET')await prisma.organization.update({where:{id:orgId!},data:{automationPolicyVersion:{increment:1}}});
  if(risk==='STOP_DURING_GET')await prisma.platformConfig.create({data:{key:'automation.global_emergency_stop',value:JSON.stringify({active:true})}});
  if(risk==='LOCK_DURING_GET'){const row=await prisma.review.findFirstOrThrow({where:{organizationId:orgId,googleReviewId:tag}});await redis.getClient().pexpire('review:pub-lock:'+row.id,1);await new Promise(resolve=>setTimeout(resolve,10));await redis.getClient().set('review:pub-lock:'+row.id,'successor-owner','EX',60);}
  if(risk==='DRAFT_DURING_GET')await prisma.review.updateMany({where:{organizationId:orgId,googleReviewId:tag},data:{draftVersion:{increment:1}}});
  return {};
 });
 const oauth={getAuthorizedClient:vi.fn(async()=>({})),markReauthRequired:vi.fn(async(id:string)=>{await prisma.googleConnection.update({where:{id},data:{status:'REAUTH_REQUIRED'}});})};
 const gemini={generateReplyDraft:vi.fn(async()=>({sentiment:'POSITIVE',topics:['service'],language:'English',customerIntent:'Praise',urgency:'LOW',escalationIndicators:[],riskLevel:risk==='MISSING'?undefined:['HIGH','UNKNOWN'].includes(risk)?risk:'LOW',safetyWarnings:risk==='WARN'?['Uncertain request']:[],model:'mock-gemini',analyzedAt:new Date().toISOString(),replyDraft:text}))};
 try{
 await prisma.$connect(); await Promise.all(events.map(e=>e.waitUntilReady()));
 const org=await prisma.organization.create({data:{name:'Workflow QA',slug:'workflow-'+tag,automationReplyMode:risk==='HISTORICAL'?'DISABLED':mode,automationAutoPilotEnabled:mode==='AUTO_PILOT',automationAutoPublishConsent:consent,automationConsentGrantedAt:consent?new Date():null}});orgId=org.id;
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
 const publishingConfig=new ConfigService({LIVE_GBP_PUBLISH_ENABLED:'true'});
 const publishing=new ReplyPublishingService(prisma,audit,permissions,access,settings,emergency,api as any,oauth as any,publishingConfig,redis,queues[1]);
 let processing=new ReviewProcessingService(prisma,gemini as any,usage,settings,emergency,redis,queues[0],publishing);
 const sync=new GbpSyncService(prisma,{} as any,oauth as any,api as any,audit,usage,undefined,access,processing,emergency,publishing);
 // Pause queues so persisted ingestion/outbox can be inspected before processors execute.
 await queues[0].pause();await queues[1].pause();
 if(risk==='REDIS_INTERRUPTION')await queues[0].close();
 await sync.syncLocationReviews(org.id,loc.id);
 if(risk==='REDIS_INTERRUPTION'){
  const retained=await prisma.outboxEvent.findFirstOrThrow({where:{review:{organizationId:org.id},eventType:'REVIEW_PROCESSING_REQUESTED'}});
  expect(retained.status).toBe('PENDING');expect(retained.lastError).toBeTruthy();expect(retained.availableAt.getTime()).toBeGreaterThan(Date.now());
  queues[0]=new Queue('m7-process-'+tag,{connection});
  processing=new ReviewProcessingService(prisma,gemini as any,usage,settings,emergency,redis,queues[0],publishing);
  // Model the scheduled retry becoming due without a 30-second wall-clock wait.
  await prisma.outboxEvent.update({where:{id:retained.id},data:{availableAt:new Date(0)}});
 }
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
 workers.push(new Worker(queues[0].name,job=>rp.process(job),{connection,...(risk==='FORCED_PROCESS'?{stalledInterval:100,lockDuration:300}:{})}),new Worker(queues[1].name,(job,token)=>pp.process(job,token),{connection,...(risk==='FORCED_PUBLISH'?{stalledInterval:100,lockDuration:300}:{})}));
 await processing.dispatchPendingOutboxEvents(org.id,loc.id);
 if(risk==='DUPLICATE_DISPATCH')await Promise.all([processing.dispatchPendingOutboxEvents(org.id,loc.id),processing.dispatchPendingOutboxEvents(org.id,loc.id)]);
 const processJobs=await queues[0].getJobs(['paused','waiting']);expect(processJobs).toHaveLength(risk==='UPDATE'?2:1);
 if(risk==='FORCED_PROCESS'){
  await workers[0].close();
  const child=spawn(process.execPath,['-e',`const {Worker}=require('bullmq');const w=new Worker(process.argv[1],async()=>{process.send('active');await new Promise(()=>{});},{connection:{host:'127.0.0.1',port:16379,db:15},lockDuration:300,stalledInterval:100});` ,queues[0].name],{cwd:process.cwd(),env:process.env,stdio:['ignore','ignore','pipe','ipc']});
  try{
   const active=new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Child worker activation timeout')),5000);child.once('message',()=>{clearTimeout(timer);resolve();});child.once('error',reject);});
   await queues[0].resume();await active;
   const exited=new Promise<void>(resolve=>child.once('exit',()=>resolve()));child.kill('SIGKILL');await exited;
   expect(gemini.generateReplyDraft).not.toHaveBeenCalled();
   let stalled=0;
   workers[0]=new Worker(queues[0].name,job=>rp.process(job),{connection,lockDuration:300,stalledInterval:100,maxStalledCount:1});
   workers[0].on('stalled',()=>{stalled++;});
   await processJobs[0].waitUntilFinished(events[0],15000);expect(stalled).toBe(1);
  }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
 }
 if(risk==='POSTGRES_PROCESS'){
  const original=gemini.generateReplyDraft.getMockImplementation()!;let faulted=false;
  gemini.generateReplyDraft.mockImplementation(async()=>{const result=await original();if(!faulted){faulted=true;faultProxy!.interrupt();}return result;});
 }
 let drain:Promise<void>|undefined;
 if(risk==='PROCESS_DRAIN'){
  const original=gemini.generateReplyDraft.getMockImplementation()!;
  gemini.generateReplyDraft.mockImplementation(async()=>{
   let closed=false;drain=workers[0].close().then(()=>{closed=true;});
   await new Promise(resolve=>setTimeout(resolve,30));expect(closed).toBe(false);
   return original();
  });
 }
 if(risk==='PUBLISH_DRAIN')api.replyToReview.mockImplementation(async()=>{
  let closed=false;drain=workers[1].close().then(()=>{closed=true;});
  await new Promise(resolve=>setTimeout(resolve,30));expect(closed).toBe(false);
  return {comment:text,updateTime:new Date().toISOString()};
 });
 await queues[0].resume();
 for(const job of processJobs){await job.waitUntilFinished(events[0],15000);expect(await job.getState()).toBe('completed');}
 review=await prisma.review.findUniqueOrThrow({where:{id:review.id}});
 if(risk==='HISTORICAL'){
  await prisma.organization.update({where:{id:org.id},data:{automationReplyMode:'AUTO_PILOT',automationAutoPilotEnabled:true,automationAutoPublishConsent:true}});
  await sync.syncLocationReviews(org.id,loc.id);await processing.dispatchPendingOutboxEvents(org.id,loc.id);
  expect(await queues[0].getJobCounts('waiting','active')).toMatchObject({waiting:0,active:0});
  expect(await prisma.outboxEvent.count({where:{reviewId:review.id,eventType:'REVIEW_PROCESSING_REQUESTED'}})).toBe(1);
 }
 if(risk==='DUPLICATE_JOB'){
  const duplicate=await queues[0].add('duplicate-review-job',processJobs[0].data,{jobId:'duplicate-'+tag});
  await duplicate.waitUntilFinished(events[0],15000);expect(await duplicate.getState()).toBe('completed');
 }
 if(risk==='DUPLICATE_PUBLISH'){
  const duplicate=await publishing.enqueueAutoPilotPublish({reviewId:review.id,organizationId:org.id,locationId:loc.id,reviewRevision:review.reviewRevision,draftVersion:review.draftVersion,automationVersion:review.automationVersion,replyText:text});
  expect(duplicate.enqueued).toBe(false);expect(await prisma.replyPublishAttempt.count({where:{reviewId:review.id}})).toBe(1);
 }
 const blocked=!recovery&&!['LOW','HIGH','UNKNOWN','WARN','MISSING','DUPLICATE','UPDATE','DUPLICATE_DISPATCH','DUPLICATE_JOB','DUPLICATE_PUBLISH','WORKER_RESTART','PROCESS_DRAIN','FORCED_PROCESS','POSTGRES_PROCESS','FORCED_PUBLISH','PUBLISH_DRAIN','EXPIRED_LOCK','CONCURRENT_WORKERS','REDIS_INTERRUPTION','HISTORICAL','OVERRIDE_PARENT'].includes(risk);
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
  if(risk==='MALFORMED_GATE')await prisma.platformConfig.update({where:{key:'automation.live_publishing_enabled'},data:{value:JSON.stringify({enabled:'true'})}});
  if(risk==='MALFORMED_STOP')await prisma.platformConfig.create({data:{key:'automation.global_emergency_stop',value:JSON.stringify({unrecognized:false})}});
  if(risk==='STALE_APPROVAL')await prisma.review.update({where:{id:review.id},data:{approvedDraftVersion:0}});
  if(risk==='PROCESS_GATE')publishingConfig.set('LIVE_GBP_PUBLISH_ENABLED','false');
  if(risk==='GATE') await prisma.platformConfig.update({where:{key:'automation.live_publishing_enabled'},data:{value:JSON.stringify({enabled:false})}});
  if(risk==='PARENT_CHANGE') await prisma.organization.update({where:{id:org.id},data:{automationPolicyVersion:{increment:1},automationDefaultTone:'WARM'}});
  if(risk==='REVOKE') await prisma.organization.update({where:{id:org.id},data:{automationAutoPublishConsent:false}});
  if(risk==='STALE_REVIEW') await prisma.review.update({where:{id:review.id},data:{reviewRevision:{increment:1}}});
  if(risk==='STALE_DRAFT') await prisma.review.update({where:{id:review.id},data:{draftVersion:{increment:1}}});
  await publishing.dispatchPendingPublishOutboxEvents();
  const jobs=await queues[1].getJobs(['paused','waiting']);expect(jobs).toHaveLength(1);
  if(risk==='FORCED_PUBLISH'){
   await workers[1].close();let writes=0;let transmitted!:()=>void;
   const sent=new Promise<void>(resolve=>{transmitted=resolve;});
   const server=createServer((req,_res)=>{expect(req.method).toBe('PUT');writes++;req.resume();req.on('end',transmitted);});
   await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
   const address=server.address() as {port:number};
   const child=spawn(process.execPath,['test/module7-publisher-child.mjs',queues[1].name,'http://127.0.0.1:'+address.port],{cwd:process.cwd(),env:process.env,stdio:['ignore','pipe','pipe','ipc']});
   try{
    await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Publisher child startup timeout')),5000);child.once('message',()=>{clearTimeout(timer);resolve();});child.once('error',reject);});
    await queues[1].resume();await Promise.race([sent,new Promise((_,reject)=>setTimeout(()=>reject(Error('PUT not transmitted')),5000))]);
    expect((await prisma.replyPublishAttempt.findUniqueOrThrow({where:{id:jobs[0].data.attemptId}})).status).toBe('PUBLISHING');
    const exited=new Promise<void>(resolve=>child.once('exit',()=>resolve()));child.kill('SIGKILL');await exited;
    let stalled=0;workers[1]=new Worker(queues[1].name,(job,token)=>pp.process(job,token),{connection,lockDuration:300,stalledInterval:100,maxStalledCount:1});workers[1].on('stalled',()=>{stalled++;});
    await expect(jobs[0].waitUntilFinished(events[1],15000)).rejects.toThrow('INTERRUPTED_PUBLICATION');expect(stalled).toBe(1);expect(writes).toBe(1);
    await faultProxy!.recover();
   await expect.poll(async()=>{try{await prisma.$queryRaw`SELECT 1`;return true;}catch{return false;}},{timeout:5000}).toBe(true);
   const uncertain=await prisma.replyPublishAttempt.findUniqueOrThrow({where:{id:jobs[0].data.attemptId}});expect(uncertain.status).toBe('RECONCILIATION_REQUIRED');expect(uncertain.attemptCount).toBe(1);
    expect((await prisma.review.findUniqueOrThrow({where:{id:review.id}})).publishedReply).toBeNull();expect(api.replyToReview).not.toHaveBeenCalled();
    api.getReview.mockResolvedValue({reviewReply:{comment:text,updateTime:new Date().toISOString()}} as any);
    await publishing.reconcileAttempt(policyActor,uncertain.id);
    expect((await prisma.replyPublishAttempt.findUniqueOrThrow({where:{id:uncertain.id}})).status).toBe('PUBLISHED');
    expect(await prisma.reviewReply.count({where:{reviewId:review.id}})).toBe(1);expect(await prisma.usageRecord.count({where:{organizationId:org.id,metricType:'AI_RESPONSES_GENERATED'}})).toBe(1);expect(writes).toBe(1);
   }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await redis.getClient().del('review:pub-lock:'+review.id);}
   return;
  }
  if(risk==='POSTGRES_GET'||risk==='POSTGRES_PERSIST'){
   // Real transport connection loss; no shared server process is modified.
   if(risk==='POSTGRES_GET')api.getReview.mockImplementation(async()=>{faultProxy!.interrupt();return {};});
   else api.replyToReview.mockImplementation(async()=>{faultProxy!.interrupt();return {comment:text,updateTime:new Date().toISOString()};});
   jobs[0].opts.backoff={type:'fixed',delay:200};await jobs[0].updateData(jobs[0].data);
   // Persisted job options remain production defaults; allow their retry delay.
   await queues[1].resume();await expect(jobs[0].waitUntilFinished(events[1],40000)).rejects.toThrow();
   await faultProxy!.recover();
   await expect.poll(async()=>{try{await prisma.$queryRaw`SELECT 1`;return true;}catch{return false;}},{timeout:5000}).toBe(true);
   const uncertain=await prisma.replyPublishAttempt.findUniqueOrThrow({where:{id:jobs[0].data.attemptId}});
   expect(uncertain.status).toBe('RECONCILIATION_REQUIRED');expect(uncertain.attemptCount).toBe(1);
   expect(api.replyToReview).toHaveBeenCalledTimes(risk==='POSTGRES_PERSIST'?1:0);
   expect((await prisma.review.findUniqueOrThrow({where:{id:review.id}})).publishedReply).toBeNull();expect(await prisma.reviewReply.count({where:{reviewId:review.id}})).toBe(0);
   api.getReview.mockResolvedValue(risk==='POSTGRES_PERSIST'?{reviewReply:{comment:text,updateTime:new Date().toISOString()}} as any:{});
   await publishing.reconcileAttempt(policyActor,uncertain.id);
   expect((await prisma.replyPublishAttempt.findUniqueOrThrow({where:{id:uncertain.id}})).status).toBe(risk==='POSTGRES_PERSIST'?'PUBLISHED':'FAILED');
   expect(await prisma.usageRecord.count({where:{organizationId:org.id,metricType:'AI_RESPONSES_GENERATED'}})).toBe(1);
   return;
  }
  if(risk==='WORKER_RESTART'){
   await workers[1].close();workers[1]=new Worker(queues[1].name,(job,token)=>pp.process(job,token),{connection});
  }
  if(risk==='EXPIRED_LOCK'){
   await redis.getClient().set('review:pub-lock:'+review.id,'expired-owner','PX',1);
   await new Promise(resolve=>setTimeout(resolve,10));
   expect(await redis.getClient().get('review:pub-lock:'+review.id)).toBeNull();
  }
  let concurrentJob:any;
  if(risk==='CONCURRENT_WORKERS'){
   api.replyToReview.mockImplementation(async()=>{await new Promise(resolve=>setTimeout(resolve,50));return {comment:text,updateTime:new Date().toISOString()};});
   concurrentJob=await queues[1].add('duplicate-attempt-worker',jobs[0].data,{jobId:'second-worker-'+tag,attempts:3,backoff:{type:'fixed',delay:100}});
   workers.push(new Worker(queues[1].name,(job,token)=>pp.process(job,token),{connection,...(risk==='FORCED_PUBLISH'?{stalledInterval:100,lockDuration:300}:{})}));
  }
  if(risk==='LOCK_DURING_PUT')api.replyToReview.mockImplementation(async()=>{
   const key='review:pub-lock:'+review.id;
   await redis.getClient().pexpire(key,1);await new Promise(resolve=>setTimeout(resolve,10));
   await redis.getClient().set(key,'put-successor','EX',60);
   const successor=await publishing.executePublishJob(jobs[0].data.attemptId,{attemptsMade:0,maxAttempts:5});
   expect(successor.reason).toBe('INTERRUPTED_PUBLICATION');
   return {comment:text,updateTime:new Date().toISOString()};
  });
  await queues[1].resume();if(risk==='RATE_EXHAUSTED')await expect(jobs[0].waitUntilFinished(events[1],25000)).rejects.toThrow('RATE_LIMITED');
  else if(risk==='LOCK_DURING_PUT')await expect(jobs[0].waitUntilFinished(events[1],15000)).rejects.toThrow('PUBLISH_LOCK_LOST_AFTER_WRITE');
  else if(risk==='LOCK_DURING_GET')await expect(jobs[0].waitUntilFinished(events[1],15000)).rejects.toThrow('PUBLISH_LOCK_LOST');
  else if(risk==='RACE_ERROR')await expect(jobs[0].waitUntilFinished(events[1],15000)).rejects.toThrow('REMOTE_VERIFY_FAILED');
  else await jobs[0].waitUntilFinished(events[1],15000);
  if(concurrentJob)await concurrentJob.waitUntilFinished(events[1],15000);
  expect(await jobs[0].getState()).toBe(risk==='RATE_EXHAUSTED'||risk==='RACE_ERROR'||risk==='LOCK_DURING_GET'||risk==='LOCK_DURING_PUT'?'failed':'completed');
  review=await prisma.review.findUniqueOrThrow({where:{id:review.id}});
  expect(review.approvalSource).toBe('AUTOMATION');
  const noReply=race||blocked||expected==='FAILED'||risk==='REMOTE_OTHER';
  expect(await prisma.reviewReply.count({where:{reviewId:review.id}})).toBe(noReply?0:1);
  const attempt=await prisma.replyPublishAttempt.findFirstOrThrow({where:{reviewId:review.id}});
  expect(attempt.status).toBe(risk==='LOCK_DURING_GET'||risk==='LOCK_DURING_PUT'?'RECONCILIATION_REQUIRED':race?(risk==='RACE_ERROR'?'RECONCILIATION_REQUIRED':'BLOCKED'):blocked||risk==='REMOTE_OTHER'||['QUOTA_ZERO','API_DISABLED','AUTH_REVOKED'].includes(risk)?'BLOCKED':expected==='FAILED'?'FAILED':'PUBLISHED');
  if(risk==='LOCK_DURING_PUT'){expect(api.replyToReview).toHaveBeenCalledTimes(1);expect(await redis.getClient().get('review:pub-lock:'+review.id)).toBe('put-successor');await redis.getClient().del('review:pub-lock:'+review.id);}
  if(risk==='LOCK_DURING_GET'){expect(await redis.getClient().get('review:pub-lock:'+review.id)).toBe('successor-owner');await redis.getClient().del('review:pub-lock:'+review.id);}
  if(race){expect(review.publishedReply).toBeNull();expect(remoteReads).toBe(1);expect(review.reviewRevision).toBe(risk==='RACE_REVISION'?2:1);expect(review.draftVersion).toBe(risk==='RACE_REVISION'?1:2);}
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
 if(drain)await drain;
 expect(review.status).toBe(expected);
 expect(api.replyToReview).toHaveBeenCalledTimes(risk==='LOCK_DURING_PUT'?1:risk==='RATE_EXHAUSTED'?5:risk==='RATE_RECOVERY'?2:risk==='TIMEOUT_RECONCILE'?1:recovery?0:expected==='PUBLISHED'?1:0);
 expect(gemini.generateReplyDraft).toHaveBeenCalledTimes(risk==='POSTGRES_PROCESS'?2:mode==='DISABLED'||mode==='MANUAL'||risk==='HISTORICAL'?0:1);
 expect(await prisma.usageRecord.count({where:{organizationId:org.id,metricType:'AI_RESPONSES_GENERATED'}})).toBe(mode==='DISABLED'||mode==='MANUAL'||risk==='HISTORICAL'?0:1);
 expect(await prisma.reviewAudit.count({where:{reviewId:review.id}})).toBeGreaterThan(0);
 console.log(JSON.stringify({mode,rating,risk,consent,status:review.status,googleWrites:api.replyToReview.mock.calls.length}));
 }finally{
 await Promise.all(workers.map(w=>w.close()));await Promise.all(events.map(e=>e.close()));for(const q of queues){await q.obliterate({force:true});await q.close();}
 if(faultProxy){await faultProxy.recover();await expect.poll(async()=>{try{await prisma.$queryRaw`SELECT 1`;return true;}catch{return false;}},{timeout:5000}).toBe(true);}
 if(risk==='STOP'||risk==='OVERRIDE_STOP'||risk==='MALFORMED_STOP'||risk==='STOP_DURING_GET') await prisma.platformConfig.deleteMany({where:{key:'automation.global_emergency_stop'}});
 if(gateCreated) await prisma.platformConfig.deleteMany({where:{key:'automation.live_publishing_enabled'}});
 if(orgId){await prisma.outboxEvent.deleteMany({where:{review:{organizationId:orgId}}});await prisma.organization.delete({where:{id:orgId}});}
 await redis.onModuleDestroy();
 await prisma.platformAdmin.deleteMany({where:{id:{in:admins}}});await prisma.$disconnect();await faultProxy?.close();
 }
},45000);
