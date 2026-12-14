import {useCallback,useEffect,useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {platformApi,tenantApi} from '../../api/client';
import {platformApiService} from '../../api/platform.api';
import {googleApi} from '../../api/google.api';
import './posts-studio.css';
import './media-studio.css';

interface MediaAssetItem {
  id: string;
  filename: string;
  source?: string;
  remote?: boolean;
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
    publishStatus?: string;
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
  sync?: { message?: string };
}

interface BrandAssetsConfig {
  primaryColor?: string;
  secondaryColor?: string;
  logoAssetId?: string;
  coverAssetId?: string;
  templateAssetIds?: string[];
}

interface UploadQueueItem {
  id: string;
  file: File;
  name: string;
  category: string;
  progress: number;
  state: string;
  preview: string;
  error?: string;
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

interface StudioLocationOption {
  id: string;
  name: string;
}

function getApiErrMsg(err: unknown): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string } | null;
  return String(e?.response?.data?.message || e?.message || 'Request failed');
}

function unwrapData<T>(r: { data: { data: T } }): T {
  return r.data.data;
}

const presets=['Business promotional banner','Product promotion','Service promotion','Festival greeting','Special offer','Event announcement','Business advertisement','Custom creative'];

export function MediaStudio({businessId,locationId,tenant=false}:{businessId:string;locationId?:string|null;tenant?:boolean}){
 const api=tenant?tenantApi:platformApi,navigate=useNavigate();
 const [locations,setLocations]=useState<StudioLocationOption[]>([]);
 const [selectedLoc,setSelectedLoc]=useState(locationId||'');
 const loc=locationId||selectedLoc;
 const [data,setData]=useState<MediaLibraryPayload>({items:[],stats:{},categories:[]});
 const [perms,setPerms]=useState<string[]>([]);
 const [tab,setTab]=useState('Library');
 const [view,setView]=useState('grid');
 const [search,setSearch]=useState('');
 const [source,setSource]=useState('');
 const [category,setCategory]=useState('');
 const [sort,setSort]=useState('date');
 const [selected,setSelected]=useState<string[]>([]);
 const [preview,setPreview]=useState<MediaAssetItem|null>(null);
 const [urls,setUrls]=useState<Record<string,string>>({});
 const [uploads,setUploads]=useState<UploadQueueItem[]>([]);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [brand,setBrand]=useState<BrandAssetsConfig>({});
 const [provider,setProvider]=useState<{configured?:boolean;message?:string}>({configured:false});
 const [prompt,setPrompt]=useState('');
 const [preset,setPreset]=useState(presets[0]);
 const [style,setStyle]=useState('Modern editorial');
 const [ratio,setRatio]=useState('Square');
 const [generated,setGenerated]=useState('');
 const [genHistory,setGenHistory]=useState<Array<{at:string;status:string;prompt:string}>>([]);
 const [edit,setEdit]=useState<MediaAssetItem|null>(null);
 const [settings,setSettings]=useState<EditorSettings>({rotate:0,flipX:false,flipY:false,width:1080,height:1080,brightness:100,contrast:100,crop:100});
 const [googleCategory,setGoogleCategory]=useState('ADDITIONAL');
 const canvas=useRef<HTMLCanvasElement>(null);
 const controllers=useRef<Record<string,AbortController>>({});
 const can=(p:string)=>perms.includes(p);
 const base=`${tenant?'':'/platform'}/media-studio/${businessId}/${loc}`;

 useEffect(()=>{
  let active=true;
  const activeControllers=controllers.current;
  (tenant?googleApi.listLocations(businessId):platformApiService.listBusinessLocations(businessId))
   .then(v=>{
    if(!active)return;
    setLocations(v);
    setSelectedLoc(prev=>locationId||prev||v[0]?.id||'');
   })
   .catch((e:unknown)=>{if(active)setError(getApiErrMsg(e));});
  return()=>{
   active=false;
   Object.values(activeControllers).forEach(c=>c.abort());
  };
 },[businessId,locationId,tenant]);

 const load=useCallback(async()=>{
  if(!loc)return;
  const res=await api.get(base,{params:{search,source,category,sort}});
  setData(unwrapData<MediaLibraryPayload>(res));
 },[api,base,loc,search,source,category,sort]);

 useEffect(()=>{
  if(!loc)return;
  let active=true;
  const controller=new AbortController();
  Promise.all([
   api.get(base+'/permissions',{signal:controller.signal}),
   api.get(base,{params:{search,source,category,sort},signal:controller.signal}),
   api.get(base+'/brand/profile',{signal:controller.signal}),
   api.get(base+'/ai/status',{signal:controller.signal}),
  ])
   .then(([p,d,b,i])=>{
    if(!active||controller.signal.aborted)return;
    setError('');
    setPreview(null);
    setSelected([]);
    setUrls({});
    setPerms(unwrapData<string[]>(p));
    setData(unwrapData<MediaLibraryPayload>(d));
    setBrand(unwrapData<{data?:BrandAssetsConfig}>(b)?.data||{});
    setProvider(unwrapData<{configured?:boolean;message?:string}>(i));
   })
   .catch((e:unknown)=>{
    if(active&&!controller.signal.aborted)setError(getApiErrMsg(e));
   });
  return()=>{
   active=false;
   controller.abort();
  };
 },[base,loc,search,source,category,sort,api]);

 useEffect(()=>{
  let active=true;
  const created:string[]=[];
  const controller=new AbortController();
  const items=data.items||[];
  void Promise.all(
   items.map(async(a)=>{
    if(a.remote){
     return [a.id,a.googleUrl||a.thumbnailUrl||''] as const;
    }
    try{
     const r=await api.get(base+'/'+a.id+'/file',{responseType:'blob',signal:controller.signal});
     const url=URL.createObjectURL(r.data);
     created.push(url);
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
   created.forEach(URL.revokeObjectURL);
  };
 },[data,base,api]);

 async function run(fn:()=>Promise<void>){setError('');try{await fn();}catch(e:unknown){setError(getApiErrMsg(e));}}
 function patchUpload(id:string,d:Partial<UploadQueueItem>){setUploads(v=>v.map(x=>x.id===id?{...x,...d}:x));}

 async function send(u:UploadQueueItem){
  if(!can('media.upload'))return;
  const abort=new AbortController();
  controllers.current[u.id]=abort;
  patchUpload(u.id,{state:'Uploading',progress:0});
  try{
   if(!['image/jpeg','image/png','image/webp'].includes(u.file.type)||u.file.size>5*1024*1024)throw Error('JPEG, PNG or WebP up to 5 MB');
   const base64=await file64(u.file);
   const a=unwrapData<MediaAssetItem>(await api.post(base+'/upload',{base64,filename:u.file.name,category:u.category},{signal:abort.signal,onUploadProgress:e=>patchUpload(u.id,{progress:Math.round(e.loaded/(e.total||1)*100)})}));
   patchUpload(u.id,{state:a.duplicate?'Duplicate — reused':'Complete',progress:100});
   await load();
  }catch(e:unknown){
   patchUpload(u.id,{state:abort.signal.aborted?'Cancelled':'Failed',error:getApiErrMsg(e)});
  }
 }

 function addFiles(files:FileList|null){
  if(!files||!can('media.upload'))return;
  const list:UploadQueueItem[]=Array.from(files).map(file=>({id:crypto.randomUUID(),file,name:file.name,category:category||'Other',progress:0,state:'Waiting',preview:URL.createObjectURL(file)}));
  setUploads(v=>[...v,...list]);
  void(async()=>{for(const u of list)await send(u);})();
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
  navigate('/posts');
 }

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

 const selectedAssets=(data.items||[]).filter(a=>selected.includes(a.id)&&!a.remote);
 return <section className="studio media-studio"><header><div><small>MEDIA & PHOTOS STUDIO</small><h2>Your visual library</h2><p>Original photos, brand assets and thoughtful promotional creatives.</p></div><label className="media-upload">＋ Upload photos<input type="file" multiple accept="image/png,image/jpeg,image/webp" disabled={!can('media.upload')} onChange={e=>addFiles(e.target.files)}/></label></header><div className="studio-stats">{[['Total media',data.stats.total],['Uploaded photos',data.stats.uploaded],['AI generated',data.stats.ai],['Google photos',data.stats.google],['Storage',((data.stats.bytes||0)/1048576).toFixed(2)+' MB']].map(([l,v])=><div key={String(l)}><span>{l}</span><strong>{v||0}</strong></div>)}</div><div className="studio-toolbar"><select aria-label="Location" value={loc} onChange={e=>setSelectedLoc(e.target.value)}>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select>{['Library','AI Image Studio','Brand Assets','Google Photos'].map(t=><button key={t} className={tab===t?'selected':''} onClick={()=>setTab(t)}>{t}</button>)}</div>{error&&<div role="alert" className="studio-error">{error}</div>}{notice&&<div className="studio-banner">{notice}</div>}
 {tab==='AI Image Studio'?<div className="studio-editor"><div className="studio-panel"><h3>AI Image Studio</h3><p>{provider.message||'Image provider is not configured.'}</p><label>Creative preset<select value={preset} onChange={e=>setPreset(e.target.value)}>{presets.map(v=><option key={v}>{v}</option>)}</select></label><label>Custom prompt<textarea value={prompt} onChange={e=>setPrompt(e.target.value)}/></label><label>Style<input value={style} onChange={e=>setStyle(e.target.value)}/></label><label>Aspect ratio<select value={ratio} onChange={e=>setRatio(e.target.value)}><option>Square</option><option>Landscape</option></select></label><p>Brand colors: {brand.primaryColor||'Default purple'} / {brand.secondaryColor||'White'} · Logo integration requires provider support.</p><div className="studio-actions"><button disabled={!can('media.generate_ai')||!provider.configured} title={!provider.configured?'Image generation provider is not configured':undefined} onClick={()=>run(async()=>{const r=unwrapData<{generated?:boolean;message?:string;mimeType?:string;base64?:string;configured?:boolean}>(await api.post(base+'/ai/generate',{prompt,preset,style,ratio,brand}));setNotice(r.generated?'AI creative generated and saved to library':(r.message||''));if(r.generated){setGenerated('data:'+r.mimeType+';base64,'+r.base64);await load();}setGenHistory(h=>[{at:new Date().toISOString(),status:r.configured?'Provider response':'Unavailable',prompt},...h]);})}>Generate / Regenerate</button></div>{genHistory.map((h,i)=><p key={i}>{h.at} · {h.status} · {h.prompt}</p>)}</div><div className="studio-panel">{generated?<><img alt="Generated creative" className="studio-image" src={generated}/>{can('media.download')&&<a download={'ai-creative.png'} href={generated}>Download creative</a>}</>:<p>Your creative preview appears here.</p>}</div></div>:
 tab==='Brand Assets'?<div className="studio-panel"><h3>Shared business brand</h3><div className="studio-fields">{([['primaryColor','Primary color'],['secondaryColor','Secondary color']] as const).map(([k,label])=><label key={k}>{label}<input value={brand[k]||''} onChange={e=>setBrand({...brand,[k]:e.target.value})}/></label>)}{([['logoAssetId','Logo asset'],['coverAssetId','Cover asset']] as const).map(([k,label])=><label key={k}>{label}<select value={brand[k]||''} onChange={e=>setBrand({...brand,[k]:e.target.value})}><option value="">None</option>{data.items.filter(a=>!a.remote).map(a=><option key={a.id} value={a.id}>{a.filename}</option>)}</select></label>)}</div><h3>Reusable promotional templates</h3>{data.items.filter(a=>!a.remote).length===0?<p>Upload images to the library to mark them as reusable promotional templates.</p>:data.items.filter(a=>!a.remote).map(a=><label key={a.id}><input type="checkbox" checked={(brand.templateAssetIds||[]).includes(a.id)} onChange={e=>setBrand({...brand,templateAssetIds:e.target.checked?[...(brand.templateAssetIds||[]),a.id]:(brand.templateAssetIds||[]).filter(id=>id!==a.id)})}/>{a.filename}</label>)}<button disabled={!can('media.manage_brand')} onClick={()=>run(async()=>{await api.post(base+'/brand/profile',brand);setNotice('Shared brand assets saved');})}>Save brand assets</button></div>:
 <><div className="studio-toolbar"><input placeholder="Search media" value={search} onChange={e=>setSearch(e.target.value)}/><select value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories / upload category</option>{data.categories.map(v=><option key={v}>{v}</option>)}</select><select value={source} onChange={e=>setSource(e.target.value)}><option value="">All sources</option>{['UPLOAD','AI','DEMO','GOOGLE'].map(v=><option key={v}>{v}</option>)}</select><select value={sort} onChange={e=>setSort(e.target.value)}><option value="date">Newest first</option><option value="name">Name A–Z</option></select><button onClick={()=>setView(view==='grid'?'list':'grid')}>{view==='grid'?'List view':'Grid view'}</button><button onClick={()=>setSelected(data.items.filter(a=>!a.remote).map(a=>a.id))}>Select all</button><button onClick={()=>setSelected([])}>Clear</button><button disabled={!can('media.download')||!selected.length} onClick={()=>run(async()=>{for(const a of selectedAssets)await download(a);})}>Download selected</button><button disabled={!can('media.delete')||!selected.length} onClick={()=>run(async()=>{for(const a of selectedAssets)await api.delete(base+'/'+a.id);setSelected([]);await load();})}>Delete selected</button></div>
 {tab==='Google Photos'&&<div className="studio-panel"><h3>Google Business Profile photos</h3><p>{data.sync?.message}</p><button disabled={!can('media.sync')} onClick={()=>run(async()=>setNotice(unwrapData<{message?:string}>(await api.post(base+'/google/sync')).message||''))}>Check sync status</button><p>Live publishing disabled. Google categories are separate from internal library categories.</p></div>}
 <div className="studio-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();addFiles(e.dataTransfer.files);}}>Drop multiple JPEG, PNG or WebP images here · 5 MB each</div>{uploads.length>0&&<div className="studio-panel"><h3>Uploads · {Math.round(uploads.reduce((n,u)=>n+u.progress,0)/uploads.length)}%</h3>{uploads.map(u=><div className="media-upload-row" key={u.id}><img alt="Upload preview" src={u.preview}/><span>{u.name} · {u.state} {u.progress}% {u.error}</span><progress max={100} value={u.progress}/><button onClick={()=>{controllers.current[u.id]?.abort();patchUpload(u.id,{state:'Cancelled'});}}>Cancel</button><button disabled={!['Failed','Cancelled'].includes(u.state)} onClick={()=>void send(u)}>Retry</button></div>)}</div>}
 <div className={view==='grid'?'media-grid':'media-list'}>{data.items.filter(a=>tab!=='Google Photos'||a.remote).map(a=><article className="studio-panel" key={a.id}><input aria-label={'Select '+a.filename} type="checkbox" checked={selected.includes(a.id)} onChange={e=>setSelected(s=>e.target.checked?[...s,a.id]:s.filter(id=>id!==a.id))}/><button className="media-thumb" onClick={()=>setPreview(a)}><img loading="lazy" alt={a.filename} src={urls[a.id]}/></button><strong>{a.filename}</strong><p>{a.source} · {a.metadata?.category||'Other'}</p><small>{(a.size/1024).toFixed(1)} KB · {new Date(a.createdAt).toLocaleDateString()}</small><div className="studio-actions"><button onClick={()=>setPreview(a)}>Preview / Details</button>{!a.remote&&<><button disabled={!can('media.edit')} onClick={()=>{setEdit(a);setSettings({rotate:0,flipX:false,flipY:false,width:1080,height:1080,brightness:100,contrast:100,crop:100});}}>Edit image</button><button disabled={!can('posts.create')} onClick={()=>void openMediaInPost(a)}>Use in Post</button></>}</div></article>)}</div>{!data.items.length&&<div className="studio-panel"><h3>A home for every visual</h3><p>Upload photos from your device to build your business media library.</p></div>}</>}
 {preview&&<div className="media-modal" role="dialog" aria-label="Media preview"><div className="studio-panel"><button onClick={()=>setPreview(null)}>Close preview</button><img className="studio-image" alt={preview.filename} src={urls[preview.id]}/><h3>{preview.filename}</h3><p>{preview.source} · {preview.metadata?.publishStatus||'Not published'} · {preview.googleMediaName}</p>{preview.remote?<p>Stored Google photo · {preview.mediaFormat} · {preview.category} · Cached {preview.contentCachedAt||'Unknown'}</p>:<><label>Name<input value={preview.filename} onChange={e=>setPreview({...preview,filename:e.target.value})}/></label><label>Internal category<select value={preview.metadata?.category||'Other'} onChange={e=>setPreview({...preview,metadata:{...preview.metadata,category:e.target.value}})}>{data.categories.map(c=><option key={c}>{c}</option>)}</select></label><div className="studio-actions"><button disabled={!can('media.edit')} onClick={()=>run(async()=>{await api.patch(base+'/'+preview.id,{filename:preview.filename,category:preview.metadata?.category});await load();setNotice('Asset updated');})}>Save metadata</button><button disabled={!can('media.download')} onClick={()=>run(()=>download(preview))}>Download</button><button disabled={!can('media.delete')} onClick={()=>run(async()=>{await api.delete(base+'/'+preview.id);setPreview(null);await load();})}>Delete</button><button disabled={!can('posts.create')} onClick={()=>void openMediaInPost(preview)}>Create Post</button></div><label>Google publishing category<select value={googleCategory} onChange={e=>setGoogleCategory(e.target.value)}>{['COVER','PROFILE','EXTERIOR','INTERIOR','PRODUCT','AT_WORK','FOOD_AND_DRINK','TEAMS','ADDITIONAL'].map(c=><option key={c}>{c}</option>)}</select></label><button disabled title="Google integration unavailable">Publish Photo</button><p>Google photo publishing is not available yet. Your image is saved in the media library.</p>{(preview.metadata?.history||[]).map((h,i)=><p key={i}>{h.at} · {h.action}</p>)}</>}</div></div>}
 {edit&&<div className="media-modal" role="dialog" aria-label="Image editor"><div className="studio-panel"><button onClick={()=>setEdit(null)}>Close editor</button><h3>Edit a copy · original preserved</h3><canvas ref={canvas} className="studio-image"/><div className="studio-fields">{(['width','height','crop','brightness','contrast'] as const).map(k=><label key={k}>{k}<input type={['width','height'].includes(k)?'number':'range'} min={k==='crop'?10:k==='width'||k==='height'?64:0} max={k==='crop'?100:k==='width'||k==='height'?4096:200} value={settings[k]} onChange={e=>setSettings({...settings,[k]:Number(e.target.value)})}/></label>)}</div><div className="studio-actions"><button onClick={()=>setSettings({...settings,rotate:(settings.rotate+90)%360})}>Rotate 90°</button><button onClick={()=>setSettings({...settings,flipX:!settings.flipX})}>Flip horizontal</button><button onClick={()=>setSettings({...settings,flipY:!settings.flipY})}>Flip vertical</button><button onClick={()=>setSettings({...settings,width:1080,height:1080})}>Square</button><button onClick={()=>setSettings({...settings,width:1200,height:675})}>Landscape</button><button onClick={()=>setSettings({rotate:0,flipX:false,flipY:false,width:1080,height:1080,brightness:100,contrast:100,crop:100})}>Reset</button><button disabled={!can('media.edit')||!can('media.upload')} onClick={()=>run(async()=>{await api.post(base+'/upload',{filename:'Edited '+edit.filename,base64:canvas.current!.toDataURL('image/png').split(',')[1],category:edit.metadata?.category,parentId:edit.id});await load();setEdit(null);setNotice('Edited image saved as a new asset');})}>Save as new image</button></div></div></div>}
 </section>;
}

function file64(file:File){return new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});}
