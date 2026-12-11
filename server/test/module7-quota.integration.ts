import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ConfigService} from '@nestjs/config';
import {PrismaService} from '../src/prisma/prisma.service.js';
import {UsageService} from '../src/usage/usage.service.js';
import {assertIsolatedQaEnvironment} from '../src/common/utils/qa-isolation.guard.js';

it('concurrent quota reservation, settlement and release are idempotent in PostgreSQL',async()=>{
 assertIsolatedQaEnvironment(process.env);
 const prisma=new PrismaService(new ConfigService(process.env));const usage=new UsageService(prisma);
 const org=await prisma.organization.create({data:{name:'Quota QA',slug:'quota-'+randomUUID()}});
 const id=randomUUID(),releasedId=randomUUID();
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
 }finally{await prisma.outboxEvent.deleteMany({where:{id:{in:[id,releasedId]}}});await prisma.organization.delete({where:{id:org.id}});await prisma.$disconnect();}
},30000);
