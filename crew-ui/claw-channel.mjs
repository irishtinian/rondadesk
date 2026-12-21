// Persistent native approval client. Credentials stay in the owner's local runtime.
import {readFileSync,readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {createInterface} from 'node:readline';
import {openclawDist} from './runtime-paths.mjs';
import {pathToFileURL} from 'node:url';
// OpenClaw renombra sus chunks internos en cada versión: se busca cada pieza por el nombre real que exporta, no por el archivo.
const DIST=openclawDist();
async function openclawExport(prefix,name){
 for(const file of readdirSync(DIST).filter(f=>f.startsWith(prefix)&&f.endsWith('.mjs')).sort()){
  const clause=[...readFileSync(DIST+file,'utf8').matchAll(/export ?\{([^}]*)\}/g)].at(-1)?.[1];
  const alias=clause?.split(',').map(part=>part.trim().split(/\s+as\s+/)).find(([real])=>real===name);
  if(alias)return (await import(pathToFileURL(DIST+file).href))[alias[1]??alias[0]];
 }
 throw Error('openclaw_export_missing:'+name);
}
const GatewayClient=await openclawExport('client-','GatewayClient');
const loadIdentity=await openclawExport('device-identity-async-','loadDeviceIdentityIfPresentAsync');
const cfg=JSON.parse(readFileSync(homedir()+'/.openclaw/openclaw.json','utf8'));
const emit=value=>process.stdout.write(JSON.stringify(value)+'\n');
const sessionKey=process.env.MYCREWAI_SESSION_KEY;
let timeout;
const client=new GatewayClient({url:'ws://127.0.0.1:'+cfg.gateway.port,token:cfg.gateway.auth.token,deviceIdentity:await loadIdentity(),clientName:'cli',clientDisplayName:'RondaDesk approvals',mode:'cli',role:'operator',scopes:['operator.admin','operator.approvals'],caps:['approvals','exec-approvals','plugin-approvals'],minProtocol:4,maxProtocol:4,onEvent:event=>{if(sessionKey&&event.payload?.sessionKey===sessionKey&&['agent','session.tool'].includes(event.event))emit(event);},onHelloOk:async()=>{clearTimeout(timeout);emit({ready:true});if(sessionKey){try{await client.request('sessions.subscribe',{});await client.request('sessions.messages.subscribe',{key:sessionKey});}catch{}}},onConnectError:()=>{emit({error:'approval_channel_unavailable'});process.exit(1);}});
client.start();
timeout=setTimeout(()=>{emit({error:'approval_channel_timeout'});process.exit(1);},15000);timeout.unref();
const input=createInterface({input:process.stdin});
input.on('line',async line=>{try{const r=JSON.parse(line);if(!/^((exec|plugin|openclaw)\.approval\.(list|resolve)|approval\.resolve)$/.test(r.method)&&r.method!=='chat.abort')throw Error();const result=await client.request(r.method,r.params,{timeoutMs:15000});emit({id:r.id,result});}catch{emit({error:'approval_rpc_failed'});}});
input.on('close',()=>{client.stop();process.exit();});


