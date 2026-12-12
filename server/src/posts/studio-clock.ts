import {BadRequestException} from '@nestjs/common';
export const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
export function zone(value?:string){const z=value||'Asia/Kolkata';try{new Intl.DateTimeFormat('en',{timeZone:z}).format();}catch{throw new BadRequestException('Invalid timezone');}return z;}
function parts(date:Date,tz:string){return Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(p=>[p.type,p.value]));}
export function localInstant(input:string,tz:string){if(/(?:Z|[+-]\d\d:\d\d)$/.test(input))return new Date(input);if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(input))throw new BadRequestException('Invalid local schedule');const desired=Date.parse(input+':00Z');let t=desired;for(let i=0;i<3;i++){const p=parts(new Date(t),zone(tz));t+=desired-Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);}const p=parts(new Date(t),tz);if(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`!==input)throw new BadRequestException('Invalid local time');return new Date(t);}
export function nextGeneration(d:Record<string,any>,after=new Date()){
 if(!d.enabled||d.mode==='MANUAL')return null;
 const tz=zone(d.timezone);const selected=days.filter(day=>d.days.includes(day)).slice(0,Number(d.postsPerWeek));if(!selected.length)throw new BadRequestException('Select preferred days');
 const p=parts(after,tz);const midnight=Date.parse(`${p.year}-${p.month}-${p.day}T00:00:00Z`);
 for(let i=0;i<15;i++){const date=new Date(midnight+i*86400000);if(!selected.includes(days[date.getUTCDay()]))continue;const candidate=localInstant(date.toISOString().slice(0,10)+'T'+d.time,tz);if(candidate>after)return candidate;}
 return null;
}
