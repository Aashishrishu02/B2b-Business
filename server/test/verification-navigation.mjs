import fs from 'node:fs/promises';import {connect} from './verification-cdp.mjs';
const c=await connect();const pages=['dashboard','businesses','locations','reviews','ai-assistant','posts','media','analytics','notifications','users','settings'];const rows=[];let responses=[];c.on(m=>{if(m.method==='Network.responseReceived'&&m.params.response.url.includes('/api/v1/')){const r=m.params.response;responses.push({path:new URL(r.url).pathname,status:r.status,cache:Object.entries(r.headers).find(([k])=>k.toLowerCase()==='x-read-cache')?.[1]||null});}});
try{
await c.cmd('Network.enable');
await c.ev(`(()=>{if(window.__verifyXHR)return;window.__verifyXHR=true;window.__verifyPending=0;const send=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(...args){window.__verifyPending++;this.addEventListener('loadend',()=>window.__verifyPending--,{once:true});return send.apply(this,args);};})()`);
for(const pass of ['first','repeated'])for(const page of pages){
responses=[];
await c.ev(`(()=>{performance.clearResourceTimings();window.__navStart=performance.now();window.__loaderSeen=false;window.__shellHidden=false;window.__navObserver?.disconnect();window.__navObserver=new MutationObserver(()=>{const m=document.querySelector('main');if(m&&/^Loading (page|reviews|business|dashboard|locations|analytics|notifications|users|settings|posts|media)|^Loading\\.{3}/im.test(m.innerText))window.__loaderSeen=true;if(!document.querySelector('header'))window.__shellHidden=true;});window.__navObserver.observe(document.body,{childList:true,subtree:true,characterData:true});history.pushState({},'', '/${page}');dispatchEvent(new PopStateEvent('popstate'));})()`);
let previous='';let stable=0;let state;
for(let i=0;i<600;i++){
state=await c.ev(`(()=>{const m=document.querySelector('main');const text=m?.innerText||'';return {ms:performance.now()-window.__navStart,path:location.pathname,pending:window.__verifyPending,text,loading:/^Loading (page|reviews|business|dashboard|locations|analytics|notifications|users|settings|posts|media)|^Loading\\.{3}/im.test(text),loaderSeen:window.__loaderSeen,shellHidden:window.__shellHidden,header:document.querySelector('header')?.getBoundingClientRect().height>0,sidebar:document.querySelector('aside')?.getBoundingClientRect().width>0,requests:performance.getEntriesByType('resource').filter(e=>e.name.includes('/api/v1/')).map(e=>({path:new URL(e.name).pathname,ms:e.duration}))};})()`);
if(state.text&&state.text===previous&&!state.loading&&state.pending===0)stable++;else stable=0;previous=state.text;
if(stable>=2)break;await new Promise(r=>setTimeout(r,50));
}
rows.push({pass,page,readyMs:+state.ms.toFixed(1),settled:stable>=2,header:state.header,sidebar:state.sidebar,loading:state.loading,loaderSeen:state.loaderSeen,shellHidden:state.shellHidden,error:/Access could not|Failed to|Something went wrong/.test(state.text),requests:state.requests,responses});
console.log(JSON.stringify(rows.at(-1)));
}
await fs.writeFile(process.argv[2]||'documentation/performance/navigation-verification.json',JSON.stringify(rows,null,2));
}finally{c.close();}
