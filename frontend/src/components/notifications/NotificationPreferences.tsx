import {useEffect,useState} from 'react';
import {useNotificationApi} from '../../hooks/useNotifications';
type Settings={inApp:boolean;email:boolean;importantOnly:boolean;categories:string[];mutedBusinessIds:string[];mutedLocationIds:string[]};
type Option={id:string;name:string};
export function NotificationPreferences(){
 const {identity,get,patch}=useNotificationApi();
 const [loadedScope,setLoadedScope]=useState('');
 const [settings,setSettings]=useState<Settings|null>(null);
 const [options,setOptions]=useState<{categories:string[];organizations:Option[];locations:Option[];permissions:string[]}>({categories:[],organizations:[],locations:[],permissions:[]});
 const [message,setMessage]=useState('');
 const [error,setError]=useState('');
 const [saving,setSaving]=useState(false);
 const [teamOwner,setTeamOwner]=useState('');
 const [teamSettings,setTeamSettings]=useState<Settings|null>(null);
 const [policy,setPolicy]=useState<{unansweredThreshold:number;ratingDrop:number}|null>(null);

 useEffect(()=>{
  if(!identity)return;
  let live=true;
  const controller=new AbortController();
  void Promise.all([get('/preferences',undefined,controller.signal),get('/options',undefined,controller.signal)])
   .then(([p,o])=>{
    if(!live||controller.signal.aborted)return;
    setLoadedScope(identity);
    setSettings(p.settings);
    setOptions(o);
    setMessage('');
    setError('');
    if(o.permissions.includes('notifications.manage_policies')){
     void get('/policies',undefined,controller.signal).then(d=>{if(live)setPolicy(d);}).catch(()=>{});
    }else{
     setPolicy(null);
    }
   })
   .catch(()=>{
    if(!live||controller.signal.aborted)return;
    setLoadedScope(identity);
    setSettings(null);
    setError('Notification preferences are not available for this account.');
   });
  return()=>{live=false;controller.abort();};
 },[identity,get]);

 const isCurrentScope=loadedScope===identity;
 const visibleSettings=isCurrentScope?settings:null;
 const visibleError=isCurrentScope?error:'';
 const save=async()=>{if(!visibleSettings)return;setSaving(true);setMessage('');setError('');try{await patch('/preferences',visibleSettings);setMessage('Notification preferences saved.');}catch{setError('Preferences could not be saved.');}finally{setSaving(false);}};
 const toggle=(key:'categories'|'mutedBusinessIds'|'mutedLocationIds',id:string)=>setSettings(s=>s?{...s,[key]:s[key].includes(id)?s[key].filter(v=>v!==id):[...s[key],id]}:s);

 return <section className="mx-auto max-w-4xl space-y-5 rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
  <div><h2 className="text-xl font-semibold text-gray-900">Notification preferences</h2><p className="mt-1 text-sm text-gray-500">Choose the activity you want to follow.</p></div>
  {visibleError&&<p role="alert" className="text-sm text-red-600">{visibleError}</p>}
  {message&&<p role="status" className="text-sm text-green-700">{message}</p>}
  {!visibleSettings&&!visibleError?<p>Loading preferences…</p>:visibleSettings&&<>
   <div className="space-y-3">{(['inApp','importantOnly','email'] as const).map(k=><label key={k} className="flex items-center gap-3 text-sm"><input type="checkbox" checked={visibleSettings[k]} onChange={e=>setSettings({...visibleSettings,[k]:e.target.checked})}/>{k==='inApp'?'In-app notifications':k==='importantOnly'?'Important alerts only':'Email notification preference'}</label>)}<p className="text-xs text-gray-500">Email delivery is unavailable and disabled. Your preference is saved for future availability.</p></div>
   <fieldset className="grid grid-cols-2 gap-3 border-t pt-4 sm:grid-cols-3"><legend className="mb-3 text-sm font-medium">Categories</legend>{options.categories.map(c=><label key={c} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={visibleSettings.categories.includes(c)} onChange={()=>toggle('categories',c)}/>{c==='AI'?'AI':c.charAt(0)+c.slice(1).toLowerCase()}</label>)}</fieldset>
   <p className="text-xs text-gray-500">Account security notices remain enabled while you have notification access. Business access and permission restrictions always apply.</p>
   <div className="grid gap-5 sm:grid-cols-2">{([['organizations','mutedBusinessIds','Mute businesses'],['locations','mutedLocationIds','Mute locations']] as const).map(([source,key,label])=><fieldset key={key} className="space-y-2"><legend className="mb-2 text-sm font-medium">{label}</legend>{!options[source].length&&<p className="text-xs text-gray-400">No authorized resources</p>}{options[source].map(o=><label key={o.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={visibleSettings[key].includes(o.id)} onChange={()=>toggle(key,o.id)}/><span className="break-words">{o.name}</span></label>)}</fieldset>)}</div>
   <button disabled={saving} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50" onClick={()=>void save()}>{saving?'Saving…':'Save preferences'}</button>
  </>}
  {isCurrentScope&&options.permissions.includes('notifications.manage_team')&&<div className="space-y-3 border-t pt-4"><h3 className="font-medium">Team notification settings</h3><p className="text-xs text-gray-500">Enter an authorized account reference from team management, such as user:account-id or platform:account-id.</p><div className="flex flex-wrap gap-2"><input aria-label="Team account reference" className="min-w-0 flex-1 rounded border px-3 py-2 text-sm" value={teamOwner} onChange={e=>{setTeamOwner(e.target.value);setTeamSettings(null);}}/><button className="rounded border px-3 py-2 text-sm" onClick={()=>void get('/team/'+encodeURIComponent(teamOwner)).then(setTeamSettings).catch(()=>setError('Team settings are unavailable for this account reference.'))}>Load settings</button></div>{teamSettings&&<><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={teamSettings.inApp} onChange={e=>setTeamSettings({...teamSettings,inApp:e.target.checked})}/>Allow in-app activity notifications</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={teamSettings.importantOnly} onChange={e=>setTeamSettings({...teamSettings,importantOnly:e.target.checked})}/>Important alerts only</label><button className="rounded border px-3 py-2 text-sm" onClick={()=>void patch('/team/'+encodeURIComponent(teamOwner),teamSettings).then(()=>setMessage('Team notification settings saved.')).catch(()=>setError('Team settings could not be saved.'))}>Save team settings</button></>}</div>}
  {isCurrentScope&&policy&&<div className="space-y-3 border-t pt-4"><h3 className="font-medium">Performance alert policies</h3><label className="block text-sm">Unanswered review threshold<input className="ml-3 w-24 rounded border p-2" type="number" min="1" max="10000" value={policy.unansweredThreshold} onChange={e=>setPolicy({...policy,unansweredThreshold:Number(e.target.value)})}/></label><label className="block text-sm">Rating decline threshold<input className="ml-3 w-24 rounded border p-2" type="number" min="0.1" max="5" step="0.1" value={policy.ratingDrop} onChange={e=>setPolicy({...policy,ratingDrop:Number(e.target.value)})}/></label><button className="rounded border px-3 py-2 text-sm" onClick={()=>void patch('/policies',policy).then(()=>setMessage('Alert policies saved.')).catch(()=>setError('Policies could not be saved.'))}>Save alert policies</button></div>}
 </section>;
}
export function NotificationSettingsPage(){return <div className="p-4 sm:p-6"><NotificationPreferences/></div>;}
