import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {connect} from './verification-cdp.mjs';
const c=await connect();const rows=[];const delay=()=>new Promise(r=>setTimeout(r,60));
async function waitFor(expr){for(let i=0;i<150;i++){if(await c.ev(expr))return;await delay();}throw Error('Review rendering deadline exceeded');}
try{
await c.ev(`history.pushState({},'','/reviews');dispatchEvent(new PopStateEvent('popstate'))`);
await waitFor(`!!document.querySelector('main select')`);
for(const name of ['Dousoft It Solution Pvt. Ltd.','Puma']){
await c.ev(`(()=>{const buttons=[...document.querySelectorAll('header button')];buttons.find(b=>/Dousoft|Puma|All Businesses/.test(b.innerText)).click();})()`);
await waitFor(`[...document.querySelectorAll('button')].some(b=>b.innerText.startsWith(${JSON.stringify(name+'\n')}))`);
await c.ev(`(()=>{[...document.querySelectorAll('button')].find(b=>b.innerText.startsWith(${JSON.stringify(name+'\n')})).click();})()`);
await waitFor(`document.querySelector('main')?.innerText.split('\\n')[1]===${JSON.stringify(name)}&&!!document.querySelector('main select')`);
await c.ev(`document.querySelector('a[href="/reviews"]').click()`);
await waitFor(`document.querySelector('main').innerText.includes('Synced Reviews')`);
for(const index of [1,2,0]){
await c.ev(`(()=>{const s=document.querySelector('main select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,s.options[${index}].value);s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
await waitFor(index===2?`document.querySelector('main').innerText.includes('No stored reviews for this location')`:`document.querySelectorAll('main time').length===3`);
const row=await c.ev(`({business:${JSON.stringify(name)},selection:document.querySelector('main select').selectedOptions[0].text,value:document.querySelector('main select').value,cards:document.querySelectorAll('main .space-y-3 > div.rounded-lg').length,dates:document.querySelectorAll('main time').length,comments:document.querySelectorAll('main .space-y-3 > div.rounded-lg > p').length,replies:document.querySelector('main').innerText.split('Published reply:').length-1})`);
assert.equal(row.cards,index===2?0:3);assert.equal(row.dates,row.cards);if(index===0)assert.equal(row.value,'');rows.push(row);
}
// Leave and return: All Locations must remain explicit, even after prior single-location reads.
await c.ev(`document.querySelector('a[href="/dashboard"]').click()`);await delay();await c.ev(`document.querySelector('a[href="/reviews"]').click()`);await waitFor(`document.querySelectorAll('main time').length===3`);assert.equal(await c.ev(`document.querySelector('main select').value`),'');
}
await c.cmd('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFile('documentation/performance/reviews-authenticated.png',Buffer.from(r.data,'base64')));
await fs.writeFile('documentation/performance/reviews-verification.json',JSON.stringify(rows,null,2));console.log(rows);
}finally{c.close();}
