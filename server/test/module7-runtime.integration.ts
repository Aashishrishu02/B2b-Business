import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker, QueueEvents } from 'bullmq';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PermissionsService } from '../src/permissions/permissions.service.js';
import { ReplyPublishingService } from '../src/automation/reply-publishing.service.js';
import { assertIsolatedQaEnvironment, verifyConnectedPostgresIdentity } from '../src/common/utils/qa-isolation.guard.js';
import pg from 'pg';

import { it } from 'vitest';
it('real PostgreSQL/BullMQ authorization revalidation', async () => {
// Explicitly invoked integration file; never picked up by in-memory unit/E2E globs.
const target = assertIsolatedQaEnvironment(process.env);
const identity = new pg.Client({ connectionString: process.env.DATABASE_URL });
await identity.connect();
await verifyConnectedPostgresIdentity(sql => identity.query(sql), target.db.dbName);
await identity.end();
const prisma = new PrismaService(new ConfigService(process.env));
const permissions = new PermissionsService(prisma);
const service = new ReplyPublishingService(prisma, {} as any, permissions, {} as any, {} as any, {} as any, {} as any, {} as any);
const tag = randomUUID();
const connection = { host: '127.0.0.1', port: 16379, db: 15 };
const queue = new Queue('m7-auth-' + tag, { connection });
const events = new QueueEvents(queue.name, { connection });
const admins: string[] = [];
let orgId: string | undefined;
const worker = new Worker(queue.name, async job => (service as any).verifyHumanAuthorizationStillValid(job.data.review, job.data.attempt), { connection });
let passed = 0;
function check(value: unknown, expected: unknown, label: string) {
  if (value !== expected) throw Error(label + ': expected ' + expected + ', got ' + value);
  passed++; console.log('PASS', label);
}
try {
 await prisma.$connect(); await events.waitUntilReady();
 const org = await prisma.organization.create({ data: {name:'QA runtime',slug:'qa-'+tag} }); orgId=org.id;
 for (const role of ['approver','publisher']) {
  const admin=await prisma.platformAdmin.create({data:{name:'QA '+role,email:role+'-'+tag+'@example.test',passwordHash:'not-a-login-credential',role:'PLATFORM_MANAGER'}}); admins.push(admin.id);
  await prisma.platformManagerBusinessAssignment.create({data:{platformAdminId:admin.id,organizationId:org.id}});
  for (const key of ['reviews.approve','reviews.publish']) await prisma.platformPermissionGrant.create({data:{platformAdminId:admin.id,permissionKey:key,granted:key===(role==='approver'?'reviews.approve':'reviews.publish')}});
 }
 const review={organizationId:org.id,locationId:randomUUID(),approvedByUserId:null,approvedByAdminId:admins[0],organization:{id:org.id,type:org.type}};
 const attempt={requestedByUserId:null,requestedByAdminId:admins[1]};
 async function run(r=review,a=attempt) { const job=await queue.add('authorization',{review:r,attempt:a}); return job.waitUntilFinished(events,10000); }
 check(await run(),true,'separate approver/publisher authorization through real BullMQ');
 check(await run(review,{...attempt,requestedByAdminId:admins[0]}),false,'approver without publish denied');
 check(await run({...review,approvedByAdminId:admins[1]}),false,'publisher without approve cannot provide approval');
 await prisma.platformPermissionGrant.update({where:{platformAdminId_permissionKey:{platformAdminId:admins[1],permissionKey:'reviews.publish'}},data:{granted:false}});
 check(await run(),false,'current permission revocation blocks queued authorization');
 await prisma.platformPermissionGrant.update({where:{platformAdminId_permissionKey:{platformAdminId:admins[1],permissionKey:'reviews.publish'}},data:{granted:true}});
 await prisma.platformAdmin.update({where:{id:admins[1]},data:{status:'SUSPENDED'}});
 check(await run(),false,'inactive requesting publisher denied');
 check(await run({...review,organizationId:randomUUID()}),false,'cross-business approval denied');
 console.log(JSON.stringify({passed,scope:'real PostgreSQL and BullMQ authorization seam only; publication and approval HTTP flows not covered'}));
} finally {
 await worker.close(); await events.close(); await queue.obliterate({force:true}); await queue.close();
 await prisma.platformAdmin.deleteMany({where:{id:{in:admins}}});
 if(orgId) await prisma.organization.delete({where:{id:orgId}});
 await prisma.$disconnect();
}

}, 30000);
