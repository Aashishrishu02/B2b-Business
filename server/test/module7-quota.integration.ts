import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ConfigService} from '@nestjs/config';
import {PrismaService} from '../src/prisma/prisma.service.js';
import {RedisService} from '../src/queue/redis.service.js';
import {AiReviewService} from '../src/ai/ai-review.service.js';
import {AiReservationReconciliationService} from '../src/ai/ai-reservation-reconciliation.service.js';
import {Queue} from 'bullmq';
import {UsageService} from '../src/usage/usage.service.js';
import {assertIsolatedQaEnvironment} from '../src/common/utils/qa-isolation.guard.js';

it('concurrent quota reservation, settlement and release are idempotent in PostgreSQL',async()=>{
 assertIsolatedQaEnvironment(process.env);
 const prisma=new PrismaService(new ConfigService(process.env));const usage=new UsageService(prisma);
 const org=await prisma.organization.create({data:{name:'Quota QA',slug:'quota-'+randomUUID()}});
 const id=randomUUID(),releasedId=randomUUID(),staleId=randomUUID();
 const redis=new RedisService(new ConfigService({redis:{url:process.env.REDIS_URL}}));await redis.onModuleInit();
 const queue=new Queue('m7-quota-'+randomUUID(),{connection:{host:'127.0.0.1',port:16379,db:15}});
 const params={organizationId:org.id,reservationId:id,metricType:'AI_RESPONSES_GENERATED' as const,defaultLimitWhenUnconfigured:1};
 try{
 const reservations=await Promise.all([usage.reserveQuota(params),usage.reserveQuota(params)]);
 expect(reservations.filter(r=>r.deduplicated)).toHaveLength(1);
 expect(await prisma.outboxEvent.count({where:{id}})).toBe(1);
 expect((await prisma.usageRecord.findFirstOrThrow({where:{organizationId:org.id}})).quantity).toBe(1);
 await expect(usage.reserveQuota({...params,reservationId:releasedId})).rejects.toThrow();
 // Settlement uses the production transaction seam, preserving the organization advisory lock.
 const settled=await Promise.all([prisma.$transaction(tx=>usage.settleOrChargeReservation(params,tx)),prisma.$transaction(tx=>usage.settleOrChargeReservation(params,tx))]);
 expect(settled.filter(r=>r.alreadySettled)).toHaveLength(1);
 expect((await prisma.usageRecord.findFirstOrThrow({where:{organizationId:org.id}})).quantity).toBe(1);
 expect((await usage.releaseQuotaReservation(id,'must not refund settled charge')).released).toBe(false);
 const releaseParams={...params,reservationId:releasedId,defaultLimitWhenUnconfigured:2};
 await usage.reserveQuota(releaseParams);
 const releases=await Promise.all([usage.releaseQuotaReservation(releasedId,'orphan recovery'),usage.releaseQuotaReservation(releasedId,'duplicate recovery')]);
 expect(releases.filter(r=>r.released)).toHaveLength(1);
 expect((await prisma.usageRecord.findFirstOrThrow({where:{organizationId:org.id}})).quantity).toBe(1);
 await usage.reserveQuota({...params,reservationId:staleId,bullmqJobId:'missing-'+staleId,defaultLimitWhenUnconfigured:2});
 await prisma.outboxEvent.update({where:{id:staleId},data:{createdAt:new Date(Date.now()-3600000)}});
 const ai=new AiReviewService(prisma,{} as any,usage,{} as any,redis,queue as any);
 const reconciler=new AiReservationReconciliationService(prisma,usage,ai,redis,queue as any);
 const result=await reconciler.reconcileStaleReservations({organizationId:org.id,minAgeMs:1000});
 expect(result.releasedCount).toBe(1);expect(result.refundedQuantityTotal).toBe(1);expect(result.dispositions.find(d=>d.reservationId===staleId)?.disposition).toBe('RELEASED');
 expect((await prisma.usageRecord.findFirstOrThrow({where:{organizationId:org.id}})).quantity).toBe(1);
 expect((await reconciler.reconcileStaleReservations({organizationId:org.id,minAgeMs:1000})).releasedCount).toBe(0);
 }finally{await queue.obliterate({force:true});await queue.close();await redis.onModuleDestroy();await prisma.outboxEvent.deleteMany({where:{id:{in:[id,releasedId,staleId]}}});await prisma.organization.delete({where:{id:org.id}});await prisma.$disconnect();}
},30000);
