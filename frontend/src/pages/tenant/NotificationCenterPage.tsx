import {useCallback,useEffect,useMemo,useState} from 'react';
import {useNavigate,Link} from 'react-router-dom';
import {useNotificationApi,type NotificationItem} from '../../hooks/useNotifications';
import {buildSwrKey,isSwrFresh,readSwrCache,writeSwrCache} from '../../lib/query-cache';

type Option={id:string;name:string;organizationId?:string};

const BASE_POLL_MS=20_000;
const MAX_BACKOFF_MS=120_000;

export function NotificationCenterPage(){
 const {identity,get,patch,readAll,open}=useNotificationApi(),navigate=useNavigate();
 const [filter,setFilter]=useState('all'),[org,setOrg]=useState(''),[loc,setLoc]=useState(''),[category,setCategory]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[page,setPage]=useState(1);
 const queryKey=useMemo(()=>JSON.stringify({identity,filter,org,loc,category,from,to,page}),[identity,filter,org,loc,category,from,to,page]);
 const [loadedKey,setLoadedKey]=useState('');
 const [items,setItems]=useState<NotificationItem[]>([]),[total,setTotal]=useState(0),[unread,setUnread]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [optionsState,setOptionsState]=useState<{identity:string;organizations:Option[];locations:Option[];categories:string[]}>({identity:'',organizations:[],locations:[],categories:[]});

 const load=useCallback(async(signal?:AbortSignal)=>{const d=await get('',{filter,organizationId:org||undefined,locationId:loc||undefined,category:category||undefined,from:from||undefined,to:to||undefined,page,limit:20},signal);return d;},[get,filter,org,loc,category,from,to,page]);

 useEffect(()=>{
  if(!identity)return;
  let live=true,pending=false,failures=0;
  let timerId:number|null=null;
  let controller:AbortController|null=null;

  const swrKey=buildSwrKey('notifications-center',[identity,filter,org,loc,category,from,to,page]);
  const cached=readSwrCache<{items:NotificationItem[];total:number;unreadCount:number}>(swrKey);

  const schedule=(ms:number)=>{
   if(!live)return;
   if(timerId!==null)window.clearTimeout(timerId);
   timerId=window.setTimeout(()=>{void poll();},ms);
  };

  const poll=async()=>{
   if(!live||!identity||pending)return;
   if(document.hidden){schedule(BASE_POLL_MS);return;}
   pending=true;
   controller?.abort();
   const currentController=new AbortController();
   controller=currentController;
   try{
    const d=await load(currentController.signal);
    if(!live||currentController.signal.aborted)return;
    failures=0;
    writeSwrCache(swrKey,{items:d.items,total:d.total,unreadCount:d.unreadCount});
    setLoadedKey(queryKey);
    setItems(d.items);
    setTotal(d.total);
    setUnread(d.unreadCount);
    setError('');
    schedule(BASE_POLL_MS);
   }catch(e:unknown){
    if(!live||currentController.signal.aborted)return;
    const status=(e as {response?:{status?:number}}|null)?.response?.status;
    if(status===403||status===401){
     setLoadedKey(queryKey);
     setItems([]);
     setTotal(0);
     setUnread(0);
     setError('You do not have access to notifications.');
     return;
    }
    setLoadedKey(prev=>{
     if(prev!==queryKey){
      setItems([]);
      setTotal(0);
      setUnread(0);
     }
     return queryKey;
    });
    failures+=1;
    setError(status&&status>=500?'Notifications could not be refreshed (server error). Retrying shortly.':'Notifications could not be loaded. Please retry.');
    schedule(Math.min(MAX_BACKOFF_MS,BASE_POLL_MS*Math.pow(2,Math.min(failures-1,3))));
   }finally{
    pending=false;
   }
  };

  if(cached){
   void Promise.resolve().then(()=>{
    if(!live)return;
    setLoadedKey(queryKey);
    setItems(cached.data.items);
    setTotal(cached.data.total);
    setUnread(cached.data.unreadCount);
    setError('');
   });
  }
  if(cached&&isSwrFresh(cached))schedule(BASE_POLL_MS);else void poll();
  return()=>{live=false;if(timerId!==null)window.clearTimeout(timerId);controller?.abort();};
 },[identity,load,queryKey,filter,org,loc,category,from,to,page]);

 useEffect(()=>{
  if(!identity)return;
  let live=true;
  const controller=new AbortController();
  void get('/options',undefined,controller.signal)
   .then(d=>{if(live&&!controller.signal.aborted)setOptionsState({identity,...d});})
   .catch(()=>{});
  return()=>{live=false;controller.abort();};
 },[identity,get]);

 const mutate=async(id:string,action:string)=>{setBusy(true);try{if(id==='all')await readAll();else await patch('/'+id,{action});const d=await load();setLoadedKey(queryKey);setItems(d.items);setTotal(d.total);setUnread(d.unreadCount);setError('');}catch{setError('The action could not be completed. Refresh and try again.');}finally{setBusy(false);}};

 const loading=Boolean(identity)&&loadedKey!==queryKey;
 const visibleItems=loadedKey===queryKey?items:[];
 const visibleTotal=loadedKey===queryKey?total:0;
 const visibleUnread=loadedKey===queryKey?unread:0;
 const options=optionsState.identity===identity?optionsState:{organizations:[],locations:[],categories:[]};
 const field='min-w-0 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700';

 return <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div><h1 className="text-2xl font-semibold text-gray-900">Notifications</h1><p className="mt-1 text-sm text-gray-500">{visibleUnread} unread · Activity and alerts across your authorized workspaces</p></div>
   <div className="flex gap-3 text-sm"><Link className="rounded-lg border px-3 py-2" to="/settings/notifications">Preferences</Link><button className="rounded-lg bg-indigo-600 px-3 py-2 text-white disabled:opacity-50" disabled={busy||!visibleUnread} onClick={()=>void mutate('all','read')}>Mark all as read</button></div>
  </div>
  <div className="flex gap-1 border-b border-gray-200" role="tablist" aria-label="Notification filters">{['all','unread','important'].map(f=><button role="tab" aria-selected={filter===f} className={'px-4 py-3 text-sm capitalize '+(filter===f?'border-b-2 border-indigo-600 font-medium text-indigo-600':'text-gray-500')} key={f} onClick={()=>{setFilter(f);setPage(1);}}>{f}</button>)}</div>
  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
   <select aria-label="Business" className={field} value={org} onChange={e=>{setOrg(e.target.value);setLoc('');setPage(1);}}><option value="">All authorized businesses</option>{options.organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select>
   <select aria-label="Location" className={field} value={loc} onChange={e=>{setLoc(e.target.value);setPage(1);}}><option value="">All authorized locations</option>{options.locations.filter(l=>!org||l.organizationId===org).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select>
   <select aria-label="Category" className={field} value={category} onChange={e=>{setCategory(e.target.value);setPage(1);}}><option value="">All categories</option>{options.categories.map(c=><option key={c}>{c}</option>)}</select>
   <label className="text-xs text-gray-500">From<input aria-label="From date" className={field+' block w-full'} type="date" value={from} onChange={e=>{setFrom(e.target.value);setPage(1);}}/></label>
   <label className="text-xs text-gray-500">To<input aria-label="To date" className={field+' block w-full'} type="date" value={to} onChange={e=>{setTo(e.target.value);setPage(1);}}/></label>
  </div>
  {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
  <section aria-label="Notification list" className="overflow-hidden rounded-xl border border-gray-200 bg-white">
   {loading?<p className="p-10 text-center text-sm text-gray-500">Loading notifications…</p>:!visibleItems.length?<div className="p-12 text-center"><h2 className="font-medium">No notifications</h2><p className="mt-2 text-sm text-gray-500">New activity matching these filters will appear here.</p></div>:visibleItems.map(n=><article key={n.id} className={'flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-start sm:justify-between '+(!n.readAt?'bg-indigo-50/30':'')}><div className="min-w-0 flex-1"><div className="mb-2 flex flex-wrap gap-2 text-[11px]"><span className="rounded bg-gray-100 px-2 py-1 text-gray-600">{n.category}</span><span className={'rounded px-2 py-1 '+(['WARNING','CRITICAL'].includes(n.severity)?'bg-amber-100 text-amber-800':'bg-indigo-50 text-indigo-700')}>{n.severity}</span>{!n.readAt&&<span className="py-1 font-medium text-indigo-600">Unread</span>}</div><button className="break-words text-left text-sm font-semibold text-gray-900 hover:text-indigo-600" onClick={()=>void open(n.id).then(url=>navigate(url)).catch(()=>setError('You no longer have access to this resource.'))}>{n.title}</button><p className="mt-1 text-sm text-gray-500">{n.body}</p><time className="mt-2 block text-xs text-gray-400">{new Date(n.createdAt).toLocaleString()}</time></div><div className="flex shrink-0 gap-3 text-xs text-gray-600"><button disabled={busy} onClick={()=>void mutate(n.id,n.readAt?'unread':'read')}>{n.readAt?'Mark unread':'Mark read'}</button><button disabled={busy} onClick={()=>void mutate(n.id,'archive')}>Archive</button></div></article>)}
  </section>
  <div className="flex items-center justify-between text-sm text-gray-500"><span>{visibleTotal} notifications · Page {page} of {Math.max(1,Math.ceil(visibleTotal/20))}</span><div className="flex gap-3"><button disabled={page===1||loading} className="disabled:opacity-40" onClick={()=>setPage(v=>v-1)}>Previous</button><button disabled={page*20>=visibleTotal||loading} className="disabled:opacity-40" onClick={()=>setPage(v=>v+1)}>Next</button></div></div>
 </div>;
}
