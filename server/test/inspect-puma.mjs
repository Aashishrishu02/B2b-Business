import pg from 'pg';
const db=new pg.Client({connectionString:'postgresql://module11qa@127.0.0.1:16444/b2b_review_verification_20261212'});await db.connect();
try{
const orgs=(await db.query('select id,name,slug,type,status,notes,"createdAt" from "Organization" where lower(name)=$1',['puma'])).rows;
for(const org of orgs){const counts={};const tables=(await db.query(`select table_name from information_schema.columns where table_schema='public' and column_name='organizationId'`)).rows;for(const {table_name:t} of tables){counts[t]=Number((await db.query('select count(*) from "'+t.replaceAll('"','""')+'" where "organizationId"=$1',[org.id])).rows[0].count);}
const logs=(await db.query('select action,"resourceType","resourceId",metadata,"createdAt" from "AuditLog" where "organizationId"=$1 or "resourceId"=$1::text order by "createdAt" asc limit 15',[org.id])).rows;
const locations=(await db.query('select id,name,"googleLocationId" from "Location" where "organizationId"=$1',[org.id])).rows;
console.log(JSON.stringify({org,counts,logs,locations},null,2));}
}finally{await db.end();}
