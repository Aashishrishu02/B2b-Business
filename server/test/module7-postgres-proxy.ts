import net from 'node:net';
import {assertIsolatedQaEnvironment} from '../src/common/utils/qa-isolation.guard.js';
// Faults affect only sockets created by this test-owned loopback proxy.
export async function createQaPostgresProxy(){
 assertIsolatedQaEnvironment(process.env);
 const target=new URL(process.env.DATABASE_URL!);const upstreamPort=Number(target.port||5432);const sockets=new Set<net.Socket>();let blocked=false;let recovery:ReturnType<typeof setTimeout>|undefined;
 const server=net.createServer(client=>{
  if(blocked){client.destroy();return;}
  const upstream=net.connect({host:'127.0.0.1',port:upstreamPort});
  for(const socket of [client,upstream]){sockets.add(socket);socket.on('error',()=>{client.destroy();upstream.destroy();});socket.on('close',()=>sockets.delete(socket));}
  client.pipe(upstream);upstream.pipe(client);
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 target.hostname='127.0.0.1';target.port=String((server.address() as net.AddressInfo).port);
 return {url:target.toString(),interrupt(){blocked=true;for(const socket of sockets)socket.destroy();recovery=setTimeout(()=>{blocked=false;},100);},async recover(){if(recovery)clearTimeout(recovery);blocked=false;},async close(){if(recovery)clearTimeout(recovery);for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()));}};
}
