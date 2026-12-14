import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import pg from 'pg';import {connect} from './verification-cdp.mjs';
const c=await connect();const db=new pg.Client({connectionString:'postgresql://module11qa@127.0.0.1:16444/b2b_review_verification_20261212'});await db.connect();const actor=await c.ev(`JSON.parse(atob(localStorage.getItem('meridian_platform_access_token').split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).sub`);
const admin=(await db.query('select role from "PlatformAdmin" where id=$1',[actor])).rows[0];const orgs=(await db.query('select distinct "organizationId" id from "Location" order by 1')).rows;const [a,b]=orgs.map(o=>o.id);const base='/platform/organizations/'+a+'/reviews';const rows=[];const assignment=randomUUID(),grant=randomUUID();
const accessToken=await c.ev(`localStorage.getItem('meridian_platform_access_token')`);
async function get(path){const start=performance.now();const response=await fetch('http://localhost:5002/api/v1'+path,{headers:{Authorization:'Bearer '+accessToken}});const d=await response.json();const r={status:response.status,cache:response.headers.get('X-Read-Cache'),ms:performance.now()-start,count:d.meta?.total??(Array.isArray(d.data)?d.data.length:undefined),ids:Array.isArray(d.data)?d.data.map(i=>i.id):undefined};rows.push({path,...r});return r;}

try{
// Current browser token is genuine Google OAuth; guards reload the actor from local DB.
await db.query('update "PlatformAdmin" set role=$1 where id=$2',['PLATFORM_MANAGER',actor]);
await db.query('insert into "PlatformManagerBusinessAssignment" (id,"platformAdminId","organizationId","assignedByAdminId") values ($1,$2,$3,$2)',[assignment,actor,a]);
const initial=await get(base);assert.equal(initial.status,200);if(initial.cache==='HIT'){await new Promise(r=>setTimeout(r,3100));assert.equal((await get(base)).cache,'MISS');}else assert.equal(initial.cache,'MISS');const hit=await get(base);assert.equal(hit.cache,'HIT');assert.equal(hit.count,3);assert.deepEqual(hit.ids,initial.ids);
assert.equal((await get('/platform/organizations/'+b+'/reviews')).status,403);
const foreignLocation=(await db.query('select id from "Location" where "organizationId"=$1 limit 1',[b])).rows[0].id;
const foreign=await get(base+'?locationId='+foreignLocation);assert.ok(foreign.status===403||foreign.status===404||foreign.count===0);
const locs=(await db.query('select id from "Location" where "organizationId"=$1 order by id',[a])).rows;
for(const l of locs){assert.equal((await get(base+'?locationId='+l.id)).cache,'MISS');assert.equal((await get(base+'?locationId='+l.id)).cache,'HIT');}
await db.query('delete from "PlatformManagerBusinessAssignment" where id=$1',[assignment]);assert.equal((await get(base)).status,403);
await db.query('insert into "PlatformManagerBusinessAssignment" (id,"platformAdminId","organizationId","assignedByAdminId") values ($1,$2,$3,$2)',[assignment,actor,a]);
await db.query('insert into "PlatformPermissionGrant" (id,"platformAdminId","permissionKey",granted,"updatedByAdminId","updatedAt") values ($1,$2,$3,false,$2,CURRENT_TIMESTAMP)',[grant,actor,'reviews.view']);assert.equal((await get(base)).status,403);
await db.query('delete from "PlatformPermissionGrant" where id=$1',[grant]);
await new Promise(r=>setTimeout(r,3100));assert.equal((await get(base)).cache,'MISS');
console.log(JSON.stringify(rows,null,2));await fs.writeFile('documentation/performance/http-cache-verification.json',JSON.stringify(rows,null,2));
}finally{await db.query('delete from "PlatformPermissionGrant" where id=$1',[grant]);await db.query('delete from "PlatformManagerBusinessAssignment" where id=$1',[assignment]);await db.query('update "PlatformAdmin" set role=$1 where id=$2',[admin.role,actor]);await db.end();c.close();}
