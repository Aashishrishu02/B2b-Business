import {PlatformMediaController} from '../src/posts/media.controller.js';
import {Queue,Worker} from 'bullmq';
import {TenantAccessPolicyService} from '../src/agency/tenant-access-policy.service.js';
import {localInstant,nextGeneration} from '../src/posts/studio-clock.js';
import {unlink} from 'node:fs/promises';
import {it,expect} from 'vitest';
import {ConfigService} from '@nestjs/config';
import {randomUUID} from 'node:crypto';
import {PrismaService} from '../src/prisma/prisma.service.js';
import {PostsService,PostsController,LocalAssetStorage,ImageGenerationProvider} from '../src/posts/posts.module.js';
import {PermissionsService} from '../src/permissions/permissions.service.js';
import {GeminiService} from '../src/ai/gemini.service.js';
import {assertIsolatedQaEnvironment} from '../src/common/utils/qa-isolation.guard.js';
it('Module 9 isolated media upload, duplicate detection, metadata, brand, post reuse and permissions',async()=>{
 assertIsolatedQaEnvironment(process.env);const db=new PrismaService(new ConfigService(process.env));const id=randomUUID();const connection={host:'127.0.0.1',port:16379,db:15};const queue=new Queue('m8-clock-'+id,{connection});let worker:Worker|undefined;let org:string|undefined;
 try{
 const o=await db.organization.create({data:{name:'Module 8 synthetic',slug:'m8-'+id}});org=o.id;
 const conn=await db.googleConnection.create({data:{organizationId:o.id,googleSubjectId:id,scopes:[]}});
 const account=await db.googleAccount.create({data:{organizationId:o.id,googleConnectionId:conn.id,accountResourceName:'accounts/m8-'+id,scopes:[]}});
 const l=await db.location.create({data:{organizationId:o.id,googleAccountId:account.id,googleLocationId:id,googleResourceName:'accounts/qa/locations/m8',name:'Studio QA',additionalPhones:[]}});
 const service=new PostsService(queue,new TenantAccessPolicyService(db,new PermissionsService(db)),db,new PermissionsService(db),new GeminiService(new ConfigService({})),new LocalAssetStorage(),new ImageGenerationProvider());
 expect(()=>service.validate({type:'OFFER',caption:'Offer'})).toThrow();expect(()=>service.validate({type:'UPDATE',caption:'x',cta:'SHOP',ctaUrl:'javascript:alert(1)'})).toThrow();
 const draft=await service.create(o.id,l.id,{type:'UPDATE',caption:'Synthetic demo content',language:'Hindi'});expect(draft.state).toBe('DRAFT');
 const admin=await db.platformAdmin.create({data:{email:'m8-'+id+'@example.test',name:'QA',passwordHash:'not-a-credential',role:'SUPER_ADMIN'}});
 try{const r={platformAdmin:admin} as any;const c=new PostsController(service);
 await c.action(r,o.id,l.id,draft.id,{action:'submit'});await c.action(r,o.id,l.id,draft.id,{action:'approve'});
 const scheduled=await c.action(r,o.id,l.id,draft.id,{action:'schedule',scheduledAt:new Date(Date.now()+86400000).toISOString()});expect(scheduled.state).toBe('SCHEDULED');
 const result=await c.action(r,o.id,l.id,draft.id,{action:'publish'});expect(result.state).toBe('PUBLISHED');expect(result.demoPublished).toBe(true);
 await expect(c.edit(r,o.id,l.id,draft.id,{type:'UPDATE',caption:'changed'})).rejects.toThrow();
 expect(service.images.status().configured).toBe(false);
 const media=new PlatformMediaController(service);const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]).toString('base64');
 const m1=await media.upload(r,o.id,l.id,{filename:'Library.png',base64:bytes,category:'Logo'});const m2=await media.upload(r,o.id,l.id,{filename:'Duplicate.png',base64:bytes});expect(m2.id).toBe(m1.id);expect(m2.duplicate).toBe(true);
 await media.update(r,o.id,l.id,m1.id,{filename:'Renamed.png',category:'Cover Photo'});const gallery=await media.list(r,o.id,l.id,{search:'Renamed',category:'Cover Photo'});expect(gallery.items.length).toBe(1);
 const reused=await service.create(o.id,l.id,{type:'UPDATE',caption:'Using library',assetId:m1.id});await expect(media.remove(r,o.id,l.id,m1.id)).rejects.toThrow('referenced');await db.businessPost.delete({where:{id:reused.id}});
 await media.saveBrand(r,o.id,l.id,{logoAssetId:m1.id,primaryColor:'#6654c0'});await expect(media.remove(r,o.id,l.id,m1.id)).rejects.toThrow('referenced');await media.saveBrand(r,o.id,l.id,{logoAssetId:''});
 const published=await media.publish(r,o.id,l.id,m1.id,{googleCategory:'PROFILE'});expect((published.metadata as any).publishStatus).toBe('DEMO_PUBLISHED');expect((await media.sync(r,o.id,l.id)).synced).toBe(false);
 await media.remove(r,o.id,l.id,m1.id);await unlink('uploads/studio/'+m1.storageKey);

 expect(localInstant('2026-12-14T10:00','Asia/Kolkata').toISOString()).toBe('2026-12-14T04:30:00.000Z');
 const post=await service.create(o.id,l.id,{type:'UPDATE',caption:'Clock test'});await db.businessPost.update({where:{id:post.id},data:{state:'APPROVED'}});
 worker=new Worker(queue.name,async job=>job.name==='publish'?service.executePost(job.data.id,job.data.at):service.generateAuto(job.data.id,job.data.at),{connection});
 await c.action(r,o.id,l.id,post.id,{action:'schedule',scheduledAt:new Date(Date.now()+150).toISOString()});
 await expect.poll(async()=> (await db.businessPost.findUniqueOrThrow({where:{id:post.id}})).state).toBe('PUBLISHED');
 await service.executePost(post.id,(await db.businessPost.findUniqueOrThrow({where:{id:post.id}})).scheduledAt!.toISOString());
 expect(((await db.businessPost.findUniqueOrThrow({where:{id:post.id}})).studioData as any).history.filter((h:any)=>h.action.startsWith('Clock-triggered')).length).toBe(1);
 const cancelled=await service.create(o.id,l.id,{type:'UPDATE',caption:'Cancelled clock'});await db.businessPost.update({where:{id:cancelled.id},data:{state:'APPROVED'}});
 const first=new Date(Date.now()+200).toISOString();await c.action(r,o.id,l.id,cancelled.id,{action:'schedule',scheduledAt:first});await c.action(r,o.id,l.id,cancelled.id,{action:'schedule',scheduledAt:new Date(Date.now()+86400000).toISOString()});await service.executePost(cancelled.id,first);expect((await db.businessPost.findUniqueOrThrow({where:{id:cancelled.id}})).state).toBe('SCHEDULED');await c.action(r,o.id,l.id,cancelled.id,{action:'cancel'});await service.executePost(cancelled.id,first);expect((await db.businessPost.findUniqueOrThrow({where:{id:cancelled.id}})).state).toBe('CANCELLED');
 service.gemini.setClientAdapterForTesting({generateJson:async()=>JSON.stringify({caption:'Discover our services today.',alternatives:['Explore our services.'],ctaSuggestions:['LEARN_MORE']})});
 const settings=await c.saveAuto(r,o.id,l.id,{enabled:true,mode:'APPROVAL',postsPerWeek:2,days:['Monday','Friday'],time:'10:00',categories:['Service promotion'],timezone:'Asia/Kolkata',language:'Hindi',tone:'Warm'});
 expect((settings.data as any).nextGenerationAt).toBeTruthy();const due=new Date(Date.now()+100).toISOString();const configured=await db.postAutoSettings.update({where:{id:settings.id},data:{data:{...(settings.data as any),nextGenerationAt:due}}});await service.enqueueAuto(configured);
 await expect.poll(async()=>((await db.postAutoSettings.findUniqueOrThrow({where:{id:settings.id}})).data as any).history?.length).toBe(1);
 const generated=(await db.postAutoSettings.findUniqueOrThrow({where:{id:settings.id}})).data as any;expect(generated.history[0].status).toBe('PENDING_APPROVAL');expect(generated.nextGenerationAt).toBeTruthy();await service.generateAuto(settings.id,due);expect(((await db.postAutoSettings.findUniqueOrThrow({where:{id:settings.id}})).data as any).history.length).toBe(1);
 expect(nextGeneration({enabled:true,mode:'MANUAL'})).toBeNull();
 const asset=await c.upload(r,o.id,l.id,{filename:'demo.png',base64:Buffer.from([137,80,78,71,13,10,26,10,0]).toString('base64')});expect(asset.mimeType).toBe('image/png');await unlink('uploads/studio/'+asset.storageKey);
 const user=await db.user.create({data:{email:'tenant-'+id+'@example.test',name:'Tenant QA',passwordHash:'fake'}});
 try{const membership=await db.organizationMembership.create({data:{organizationId:o.id,userId:user.id,role:'VIEWER',status:'ACTIVE',locationAccessMode:'ALL_LOCATIONS'}});const tenant={user,organizationContext:{organizationId:o.id,membershipId:membership.id,role:'VIEWER',locationAccessMode:'ALL_LOCATIONS'}} as any;await service.access(tenant,o.id,l.id,'posts.view');await expect(service.access(tenant,o.id,l.id,'posts.publish')).rejects.toThrow();await expect(service.access(tenant,randomUUID(),l.id,'posts.view')).rejects.toThrow();}finally{await db.user.delete({where:{id:user.id}});}
 const restricted=await db.platformAdmin.create({data:{email:'restricted-'+id+'@example.test',name:'Restricted',passwordHash:'fake',role:'PLATFORM_MANAGER'}});try{await expect(service.access({platformAdmin:restricted} as any,o.id,l.id,'posts.view')).rejects.toThrow();}finally{await db.platformAdmin.delete({where:{id:restricted.id}});}

 }finally{await db.platformAdmin.delete({where:{id:admin.id}});}
 }finally{await worker?.close();await queue.obliterate({force:true});await queue.close();if(org){await db.businessBrandProfile.deleteMany({where:{organizationId:org}});await db.postAutoSettings.deleteMany({where:{organizationId:org}});await db.mediaAsset.deleteMany({where:{organizationId:org}});}if(org)await db.organization.delete({where:{id:org}});await db.$disconnect();}
});
