import fs from 'node:fs/promises';import {connect} from './verification-cdp.mjs';
const c=await connect();const wait=()=>new Promise(r=>setTimeout(r,80));
async function settled(){for(let i=0;i<100;i++){if(await c.ev(`!!document.querySelector('main')&&!/Loading reviews|Loading business/.test(document.querySelector('main').innerText)`)){await wait();return;}await wait();}throw Error('Reviews did not settle');}
const results=[];
try{
await c.ev(`document.querySelector('a[href="/reviews"]').click()`);await settled();
for(const index of [1,2,0]){await c.ev(`(()=>{const s=document.querySelector('main select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,s.options[${index}].value);s.dispatchEvent(new Event('change',{bubbles:true}));})()`);await new Promise(r=>setTimeout(r,350));await settled();results.push(await c.ev(`({business:document.querySelector('main').innerText.split('\\n')[1],selection:document.querySelector('main select').selectedOptions[0].text,cards:document.querySelectorAll('main .space-y-3 > div.rounded-lg').length,dates:document.querySelectorAll('main time').length,empty:document.querySelector('main').innerText.includes('No stored reviews'),selectedValue:document.querySelector('main select').value})`));}
console.log(JSON.stringify(results,null,2));await fs.writeFile('documentation/performance/reviews-verification.json',JSON.stringify(results,null,2));
}finally{c.close();}
