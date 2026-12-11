import {it,expect} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {ConfigService} from '@nestjs/config';
import {PrismaService} from '../src/prisma/prisma.service.js';
import {assertIsolatedQaEnvironment} from '../src/common/utils/qa-isolation.guard.js';

it('all 12 local migration hashes and base-record/enum Prisma compatibility',async()=>{
 assertIsolatedQaEnvironment(process.env);
 const manifest=readFileSync('../documentation/module7-migration-checksums.sha256','utf8');
 const migrations=readdirSync('prisma/migrations').filter(n=>/^\d/.test(n));expect(migrations).toHaveLength(12);
 for(const name of migrations){const hash=createHash('sha256').update(readFileSync('prisma/migrations/'+name+'/migration.sql')).digest('hex');expect(manifest).toContain(hash);}
 const prisma=new PrismaService(new ConfigService(process.env));const tag=randomUUID();let orgId:string|undefined,userId:string|undefined;
 try{
 const applied=await prisma.$queryRawUnsafe<Array<{migration_name:string;checksum:string;finished_at:Date;rolled_back_at:Date|null}>>('SELECT migration_name,checksum,finished_at,rolled_back_at FROM _prisma_migrations');
 expect(applied).toHaveLength(12);for(const row of applied){expect(row.finished_at).not.toBeNull();expect(row.rolled_back_at).toBeNull();expect(manifest).toContain(row.checksum);}
 // Only pre-Module-7 fields are supplied; new fields must deserialize through defaults.
 const org=await prisma.organization.create({data:{name:'Compatibility QA',slug:'compat-'+tag}});orgId=org.id;
 const user=await prisma.user.create({data:{email:tag+'@example.test',name:'Legacy fields',passwordHash:'not-a-login-credential'}});userId=user.id;
 const member=await prisma.organizationMembership.create({data:{organizationId:org.id,userId:user.id,role:'ADMIN',status:'ACTIVE'}});
 await prisma.userPermissionGrant.create({data:{organizationId:org.id,userId:user.id,permissionKey:'reviews.approve',granted:true}});
 const account=await prisma.googleAccount.create({data:{organizationId:org.id,accountResourceName:'accounts/'+tag,scopes:[]}});
 const loc=await prisma.location.create({data:{organizationId:org.id,googleAccountId:account.id,googleLocationId:tag,googleResourceName:'accounts/'+tag+'/locations/'+tag,name:'New location',additionalPhones:[]}});
 expect(loc.useOrganizationDefaults).toBe(true);expect(loc.automationPolicyVersion).toBe(1);
 for(const mode of ['DISABLED','APPROVAL_QUEUE'] as const){await prisma.organization.update({where:{id:org.id},data:{automationReplyMode:mode}});expect((await prisma.organization.findUniqueOrThrow({where:{id:org.id}})).automationReplyMode).toBe(mode);await prisma.location.update({where:{id:loc.id},data:{replyMode:mode}});expect((await prisma.location.findUniqueOrThrow({where:{id:loc.id}})).replyMode).toBe(mode);}
 expect((await prisma.organizationMembership.findUniqueOrThrow({where:{id:member.id}})).role).toBe('ADMIN');expect((await prisma.user.findUniqueOrThrow({where:{id:user.id}})).mustChangePassword).toBe(false);
 }finally{if(orgId)await prisma.organization.delete({where:{id:orgId}});if(userId)await prisma.user.delete({where:{id:userId}});await prisma.$disconnect();}
},30000);
