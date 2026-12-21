// Puente con los agentes nativos (native_bridge.py) y con APIs compatibles con OpenAI. Contrato: adapters/ADAPTERS.md.
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {PYTHON,childPath,findBin,hermesPython} from './runtime-paths.mjs';
import {launchExampleAdapter} from './adapters/example-adapter.mjs';

function displayDetails(value){
 if(Array.isArray(value))return value.map(displayDetails);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,/(password|secret|token|api.?key|authorization|cookie)/i.test(key)?'[oculto]':displayDetails(v)]));
 if(typeof value==='string')return value.replace(/\b(?:sk-[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9._-]+)/g,'[credencial oculta]');
 return value;
}

// Qué motor atiende a cada agente. RONDADESK_RUNTIME: auto (por defecto), native o http; participants.json puede fijarlo
// por agente con "runtime". En auto se usa la CLI nativa si está instalada y, si no, la API compatible con OpenAI configurada.
const COMMANDS={claude:'claude',codex:'codex',antigravity:'agy',openclaw:'openclaw',hermes:'hermes'};
const nativeInstalled=platform=>platform==='hermes'?!!(findBin('hermes')||existsSync(join(homedir(),'.hermes','hermes-agent'))):!!(COMMANDS[platform]&&findBin(COMMANDS[platform]));
export function runtimeFor(agent,env=process.env){
 const mode=agent.runtime||env.RONDADESK_RUNTIME||'auto';
 if(mode==='native'||mode==='http')return mode;
 if(nativeInstalled(agent.platform))return 'native';
 return env.EXAMPLE_AGENT_API_URL?'http':null;
}
// Marca como no disponible lo que no se puede ejecutar aquí y dice con claridad qué hay detrás de cada nombre.
export function describeAgents(agents,env=process.env){
 for(const agent of Object.values(agents)){
  const runtime=runtimeFor(agent,env);
  const official={openclaw:env.RONDADESK_OPENCLAW_URL,hermes:env.RONDADESK_HERMES_URL}[agent.platform];if(/^https?:\/\//.test(official||''))agent.officialUrl=official;
  if(agent.platform==='antigravity')agent.defaultMode=env.RONDADESK_GEMINI_MODE||'accept-edits';
  if(runtime==='http'){agent.engine='http';agent.available=agent.available!==false;agent.detail='API compatible · '+(env.EXAMPLE_AGENT_MODEL||'modelo sin definir')+' (no es '+agent.platform+' nativo)';agent.permissionNotice='Este participante solo conversa: no ejecuta herramientas en el equipo.';}
  else if(!runtime){agent.available=false;agent.detail='No instalado en este equipo · consulta ONBOARDING.md';}
  else if(agent.platform==='codex')agent.permissionNotice=env.RONDADESK_CODEX_ACCESS==='full'?'Codex tiene acceso total, sin aprobaciones: puede modificar archivos y ejecutar comandos sin pedir confirmación.':'Codex trabaja en su carpeta y pide aprobación para lo demás.';
  else if(agent.platform==='antigravity')agent.permissionNotice=(env.RONDADESK_GEMINI_MODE||'accept-edits')==='auto'?'Gemini trabaja en modo auto: puede editar archivos y ejecutar comandos sin confirmación.':'Gemini edita archivos y ejecuta comandos habituales; pide aprobación para acciones irreversibles.';
 }
 return agents;
}

export function launchNative(options){
 const platform=options.platform||options.agent;
 if(runtimeFor({platform,runtime:options.runtime},{...process.env,...(options.env||{})})==='http')return launchExampleAdapter({...options,env:{...process.env,...(options.env||{})}});
 return launchBridge(options);
}

function launchBridge({root,agent,platform,request,onEvent,timeoutMs=1800000,approvalTimeoutMs=900000,env={}}){
 const python=platform==='hermes'?hermesPython():PYTHON;
 const child=spawn(python,[join(root,'native_bridge.py')],{cwd:root,detached:true,env:{...process.env,...env,PATH:childPath()},stdio:['pipe','pipe','pipe']});
 const stops=new Map();
 const pending=new Map();let buffer='',answer=null,bridgeError=null,ended=false,foregroundDone=false,finish;
 const finished=new Promise(resolve=>{finish=resolve;});
 const write=data=>{if(!child.stdin.destroyed)child.stdin.write(JSON.stringify(data)+'\n');};
 function decide(id,decision,status=decision==='allow'?'approved':'denied'){
  const item=pending.get(id);if(!item||item.kind==='question'||ended)return false;
  pending.delete(id);clearTimeout(item.timer);
  write({requestId:item.requestId,decision});onEvent({type:'approvalResolved',id,status});return true;
 }
 function answerQuestion(id,text,status='answered'){
  const item=pending.get(id);if(!item||item.kind!=='question'||ended)return false;
  pending.delete(id);clearTimeout(item.timer);write({requestId:item.requestId,answer:text});
  onEvent({type:'approvalResolved',id,status,answer:text});return true;
 }
 function dismiss(id,status){return pending.get(id)?.kind==='question'?answerQuestion(id,'',status):decide(id,'deny',status);}
 function cancel(){for(const id of [...pending.keys()])dismiss(id,'cancelled');try{process.kill(-child.pid,'SIGTERM');}catch{}setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},3000).unref();}
 const promise=new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{bridgeError='timeout';cancel();},timeoutMs);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',chunk=>{
   buffer+=chunk;
   if(buffer.length>8*1024*1024){bridgeError='response_too_large';cancel();return;}
   let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i);buffer=buffer.slice(i+1);let event;try{event=JSON.parse(line);}catch{continue;}
    if(event.type==='delegationStop'){const done=stops.get(event.requestId);if(done){stops.delete(event.requestId);done(event.ok===true);}continue;}
    if(event.type==='approval'||event.type==='question'){
     if(typeof event.requestId!=='string'||pending.size>=16){bridgeError='invalid_approval';cancel();continue;}
     const id=randomUUID(),expiresAt=Date.now()+approvalTimeoutMs;
     const item={id,requestId:event.requestId,kind:event.type,agent,title:String(event.title||(event.type==='question'?'Pregunta del agente':'Autorizar operación')),details:displayDetails(event.details),expiresAt};
     item.timer=setTimeout(()=>dismiss(id,'expired'),approvalTimeoutMs);pending.set(id,item);
     onEvent({type:event.type,id,agent,title:item.title,details:item.details,expiresAt});
    }else if(event.type==='foregroundResult'&&platform==='hermes'&&!foregroundDone&&typeof event.text==='string'&&event.text){foregroundDone=true;answer=event.text;onEvent({type:'foregroundFinished'});resolve(answer);}
    else if(event.type==='background'&&platform==='hermes')onEvent(displayDetails(event));
    else if(['session','accepted','activity','text','model','status','management'].includes(event.type)){onEvent(event.type==='management'?{...displayDetails(event),contextTokens:Number.isFinite(event.contextTokens)?event.contextTokens:undefined}:event.type==='activity'?{...event,details:displayDetails(event.details)}:event.type==='status'?{...event,text:displayDetails(event.text)}:event);}
    else if(event.type==='result')answer=event.text;
    else if(event.type==='error'){if(bridgeError!=='timeout'&&bridgeError!=='response_too_large')bridgeError=event.code||'runtime_failed';}
   }
  });
  child.stderr.resume();child.stdin.on('error',()=>{});
  child.on('error',()=>{clearTimeout(timer);finish({ok:false,error:'unavailable'});reject(Error('unavailable'));});
  child.on('close',code=>{
   clearTimeout(timer);for(const id of [...pending.keys()])dismiss(id,'cancelled');ended=true;
   finish({ok:code===0&&!bridgeError,error:bridgeError||'runtime_failed'});
   if(code!==0||bridgeError||typeof answer!=='string'||!answer)reject(Error(bridgeError||'runtime_failed'));else resolve(answer);
  });
 });
 function stopTask(jobId){if(ended||platform!=='hermes')return Promise.resolve(false);return new Promise(resolve=>{const requestId=randomUUID();const timer=setTimeout(()=>{stops.delete(requestId);resolve(false);},5000);stops.set(requestId,ok=>{clearTimeout(timer);resolve(ok);});write({type:'stopDelegation',requestId,jobId});});}
 write({...request,agent});return {child,promise,finished,cancel,decide,answerQuestion,pending,stopTask,get ended(){return ended;}};
}
