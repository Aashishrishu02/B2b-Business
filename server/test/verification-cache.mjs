import 'reflect-metadata';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import Redis from 'ioredis';
import {lastValueFrom,of,throwError} from 'rxjs';
import {ReadCacheInterceptor} from '../dist/common/interceptors/read-cache.interceptor.js';
const redis=new Redis('redis://127.0.0.1:16446/12');await new Promise(r=>redis.once('ready',r));
const namespace='b2b:verification:'+Date.now();Object.assign(process.env,{READ_CACHE_ENABLED:'true',READ_CACHE_NAMESPACE:namespace,READ_CACHE_TTL_SECONDS:'1'});
let grants=['business-a'];let denied=false;let calls=0;
const interceptor=new ReadCacheInterceptor({getClient:()=>redis},{resolvePlatformAccessScope:async()=>{if(denied)throw Error('Access revoked');return {assignedBusinessIds:grants};}});
const request={method:'GET',originalUrl:'/api/v1/platform/organizations/business-a/reviews',platformAdmin:{id:'actor-a',role:'PLATFORM_MANAGER'}};
async function read(change={},fail=false){const headers={};const req={...request,...change};const ctx={switchToHttp:()=>({getRequest:()=>req,getResponse:()=>({setHeader:(k,v)=>headers[k]=v})})};const value=await lastValueFrom(interceptor.intercept(ctx,{handle:()=>{calls++;return fail?throwError(()=>Error('partial mutation')):of({scope:req.originalUrl,sequence:calls});}}));return {value,cache:headers['X-Read-Cache']};}
const results=[];function check(name,fn){return Promise.resolve().then(fn).then(()=>results.push({name,passed:true}));}
try{
await check('MISS then HIT',async()=>{assert.equal((await read()).cache,'MISS');assert.equal((await read()).cache,'HIT');assert.equal(calls,1);});
await check('business isolation',async()=>assert.equal((await read({originalUrl:'/api/v1/platform/organizations/business-b/reviews'})).cache,'MISS'));
await check('location isolation',async()=>{assert.equal((await read({originalUrl:request.originalUrl+'?locationId=one'})).cache,'MISS');assert.equal((await read({originalUrl:request.originalUrl+'?locationId=two'})).cache,'MISS');});
await check('actor isolation',async()=>assert.equal((await read({platformAdmin:{id:'actor-b',role:'PLATFORM_MANAGER'}})).cache,'MISS'));
await check('tenant requests bypass platform cache',async()=>assert.equal((await read({platformAdmin:undefined})).cache,undefined));
await check('permission fingerprint changes invalidate',async()=>{grants=[];assert.equal((await read()).cache,'MISS');grants=['business-a'];});
await check('permission resolution failure rejects cached data',async()=>{denied=true;await assert.rejects(read(),/Access revoked/);denied=false;});
await check('successful mutation invalidation',async()=>{await read({method:'PATCH'});assert.equal((await read()).cache,'MISS');});
await check('failed partial mutation invalidation',async()=>{await assert.rejects(read({method:'PATCH'},true));assert.equal((await read()).cache,'MISS');});
await check('synchronization epoch invalidation',async()=>{await redis.incr(namespace+':epoch');assert.equal((await read()).cache,'MISS');});
await check('TTL expiration',async()=>{await new Promise(r=>setTimeout(r,1100));assert.equal((await read()).cache,'MISS');});
await check('Redis command failure fallback',async()=>{const get=redis.get;redis.get=async()=>{throw Error('isolated fault');};assert.equal((await read()).cache,undefined);redis.get=get;});
await check('Redis disconnected fallback',async()=>{redis.disconnect();assert.equal((await read()).cache,undefined);});
console.log(JSON.stringify(results,null,2));await fs.writeFile('documentation/performance/cache-isolation-verification.json',JSON.stringify(results,null,2));
}finally{redis.disconnect();}
