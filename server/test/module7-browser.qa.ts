import 'reflect-metadata';
import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import {Test} from '@nestjs/testing';
import {JwtService} from '@nestjs/jwt';
import {PrismaService} from '../src/prisma/prisma.service.js';
import {GbpApiClientService} from '../src/google/gbp-api-client.service.js';
import {GeminiService} from '../src/ai/gemini.service.js';
import {JWT_ISSUER,JWT_PLATFORM_AUDIENCE,JWT_USER_AUDIENCE} from '../src/common/constants/api.constants.js';
import {hashPassword} from '../src/common/utils/crypto.util.js';
import {assertIsolatedQaEnvironment} from '../src/common/utils/qa-isolation.guard.js';

it('authenticated browser route/viewport matrix against isolated local backend',async()=>{
 assertIsolatedQaEnvironment(process.env);
 process.env.FRONTEND_URL='http://127.0.0.1:5177';
 process.env.JWT_ACCESS_SECRET=randomUUID()+randomUUID();process.env.JWT_REFRESH_SECRET=randomUUID()+randomUUID();
 // No external transport is allowed in this QA process, even if a dependency tries one.
 const restores:Array<()=>void>=[];
 for(const transport of [http,https]){
  const original=transport.request;
  (transport as any).request=function(...args:any[]){const target=args[0];const host=typeof target==='string'?new URL(target).hostname:target instanceof URL?target.hostname:target?.hostname??target?.host;
   if(host&&!['localhost','127.0.0.1','::1'].includes(host))throw Error('QA_EXTERNAL_NETWORK_BLOCKED');return (original as any).apply(this,args);
  };restores.push(()=>{transport.request=original;});
 }
 const originalFetch=globalThis.fetch;
 globalThis.fetch=(input:any,options:any)=>{const host=new URL(typeof input==='string'?input:input.url??input).hostname;if(!['localhost','127.0.0.1','::1'].includes(host))throw Error('QA_EXTERNAL_FETCH_BLOCKED');return originalFetch(input,options);};
 let app:any,vite:any,chrome:any,ws:WebSocket|undefined,prisma:PrismaService|undefined;
 let otherOrgId:string|undefined;
 let orgId:string|undefined,adminId:string|undefined,userId:string|undefined;
 const evidence='../documentation/module7-phase7/browser';await mkdir(evidence,{recursive:true});
 const checks:any[]=[];const errors:any[]=[];const failures:any[]=[];
 const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
 try{
 const {AppModule}=await import('../src/app.module.js');const {configureApp}=await import('../src/app-setup.js');
 const blockedExternal={listReviews:async()=>{throw Error('QA external Google disabled');},getReview:async()=>{throw Error('QA external Google disabled');},replyToReview:async()=>{throw Error('QA external publishing disabled');}};
 const module=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(GbpApiClientService).useValue(blockedExternal).overrideProvider(GeminiService).useValue({getConfigurationStatus:()=>({configured:false,model:'mock-disabled'}),generateReplyDraft:async()=>{throw Error('QA external Gemini disabled');}}).compile();
 app=module.createNestApplication({bodyParser:false});configureApp(app);await app.listen(0,'127.0.0.1');prisma=app.get(PrismaService);
 const tag=randomUUID();const org=await prisma!.organization.create({data:{name:'Browser QA business',slug:'browser-'+tag}});orgId=org.id;
 const account=await prisma!.googleAccount.create({data:{organizationId:org.id,accountResourceName:'accounts/'+tag,scopes:[]}});
 const loc=await prisma!.location.create({data:{organizationId:org.id,googleAccountId:account.id,googleLocationId:tag,googleResourceName:'accounts/'+tag+'/locations/'+tag,name:'Browser QA location',additionalPhones:[]}});
 const admin=await prisma!.platformAdmin.create({data:{email:tag+'@example.test',name:'Browser QA Super',passwordHash:'not-a-login-credential',role:'SUPER_ADMIN'}});adminId=admin.id;
 const teamPassword=randomUUID()+'aA1!';
 const user=await prisma!.user.create({data:{email:'team-'+tag+'@example.test',name:'Browser QA restricted',passwordHash:await hashPassword(teamPassword),status:'ACTIVE',isEmailVerified:true}});userId=user.id;
 const otherOrg=await prisma!.organization.create({data:{name:'Browser QA other business',slug:'browser-other-'+tag}});otherOrgId=otherOrg.id;
 const membership=await prisma!.organizationMembership.create({data:{organizationId:org.id,userId:user.id,role:'BUSINESS_VIEWER',status:'ACTIVE',locationAccessMode:'SELECTED_LOCATIONS'}});
 await prisma!.locationAssignment.create({data:{organizationId:org.id,locationId:loc.id,membershipId:membership.id,canView:true}});
 const jwt=app.get(JwtService);const token=(sub:string,platform:boolean)=>jwt.signAsync({sub,email:'qa@example.test',role:platform?'SUPER_ADMIN':undefined,tokenType:'access',scope:platform?'platform':'user',sv:1,jti:randomUUID()},{secret:process.env.JWT_ACCESS_SECRET,issuer:JWT_ISSUER,audience:platform?JWT_PLATFORM_AUDIENCE:JWT_USER_AUDIENCE,expiresIn:'10m'});
 const tokens={super:await token(admin.id,true),restricted:await token(user.id,false)};
 const vitePath=new URL('../../frontend/node_modules/vite/dist/node/index.js',import.meta.url).href;const {createServer}=await import(vitePath);
 vite=await createServer({root:new URL('../../frontend',import.meta.url).pathname,envDir:'/tmp/b2b-no-env-files',server:{host:'127.0.0.1',port:5177,strictPort:true},define:{'import.meta.env.VITE_API_URL':JSON.stringify((await app.getUrl())+'/api/v1')}});await vite.listen();
 const chromeProfile=await mkdtemp(tmpdir()+'/b2b-m7-chrome-');
 chrome=spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-default-apps','--disable-background-networking','--disable-component-update','--disable-sync','--remote-debugging-port=0','--user-data-dir='+chromeProfile,'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','about:blank'],{stdio:'ignore'});
 let port='';for(let i=0;i<80;i++){try{port=(await readFile(chromeProfile+'/DevToolsActivePort','utf8')).split('\n')[0];break;}catch{await pause(100);}}if(!port)throw Error('Headless Chrome did not expose DevTools port');
 const tabs=await (await fetch('http://127.0.0.1:'+port+'/json')).json();ws=new WebSocket(tabs.find((t:any)=>t.type==='page').webSocketDebuggerUrl);await new Promise<void>((resolve,reject)=>{ws!.onopen=()=>resolve();ws!.onerror=reject;});
 let seq=0;const pending=new Map<number,(v:any)=>void>();let current:any={};
 ws.onmessage=e=>{const m=JSON.parse(String(e.data));if(m.id){pending.get(m.id)?.(m.error?{protocolError:m.error}:m.result);pending.delete(m.id);}if(m.method==='Runtime.exceptionThrown'||(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error'))errors.push({...current,method:m.method,details:m.params});if(m.method==='Network.responseReceived'&&m.params.response.url.includes('/api/v1')&&m.params.response.status>=400)failures.push({...current,url:m.params.response.url,status:m.params.response.status});};
 const cmd=(method:string,params:any={})=>new Promise<any>(resolve=>{pending.set(++seq,resolve);ws!.send(JSON.stringify({id:seq,method,params}));});
 const ev=async(expression:string)=>(await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result?.value;
 await cmd('Runtime.enable');await cmd('Page.enable');await cmd('Network.enable');
 const navigate=async(path:string)=>{await cmd('Page.navigate',{url:'http://127.0.0.1:5177'+path});await pause(450);for(let i=0;i<20;i++){if(await ev("document.readyState==='complete' && !document.body.innerText.includes('Loading workspace...')"))break;await pause(100);}await pause(150);};
 // Chrome request interception rejects every non-loopback origin, including fonts/telemetry.
 await cmd('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
 const priorHandler=ws.onmessage;
 ws.onmessage=async(e:any)=>{const m=JSON.parse(String(e.data));if(m.method==='Fetch.requestPaused'){const u=new URL(m.params.request.url);await cmd(['127.0.0.1','localhost'].includes(u.hostname)?'Fetch.continueRequest':'Fetch.failRequest',{requestId:m.params.requestId,...(!['127.0.0.1','localhost'].includes(u.hostname)?{errorReason:'BlockedByClient'}:{})});}else (priorHandler as any)(e);};
 await navigate('/');
 const routes=['/dashboard','/businesses','/google-accounts','/locations','/reviews','/ai-assistant','/automation-overview','/automation','/approval-queue','/publishing-history','/posts','/media','/analytics','/users','/roles','/activity','/settings'];
 for(const [width,height] of [[1920,1080],[1440,900],[1280,800],[1024,768],[768,1024],[390,844],[360,800]]){
  await cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  for(const role of ['super','restricted'] as const){
   await ev(`localStorage.clear();localStorage.setItem('${role==='super'?'meridian_platform_access_token':'meridian_tenant_access_token'}',${JSON.stringify(tokens[role])});localStorage.setItem('meridian_platform_active_business_id',${JSON.stringify(org.id)});localStorage.setItem('meridian_active_organization_id',${JSON.stringify(org.id)});`);
   for(const path of routes){current={role,width,height,path};await navigate(path);const state=await ev(`({url:location.pathname,text:document.body.innerText.slice(0,1800),overflow:document.documentElement.scrollWidth>innerWidth,scrollWidth:document.documentElement.scrollWidth,innerWidth})`);checks.push({...current,...state});if(path==='/dashboard'||path==='/automation-overview'){const shot=await cmd('Page.captureScreenshot',{format:'png'});if(shot.data)await writeFile(evidence+'/'+role+'-'+width+'-'+path.slice(1)+'.png',Buffer.from(shot.data,'base64'));}}
  }
 }
 await ev('localStorage.clear()');for(const path of ['/','/team-login']){current={role:'public',path};await navigate(path);checks.push({...current,...await ev('({text:document.body.innerText.slice(0,1200),overflow:document.documentElement.scrollWidth>innerWidth})')});}
 // Actual Team Sign In with an ephemeral randomly generated assigned password.
 current={role:'public',path:'/team-login',scenario:'password-login'};await navigate('/team-login');
 await ev(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;for(const [id,value] of [['team-email',${JSON.stringify(user.email)}],['team-password',${JSON.stringify(teamPassword)}]]){const input=document.getElementById(id);set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}})()`);
 await pause(100);await ev("document.querySelector('form').requestSubmit()");
 for(let i=0;i<40;i++){if(await ev("location.pathname==='/dashboard'"))break;await pause(100);}
 expect(await ev('location.pathname')).toBe('/dashboard');expect(await ev("document.body.innerText.includes('Change your password')")).toBe(false);
 checks.push({...current,...await ev('({url:location.pathname,text:document.body.innerText.slice(0,800),overflow:document.documentElement.scrollWidth>innerWidth})')});
 // Rapid switch on the shared selector: latest selected business must remain authoritative.
 await ev(`localStorage.clear();localStorage.setItem('meridian_platform_access_token',${JSON.stringify(tokens.super)});localStorage.setItem('meridian_platform_active_business_id',${JSON.stringify(org.id)});`);await navigate('/dashboard');
 current={role:'super',path:'/dashboard',scenario:'rapid-business-switch'};
 const select=async(name:string)=>{await ev(`document.querySelector('[aria-label="Business and Location Switcher"]').click()`);await pause(50);return ev(`(()=>{const item=Array.from(document.querySelectorAll('button')).find(b=>b.querySelector('p')?.textContent.trim()===${JSON.stringify(name)});if(!item)return false;item.click();return true;})()`);};
 expect(await select('Browser QA other business')).toBe(true);await pause(40);expect(await select('Browser QA business')).toBe(true);await pause(500);
 expect(await ev("localStorage.getItem('meridian_platform_active_business_id')")).toBe(org.id);
 checks.push({...current,...await ev('({url:location.pathname,text:document.body.innerText.slice(0,800),overflow:document.documentElement.scrollWidth>innerWidth})')});
 await writeFile(evidence+'/results.json',JSON.stringify({checks,errors,failures},null,2));
 expect(checks.filter(c=>c.overflow)).toEqual([]);expect(errors).toEqual([]);expect(failures).toEqual([]);
 }finally{
 if(checks.length)await writeFile(evidence+'/results.json',JSON.stringify({checks,errors,failures},null,2));
 ws?.close();chrome?.kill('SIGTERM');if(vite)await vite.close();
 if(prisma){if(otherOrgId)await prisma.organization.delete({where:{id:otherOrgId}});if(orgId)await prisma.organization.delete({where:{id:orgId}});if(adminId)await prisma.platformAdmin.delete({where:{id:adminId}});if(userId)await prisma.user.delete({where:{id:userId}});}
 if(app)await app.close();globalThis.fetch=originalFetch;for(const restore of restores)restore();
 }
},300000);
