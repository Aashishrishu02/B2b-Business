import {useCallback,useContext,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {platformApi,tenantApi} from '../../api/client';
import { extractApiError } from '../../api/errors';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useDebouncedSearch } from '../../hooks/useDebouncedSearch';
import { useStudioLocation, type StudioProps } from '../../hooks/useBusinessLocations';
import { LoadingState } from '../../components/ui/LoadingState';
import {replyPublishingApi} from '../../api/reply-publishing.api';
import {PlatformAuthContext} from '../../contexts/platform-auth-context';
import {useToast} from '../../components/ui/toast-context';
import {uploadStudioMedia} from '../../api/media.api';
import {compressImageToLimit,inspectImageFile,type SupportedImageMime} from '../../lib/image-upload';
import {optimizeImageUrl} from '../../lib/image-url';
import {buildSwrKey,getCachedImageUrl,invalidateSwrPrefix,readSwrCache,setCachedImageUrl,subscribeSwrInvalidation,writeSwrCache} from '../../lib/query-cache';
import './posts-studio.css';
import './media-studio.css';

interface MediaAssetItem {
  id: string;
  filename: string;
  source?: string;
  remote?: boolean;
  attachedToPost?: boolean;
  studioStatus?: string;
  approvalStatus?: string;
  publishStatus?: string;
  storageProvider?: string;
  publicUrl?: string | null;
  googleUrl?: string | null;
  thumbnailUrl?: string | null;
  googleMediaName?: string | null;
  mediaFormat?: string | null;
  category?: string | null;
  contentCachedAt?: string | null;
  size: number;
  createdAt: string;
  duplicate?: boolean;
  metadata?: {
    category?: string;
    googleCategory?: string;
    approvalStatus?: string;
    publishStatus?: string;
    googleMediaName?: string | null;
    googleUrl?: string | null;
    remoteVerifiedAt?: string | null;
    publicUrl?: string | null;
    history?: Array<{ at?: string; action?: string }>;
  };
}

interface MediaStats {
  total?: number;
  uploaded?: number;
  ai?: number;
  google?: number;
  bytes?: number;
}

interface MediaLibraryPayload {
  items: MediaAssetItem[];
  stats: MediaStats;
  categories: string[];
  storage?: { provider?: string; persistent?: boolean; ephemeralWarning?: string | null };
  publishingGate?: { effectiveEnabled?: boolean; envEnabled?: boolean; configEnabled?: boolean; reason?: string | null };
  emergencyStop?: { active?: boolean; reason?: string | null };
  sync?: { message?: string };
}

interface BrandAssetsConfig {
  primaryColor?: string;
  secondaryColor?: string;
  logoAssetId?: string;
  coverAssetId?: string;
  templateAssetIds?: string[];
}

type UploadQueueState = 'Queued' | 'Validating' | 'Uploading' | 'Processing' | 'Completed' | 'Duplicate — reused' | 'Failed' | 'Cancelled';

interface UploadQueueItem {
  id: string;
  file: File;
  name: string;
  sizeBytes: number;
  category: string;
  progress: number;
  state: UploadQueueState;
  preview: string;
  error?: string;
  oversized?: boolean;
  normalizedMime?: SupportedImageMime;
  savedAssetId?: string;
}

const MAX_CONCURRENT_UPLOADS = 2;
const COMPLETED_DISMISS_MS = 3500;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface EditorSettings {
  rotate: number;
  flipX: boolean;
  flipY: boolean;
  width: number;
  height: number;
  brightness: number;
  contrast: number;
  crop: number;
}

function getApiErrMsg(err: unknown): string {
  const apiErr = extractApiError(err);
  if (apiErr.isForbidden && !apiErr.message) {
    return 'You do not have permission to perform this action on this location.';
  }
  return apiErr.message || 'Request failed';
}

function unwrapData<T>(r: { data: { data: T } }): T {
  return r.data.data;
}

const presets=['Business promotional banner','Product promotion','Service promotion','Festival greeting','Special offer','Event announcement','Business advertisement','Custom creative'];

export function MediaStudio(props: StudioProps) {
  const location = useStudioLocation(props);
  return <MediaWorkspace key={location.loc} {...location} />;
}

function MediaWorkspace({
  businessId, tenant, loc, setLoc, locations, locationsLoading, locationError,
}: ReturnType<typeof useStudioLocation>) {
 const api=tenant?tenantApi:platformApi,navigate=useNavigate();
 const toast=useToast();
 const platformAdmin=useContext(PlatformAuthContext)?.admin;
 const isSuperAdmin=!tenant&&platformAdmin?.role==='SUPER_ADMIN';
 const [initialLibrary] = useState(() => readSwrCache<{data: MediaLibraryPayload}>(
   buildSwrKey('media-library', [businessId, loc, '', '', '', 'date', tenant]),
 )?.data.data);
 const [data,setData]=useState<MediaLibraryPayload>(() => initialLibrary
   ? { ...initialLibrary, publishingGate: undefined }
   : {items:[],stats:{},categories:[]});
 const [libraryLoading,setLibraryLoading]=useState(!initialLibrary && Boolean(loc));
 const [tab,setTab]=useState('Library');
 const [view,setView]=useState('grid');
 const [searchInput,setSearch]=useState('');
 const search=useDebouncedSearch(searchInput);
 const [source,setSource]=useState('');
 const [category,setCategory]=useState('');
 const [uploadCategory,setUploadCategory]=useState('Other');
 const [autoOptimize,setAutoOptimize]=useState(true);
 const [sort,setSort]=useState('date');
 const [selected,setSelected]=useState<string[]>([]);
 const [preview,setPreview]=useState<MediaAssetItem|null>(null);
 const [urls,setUrls]=useState<Record<string,string>>({});
 const [uploads,setUploads]=useState<UploadQueueItem[]>([]);
 const [savingEdit,setSavingEdit]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [brandDraft, setBrand] = useState<BrandAssetsConfig | null>(null);
 const [prompt,setPrompt]=useState('');
 const [preset,setPreset]=useState(presets[0]);
 const [style,setStyle]=useState('Modern editorial');
 const [ratio,setRatio]=useState('Square');
 const [generated,setGenerated]=useState('');
 const [genHistory,setGenHistory]=useState<Array<{at:string;status:string;prompt:string}>>([]);
 const [edit,setEdit]=useState<MediaAssetItem|null>(null);
 const [settings,setSettings]=useState<EditorSettings>({rotate:0,flipX:false,flipY:false,width:1080,height:1080,brightness:100,contrast:100,crop:100});
 const [googleCategory,setGoogleCategory]=useState('ADDITIONAL');
 const [cardGoogleCategories,setCardGoogleCategories]=useState<Record<string,string>>({});
 const [confirmGoogleDelete,setConfirmGoogleDelete]=useState(false);
 const [publishingId,setPublishingId]=useState<string|null>(null);
 const [busyAssetId,setBusyAssetId]=useState<string|null>(null);
 const [confirmPublishId,setConfirmPublishId]=useState<string|null>(null);
 const [confirmDeleteId,setConfirmDeleteId]=useState<string|null>(null);
 const [confirmBatchDelete,setConfirmBatchDelete]=useState(false);
 const [moreMenuId,setMoreMenuId]=useState<string|null>(null);
 const [dragOver,setDragOver]=useState(false);
 const [gateUpdating,setGateUpdating]=useState(false);
 const canvas=useRef<HTMLCanvasElement>(null);
 const fileInputRef=useRef<HTMLInputElement>(null);
 const controllers=useRef<Record<string,AbortController>>({});
 const dismissTimers=useRef<Record<string,ReturnType<typeof setTimeout>>>({});
  const imageScope = buildSwrKey('studio-images', [businessId, loc, tenant]);
 const base=`${tenant?'':'/platform'}/media-studio/${businessId}/${loc}`;

 // Filters only affect library items. Keep unsaved brand edits across revalidation.
 const details = useAsyncQuery(
   async () => {
     const [profile, status] = await Promise.all([
       api.get(base + '/brand/profile'),
       api.get(base + '/ai/status'),
     ]);
     return {
       brand: unwrapData<{ data?: BrandAssetsConfig }>(profile)?.data ?? {},
       provider: unwrapData<{ configured?: boolean; message?: string }>(status),
     };
   },
   [base],
   { enabled: Boolean(loc), cacheKey: 'media-settings' },
 );
 const brand: BrandAssetsConfig = brandDraft ?? details.data?.brand ?? {};
 const provider = details.data?.provider ?? { configured: false };
 const libKey = buildSwrKey('media-library', [businessId, loc, search, source, category, sort, tenant]);
 const activeKey = useRef(libKey);
 const readVersion = useRef<symbol | null>(null);
 useLayoutEffect(() => {
   activeKey.current = libKey;
   return () => {
     activeKey.current = null;
     readVersion.current = null;
   };
 }, [libKey]);

 const permissions = useAsyncQuery(
   async () => unwrapData<string[]>(await api.get(base + '/permissions')),
   [base],
   { enabled: Boolean(loc), live: true },
 );
 const can = (permission: string) => Boolean(permissions.data?.includes(permission));
 useEffect(()=>{
  const activeControllers=controllers.current;
  const activeTimers=dismissTimers.current;
  return()=>{
   Object.values(activeControllers).forEach(c=>c.abort());
   Object.values(activeTimers).forEach(t=>clearTimeout(t));
  };
 },[]);

 const patchMediaItems=useCallback((
  updater:(items:MediaAssetItem[])=>MediaAssetItem[],
  statsUpdater?:(stats:MediaStats,nextItems:MediaAssetItem[],prevItems:MediaAssetItem[])=>MediaStats,
 )=>{
  if (!libKey || activeKey.current !== libKey) return;
  setData(prev=>{
   const prevItems=prev.items||[];
   const nextItems=updater(prevItems);
   const nextStats=statsUpdater
    ?statsUpdater(prev.stats||{},nextItems,prevItems)
    :!search&&!source&&!category
     ?{
       total:nextItems.length,
       uploaded:nextItems.filter(a=>!a.remote&&a.source!=='AI'&&a.source!=='GOOGLE').length,
       ai:nextItems.filter(a=>a.source==='AI').length,
       google:nextItems.filter(a=>Boolean(a.remote||a.source==='GOOGLE')).length,
       bytes:nextItems.reduce((sum,a)=>sum+(Number(a.size)||0),0),
      }
     :prev.stats;
   const nextData={...prev,items:nextItems,stats:nextStats};
   writeSwrCache(libKey, { data: { ...nextData, publishingGate: undefined } });
   return nextData;
  });
 },[libKey, search, source, category]);

 // Only the current server response may supply a publishing decision.
 const load = useCallback(async () => {
   if (!loc || !libKey || activeKey.current !== libKey) return;
   const version = Symbol();
   readVersion.current = version;
   setData(prev => prev.publishingGate ? { ...prev, publishingGate: undefined } : prev);
   try {
     const res = await api.get(base, { params: { search, source, category, sort } });
     if (version !== readVersion.current) return;
     const next = unwrapData<MediaLibraryPayload>(res);
     writeSwrCache(libKey, { data: { ...next, publishingGate: undefined } });
     setData(next);
     setError('');
   } catch (err) {
     if (version === readVersion.current) setError(getApiErrMsg(err));
     throw err;
   } finally {
     if (version === readVersion.current) setLibraryLoading(false);
   }
 }, [api, base, loc, libKey, search, source, category, sort]);

 useEffect(() => {
   if (!loc || !libKey) return;
   let active = true;
   const refresh = () => {
     if (active && !document.hidden) void load().catch(() => undefined);
   };
   queueMicrotask(() => {
     if (!active) return;
     const cached = readSwrCache<{ data: MediaLibraryPayload }>(libKey);
     setLibraryLoading(!cached);
     setPreview(null);
     setSelected([]);
     setConfirmPublishId(null);
     setData(cached?.data.data ?? { items: [], stats: {}, categories: [] });
     void load().catch(() => undefined);
   });
   const unsubscribe = subscribeSwrInvalidation(fragment => {
     if (fragment === 'media-library') refresh();
   });
   document.addEventListener('visibilitychange', refresh);
   window.addEventListener('online', refresh);
   return () => {
     active = false;
     unsubscribe();
     document.removeEventListener('visibilitychange', refresh);
     window.removeEventListener('online', refresh);
   };
 }, [loc, libKey, load]);

 useEffect(()=>{
  let active=true;
  const controller=new AbortController();
  const items=data.items||[];
  void Promise.all(
   items.map(async(a)=>{
    if(a.remote){
     return [a.id,a.googleUrl||a.thumbnailUrl||''] as const;
    }
    if(a.publicUrl||a.metadata?.publicUrl){
     return [a.id,String(a.publicUrl||a.metadata?.publicUrl)] as const;
    }
    const cachedUrl=getCachedImageUrl(imageScope, a.id);
    if(cachedUrl){
     return [a.id,cachedUrl] as const;
    }
    try{
     const r=await api.get(base+'/'+a.id+'/file',{responseType:'blob',signal:controller.signal});
     const url=URL.createObjectURL(r.data);
     setCachedImageUrl(imageScope, a.id,url);
     return [a.id,url] as const;
    }catch{
     return [a.id,''] as const;
    }
   }),
  ).then(entries=>{
   if(!active||controller.signal.aborted)return;
   const next:Record<string,string>={};
   for(const [id,url] of entries){
    if(url)next[id]=url;
   }
   setUrls(next);
  });
  return()=>{
   active=false;
   controller.abort();
  };
 },[data,base,api,imageScope]);

 async function run(fn:()=>Promise<void>,assetId?:string){
  if(assetId)setBusyAssetId(assetId);
  setError('');
  try{
   await fn();
  }catch(e:unknown){
   const msg=getApiErrMsg(e);
   setError(msg);
   toast.error(msg);
  }finally{
   if(assetId)setBusyAssetId(cur=>cur===assetId?null:cur);
  }
 }
 async function enableMediaPublishingGate(){
  if(!isSuperAdmin)return;
  setGateUpdating(true);
  setError('');
  try{
   const controls=await replyPublishingApi.setControl('media',true,'Enabled manually from Media Studio');
   setData(prev=>({
    ...prev,
    publishingGate:controls.gates.media,
    emergencyStop:controls.emergencyStop,
   }));
   if(controls.gates.media.effectiveEnabled&&!controls.emergencyStop.active)toast.success('Live Google photo publishing enabled');
   else toast.info('Photo publishing settings saved. Live publishing remains paused.');
  }catch(e:unknown){
   const msg=getApiErrMsg(e);
   setError(msg);
   toast.error(msg);
  }finally{
   setGateUpdating(false);
  }
 }
 async function publishMedia(a:MediaAssetItem,selectedCategory:string){
  setPublishingId(a.id);
  setConfirmPublishId(null);
  try{
   const res=unwrapData<{asset:MediaAssetItem;verified:boolean}>(await api.post(base+'/'+a.id+'/publish',{category:selectedCategory,confirmed:true}));
   if(res.asset?.id){
    patchMediaItems(items=>items.map(item=>item.id===res.asset.id?{...item,...res.asset}:item));
   }else{
    await load();
   }
   invalidateSwrPrefix('studio-data');
   invalidateSwrPrefix('analytics');
   if(preview?.id===a.id)setPreview(res.asset);
   const msg=res.verified?'Photo published to Google & remotely verified':'Photo uploaded to Google';
   setNotice(msg);
   toast.success(msg);
  }finally{
   setPublishingId(cur=>cur===a.id?null:cur);
  }
 }
 async function mediaApprovalAction(a:MediaAssetItem,act:'submit'|'approve'|'reject'){
  const updated=unwrapData<MediaAssetItem>(await api.post(base+'/'+a.id+'/action',{action:act}));
  const nextStatus=String((updated.metadata as {approvalStatus?:string}|undefined)?.approvalStatus||(act==='submit'?'PENDING_APPROVAL':act==='approve'?'APPROVED':'REJECTED'));
  patchMediaItems(items=>items.map(it=>it.id===a.id?{...it,...updated,approvalStatus:nextStatus,metadata:{...it.metadata,...updated.metadata,approvalStatus:nextStatus}}:it));
  invalidateSwrPrefix('studio-data');
  toast.success(act==='submit'?'Submitted image for approval':act==='approve'?'Image approved for Google publishing':'Image approval rejected');
  setNotice(act==='submit'?'Submitted image for approval':act==='approve'?'Image approved':'Image returned to draft');
 }
 async function deleteSingleAsset(a:MediaAssetItem){
  await api.delete(base+'/'+a.id);
  setConfirmDeleteId(null);
  setMoreMenuId(null);
  setSelected(s=>s.filter(id=>id!==a.id));
  if(preview?.id===a.id)setPreview(null);
  patchMediaItems(items=>items.filter(item=>item.id!==a.id));
  invalidateSwrPrefix('studio-data');
  invalidateSwrPrefix('analytics');
  setNotice('Image deleted');
  toast.success('Image deleted');
 }
 function patchUpload(id:string,d:Partial<UploadQueueItem>){setUploads(v=>v.map(x=>x.id===id?{...x,...d}:x));}

 function dismissUpload(id:string){
  controllers.current[id]?.abort();
  delete controllers.current[id];
  if(dismissTimers.current[id]){
   clearTimeout(dismissTimers.current[id]);
   delete dismissTimers.current[id];
  }
  setUploads(v=>{
   const target=v.find(x=>x.id===id);
   if(target?.preview&&!target.savedAssetId){
    URL.revokeObjectURL(target.preview);
   }
   return v.filter(x=>x.id!==id);
  });
 }

 async function send(u:UploadQueueItem,forceOptimize?:boolean){
  if(!can('media.upload'))return;
  if(!loc){
   patchUpload(u.id,{state:'Failed',progress:0,error:'Select a location before uploading'});
   return;
  }
  if(dismissTimers.current[u.id]){
   clearTimeout(dismissTimers.current[u.id]);
   delete dismissTimers.current[u.id];
  }
  const abort=new AbortController();
  controllers.current[u.id]=abort;
  patchUpload(u.id,{state:'Validating',progress:5,error:undefined});
  try{
   const check=await inspectImageFile(u.file);
   if(abort.signal.aborted)throw new DOMException('Aborted','AbortError');
   let uploadFile=u.file;
   let sizeBytes=check.sizeBytes;
   if(!check.ok){
    if(check.oversized&&check.normalizedMime&&(forceOptimize??autoOptimize)){
     patchUpload(u.id,{state:'Validating',progress:12,normalizedMime:check.normalizedMime});
     uploadFile=await compressImageToLimit(u.file,check.normalizedMime);
     sizeBytes=uploadFile.size;
     patchUpload(u.id,{file:uploadFile,sizeBytes,oversized:false});
    }else{
     patchUpload(u.id,{
      state:'Failed',
      progress:0,
      oversized:Boolean(check.oversized),
      normalizedMime:check.normalizedMime,
      error:check.error||'Unsupported image file. PNG, JPEG or WebP up to 5 MB required.',
     });
     return;
    }
   }

   patchUpload(u.id,{state:'Uploading',progress:15,oversized:false});
   const a=await uploadStudioMedia<MediaAssetItem>(api,base+'/upload',{
     file:uploadFile,
     filename:uploadFile.name,
     category:u.category,
     signal:abort.signal,
     onProgress:pct=>{
      if(abort.signal.aborted)return;
      if(pct>=90){
       patchUpload(u.id,{state:'Processing',progress:94});
      }else{
       patchUpload(u.id,{state:'Uploading',progress:Math.max(15,pct)});
      }
     },
    });


   const resolvedUrl=a.publicUrl||a.metadata?.publicUrl||u.preview;
   if(resolvedUrl){
    setCachedImageUrl(imageScope, a.id,resolvedUrl);
    setUrls(prev=>({...prev,[a.id]:resolvedUrl}));
   }

   const finalState:UploadQueueState=a.duplicate?'Duplicate — reused':'Completed';
   patchUpload(u.id,{state:finalState,progress:100,savedAssetId:a.id,error:undefined});

   patchMediaItems(
    items=>{
     const matchesFilter=(!source||source===(a.source||'UPLOAD'))
      &&(!category||category===(a.category||a.metadata?.category||'Other'))
      &&(!search||a.filename.toLowerCase().includes(search.toLowerCase()));
     if(!matchesFilter)return items;
     return [a,...items.filter(x=>x.id!==a.id)];
    },
    (stats,_next,prevItems)=>{
     if(a.duplicate||prevItems.some(x=>x.id===a.id))return stats;
     const src=String(a.source||'UPLOAD');
     return {
      total:(stats.total||0)+1,
      uploaded:(stats.uploaded||0)+(src==='UPLOAD'?1:0),
      ai:(stats.ai||0)+(src==='AI'?1:0),
      google:(stats.google||0)+(a.remote||src==='GOOGLE'?1:0),
      bytes:(stats.bytes||0)+(Number(a.size)||0),
     };
    },
   );

   invalidateSwrPrefix('studio-data');
   invalidateSwrPrefix('analytics');
   void load().catch(()=>undefined);
   toast.success(a.duplicate?`${u.name} already in library — reused`:`Uploaded ${u.name}`);

   dismissTimers.current[u.id]=setTimeout(()=>{
    delete dismissTimers.current[u.id];
    setUploads(v=>v.filter(x=>x.id!==u.id));
   },COMPLETED_DISMISS_MS);
  }catch(e:unknown){
   if(abort.signal.aborted){
    patchUpload(u.id,{state:'Cancelled',progress:0,error:'Upload cancelled'});
   }else{
    patchUpload(u.id,{state:'Failed',progress:0,error:getApiErrMsg(e)});
   }
  }finally{
   delete controllers.current[u.id];
  }
 }

 function addFiles(files:FileList|null){
  if(!files||!files.length||!can('media.upload'))return;
  const targetCategory=uploadCategory||'Other';
  const list:UploadQueueItem[]=Array.from(files).map(file=>({
   id:crypto.randomUUID(),
   file,
   name:file.name,
   sizeBytes:file.size,
   category:targetCategory,
   progress:0,
   state:'Queued',
   preview:URL.createObjectURL(file),
  }));
  setUploads(v=>[...list,...v]);
  let cursor=0;
  const runWorker=async()=>{
   while(cursor<list.length){
    const item=list[cursor++];
    await send(item);
   }
  };
  const workers=Math.min(MAX_CONCURRENT_UPLOADS,list.length);
  for(let i=0;i<workers;i++){
   void runWorker();
  }
 }

 async function download(a:MediaAssetItem){
  const r=await api.get(base+'/'+a.id+'/file',{params:{download:'true'},responseType:'blob'});
  const url=URL.createObjectURL(r.data);
  const link=document.createElement('a');
  link.href=url;
  link.download=a.filename;
  link.click();
  URL.revokeObjectURL(url);
 }

 async function openMediaInPost(a:MediaAssetItem){
  localStorage.setItem('studio-selected-media',JSON.stringify({assetId:a.id,businessId,locationId:loc}));
  navigate(tenant?'/posts':`/businesses/${businessId}?tab=posts`);
 }

 useEffect(()=>{
  if(!preview&&!edit)return;
  const onKeyDown=(e:KeyboardEvent)=>{
   if(e.key==='Escape'){
    if(edit)setEdit(null);
    else if(preview)setPreview(null);
    return;
   }
   if(preview&&!edit&&(e.key==='ArrowRight'||e.key==='ArrowLeft')){
    const target=e.target as HTMLElement|null;
    if(target&&(target.tagName==='INPUT'||target.tagName==='SELECT'||target.tagName==='TEXTAREA'))return;
    const visible=(data.items||[]).filter(a=>tab!=='Google Photos'||a.remote);
    const idx=visible.findIndex(a=>a.id===preview.id);
    if(idx===-1||visible.length<=1)return;
    const nextIdx=e.key==='ArrowRight'?(idx+1)%visible.length:(idx-1+visible.length)%visible.length;
    setPreview(visible[nextIdx]);
    setConfirmGoogleDelete(false);
    setConfirmPublishId(null);
    setConfirmDeleteId(null);
   }
  };
  window.addEventListener('keydown',onKeyDown);
  return()=>window.removeEventListener('keydown',onKeyDown);
 },[preview,edit,data.items,tab]);

 useEffect(()=>{
  if(!edit||!urls[edit.id])return;
  const image=new Image();
  image.onload=()=>{
   const c=canvas.current;
   if(!c)return;
   c.width=Math.min(4096,Math.max(64,Number(settings.width)||1080));
   c.height=Math.min(4096,Math.max(64,Number(settings.height)||1080));
   const ctx=c.getContext('2d');
   if(!ctx)return;
   ctx.clearRect(0,0,c.width,c.height);
   ctx.filter=`brightness(${settings.brightness}%) contrast(${settings.contrast}%)`;
   ctx.translate(c.width/2,c.height/2);
   ctx.rotate(settings.rotate*Math.PI/180);
   ctx.scale(settings.flipX?-1:1,settings.flipY?-1:1);
   const w=image.width*settings.crop/100,h=image.height*settings.crop/100;
   ctx.drawImage(image,(image.width-w)/2,(image.height-h)/2,w,h,-c.width/2,-c.height/2,c.width,c.height);
  };
  image.src=urls[edit.id];
 },[edit,settings,urls]);

 if(locationsLoading)return <LoadingState label="Loading business locations…" />;
 if(permissions.error)return <div role="alert">{permissions.error}</div>;
 if(locationError&&!locations.length)return <div role="alert">{locationError}</div>;
 const previewApproval = String(preview?.approvalStatus || preview?.metadata?.approvalStatus || 'DRAFT');
 const previewApprovalBlocked = !isSuperAdmin && previewApproval !== 'APPROVED';
 const selectedAssets=(data.items||[]).filter(a=>selected.includes(a.id)&&!a.remote);
 return <section className="studio media-studio"><header><div><small>MEDIA & PHOTOS STUDIO</small><h2>Your visual library</h2><p>Original photos, brand assets and promotional creatives with persistent storage.</p></div><label className="media-upload">＋ Upload photos<input type="file" multiple accept="image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp" disabled={!can('media.upload')} onChange={e=>{addFiles(e.target.files);e.currentTarget.value='';}}/></label></header><div className="studio-stats">{[['Total media',data.stats.total],['Uploaded photos',data.stats.uploaded],['AI generated',data.stats.ai],['Google photos',data.stats.google],['Storage',((data.stats.bytes||0)/1048576).toFixed(2)+' MB']].map(([l,v])=><div key={String(l)}><span>{l}</span><strong>{v||0}</strong></div>)}</div><div className="studio-toolbar"><select aria-label="Location" value={loc} onChange={e=>setLoc(e.target.value)}>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select>{['Library','AI Image Studio','Brand Assets','Google Photos'].map(t=><button key={t} className={tab===t?'selected':''} onClick={()=>setTab(t)}>{t}</button>)}</div>{data.emergencyStop?.active&&<div role="alert" className="studio-error"><strong>Global Emergency Stop active:</strong> {data.emergencyStop.reason||'Live Google media publishing is paused.'}</div>}{!data.emergencyStop?.active&&data.publishingGate&&!data.publishingGate.effectiveEnabled&&<div role="status" className="studio-banner is-warn"><span><strong>Live Google photo publishing is paused</strong>{data.publishingGate.envEnabled===false?' — set LIVE_GBP_PUBLISH_ENABLED=true on the backend server and restart to allow photo publishing.':' — enable manual photo publishing to push assets directly to Google Business Profile.'}</span>{isSuperAdmin&&data.publishingGate.envEnabled!==false&&<button type="button" className="primary" disabled={gateUpdating} onClick={()=>void enableMediaPublishingGate()}>{gateUpdating?'Enabling…':'Enable Live Photo Publishing'}</button>}</div>}{(error||details.error)&&<div role="alert" className="studio-error">{error||details.error}</div>}{notice&&<div className="studio-banner">{notice}</div>}
 {tab==='AI Image Studio'?<div className="studio-editor"><div className="studio-panel"><h3>AI Image Studio</h3><p>{provider.message||'Image provider is not configured.'}</p><label>Creative preset<select value={preset} onChange={e=>setPreset(e.target.value)}>{presets.map(v=><option key={v}>{v}</option>)}</select></label><label>Custom prompt<textarea value={prompt} onChange={e=>setPrompt(e.target.value)}/></label><label>Style<input value={style} onChange={e=>setStyle(e.target.value)}/></label><label>Aspect ratio<select value={ratio} onChange={e=>setRatio(e.target.value)}><option>Square</option><option>Landscape</option></select></label><p>Brand colors: {brand.primaryColor||'Default purple'} / {brand.secondaryColor||'White'} · Logo integration requires provider support.</p><div className="studio-actions"><button disabled={!can('media.generate_ai')||!provider.configured} title={!provider.configured?'Image generation provider is not configured':undefined} onClick={()=>run(async()=>{const r=unwrapData<{generated?:boolean;message?:string;mimeType?:string;base64?:string;configured?:boolean}>(await api.post(base+'/ai/generate',{prompt,preset,style,ratio,brand}));setNotice(r.generated?'AI creative generated and saved to library':(r.message||''));if(r.generated){setGenerated('data:'+r.mimeType+';base64,'+r.base64);await load();invalidateSwrPrefix('studio-data');invalidateSwrPrefix('analytics');toast.success('AI creative saved to library');}setGenHistory(h=>[{at:new Date().toISOString(),status:r.configured?'Provider response':'Unavailable',prompt},...h]);})}>Generate / Regenerate</button></div>{genHistory.map((h,i)=><p key={i}>{h.at} · {h.status} · {h.prompt}</p>)}</div><div className="studio-panel">{generated?<><img alt="Generated creative" className="studio-image" src={generated}/>{can('media.download')&&<a download={'ai-creative.png'} href={generated}>Download creative</a>}</>:<p>Your creative preview appears here.</p>}</div></div>:
 tab==='Brand Assets'?<div className="studio-panel"><h3>Shared business brand</h3><div className="studio-fields">{([['primaryColor','Primary color'],['secondaryColor','Secondary color']] as const).map(([k,label])=><label key={k}>{label}<input value={brand[k]||''} onChange={e=>setBrand({...brand,[k]:e.target.value})}/></label>)}{([['logoAssetId','Logo asset'],['coverAssetId','Cover asset']] as const).map(([k,label])=><label key={k}>{label}<select value={brand[k]||''} onChange={e=>setBrand({...brand,[k]:e.target.value})}><option value="">None</option>{data.items.filter(a=>!a.remote).map(a=><option key={a.id} value={a.id}>{a.filename}</option>)}</select></label>)}</div><h3>Reusable promotional templates</h3>{data.items.filter(a=>!a.remote).length===0?<p>Upload images to the library to mark them as reusable promotional templates.</p>:data.items.filter(a=>!a.remote).map(a=><label key={a.id}><input type="checkbox" checked={(brand.templateAssetIds||[]).includes(a.id)} onChange={e=>setBrand({...brand,templateAssetIds:e.target.checked?[...(brand.templateAssetIds||[]),a.id]:(brand.templateAssetIds||[]).filter(id=>id!==a.id)})}/>{a.filename}</label>)}<button disabled={!can('media.manage_brand')} onClick={()=>run(async()=>{await api.post(base+'/brand/profile',brand);setNotice('Shared brand assets saved');})}>Save brand assets</button></div>:
 <><div className="studio-toolbar media-filter-toolbar"><input placeholder="Search media" value={searchInput} onChange={e=>setSearch(e.target.value)}/><select aria-label="Filter library category" value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories</option>{data.categories.map(v=><option key={v}>{v}</option>)}</select><select aria-label="Filter media source" value={source} onChange={e=>setSource(e.target.value)}><option value="">All sources</option>{['UPLOAD','AI','DEMO','GOOGLE'].map(v=><option key={v}>{v}</option>)}</select><select aria-label="Sort media" value={sort} onChange={e=>setSort(e.target.value)}><option value="date">Newest first</option><option value="name">Name A–Z</option></select><button onClick={()=>setView(view==='grid'?'list':'grid')}>{view==='grid'?'List view':'Grid view'}</button><button onClick={()=>setSelected(data.items.filter(a=>!a.remote).map(a=>a.id))}>Select all</button><button onClick={()=>setSelected([])}>Clear</button><button disabled={!can('media.download')||!selected.length} onClick={()=>run(async()=>{for(const a of selectedAssets)await download(a);})}>Download selected</button>{confirmBatchDelete?(
  <>
   <button className="danger" onClick={()=>{
    const eligible=selectedAssets.filter(a=>!a.remote&&!a.attachedToPost&&a.publishStatus!=='PUBLISHED'&&a.metadata?.publishStatus!=='PUBLISHED'&&!a.googleMediaName&&!a.metadata?.googleMediaName);
    setConfirmBatchDelete(false);
    if(!eligible.length){setError('No eligible unpublished images selected');return;}
    void run(async()=>{
     try{
      for(const a of eligible)await api.delete(base+'/'+a.id);
      const removed=new Set(eligible.map(e=>e.id));
      patchMediaItems(items=>items.filter(x=>!removed.has(x.id)));
      invalidateSwrPrefix('studio-data');
      invalidateSwrPrefix('analytics');
      toast.success(`Deleted ${eligible.length} eligible image(s)`);
      setNotice('Selected eligible images deleted');
     }finally{
      setSelected([]);
     }
    });
   }}>Confirm Delete Selected</button>
   <button onClick={()=>setConfirmBatchDelete(false)}>Cancel</button>
  </>
 ):(
  <button className="danger" disabled={!can('media.delete')||!selected.length} onClick={()=>{
   const eligible=selectedAssets.filter(a=>!a.remote&&!a.attachedToPost&&a.publishStatus!=='PUBLISHED'&&a.metadata?.publishStatus!=='PUBLISHED'&&!a.googleMediaName&&!a.metadata?.googleMediaName);
   if(!eligible.length){const msg='No eligible unpublished images selected (attached or Google-published assets are protected)';setError(msg);toast.warning(msg);return;}
   setConfirmBatchDelete(true);
  }}>Delete selected</button>
 )}</div>
 {tab==='Google Photos'&&<div className="studio-panel"><h3>Google Business Profile photos</h3><p>{data.sync?.message}</p><button disabled={!can('media.sync')} onClick={()=>run(async()=>setNotice(unwrapData<{message?:string}>(await api.post(base+'/google/sync')).message||''))}>Check sync status</button><p>{data.publishingGate?.effectiveEnabled?'Live Google photo publishing is enabled. Select an uploaded photo in Library and publish directly to Google Business Profile.':'Live publishing gate is paused. Enable it above or adjust categories in advance.'}</p></div>}
 {data.storage&&data.storage.persistent&&<div className="studio-banner">Permanent media storage active: <strong>{data.storage.provider?.toUpperCase()}</strong> (persists across restarts &amp; deploys).</div>}
 {data.storage&&!data.storage.persistent&&data.storage.ephemeralWarning&&<div className="studio-banner is-warn">{data.storage.ephemeralWarning}</div>}
 <div className={`studio-drop media-dropzone ${dragOver?'is-drag':''}`} onDragOver={e=>{e.preventDefault();if(!dragOver)setDragOver(true);}} onDragLeave={()=>setDragOver(false)} onDrop={e=>{e.preventDefault();setDragOver(false);addFiles(e.dataTransfer.files);}}>
  <div className="media-dropzone-copy">
   <strong>Drag &amp; drop photos here</strong>
   <span>PNG, JPEG or WebP · max 5 MB per image</span>
  </div>
  <div className="media-dropzone-controls">
   <label className="media-upload-cat">
    <span>Upload category</span>
    <select aria-label="Upload category" value={uploadCategory} onChange={e=>setUploadCategory(e.target.value)}>
     {(data.categories.length?data.categories:['Logo','Cover','Posts','Offers','Events','Team','Interior','Product','Other']).map(v=><option key={v} value={v}>{v}</option>)}
    </select>
   </label>
   <label className="media-optimize-toggle">
    <input type="checkbox" checked={autoOptimize} onChange={e=>setAutoOptimize(e.target.checked)}/>
    <span>Auto-optimize &gt; 5 MB</span>
   </label>
   <button type="button" className="primary media-browse-btn" disabled={!can('media.upload')} onClick={()=>fileInputRef.current?.click()}>Browse Files</button>
   <input ref={fileInputRef} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp" disabled={!can('media.upload')} onChange={e=>{addFiles(e.target.files);e.currentTarget.value='';}}/>
  </div>
 </div>
 {uploads.length>0&&(
  <div className="studio-panel media-upload-queue" aria-live="polite">
   <div className="media-upload-queue-head">
    <h3>Uploads ({uploads.filter(u=>u.state==='Completed'||u.state==='Duplicate — reused').length}/{uploads.length})</h3>
    {uploads.some(u=>['Completed','Duplicate — reused','Cancelled'].includes(u.state))&&(
     <button type="button" onClick={()=>setUploads(v=>v.filter(u=>!['Completed','Duplicate — reused','Cancelled'].includes(u.state)))}>Clear finished</button>
    )}
   </div>
   <div className="media-upload-list">
    {uploads.map(u=>{
     const isDone=u.state==='Completed'||u.state==='Duplicate — reused';
     const isFailed=u.state==='Failed';
     const isCancelled=u.state==='Cancelled';
     const isActive=['Queued','Validating','Uploading','Processing'].includes(u.state);
     const stateClass=isDone?'is-complete':isFailed?'is-failed':isCancelled?'is-cancelled':u.state==='Processing'?'is-processing':'is-uploading';
     return (
      <div className={`media-upload-item ${stateClass}`} key={u.id}>
       <img className="media-upload-thumb" alt={u.name} src={u.preview}/>
       <div className="media-upload-body">
        <div className="media-upload-top">
         <span className="media-upload-name" title={u.name}>{u.name}</span>
         <span className="media-upload-size">{formatBytes(u.sizeBytes)}</span>
         <span className={`media-upload-badge ${stateClass}`}>{u.state}{u.state==='Uploading'?` ${u.progress}%`:''}</span>
        </div>
        <div className="media-upload-track" role="progressbar" aria-valuenow={isFailed||isCancelled?0:u.progress} aria-valuemin={0} aria-valuemax={100}>
         <div className={`media-upload-fill ${stateClass}`} style={{width:`${isFailed?100:isCancelled?0:u.progress}%`}}/>
        </div>
        {u.error&&<p className="media-upload-error" role="alert">{u.error}</p>}
       </div>
       <div className="media-upload-actions">
        {isActive&&<button type="button" onClick={()=>{controllers.current[u.id]?.abort();}}>Cancel</button>}
        {(isFailed||isCancelled)&&u.oversized&&u.normalizedMime&&<button type="button" className="primary" onClick={()=>void send(u,true)}>Optimize &amp; Retry</button>}
        {(isFailed||isCancelled)&&<button type="button" onClick={()=>void send(u,false)}>Retry</button>}
        {!isActive&&<button type="button" aria-label={`Dismiss ${u.name}`} onClick={()=>dismissUpload(u.id)}>✕</button>}
       </div>
      </div>
     );
    })}
   </div>
  </div>
 )}
 <div className={view==='grid'?'media-grid':'media-list'}>{data.items.filter(a=>tab!=='Google Photos'||a.remote).map(a=>{
  const isPublished=a.publishStatus==='PUBLISHED'||a.metadata?.publishStatus==='PUBLISHED';
  const approvalStatus=String(a.approvalStatus||a.metadata?.approvalStatus||'DRAFT');
  const isProtected=Boolean(a.attachedToPost||isPublished||a.googleMediaName||a.metadata?.googleMediaName);
  const cardPublishing=publishingId===a.id;
  const cardBusy=cardPublishing||busyAssetId===a.id;
  const selectedCategory=cardGoogleCategories[a.id]||a.metadata?.googleCategory||'ADDITIONAL';
  const approvalBlocked=!isSuperAdmin&&approvalStatus!=='APPROVED';
  const publishDisabled=!can('media.publish')||approvalBlocked||!data.publishingGate?.effectiveEnabled||Boolean(data.emergencyStop?.active)||cardBusy;
  const publishTitle=!can('media.publish')?'Missing permission to publish media':approvalBlocked?'Approval required before non-SUPER_ADMIN users can publish to Google':data.emergencyStop?.active?'Emergency Stop active':!data.publishingGate?.effectiveEnabled?(data.publishingGate?.envEnabled===false?'LIVE_GBP_PUBLISH_ENABLED is false in backend environment':'Enable Live Photo Publishing above to publish to Google'):'Publish this photo to Google Business Profile';
  return (
   <article className="studio-panel media-card" key={a.id}>
    <div className="media-card-head">
     <input aria-label={'Select '+a.filename} type="checkbox" checked={selected.includes(a.id)} onChange={e=>setSelected(s=>e.target.checked?[...s,a.id]:s.filter(id=>id!==a.id))}/>
     <div className="studio-actions" style={{margin:0}}>
      {a.attachedToPost&&<span className="studio-pill">Attached to Post</span>}
      {!isSuperAdmin&&!a.remote&&!isPublished&&approvalStatus!=='DRAFT'&&<span className={approvalStatus==='APPROVED'?'studio-pill studio-pill-live':'studio-pill'}>{approvalStatus.replaceAll('_',' ')}</span>}
      <span className={isPublished?'studio-pill studio-pill-live':'studio-pill'}>{a.remote?'Google Photo':isPublished?'Published on Google':'In Studio'}</span>
     </div>
    </div>
    <button type="button" className="media-thumb" onClick={()=>{setPreview(a);setConfirmGoogleDelete(false);setConfirmPublishId(null);setConfirmDeleteId(null);}}>
     {urls[a.id]?<img loading="lazy" decoding="async" alt={a.filename} src={optimizeImageUrl(urls[a.id],480)}/>:<span>Loading preview…</span>}
    </button>
    <strong>{a.filename}</strong>
    <small>{a.source||'UPLOAD'} · {a.metadata?.category||'Other'} · {(a.size/1024).toFixed(1)} KB · {new Date(a.createdAt).toLocaleDateString()}</small>
    {!a.remote&&!isPublished&&(
     <div className="studio-actions" style={{margin:'4px 0 0'}}>
      <select
       aria-label={'Google category for '+a.filename}
       value={selectedCategory}
       onChange={e=>setCardGoogleCategories(v=>({...v,[a.id]:e.target.value}))}
      >
       {['COVER','PROFILE','EXTERIOR','INTERIOR','PRODUCT','AT_WORK','FOOD_AND_DRINK','TEAMS','ADDITIONAL'].map(c=><option key={c}>{c}</option>)}
      </select>
      {!isSuperAdmin&&(approvalStatus==='DRAFT'||approvalStatus==='REJECTED')&&(
       <button disabled={!can('media.upload')||cardBusy} onClick={()=>void run(()=>mediaApprovalAction(a,'submit'),a.id)}>
        Submit for Approval
       </button>
      )}
      {!isSuperAdmin&&approvalStatus==='PENDING_APPROVAL'&&can('posts.approve')&&(
       <>
        <button disabled={cardBusy} onClick={()=>void run(()=>mediaApprovalAction(a,'approve'),a.id)}>Approve</button>
        <button disabled={cardBusy} onClick={()=>void run(()=>mediaApprovalAction(a,'reject'),a.id)}>Reject</button>
       </>
      )}
      {confirmPublishId===a.id?(
       <>
        <button className="primary" disabled={publishDisabled} onClick={()=>void run(()=>publishMedia(a,selectedCategory),a.id)}>
         {cardPublishing?'Publishing…':'Confirm Publish'}
        </button>
        <button disabled={cardBusy} onClick={()=>setConfirmPublishId(null)}>Cancel</button>
       </>
      ):(
       <button
        className="primary"
        disabled={publishDisabled}
        title={publishTitle}
        onClick={()=>{setMoreMenuId(null);setConfirmPublishId(a.id);}}
       >
        {cardPublishing?'Publishing…':approvalBlocked?'Approval Required':'Publish to Google'}
       </button>
      )}
     </div>
    )}
    <div className="studio-actions" style={{margin:'2px 0 0'}}>
     <button type="button" onClick={()=>{setMoreMenuId(null);setPreview(a);setConfirmGoogleDelete(false);}}>Preview</button>
     {!a.remote&&<button type="button" disabled={!can('posts.create')||cardBusy} onClick={()=>void openMediaInPost(a)}>Use in Post</button>}
     {!a.remote&&(
      <div className="studio-menu-wrap">
       <button type="button" disabled={cardBusy} onClick={()=>setMoreMenuId(cur=>cur===a.id?null:a.id)}>More ▾</button>
       {moreMenuId===a.id&&(
        <div className="studio-menu" role="menu">
         <button role="menuitem" disabled={!can('media.edit')||cardBusy} onClick={()=>{setMoreMenuId(null);setEdit(a);setSettings({rotate:0,flipX:false,flipY:false,width:1080,height:1080,brightness:100,contrast:100,crop:100});}}>Edit image</button>
         <button role="menuitem" disabled={!can('media.download')||cardBusy} onClick={()=>{setMoreMenuId(null);void run(()=>download(a),a.id);}}>Download</button>
         <button
          role="menuitem"
          className="danger"
          disabled={!can('media.delete')||isProtected||cardBusy}
          title={isProtected?'Attached or Google-published assets cannot be deleted here':'Delete from Media Studio'}
          onClick={()=>{setMoreMenuId(null);setConfirmDeleteId(a.id);}}
         >
          Delete Image
         </button>
        </div>
       )}
      </div>
     )}
    </div>
    {confirmDeleteId===a.id&&(
     <div className="studio-banner is-warn" style={{marginTop:4}}>
      <span>Delete {a.filename} permanently?</span>
      <div className="studio-actions" style={{margin:0}}>
       <button className="danger" disabled={cardBusy} onClick={()=>void run(()=>deleteSingleAsset(a),a.id)}>
        {cardBusy?'Deleting…':'Confirm Delete'}
       </button>
       <button disabled={cardBusy} onClick={()=>setConfirmDeleteId(null)}>Keep</button>
      </div>
     </div>
    )}
   </article>
  );
 })}</div>{libraryLoading?<LoadingState label="Loading media…" />:!data.items.length&&<div className="studio-panel"><h3>A home for every visual</h3><p>Upload photos from your device to build your business media library.</p></div>}</>}
 {preview&&<div className="media-modal" role="dialog" aria-modal="true" aria-label="Media preview" onClick={()=>setPreview(null)}><div className="studio-panel" onClick={e=>e.stopPropagation()}><div className="studio-actions" style={{justifyContent:'space-between',margin:'0 0 10px'}}><button type="button" onClick={()=>setPreview(null)}>Close preview</button><div className="studio-actions" style={{margin:0}}><button type="button" onClick={()=>{const visible=(data.items||[]).filter(a=>tab!=='Google Photos'||a.remote);const idx=visible.findIndex(a=>a.id===preview.id);if(idx!==-1&&visible.length>1){setPreview(visible[(idx-1+visible.length)%visible.length]);}}}>← Prev</button><button type="button" onClick={()=>{const visible=(data.items||[]).filter(a=>tab!=='Google Photos'||a.remote);const idx=visible.findIndex(a=>a.id===preview.id);if(idx!==-1&&visible.length>1){setPreview(visible[(idx+1)%visible.length]);}}}>Next →</button></div></div><img decoding="async" className="studio-image" alt={preview.filename} src={optimizeImageUrl(urls[preview.id],1080)}/><h3>{preview.filename}</h3><p>Studio: {preview.remote?'Google Imported':'Uploaded'} · Post Attachment: {preview.attachedToPost?'Attached to Post':'Not Attached'} · Google Status: {preview.metadata?.publishStatus||'NOT_PUBLISHED'}</p>{(preview.googleMediaName||preview.metadata?.googleMediaName)&&<p>Google Resource: {preview.googleMediaName||preview.metadata?.googleMediaName}</p>}{(preview.googleUrl||preview.metadata?.googleUrl)&&<p><a href={String(preview.googleUrl||preview.metadata?.googleUrl)} target="_blank" rel="noreferrer" style={{color:'var(--color-primary)'}}>View Google Image ↗</a></p>}{preview.remote?<p>Stored Google photo · {preview.mediaFormat} · {preview.category} · Cached {preview.contentCachedAt||'Unknown'}</p>:<><label>Name<input value={preview.filename} onChange={e=>setPreview({...preview,filename:e.target.value})}/></label><label>Internal category<select value={preview.metadata?.category||'Other'} onChange={e=>setPreview({...preview,metadata:{...preview.metadata,category:e.target.value}})}>{data.categories.map(c=><option key={c}>{c}</option>)}</select></label><div className="studio-actions"><button disabled={!can('media.edit')} onClick={()=>run(async()=>{await api.patch(base+'/'+preview.id,{filename:preview.filename,category:preview.metadata?.category});patchMediaItems(items=>items.map(it=>it.id===preview.id?{...it,filename:preview.filename,metadata:{...it.metadata,category:preview.metadata?.category}}:it));invalidateSwrPrefix('studio-data');toast.success('Asset updated');setNotice('Asset updated');})}>Save metadata</button><button disabled={!can('media.download')} onClick={()=>run(()=>download(preview))}>Download</button>{confirmDeleteId===preview.id?(<>
 <button className="danger" onClick={()=>void run(()=>deleteSingleAsset(preview),preview.id)}>Confirm Delete</button>
 <button onClick={()=>setConfirmDeleteId(null)}>Cancel</button>
</>):(
 <button
  className="danger"
  disabled={!can('media.delete')||preview.attachedToPost||preview.publishStatus==='PUBLISHED'||preview.metadata?.publishStatus==='PUBLISHED'||Boolean(preview.googleMediaName||preview.metadata?.googleMediaName)}
  title={preview.attachedToPost||preview.publishStatus==='PUBLISHED'||preview.metadata?.publishStatus==='PUBLISHED'||Boolean(preview.googleMediaName||preview.metadata?.googleMediaName)?'Protected asset':'Delete permanently'}
  onClick={()=>setConfirmDeleteId(preview.id)}
 >Delete Image</button>
)}<button disabled={!can('posts.create')} onClick={()=>void openMediaInPost(preview)}>Create Post</button></div><label>Google publishing category<select value={googleCategory} onChange={e=>setGoogleCategory(e.target.value)}>{['COVER','PROFILE','EXTERIOR','INTERIOR','PRODUCT','AT_WORK','FOOD_AND_DRINK','TEAMS','ADDITIONAL'].map(c=><option key={c}>{c}</option>)}</select></label>{preview.metadata?.publishStatus==='PUBLISHED'?(<div className="studio-actions"><label className="studio-check"><input type="checkbox" checked={confirmGoogleDelete} onChange={e=>setConfirmGoogleDelete(e.target.checked)}/>Confirm deleting this photo from Google Business Profile</label><button className="danger" disabled={!can('media.delete')||!confirmGoogleDelete||!data.publishingGate?.effectiveEnabled||publishingId===preview.id} onClick={()=>run(async()=>{setPublishingId(preview.id);try{await api.post(base+'/'+preview.id+'/delete-google',{confirmed:true});await load();invalidateSwrPrefix('studio-data');invalidateSwrPrefix('analytics');setPreview(null);toast.success('Deleted photo from Google Business Profile');setNotice('Deleted photo from Google Business Profile');}finally{setPublishingId(null);}})}>Delete from Google</button></div>):confirmPublishId===preview.id?(<div className="studio-actions"><button className="primary" disabled={!can('media.publish')||previewApprovalBlocked||!data.publishingGate?.effectiveEnabled||Boolean(data.emergencyStop?.active)||publishingId===preview.id} onClick={()=>void run(()=>publishMedia(preview,googleCategory),preview.id)}>{publishingId===preview.id?'Publishing to Google…':'Confirm Publish to Google'}</button><button onClick={()=>setConfirmPublishId(null)}>Cancel</button></div>):(<div className="studio-actions" style={{flexDirection:'column',alignItems:'flex-start'}}><div className="studio-actions" style={{margin:0}}>{!isSuperAdmin&&(previewApproval==='DRAFT'||previewApproval==='REJECTED')&&<button disabled={!can('media.upload')||busyAssetId===preview.id} onClick={()=>void run(()=>mediaApprovalAction(preview,'submit'),preview.id)}>Submit for Approval</button>}{!isSuperAdmin&&previewApproval==='PENDING_APPROVAL'&&can('posts.approve')&&<><button disabled={busyAssetId===preview.id} onClick={()=>void run(()=>mediaApprovalAction(preview,'approve'),preview.id)}>Approve</button><button disabled={busyAssetId===preview.id} onClick={()=>void run(()=>mediaApprovalAction(preview,'reject'),preview.id)}>Reject</button></>}<button className="primary" disabled={!can('media.publish')||previewApprovalBlocked||!data.publishingGate?.effectiveEnabled||Boolean(data.emergencyStop?.active)||publishingId===preview.id} title={previewApprovalBlocked?'Approval required before non-SUPER_ADMIN users can publish to Google':data.emergencyStop?.active?'Emergency Stop active':!data.publishingGate?.effectiveEnabled?'Live Google media publishing gate is paused':'Publish this photo to Google Business Profile'} onClick={()=>setConfirmPublishId(preview.id)}>{publishingId===preview.id?'Publishing to Google…':previewApprovalBlocked?'Approval Required':'Publish Photo to Google'}</button></div><p>{previewApprovalBlocked?'Non-SUPER_ADMIN users must submit and approve images before publishing to Google.':data.publishingGate?.effectiveEnabled&&!data.emergencyStop?.active?'Live Google photo publishing is enabled. Uploads transfer directly to Google and verify via remote listing.':'Live Google photo publishing is paused by the gate or Emergency Stop.'}</p></div>)}{(preview.metadata?.history||[]).map((h,i)=><p key={i}>{h.at} · {h.action}</p>)}</>}</div></div>}
 {edit&&<div className="media-modal" role="dialog" aria-modal="true" aria-label="Image editor" onClick={()=>setEdit(null)}><div className="studio-panel" onClick={e=>e.stopPropagation()}><button onClick={()=>setEdit(null)}>Close editor</button><h3>Edit a copy · original preserved</h3><canvas ref={canvas} className="studio-image"/><div className="studio-fields">{(['width','height','crop','brightness','contrast'] as const).map(k=><label key={k}>{k}<input type={['width','height'].includes(k)?'number':'range'} min={k==='crop'?10:k==='width'||k==='height'?64:0} max={k==='crop'?100:k==='width'||k==='height'?4096:200} value={settings[k]} onChange={e=>setSettings({...settings,[k]:Number(e.target.value)})}/></label>)}</div><div className="studio-actions"><button onClick={()=>setSettings({...settings,rotate:(settings.rotate+90)%360})}>Rotate 90°</button><button onClick={()=>setSettings({...settings,flipX:!settings.flipX})}>Flip horizontal</button><button onClick={()=>setSettings({...settings,flipY:!settings.flipY})}>Flip vertical</button><button onClick={()=>setSettings({...settings,width:1080,height:1080})}>Square</button><button onClick={()=>setSettings({...settings,width:1200,height:675})}>Landscape</button><button onClick={()=>setSettings({rotate:0,flipX:false,flipY:false,width:1080,height:1080,brightness:100,contrast:100,crop:100})}>Reset</button><button disabled={!can('media.edit')||!can('media.upload')||savingEdit} onClick={()=>run(async()=>{if(!canvas.current)return;setSavingEdit(true);try{const dataUrl=canvas.current.toDataURL('image/png');const a=await uploadStudioMedia<MediaAssetItem>(api,base+'/upload',{filename:'Edited '+edit.filename.replace(/\.[^.]+$/,'')+'.png',base64:dataUrl.split(',')[1],category:edit.metadata?.category,parentId:edit.id});const url=a.publicUrl||a.metadata?.publicUrl||dataUrl;setCachedImageUrl(imageScope, a.id,url);setUrls(prev=>({...prev,[a.id]:url}));patchMediaItems(items=>[a,...items.filter(x=>x.id!==a.id)]);invalidateSwrPrefix('studio-data');invalidateSwrPrefix('analytics');void load().catch(()=>undefined);setEdit(null);toast.success('Edited image saved as a new asset');setNotice('Edited image saved as a new asset');}finally{setSavingEdit(false);}})}>{savingEdit?'Saving…':'Save as new image'}</button></div></div></div>}
 </section>;
}
