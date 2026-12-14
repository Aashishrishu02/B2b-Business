const tabs=await(await fetch('http://localhost:9222/json/list')).json();
const tab=tabs.find(t=>t.type==='page'&&t.url==='about:blank');
if(!tab)throw Error('Dedicated blank tab not found');
const ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
ws.send(JSON.stringify({id:1,method:'Page.navigate',params:{url:'http://localhost:3001/login'}}));
await new Promise(r=>{ws.onmessage=e=>{if(JSON.parse(e.data).id===1)r();};});ws.close();console.log('Dedicated browser opened http://localhost:3001/login');
