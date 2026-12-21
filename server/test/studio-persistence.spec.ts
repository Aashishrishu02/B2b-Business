import {it,expect} from 'vitest';
import {ConfigService} from '@nestjs/config';
import {PrismaService} from '../src/prisma/prisma.service.js';
import {PostsService,PostsController,LocalAssetStorage} from '../src/posts/posts.module.js';
import {AnalyticsService,reportRows,reportPdf} from '../src/analytics/analytics.module.js';
import {randomUUID} from 'node:crypto';
// Opt-in: needs an isolated, migrated PostgreSQL. Never point this at a shared database.
const url=process.env.STUDIO_QA_DATABASE_URL;
it.skipIf(!url)('isolated PostgreSQL upload, draft reload, replacement, schedule and cancellation',async()=>{
 const db=new PrismaService(new ConfigService({DATABASE_URL:url!}));const key=randomUUID();
 const org=await db.organization.create({data:{name:'Local verification business',slug:key}});const conn=await db.googleConnection.create({data:{organizationId:org.id,googleSubjectId:key,scopes:[]}});const account=await db.googleAccount.create({data:{organizationId:org.id,googleConnectionId:conn.id,accountResourceName:'accounts/'+key,scopes:[]}});const loc=await db.location.create({data:{organizationId:org.id,googleAccountId:account.id,googleLocationId:key,googleResourceName:'locations/'+key,name:'Local verification location',additionalPhones:[]}});
 const perms:any={assertPlatformAccess:async()=>({unrestrictedBusinesses:false,assignedBusinessIds:[org.id],effectivePermissions:['analytics.view','analytics.export','analytics.google','analytics.ai_usage','analytics.compare']})};const storage=new LocalAssetStorage();const s=new PostsService({add:async()=>{}} as any,{} as any,db,perms,{} as any,storage,{} as any);const c=new PostsController(s),r:any={platformAdmin:{id:key,role:'SUPER_ADMIN'}};
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=','base64');
 const asset=await c.upload(r,org.id,loc.id,{filename:'local-photo.png',base64:png.toString('base64')});expect(await storage.get(asset.storageKey)).toEqual(png);expect((await db.mediaAsset.findUniqueOrThrow({where:{id:asset.id}})).mimeType).toBe('image/png');
 const p=await c.create(r,org.id,loc.id,{type:'UPDATE',caption:'Manually entered business update',assetId:asset.id,cta:'NONE'});const reload=(await c.list(r,org.id,loc.id))[0];expect(reload.summary).toBe(p.summary);expect((reload.studioData as any).assetId).toBe(asset.id);
 const second=await c.upload(r,org.id,loc.id,{filename:'replacement-photo.png',base64:png.toString('base64')});await c.edit(r,org.id,loc.id,p.id,{type:'UPDATE',caption:'Edited manual update',assetId:second.id});expect(((await c.list(r,org.id,loc.id))[0].studioData as any).assetId).toBe(second.id);
 await expect(c.action(r,org.id,loc.id,p.id,{action:'submit'})).rejects.toThrow('SUPER_ADMIN posts publish directly');await c.action(r,org.id,loc.id,p.id,{action:'schedule',scheduledAt:new Date(Date.now()+86400000).toISOString()});await s.executePost(p.id,new Date().toISOString());expect((await s.item(org.id,loc.id,p.id)).state).toBe('SCHEDULED');await c.action(r,org.id,loc.id,p.id,{action:'cancel'});expect((await s.item(org.id,loc.id,p.id)).state).toBe('CANCELLED');
 const ai:any={generatePostContent:async()=>({caption:'Mocked recommendations'})};const a=new AnalyticsService(db,perms,{} as any,ai);const d=await a.dashboard(r,{organizationId:org.id});expect(d.posts.total).toBe(1);expect(d.media.total).toBe(2);expect(d.kpis.reviews.value).toBe(0);expect(d.kpis.averageRating.value).toBeNull();expect(d.performance?.available).toBe(false);for(const report of ['Business performance','Review and reputation','Google profile performance','Posts activity','Media activity','AI usage','Combined business']){const rows=reportRows(d,{report});expect(rows.flat().join(' ')).toContain(loc.name);expect(reportPdf(rows)).toContain('%PDF-1.4');}

 await db.review.createMany({data:[{locationId:loc.id,googleReviewId:key+'a',starRating:5,googleCreatedAt:new Date('2026-12-10T12:00:00Z'),publishedReply:'Thank you',publishedAt:new Date('2026-12-11T12:00:00Z')},{locationId:loc.id,googleReviewId:key+'b',starRating:3,googleCreatedAt:new Date('2026-12-11T12:00:00Z')},{locationId:loc.id,googleReviewId:key+'c',starRating:1,googleCreatedAt:new Date('2026-12-08T12:00:00Z')}]});
 const metrics=await a.dashboard(r,{organizationId:org.id,locationId:loc.id,from:'2026-12-10',to:'2026-12-11'});expect(metrics.kpis.reviews.value).toBe(2);expect(metrics.kpis.reviews.previous).toBe(1);expect(metrics.kpis.averageRating.value).toBe(4);expect(metrics.kpis.responseRate.value).toBe(50);expect(metrics.reviews.ratingDistribution).toEqual(expect.arrayContaining([{name:'5',value:1},{name:'3',value:1}]));
 await expect(a.dashboard(r,{organizationId:org.id,locationId:randomUUID()})).rejects.toThrow();
 await db.$disconnect();
});
