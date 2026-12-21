import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const kinds=new Set(['finished','needs-input','failed']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const descriptions={finished:'El trabajo ha terminado. Abre la conversación para revisarlo.','needs-input':'Un agente necesita tu respuesta. Abre la conversación para continuar.',failed:'El trabajo ha encontrado un problema. Abre la conversación para revisarlo.',test:'Prueba de avisos de RondaDesk. Toca para abrir la aplicación.'};
const failure=(status,message)=>Object.assign(Error(message),{status});
const hash=value=>createHash('sha256').update(value).digest('hex');
function serverUrl(value,{privateHttp=false}={}){
 try{const url=new URL(value);if(url.username||url.password||url.search||url.hash)return null;
  if(url.protocol!=='https:'&&!(privateHttp&&url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))return null;
  return url.href.replace(/\/+$/,'');
 }catch{return null;}
}

// The caller owns authentication/CSRF and emits only new lifecycle events. No history is scanned.
export function createNotifications({root,dataDir,origin,env=process.env,fetchImpl=fetch,now=Date.now,timeoutMs=6000}={}){
 const directory=dataDir||join(root,'data'),file=join(directory,'notifications.json');
 const base=serverUrl(env.MYCREW_NTFY_URL,{privateHttp:true});
 const publicUrl=serverUrl(env.MYCREW_NTFY_PUBLIC_URL);
 const appUrl=serverUrl(origin,{privateHttp:true});
 const topic=typeof env.MYCREW_NTFY_TOPIC==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(env.MYCREW_NTFY_TOPIC)?env.MYCREW_NTFY_TOPIC:null;
 const token=typeof env.MYCREW_NTFY_TOKEN==='string'&&env.MYCREW_NTFY_TOKEN.trim()&&!/[\r\n]/.test(env.MYCREW_NTFY_TOKEN)?env.MYCREW_NTFY_TOKEN:null;
 const phoneUser=typeof env.MYCREW_NTFY_PHONE_USER==='string'?env.MYCREW_NTFY_PHONE_USER:null;
 const phonePassword=typeof env.MYCREW_NTFY_PHONE_PASSWORD==='string'?env.MYCREW_NTFY_PHONE_PASSWORD:null;
 const configured=!!(base&&topic&&token&&appUrl);
 let data={version:1,enabled:false,muted:false,events:[]},storageError=false,closed=false,running=false;
 const queue=[],waiters=[];let controller=null;
 if(existsSync(file))try{
  const saved=JSON.parse(readFileSync(file,'utf8'));
  if(saved.version!==1||typeof saved.enabled!=='boolean'||typeof saved.muted!=='boolean'||!Array.isArray(saved.events))throw Error('Invalid notification store');
  data={version:1,enabled:saved.enabled,muted:saved.muted,events:saved.events.filter(event=>event&&/^[a-f0-9]{64}$/.test(event.id)&&Number.isFinite(event.at)&&typeof event.status==='string'&&[...kinds,'test'].includes(event.kind)).slice(-2000)};
  for(const event of data.events)if(['queued','sending'].includes(event.status))event.status='interrupted';
 }catch{storageError=true;}
 function persist(){
  if(storageError)throw failure(503,'No se pueden guardar los ajustes de avisos. Revisa el almacenamiento del servidor.');
  const cutoff=now()-30*86400000;data.events=data.events.filter(event=>event.at>=cutoff).slice(-2000);
  mkdirSync(directory,{recursive:true,mode:0o700});
  const temporary=file+'.'+randomUUID()+'.tmp';
  try{writeFileSync(temporary,JSON.stringify(data)+'\n',{mode:0o600});renameSync(temporary,file);}catch{storageError=true;throw failure(503,'No se pueden guardar los ajustes de avisos. Revisa el almacenamiento del servidor.');}
 }
 function get({setup=false}={}){
  const last=data.events.findLast(event=>!event.status.startsWith('skipped'));
  return {configured,enabled:data.enabled,muted:data.muted,active:configured&&data.enabled&&!data.muted&&!storageError&&!closed,storageError,
   lastDelivery:last?{kind:last.kind,status:last.status,at:new Date(last.at).toISOString(),...(last.error?{error:last.error}:{})}:null,
   ...(setup?{subscription:publicUrl&&topic?{url:publicUrl,topic,user:phoneUser,canReveal:!!(phoneUser&&phonePassword)}:null}:{}),
   message:storageError?'No se pueden guardar los avisos.':!configured?'El envío al móvil aún no está configurado.':data.muted?'Los avisos están silenciados.':!data.enabled?'Los avisos están desactivados.':'Los avisos están activados.'};
 }
 function finishWaiters(){if(!running&&!queue.length)for(const resolve of waiters.splice(0))resolve();}
 async function deliver(event){
  if(closed){event.status='interrupted';persist();return;}
  if(event.kind!=='test'&&(!data.enabled||data.muted)){event.status=data.muted?'skipped-muted':'skipped-disabled';persist();return;}
  event.status='sending';persist();controller=new AbortController();
  const timer=setTimeout(()=>controller?.abort(),timeoutMs);timer.unref?.();
  try{
   const click=new URL(appUrl+'/');if(event.roomId)click.searchParams.set('room',event.roomId);
   const response=await fetchImpl(base+'/',{method:'POST',redirect:'error',signal:controller.signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({topic,title:'RondaDesk',message:descriptions[event.kind],click:click.href,priority:event.kind==='needs-input'||event.kind==='failed'?4:3,tags:[event.kind==='failed'?'warning':event.kind==='needs-input'?'question':'white_check_mark']})});
   await response.body?.cancel?.();
   if(!response.ok)throw failure(response.status,'El servidor de avisos rechazó el envío'+(response.status===401||response.status===403?' por su configuración de acceso.':'.'));
   event.status='sent';delete event.error;
  }catch(error){event.status=closed?'interrupted':'failed';event.error=closed?'El envío se interrumpió durante el cierre.':controller.signal.aborted?'El servidor de avisos no respondió a tiempo.':error.status?'El servidor de avisos rechazó el envío'+(error.status===401||error.status===403?' por su configuración de acceso.':'.'):'No se pudo contactar con el servidor de avisos.';}
  finally{clearTimeout(timer);controller=null;persist();}
 }
 async function pump(){
  if(running)return;running=true;
  try{while(queue.length){const entry=queue.shift();try{await deliver(entry.event);entry.resolve?.(entry.event);}catch{entry.event.status='failed';entry.resolve?.(entry.event);}}}
  finally{running=false;finishWaiters();}
 }
 function record({eventId,kind,roomId},test=false){
  if(closed)throw failure(503,'El servicio de avisos se está cerrando.');
  if(storageError)throw failure(503,'No se pueden guardar los avisos. Revisa el almacenamiento del servidor.');
  if(!test&&(!kinds.has(kind)||typeof eventId!=='string'||!eventId||eventId.length>256||/[\x00-\x1f]/.test(eventId)||!uuid.test(roomId||'')))throw failure(400,'El evento de aviso no es válido.');
  if(test&&roomId&&!uuid.test(roomId))throw failure(400,'La conversación no es válida.');
  const id=hash(eventId),existing=data.events.find(event=>event.id===id);
  if(existing)return {accepted:false,reason:'duplicate',status:existing.status};
  const status=!configured?'skipped-unconfigured':!test&&data.muted?'skipped-muted':!test&&!data.enabled?'skipped-disabled':queue.length>=32?'skipped-capacity':'queued';
  const event={id,kind,at:now(),status,...(roomId?{roomId}:{})};data.events.push(event);persist();
  if(status!=='queued')return {accepted:false,reason:status.slice(8)};
  const settled=new Promise(resolve=>queue.push({event,resolve}));void pump();
  return {accepted:true,settled};
 }
 function emit(event){const {settled,...result}=record(event);return result;}
 async function post(path,payload={}){
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw failure(400,'Los ajustes no son válidos.');
  if(path==='/api/notifications/setup'){
   if(Object.keys(payload).length!==1||payload.reveal!==true)throw failure(400,'Solicita explícitamente mostrar la clave del móvil.');
   if(!publicUrl||!topic||!phoneUser||!phonePassword)throw failure(409,'La cuenta del móvil aún no está configurada.');
   return {subscription:{url:publicUrl,topic,user:phoneUser,password:phonePassword}};
  }
  if(path==='/api/notifications/settings'){
   const keys=Object.keys(payload);if(!keys.length||keys.some(key=>!['enabled','muted'].includes(key)||typeof payload[key]!=='boolean'))throw failure(400,'Los ajustes no son válidos.');
   if(payload.enabled&&!configured)throw failure(409,'Configura primero el servidor privado de avisos.');
   const previous={enabled:data.enabled,muted:data.muted};Object.assign(data,payload);
   try{persist();}catch(error){Object.assign(data,previous);throw error;}return get();
  }
  if(path==='/api/notifications/test'){
   if(Object.keys(payload).some(key=>key!=='roomId'))throw failure(400,'La prueba no es válida.');
   if(!configured)throw failure(409,'El envío al móvil aún no está configurado.');
   const result=record({eventId:'test:'+randomUUID(),kind:'test',roomId:payload.roomId},true);
   if(!result.accepted)throw failure(429,'Hay varios avisos pendientes. Prueba dentro de unos segundos.');
   const event=await result.settled;
   if(event.status!=='sent')throw failure(502,event.error||'No se pudo enviar el aviso de prueba.');
   return {...get(),test:{status:'accepted',message:'El servidor aceptó la prueba. Comprueba si llegó al móvil.'}};
  }
  throw failure(404,'Ruta de avisos no encontrada.');
 }
 function idle(){return running||queue.length?new Promise(resolve=>waiters.push(resolve)):Promise.resolve();}
 async function close(){closed=true;controller?.abort();await idle();}
 return {get,post,emit,idle,close};
}
