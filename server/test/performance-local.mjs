import 'reflect-metadata';
import {ConfigService} from '@nestjs/config';
import {PrismaService} from '../dist/prisma/prisma.service.js';
import {AnalyticsService} from '../dist/analytics/analytics.module.js';
import {PermissionsService} from '../dist/permissions/permissions.service.js';
import {TenantAccessPolicyService} from '../dist/agency/tenant-access-policy.service.js';
const db=new PrismaService(new ConfigService({DATABASE_URL:'postgresql://module11qa@127.0.0.1:16444/b2b_module11_qa'}));
try{const isolation=await db.$queryRawUnsafe("select current_setting('data_directory') as dir");if(isolation[0].dir!='/tmp/b2b-module11-qa-pg')throw Error('Isolation failed');const admin=await db.platformAdmin.findFirst({where:{role:'SUPER_ADMIN',status:'ACTIVE'}});if(!admin)throw Error('No fixture admin');const p=new PermissionsService(db),s=new AnalyticsService(db,p,new TenantAccessPolicyService(db,p),{});const ms=[];for(let i=0;i<6;i++){const start=performance.now();await s.dashboard({platformAdmin:admin},{days:30});ms.push(+(performance.now()-start).toFixed(2));}console.log(JSON.stringify({kind:'authorized analytics service, not HTTP',ms}));}finally{await db.$disconnect();}
