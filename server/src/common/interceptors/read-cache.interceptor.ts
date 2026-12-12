import { Injectable, type NestInterceptor, type ExecutionContext, type CallHandler } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { catchError, defer, from, of, switchMap, throwError } from 'rxjs';
import { RedisService } from '../../queue/redis.service.js';
import { PermissionsService } from '../../permissions/permissions.service.js';
import type { RequestWithContext } from '../types/auth.types.js';

// Deliberately limited to platform routes with controller authorization guards.
@Injectable()
export class ReadCacheInterceptor implements NestInterceptor {
 constructor(private redis:RedisService,private permissions:PermissionsService){}
 intercept(context:ExecutionContext,next:CallHandler){
  if(process.env.READ_CACHE_ENABLED !== 'true') return next.handle();
  const r=context.switchToHttp().getRequest<RequestWithContext>();
  const response=context.switchToHttp().getResponse();
  const client=this.redis.getClient(),prefix=process.env.READ_CACHE_NAMESPACE||'b2b:read:v1';
  const available=()=>client.status==='ready';
  const eligible=/^\/api\/v1\/platform\/(overview|locations|google-connections|users|permissions\/catalog|organizations(?:\/[^/?]+(?:\/(reviews|locations|analytics))?)?)(\?|$)/.test(r.originalUrl);
  const invalidate=async()=>{if(available())await client.incr(prefix+':epoch').catch(()=>undefined);};
  if(r.method!=='GET')return defer(invalidate).pipe(switchMap(()=>next.handle().pipe(
   switchMap(value=>from(invalidate()).pipe(switchMap(()=>of(value)))),
   catchError(error=>from(invalidate()).pipe(switchMap(()=>throwError(()=>error)))),
  )));
  if(!eligible||!r.platformAdmin||!available())return next.handle();
  return defer(async()=>{
   // Guards have already run; re-read current grants/assignments before any cache hit.
   const a=r.platformAdmin!;const scope=await this.permissions.resolvePlatformAccessScope(a.id,a.role);
   let epoch:string|null;
   try{epoch=await client.get(prefix+':epoch');}catch{return {key:null,raw:null};}
   const digest=createHash('sha256').update(JSON.stringify([a.id,a.role,scope,r.originalUrl,epoch])).digest('hex');
   const key=prefix+':'+digest;
   let raw:string|null;
   try{raw=await client.get(key);}catch{return {key:null,raw:null};}
   response.setHeader('X-Read-Cache',raw?'HIT':'MISS');
   return {key,raw};
  }).pipe(switchMap(({key,raw})=>{
   if(raw){try{return of(JSON.parse(raw));}catch{ /* malformed entry: database fallback */ }}
   return next.handle().pipe(switchMap(value=>from((async()=>{
    const ttl=Math.max(1,Math.min(60,Number(process.env.READ_CACHE_TTL_SECONDS)||15));
    if(key)await client.set(key,JSON.stringify(value),'EX',ttl).catch(()=>undefined);return value;
   })())));
  }));
 }
}
