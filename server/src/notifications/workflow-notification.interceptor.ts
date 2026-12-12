import {QuotaExceededException} from '../common/exceptions/app.exceptions.js';
import {Injectable,NestInterceptor,ExecutionContext,CallHandler,Logger} from '@nestjs/common';
import {from,concatMap,catchError} from 'rxjs';
import {randomUUID} from 'node:crypto';
import {PrismaService} from '../prisma/prisma.service.js';
import type {RequestWithContext} from '../common/types/auth.types.js';
@Injectable()
export class WorkflowNotificationInterceptor implements NestInterceptor {
 constructor(readonly db:PrismaService){}
 intercept(context:ExecutionContext,next:CallHandler){const r=context.switchToHttp().getRequest<RequestWithContext>();return next.handle().pipe(concatMap(value=>from(this.record(r,value,false).then(()=>value))),catchError(error=>from(this.record(r,undefined,true,error?.status,error instanceof QuotaExceededException).then(()=>{throw error;}))));}
 async record(r:RequestWithContext,value:unknown,failed:boolean,status?:number,quota=false){
  if(!quota&&failed&&[401,403,404].includes(status||0))return;
  const path=r.originalUrl.split('?')[0],body=r.body||{},v=value as Record<string,any>|undefined;let category='',title='',severity='INFO';
  const media=path.includes('media-studio')||path.includes('/assets/');const posts=path.includes('/studio/');const report=path.includes('advanced-analytics/export');
  if(quota){category='AI';title='AI usage limit reached';severity='WARNING';}
  else if(media){category='MEDIA';if(path.endsWith('/upload'))title=failed?'Media upload failed':'Media upload completed';else if(path.endsWith('/ai/generate'))title=failed||!v?.generated?'AI image generation unavailable or failed':'AI image generated';else if(path.endsWith('/publish'))title='Google media publishing blocked';else if(path.endsWith('/google/sync'))title='Google media synchronization unavailable';}
  else if(posts){category='POSTS';if(path.endsWith('/action')){const titles:Record<string,string>={submit:'Post submitted for approval',approve:'Post approved',reject:'Post rejected',schedule:'Post scheduled',cancel:'Scheduled post cancelled',publish:'Google post publishing blocked'};title=titles[body.action];if(failed&&body.action!=='publish')title='Post action failed';}else if(path.endsWith('/ai/text'))title=failed?'AI post generation failed':'AI post generated';else if(path.endsWith('/ai/images'))title=failed||!v?.generated?'AI image generation unavailable or failed':'AI image generated';}
  else if(report){category='REPORTS';title=failed?'Report generation failed':'Report generation completed';}
  if(!title||r.method==='GET'&&!report)return;
  if(v?.duplicate)return;
  if(failed||/blocked|unavailable|failed/.test(title))severity='WARNING';
  const org=String(r.params.org||body.organizationId||r.query.organizationId||r.organizationContext?.organizationId||'')||null,loc=String(r.params.loc||body.locationId||r.query.locationId||'')||null;
  try{await this.db.auditLog.create({data:{actorType:r.platformAdmin?'PLATFORM_ADMIN':'USER',userId:r.user?.id,platformAdminId:r.platformAdmin?.id,organizationId:org,action:'NOTIFY_'+category,resourceType:category,resourceId:v?.id||randomUUID(),metadata:{category,title,severity,locationId:loc,...(report?{recipientUserId:r.user?.id||null,recipientAdminId:r.platformAdmin?.id||null}:{})}}});}catch{Logger.error('Notification workflow event could not be persisted','Notifications');}
 }
}
