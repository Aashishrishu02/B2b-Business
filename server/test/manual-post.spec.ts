import {it,expect,vi} from 'vitest';
import {PostsService,PostsController} from '../src/posts/posts.module.js';
it('manual draft persists, edits, submits, approves and schedules without AI or publication',async()=>{
 let record:any;const db:any={auditLog:{create:async()=>({})},organization:{findFirst:async()=>({id:'org'})},location:{findFirst:async()=>({id:'loc'})},mediaAsset:{findFirst:async({where}:any)=>where.id==='asset'?{id:'asset'}:null},businessBrandProfile:{findUnique:async()=>null},businessPost:{create:async({data}:any)=>(record={id:'post',...data}),findFirst:async()=>record,findUnique:async()=>record,update:async({data}:any)=>(record={...record,...data})}};
 const queue:any={add:vi.fn()};const s=new PostsService(queue,{} as any,db,{assertPlatformAccess:async()=>{}} as any,{} as any,{} as any,{} as any);const c=new PostsController(s);const r:any={platformAdmin:{id:'admin',role:'PLATFORM_ADMIN'}};
 const draft={type:'UPDATE',caption:'Our updated opening hours',assetId:'asset',cta:'LEARN_MORE',ctaUrl:'https://example.org/hours'};
 await c.create(r,'org','loc',draft);expect(record.state).toBe('DRAFT');expect(record.studioData.assetId).toBe('asset');await c.edit(r,'org','loc','post',{...draft,caption:'Updated manual content'});expect(record.summary).toBe('Updated manual content');
 await c.action(r,'org','loc','post',{action:'submit'});expect(record.state).toBe('PENDING_APPROVAL');await c.action(r,'org','loc','post',{action:'approve'});expect(record.state).toBe('APPROVED');await c.action(r,'org','loc','post',{action:'schedule',scheduledAt:new Date(Date.now()+86400000).toISOString(),timezone:'Asia/Kolkata'});expect(record.state).toBe('SCHEDULED');expect(queue.add).toHaveBeenCalled();await s.executePost('post',record.scheduledAt.toISOString());expect(record.state).toBe('SCHEDULED');await expect(c.action(r,'org','loc','post',{action:'publish',confirmed:true})).rejects.toThrow('publishing services are unavailable');await expect(s.create('org','loc',{...draft,assetId:'other-location'})).rejects.toThrow('this location');
});

it('allows SUPER_ADMIN to directly publish drafts without manual submission or approval',async()=>{
 let record:any={id:'post',organizationId:'org',locationId:'loc',state:'DRAFT',studioData:{},topicType:'UPDATE'};
 const queue:any={add:vi.fn()};
 const db:any={location:{findFirst:async()=>({id:'loc'})},businessBrandProfile:{findUnique:async()=>null},businessPost:{findFirst:async()=>record,update:async({data}:any)=>(record={...record,...data})}};
 const s=new PostsService(queue,{} as any,db,{assertPlatformAccess:async()=>{}} as any,{} as any,{} as any,{} as any);
 const publish=vi.spyOn(s,'publishPostToGoogle').mockResolvedValue({} as any);
 const c=new PostsController(s);const r:any={platformAdmin:{id:'root',role:'SUPER_ADMIN'}};
 await c.action(r,'org','loc','post',{action:'publish',confirmed:true});
 expect(publish).toHaveBeenCalledWith('org','loc','post',{actorAdminId:'root',actorUserId:undefined,directlyAuthorized:true});
 await expect(c.action(r,'org','loc','post',{action:'submit'})).rejects.toThrow('SUPER_ADMIN');
 await expect(c.action(r,'org','loc','post',{action:'approve'})).rejects.toThrow('SUPER_ADMIN');
 await c.action(r,'org','loc','post',{action:'schedule',scheduledAt:new Date(Date.now()+86400000).toISOString(),timezone:'Asia/Kolkata'});
 expect(record.state).toBe('SCHEDULED');
 expect(queue.add).toHaveBeenCalledTimes(1);
});
