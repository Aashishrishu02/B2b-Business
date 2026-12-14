import {useCallback,useMemo} from 'react';
import {platformApi,tenantApi} from '../api/client';
import {useAuth} from '../contexts/auth-context';
import {usePlatformAuth} from '../contexts/platform-auth-context';
export function useNotificationApi(){
 const {admin,selectBusiness}=usePlatformAuth(),{activeOrg,user}=useAuth();const org=activeOrg?.organization.id;
 const isAdmin=Boolean(admin);
 const identity=admin?'platform:'+admin.id:user&&org?'user:'+user.id+':'+org:'';
 const api=isAdmin?platformApi:tenantApi,base=isAdmin?'/platform/notifications':'/notifications';
 const config=useMemo(()=>isAdmin?{}:{headers:{'x-organization-id':org||''}},[isAdmin,org]);
 const get=useCallback(async(path='',params?:object,signal?:AbortSignal)=>(await api.get(base+path,{...config,params,signal})).data.data,[api,base,config]);
 const patch=useCallback(async(path:string,data:unknown)=>(await api.patch(base+path,data,config)).data.data,[api,base,config]);
 const readAll=useCallback(async()=>api.post(base+'/read-all',{},config),[api,base,config]);
 const open=useCallback(async(id:string)=>{const d=await get('/'+id+'/action');if(isAdmin&&d.organizationId)selectBusiness(d.organizationId,d.locationId||null);return d.url as string;},[get,isAdmin,selectBusiness]);
 return {identity,get,patch,readAll,open};
}
export interface NotificationItem {id:string;title:string;body:string;category:string;severity:string;readAt:string|null;createdAt:string;organizationId:string|null;locationId:string|null;}
