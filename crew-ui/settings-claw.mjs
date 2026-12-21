import {readFileSync,readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {createInterface} from 'node:readline';
import {openclawDist} from './runtime-paths.mjs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

// OpenClaw renames internal chunks on every release. Resolve the real export
// instead of pinning a build hash, as the persistent approval channel does.
const DIST=openclawDist();
async function openclawExport(prefix,name){
 for(const file of readdirSync(DIST).filter(file=>file.startsWith(prefix)&&file.endsWith('.mjs')).sort()){
  const clause=[...readFileSync(DIST+file,'utf8').matchAll(/export ?\{([^}]*)\}/g)].at(-1)?.[1];
  const alias=clause?.split(',').map(part=>part.trim().split(/\s+as\s+/)).find(([real])=>real===name);
  if(alias)return (await import(pathToFileURL(DIST+file).href))[alias[1]??alias[0]];
 }
 throw Error('openclaw_export_missing:'+name);
}
const GatewayClient=await openclawExport('client-','GatewayClient');
const loadIdentity=await openclawExport('device-identity-async-','loadDeviceIdentityIfPresentAsync');

const input=createInterface({input:process.stdin});
const req=JSON.parse(await new Promise(resolve=>input.once('line',resolve)));input.close();
const cfg=JSON.parse(readFileSync(homedir()+'/.openclaw/openclaw.json','utf8'));
const names=['SOUL.md','AGENTS.md','USER.md','MEMORY.md'];
// Agentes de OpenClaw con chat directo en RondaDesk, según participants.json.
const DIRECT=new Set((()=>{try{return Object.values(JSON.parse(readFileSync(new URL('./participants.json',import.meta.url),'utf8')).agents).filter(a=>a.platform==='openclaw').map(a=>a.nativeId||'main');}catch{return ['main'];}})());
const consoleSections=new Set(['status','agents','automations','sessions','models','devices','extensions','memory','diagnostics']);
const adminRead=req.op==='console'&&['status','devices'].includes(req.section);
const adminWrite=req.op==='skill-toggle'||req.op==='write'||req.op==='action';
let done=false,timeout;

function finish(value){if(done)return;done=true;clearTimeout(timeout);client.stop();process.stdout.write(JSON.stringify(value)+'\n',()=>{process.exitCode=0;});}
function text(value,max=240){return typeof value==='string'?value.replaceAll(homedir(),'[ruta]').replace(/\/(?:home|mnt|media|Users|var|etc|tmp|opt|root)\/[^\s,;]+/g,'[ruta]').replace(/[A-Z]:\\[^\s,;]+/gi,'[ruta]').replace(/authorization\s*:\s*bearer\s+[^\s,;]+/gi,'Authorization: Bearer [redactado]').replace(/\bbearer\s+[^\s,;"']+/gi,'Bearer [redactado]').replace(/((?:token|secret|password|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s,;"']+/gi,'$1[redactado]').replace(/[?&](token|secret|password|api[_-]?key)=[^&#\s]+/gi,'?$1=[redactado]').replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[correo]').replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g,'[ip]').slice(0,max):'';}
function issue(value){const source=String(value||'').toLowerCase();if(/auth|credential|token|secret|password|api.?key/.test(source))return 'Credencial o autenticación no disponible.';if(/symbolic link|symlink/.test(source))return 'El backup contiene un enlace simbólico no portable.';if(/permission|eacces|unreadable|not readable/.test(source))return 'Recurso no legible por permisos.';if(/timeout|timed out/.test(source))return 'La comprobación agotó el tiempo.';if(/connect|network|unavailable|econn/.test(source))return 'Conexión no disponible.';return 'El runtime informó de un error; revisa el panel oficial.';}
function targetLabel(value){return typeof value==='string'&&(/^\//.test(value)||/^[A-Z]:\\/i.test(value))?'Almacenamiento local':text(value,100);}
function requirement(value){const source=String(value||'');return text(source.split(/[\\/]/).pop()||'Requisito no disponible',100);}
function modelRef(value){return text(typeof value==='string'?value:value?.primary||value?.model||'',160);}
function number(value){return Number.isFinite(value)?value:null;}
function state(value){return text(value||'unknown',80).toLowerCase();}
function schedule(value={}){return {kind:text(value.kind,40),everyMs:number(value.everyMs),expr:text(value.expr||value.cron,120),tz:text(value.tz||value.timezone,80)};}
function sessionSource(item={}){const key=String(item.key||'').toLowerCase();if(key.includes('cron'))return 'automatización';if(key.includes('telegram'))return 'telegram';if(key.includes('mycrewai')||key.includes('crew'))return 'mycrewai';return text(item.kind||'otra',40);}
function channelRows(channels={}){return Object.entries(channels).map(([name,c])=>({name:text(name,80),running:c?.running===true,connected:c?.connected===true,error:c?.error?issue(c.error):''}));}
function deviceName(item={}){return text(item.displayName||item.nodeSurface?.displayName||item.name||item.platform||'Dispositivo',100);}
function providerRows(auth={}){return (auth.providers||[]).map(p=>({provider:text(p.provider,80),name:text(p.displayName||p.provider,100),status:state(p.status),expiresAt:number(p.expiry?.expiresAt),remainingMs:number(p.expiry?.remainingMs),profiles:(p.profiles||[]).reduce((out,profile)=>{const key=state(profile.status);out[key]=(out[key]||0)+1;return out;},{})}));}
function backupRun(run){return run?{createdAt:number(run.createdAt),status:state(run.status),kind:text(run.kind,40),bytes:number(run.bytes),pushFailed:run.pushFailed===true,error:run.error?issue(run.error):''}:null;}
function jobRow(job={}){return {id:text(job.id,100),name:text(job.displayName||job.name||'Automatización',180),agent:text(job.effectiveAgentId||job.agentId||'default',80),enabled:job.enabled===true,schedule:schedule(job.schedule),next:number(job.nextRunAtMs||job.state?.nextRunAtMs),lastRunAt:number(job.lastRunAtMs||job.state?.lastRunAtMs),last:state(job.lastRunStatus||job.state?.lastRunStatus||job.state?.lastStatus),lastDurationMs:number(job.state?.lastDurationMs),delivery:state(job.lastDeliveryStatus||job.state?.lastDeliveryStatus),consecutiveErrors:number(job.state?.consecutiveErrors)||0,consecutiveSkipped:number(job.state?.consecutiveSkipped)||0};}
function activeJobFailure(job={}){return job.enabled===true&&(job.consecutiveErrors>0||['error','failed'].includes(job.last));}
function sessionRow(item={}){const used=number(item.totalTokens),context=number(item.contextTokens);return {name:text(item.label||item.displayName||item.title||item.agentId||'Sesión',180),agent:text(item.agentId||'default',80),source:sessionSource(item),status:state(item.status),background:item.isBackground===true,aborted:item.abortedLastRun===true,updatedAt:number(item.updatedAt),model:text(item.model,160),provider:text(item.modelProvider,80),inputTokens:number(item.inputTokens),outputTokens:number(item.outputTokens),totalTokens:used,contextTokens:context,contextPercent:used!==null&&context?Math.min(999,Math.round(used/context*100)):null};}
function pluginRow(plugin={}){const error=plugin.runtime?.error||plugin.error;return {id:text(plugin.id,120),name:text(plugin.name||plugin.id,140),version:text(plugin.version,60),description:text(plugin.description,240),enabled:plugin.enabled===true,status:state(plugin.runtime?.state||plugin.status),error:error?issue(error):'',tools:Array.isArray(plugin.toolNames)?plugin.toolNames.length:null,hooks:Number.isFinite(plugin.hookCount)?plugin.hookCount:null};}
function capabilities(value){if(Array.isArray(value))return value.map(v=>text(v,80)).filter(Boolean).slice(0,30);if(value&&typeof value==='object')return Object.keys(value).filter(key=>value[key]).map(v=>text(v,80)).slice(0,30);return [];}
function memoryRow(agentId,health={},doctor={}){const status=typeof health.status==='string'?state(health.status):health.error?'unavailable':'unknown',embedding=doctor.embedding||{},dreaming=doctor.dreaming||{},available=!health.error&&status==='ready',doctorAvailable=!doctor.error&&Boolean(doctor.provider||doctor.embedding||doctor.dreaming);return {agent:text(agentId,80),available,doctorAvailable,status,provider:text(doctor.provider||health.providerId,80),embedding:{checked:doctorAvailable&&embedding.checked===true,ok:doctorAvailable&&embedding.ok===true,error:embedding.checked===true&&embedding.error?issue(embedding.error):''},dreaming:{known:doctorAvailable&&Boolean(doctor.dreaming),enabled:dreaming.enabled===true,storageMode:text(dreaming.storageMode,60),shortTermCount:number(dreaming.shortTermCount),signalCount:number(dreaming.totalSignalCount),promotedTotal:number(dreaming.promotedTotal),promotedToday:number(dreaming.promotedToday),lastPromotedAt:text(dreaming.lastPromotedAt,80)},issues:(health.error||status!=='ready'?1:0)+(doctorAvailable?0:1)+(embedding.checked===true&&embedding.ok!==true?1:0),error:health.error?issue(health.error):doctor.error?issue(doctor.error):health.message&&status!=='ready'?issue(health.message):''};}
function unhealthy(value){return !['ok','static','ready','connected','success','completed','skipped'].includes(state(value));}
function fingerprint(value){return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function jobActionRow(job={}){const row=jobRow(job);return {...row,fingerprint:fingerprint(job)};}
function pairingRow(item={}){const sourceRoles=[...(Array.isArray(item.roles)?item.roles:[]),item.role].filter(value=>typeof value==='string'),sourceScopes=Array.isArray(item.scopes)?item.scopes:[],permissionsComplete=sourceRoles.length>0&&sourceRoles.length<=100&&sourceScopes.length<=100&&sourceRoles.every(value=>value.length>0&&value.length<=120&&text(value,120)===value)&&sourceScopes.every(value=>value.length>0&&value.length<=160&&text(value,160)===value),roles=[...new Set(sourceRoles.map(value=>text(value,120)))],scopes=[...new Set(sourceScopes.map(value=>text(value,160)))],row={ref:fingerprint({requestId:String(item.requestId||'')}),name:deviceName(item),platform:text(item.platform||item.nodeSurface?.platform,80),family:text(item.deviceFamily,80),client:text(item.clientId||item.clientMode,80),roles,scopes,permissionsComplete,requestedAt:number(item.requestedAtMs||item.createdAtMs),expiresAt:number(item.expiresAtMs)};return {...row,fingerprint:fingerprint(item)};}
function pluginActionRow(plugin={}){const row=pluginRow(plugin),actionable=row.enabled&&(row.error||row.status==='service-failed');return {...row,actionable,fingerprint:fingerprint(plugin)};}
function restartPreflightRow(value={}){const counts=value.counts||{},row={safe:value.safe===true,summary:text(value.summary,300),counts:{queueSize:number(counts.queueSize),pendingReplies:number(counts.pendingReplies),embeddedRuns:number(counts.embeddedRuns),cronRuns:number(counts.cronRuns),backgroundExecSessions:number(counts.backgroundExecSessions),rootRequests:number(counts.rootRequests),agentRuns:number(counts.agentRuns),totalActive:number(counts.totalActive)},blockers:(value.blockers||[]).map(item=>({kind:text(item.kind,60),count:number(item.count),message:text(item.message,220)})).slice(0,12)};return {...row,fingerprint:fingerprint(row)};}

const client=new GatewayClient({url:'ws://127.0.0.1:'+cfg.gateway.port,token:cfg.gateway.auth.token,deviceIdentity:await loadIdentity(),clientName:'cli',clientDisplayName:'RondaDesk settings',mode:'cli',role:'operator',scopes:[adminRead||adminWrite?'operator.admin':'operator.read'],minProtocol:4,maxProtocol:4,onConnectError:()=>finish({error:'unavailable'}),onHelloOk:async()=>{
 try{
  const rpc=(method,params)=>client.request(method,params,{timeoutMs:15000});
	  const attempt=async(method,params)=>{try{return {ok:true,value:await rpc(method,params)};}catch(error){return {ok:false,error:issue(error?.message)};}};
  if(req.op==='console'){
   if(!consoleSections.has(req.section))throw Error('invalid_operation');
	   if(req.section==='status'){
	    const [healthCheck,systemCheck,backupCheck,cronCheck,authCheck,deviceCheck,pairCheck,pluginCheck,restartCheck]=await Promise.all([attempt('health',{}),attempt('status',{includeChannelSummary:true}),attempt('backup.status',{}),attempt('cron.list',{includeDisabled:true}),attempt('models.authStatus',{agentId:'main'}),attempt('node.list',{}),attempt('device.pair.list',{}),attempt('plugins.list',{}),attempt('gateway.restart.preflight',{})]),health=healthCheck.value||{},system=systemCheck.value||{},backups=backupCheck.value||{},cron=cronCheck.value||{},auth=authCheck.value||{},devices=deviceCheck.value||{},pairs=pairCheck.value||{},plugins=pluginCheck.value||{};
	    const jobs=(cron.jobs||[]).map(jobActionRow),providers=providerRows(auth),targets=(backups.targets||[]).map(item=>({kind:text(item.kind,40),target:targetLabel(item.target),latest:backupRun(item.latest),latestOk:backupRun(item.latestOk)})),channels=channelRows(health.channels),pending=(pairs.pending||[]).map(pairingRow),pluginRows=(plugins.plugins||[]).filter(plugin=>plugin.installed!==false).map(pluginActionRow),restart=restartCheck.ok?restartPreflightRow(restartCheck.value):null,alerts=[],providersAvailable=authCheck.ok&&auth.unavailable!==true;
	    if(!healthCheck.ok||health.ok!==true)alerts.push({level:'error',kind:'gateway',title:'Gateway no saludable',detail:'La comprobación nativa no confirmó un estado correcto.'});
	    if(!systemCheck.ok)alerts.push({level:'warning',title:'Métricas no disponibles',detail:'No se pudo consultar el estado interno del gateway.'});
	    if(system.eventLoop?.degraded)alerts.push({level:'error',title:'Event loop degradado',detail:'La latencia interna del gateway requiere revisión.'});
	    if(!providersAvailable)alerts.push({level:'warning',title:'Modelos no comprobados',detail:'No se pudo confirmar la autenticación de proveedores para el agente principal.'});
    for(const p of providers.filter(p=>unhealthy(p.status)))alerts.push({level:p.status==='expiring'?'warning':'error',kind:'provider',title:'Proveedor '+p.name,detail:'Estado de autenticación: '+p.status+'.'});
	    if(!cronCheck.ok)alerts.push({level:'warning',title:'Automatizaciones no comprobadas',detail:'No se pudo consultar el inventario de automatizaciones.'});
    for(const j of jobs.filter(activeJobFailure))alerts.push({level:'error',kind:'automation',title:j.name,detail:'Automatización activa con '+Math.max(1,j.consecutiveErrors)+' error(es) consecutivo(s).'});
	    if(!backupCheck.ok||!targets.length)alerts.push({level:'error',title:'Backup no comprobado',detail:'No hay un resultado de backup disponible en el gateway.'});
	    for(const b of targets.filter(item=>item.latest?.status==='failed'||item.latest?.pushFailed))alerts.push({level:'error',kind:'backup',title:b.latest?.pushFailed?'Copia remota de backup fallida':'Backup fallido',detail:b.latest?.error||'El último intento no terminó correctamente.'});
	    if(!deviceCheck.ok)alerts.push({level:'warning',title:'Dispositivos no comprobados',detail:'No se pudo consultar el estado de los nodos.'});else{if((devices.nodes||[]).some(d=>d.connected!==true))alerts.push({level:'warning',title:'Nodos desconectados',detail:'Hay nodos registrados sin conexión activa.'});for(const node of (devices.nodes||[]).filter(d=>d.approvalState==='pending-reapproval'))alerts.push({level:'warning',kind:'device',title:'Nodo pendiente de reaprobación',detail:deviceName(node)+' está conectado, pero necesita reaprobación para recuperar todas sus capacidades.'});}
	    if(!pairCheck.ok)alerts.push({level:'warning',kind:'device',title:'Emparejamientos no comprobados',detail:'No se pudo consultar la cola de emparejamientos.'});for(const item of pending)alerts.push({level:'error',kind:'device',title:'Dispositivo pendiente',detail:(item.name||'Dispositivo')+' espera aprobación o rechazo.'});
	    if(!pluginCheck.ok)alerts.push({level:'warning',kind:'plugin',title:'Plugins no comprobados',detail:'No se pudo consultar el inventario de plugins.'});for(const plugin of pluginRows.filter(item=>item.actionable))alerts.push({level:'error',kind:'plugin',title:'Plugin '+plugin.name,detail:plugin.error||'El plugin informó de un fallo de servicio.'});
	    if(!channels.length)alerts.push({level:'warning',title:'Canales no comprobados',detail:'No hay estado de canales en la respuesta actual.'});for(const c of channels.filter(c=>!c.connected))alerts.push({level:'warning',title:'Canal '+c.name,detail:c.error||'La conexión del canal no está confirmada.'});
	    if(!system.sqliteWal)alerts.push({level:'warning',title:'SQLite no comprobado',detail:'No hay métricas del registro WAL.'});else if(system.sqliteWal.warning)alerts.push({level:'warning',title:'SQLite requiere atención',detail:'El gateway informó de una advertencia en el registro WAL.'});
	    finish({checkedAt:Date.now(),version:text(system.runtimeVersion||JSON.parse(readFileSync(DIST+'../package.json','utf8')).version,60),gateway:{ok:healthCheck.ok?health.ok===true:null,eventLoop:system.eventLoop?{degraded:system.eventLoop.degraded===true,delayP99Ms:number(system.eventLoop.delayP99Ms),delayMaxMs:number(system.eventLoop.delayMaxMs),utilization:number(system.eventLoop.utilization),cpuCoreRatio:number(system.eventLoop.cpuCoreRatio)}:null,memory:system.processMemory?{rssBytes:number(system.processMemory.rssBytes),heapUsedBytes:number(system.processMemory.heapUsedBytes),heapTotalBytes:number(system.processMemory.heapTotalBytes)}:null,sqlite:system.sqliteWal?{state:state(system.sqliteWal.state),walBytes:number(system.sqliteWal.walBytes),databaseBytes:number(system.sqliteWal.databaseBytes),warning:system.sqliteWal.warning===true}:null,restart},channelsAvailable:healthCheck.ok,channels,devices:{available:deviceCheck.ok,connected:(devices.nodes||[]).filter(d=>d.connected===true).length,total:(devices.nodes||[]).length,pending:pairCheck.ok?pending.length:null,pendingReapproval:(devices.nodes||[]).filter(d=>d.approvalState==='pending-reapproval').length},automations:{available:cronCheck.ok,total:cronCheck.ok?(cron.total??jobs.length):null,failed:cronCheck.ok?jobs.filter(activeJobFailure).length:null},plugins:{available:pluginCheck.ok,errors:pluginCheck.ok?pluginRows.filter(item=>item.actionable).length:null},backupsAvailable:backupCheck.ok,backups:targets,providersAvailable,providersScope:'main',providers,alerts});return;
   }
   if(req.section==='agents'){
	    const [agentCheck,statusCheck]=await Promise.all([attempt('agents.list',{}),attempt('status',{includeChannelSummary:false})]),agents=agentCheck.value||{},statusResult=statusCheck.value||{},facts=new Map((statusResult.sessions?.byAgent||[]).map(a=>[a.agentId,a])),entries=Array.isArray(cfg.agents?.entries)?cfg.agents.entries:Object.values(cfg.agents?.entries||{});
	    finish({globalDefault:modelRef(cfg.agents?.defaults?.model),agentsAvailable:agentCheck.ok,sessionCountsAvailable:statusCheck.ok,agents:(agents.agents||[]).map(a=>{const configured=entries.find(item=>item.id===a.id),fact=facts.get(a.id)||{};return {id:text(a.id,80),name:text(a.name||a.id,120),configuredModel:modelRef(configured?.model),effectiveDefault:modelRef(a.model)||modelRef(cfg.agents?.defaults?.model),runtime:text(a.agentRuntime?.id,80),sessions:statusCheck.ok?number(fact.count):null,bootstrapPending:typeof a.bootstrapPending==='boolean'?a.bootstrapPending:null,direct:DIRECT.has(a.id),legacy:false};})});return;
   }
   if(req.section==='automations'){
    const result=await rpc('cron.list',{includeDisabled:true}),jobs=(result.jobs||[]).map(jobActionRow);finish({total:result.total??jobs.length,enabled:jobs.filter(j=>j.enabled).length,failed:jobs.filter(activeJobFailure).length,jobs});return;
   }
   if(req.section==='sessions'){
    const result=await rpc('sessions.list',{limit:100}),sessions=(result.sessions||[]).map(sessionRow),byAgent={};for(const item of sessions)byAgent[item.agent]=(byAgent[item.agent]||0)+1;finish({count:result.count??sessions.length,total:result.totalCount??result.total??result.count??sessions.length,hasMore:result.hasMore===true,byAgent,sessions});return;
   }
   if(req.section==='models'){
	    const [agentCheck,sessionCheck]=await Promise.all([attempt('agents.list',{}),attempt('sessions.list',{limit:30})]),agents=agentCheck.value||{},sessions=sessionCheck.value||{},entries=Array.isArray(cfg.agents?.entries)?cfg.agents.entries:Object.values(cfg.agents?.entries||{}),global=cfg.agents?.defaults?.model||{},fallbacks=(Array.isArray(global?.fallbacks)?global.fallbacks:Array.isArray(cfg.models?.fallbacks)?cfg.models.fallbacks:[]).map(modelRef),recent=new Map();for(const item of sessions.sessions||[])if(item.agentId&&!recent.has(item.agentId))recent.set(item.agentId,text(item.model,160));const authResults=await Promise.all((agents.agents||[]).map(async a=>({agent:a.id,result:await attempt('models.authStatus',{agentId:a.id})}))),providers=[];for(const item of authResults)for(const provider of providerRows(item.result.value||{}))providers.push({...provider,agent:text(item.agent,80)});
	    finish({globalDefault:modelRef(global),fallbacks,providersAvailable:agentCheck.ok&&authResults.length>0&&authResults.every(item=>item.result.ok&&item.result.value?.unavailable!==true),providers,agentsAvailable:agentCheck.ok,sessionsAvailable:sessionCheck.ok,agents:(agents.agents||[]).map(a=>{const entry=entries.find(item=>item.id===a.id);return {id:text(a.id,80),name:text(a.name||a.id,120),override:modelRef(entry?.model),effectiveDefault:modelRef(a.model)||modelRef(global),recentSessionModel:recent.get(a.id)||''};})});return;
   }
   if(req.section==='devices'){
	    const [nodeCheck,pairCheck]=await Promise.all([attempt('node.list',{}),attempt('device.pair.list',{})]),nodes=nodeCheck.value||{},pairs=pairCheck.value||{},paired=(pairs.paired||[]).map(d=>({name:deviceName(d),platform:text(d.platform||d.nodeSurface?.platform,80),family:text(d.deviceFamily,80),client:text(d.clientId||d.clientMode,80),version:text(d.nodeSurface?.version||d.version,80),connected:d.connected===true,lastSeenAt:number(d.lastSeenAtMs||d.nodeSurface?.lastConnectedAtMs),lastSeenReason:text(d.lastSeenReason,100),roles:(d.roles||[]).map(v=>text(v,50)).slice(0,10),capabilities:capabilities(d.nodeSurface?.caps)})),counts={};for(const d of paired){const key=d.name.toLocaleLowerCase('es');counts[key]=(counts[key]||0)+1;}for(const d of paired)d.duplicateName=counts[d.name.toLocaleLowerCase('es')]>1;
	    finish({nodesAvailable:nodeCheck.ok,pairsAvailable:pairCheck.ok,pending:pairCheck.ok?(pairs.pending||[]).map(pairingRow):[],paired,nodes:(nodes.nodes||[]).map(d=>({name:deviceName(d),platform:text(d.platform,80),version:text(d.version,80),connected:d.connected===true,approvalState:state(d.approvalState),capabilities:capabilities(d.caps)}))});return;
   }
   if(req.section==='extensions'){
	    const [skillCheck,pluginCheck]=await Promise.all([attempt('skills.status',{agentId:'main'}),attempt('plugins.list',{})]),skills=skillCheck.value||{},plugins=pluginCheck.value||{},pluginRows=(plugins.plugins||[]).filter(plugin=>plugin.installed!==false).map(pluginActionRow);finish({skillsAvailable:skillCheck.ok,pluginsAvailable:pluginCheck.ok,skills:(skills.skills||[]).map(s=>({key:text(s.skillKey,140),name:text(s.name,140),description:text(s.description,260),disabled:s.disabled===true,eligible:s.eligible===true,blocked:s.blockedByAllowlist===true||s.blockedByAgentFilter===true,missing:s.missing?Object.values(s.missing).flat().filter(v=>typeof v==='string').map(v=>requirement(v)).slice(0,20):[]})),plugins:pluginRows,pluginSummary:{total:pluginCheck.ok?pluginRows.length:null,enabled:pluginCheck.ok?pluginRows.filter(p=>p.enabled).length:null,errors:pluginCheck.ok?pluginRows.filter(p=>p.actionable).length:null},diagnosticCount:pluginCheck.ok?(plugins.diagnostics||[]).length:null});return;
   }
   if(req.section==='memory'){
	    const agents=await rpc('agents.list',{}),results=await Promise.all((agents.agents||[]).slice(0,20).map(async a=>{const [health,doctor]=await Promise.all([attempt('memory.status',{agentId:a.id}),attempt('doctor.memory.status',{agentId:a.id})]);return memoryRow(a.id,health.ok?health.value:{error:health.error},doctor.ok?doctor.value:{error:doctor.error});}));finish({agents:results});return;
   }
   if(req.section==='diagnostics'){
	    const [healthCheck,statusCheck,pluginCheck,backupCheck,restartCheck]=await Promise.all([attempt('health',{}),attempt('status',{includeChannelSummary:true}),attempt('plugins.list',{}),attempt('backup.status',{}),attempt('gateway.restart.preflight',{})]),health=healthCheck.value||{},statusResult=statusCheck.value||{},plugins=pluginCheck.value||{},backups=backupCheck.value||{},backupTargets=backups.targets||[],checks=[{name:'Gateway',ok:healthCheck.ok?health.ok===true:null,detail:healthCheck.ok&&health.ok===true?'RPC saludable':'RPC sin salud confirmada'},{name:'Event loop',ok:statusCheck.ok&&statusResult.eventLoop?statusResult.eventLoop.degraded!==true:null,detail:statusResult.eventLoop?.degraded?'Degradado':statusResult.eventLoop?'Sin degradación observada':'No disponible'},{name:'Plugins',ok:pluginCheck.ok?!((plugins.plugins||[]).some(p=>p.runtime?.state==='service-failed'||p.status==='service-failed')):null,detail:pluginCheck.ok?(plugins.diagnostics||[]).length+' diagnóstico(s)':'No disponible'},{name:'Backups',ok:backupCheck.ok&&backupTargets.length?!backupTargets.some(t=>t.latest?.status==='failed'||t.latest?.pushFailed):null,detail:backupCheck.ok?backupTargets.length+' destino(s) observado(s)':'No disponible'},{name:'SQLite WAL',ok:statusCheck.ok&&statusResult.sqliteWal?statusResult.sqliteWal.warning!==true:null,detail:statusResult.sqliteWal?state(statusResult.sqliteWal.state):'No disponible'}];finish({checkedAt:Date.now(),checks,restart:restartCheck.ok?restartPreflightRow(restartCheck.value):null,notes:['Diagnóstico redactado: no incluye logs, rutas, configuración ni credenciales.','Las reparaciones y doctor --fix no están disponibles desde RondaDesk.']});return;
   }
  }
  if(req.op==='action'){
   if(typeof req.action!=='string'||typeof req.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(req.fingerprint))throw Error('invalid_operation');
   if(req.action==='automation-rerun'){
    if(typeof req.id!=='string'||!req.id||req.id.length>160)throw Error('invalid_operation');
    const before=await rpc('cron.list',{includeDisabled:true}),job=(before.jobs||[]).find(item=>item.id===req.id),row=job&&jobActionRow(job);
    if(!row||row.fingerprint!==req.fingerprint)throw Error('conflict');
    if(!activeJobFailure(row))throw Error('conflict');
    const identity=await rpc('system.info',{});if(typeof identity.processInstanceId!=='string'||!identity.processInstanceId)throw Error('native_error');
    const receipt=await rpc('cron.run',{id:req.id,mode:'force',waitTimeoutMs:0,expectedProcessInstanceId:identity.processInstanceId});
    if(receipt?.enqueued!==true&&receipt?.ran!==true)throw Error('native_error');
    const after=await rpc('cron.list',{includeDisabled:true});if(!(after.jobs||[]).some(item=>item.id===req.id))throw Error('native_error');
    const observed=typeof receipt.runId==='string'?(await attempt('cron.runs',{id:req.id,runId:receipt.runId,limit:1})).value?.entries?.some(item=>item.runId===receipt.runId)===true:receipt.ran===true;
    finish({ok:true,status:'accepted',observed,finished:receipt.finished===true});return;
   }
   if(req.action==='device-approve'||req.action==='device-reject'){
    if(typeof req.ref!=='string'||!/^[a-f0-9]{64}$/.test(req.ref))throw Error('invalid_operation');
    const before=await rpc('device.pair.list',{}),match=(before.pending||[]).map(item=>({raw:item,row:pairingRow(item)})).find(item=>item.row.ref===req.ref);
    if(!match||match.row.fingerprint!==req.fingerprint||req.action==='device-approve'&&!match.row.permissionsComplete)throw Error('conflict');
    const decision=await rpc(req.action==='device-approve'?'device.pair.approve':'device.pair.reject',{requestId:match.raw.requestId});
    if(decision?.requestId!==match.raw.requestId)throw Error('native_error');
    const after=await rpc('device.pair.list',{});if((after.pending||[]).some(item=>pairingRow(item).ref===req.ref))throw Error('native_error');
    if(req.action==='device-approve'&&(!decision.device?.deviceId||!(after.paired||[]).some(item=>item.deviceId===decision.device.deviceId)))throw Error('native_error');
    finish({ok:true,status:req.action==='device-approve'?'approved':'rejected'});return;
   }
   if(req.action==='plugin-disable'){
    if(typeof req.id!=='string'||!req.id||req.id.length>160)throw Error('invalid_operation');
    const before=await rpc('plugins.list',{}),plugin=(before.plugins||[]).find(item=>item.id===req.id),row=plugin&&pluginActionRow(plugin);
    if(!row||row.fingerprint!==req.fingerprint||!row.actionable)throw Error('conflict');
    const receipt=await rpc('plugins.setEnabled',{pluginId:req.id,enabled:false,allowlistPolicy:'preserve'});
    const after=await rpc('plugins.list',{}),found=(after.plugins||[]).find(item=>item.id===req.id);if(!found||pluginActionRow(found).enabled)throw Error('native_error');
    finish({ok:true,status:'disabled',restartRequired:receipt?.restartRequired===true});return;
   }
   if(req.action==='gateway-restart'){
    const before=restartPreflightRow(await rpc('gateway.restart.preflight',{}));if(before.fingerprint!==req.fingerprint||before.safe!==true)throw Error('conflict');
    const receipt=await rpc('gateway.restart.request',{safe:true,reason:'RondaDesk: recuperación confirmada por el dueño'});if(receipt?.ok!==true&&!['scheduled','deferred'].includes(receipt?.status))throw Error('native_error');
    finish({ok:true,status:text(receipt.status||'scheduled',40),recovered:false});return;
   }
   throw Error('invalid_operation');
  }
  if(req.op==='skill-toggle'){
   if(typeof req.key!=='string'||typeof req.enabled!=='boolean'||typeof req.expectedDisabled!=='boolean')throw Error('invalid_operation');const result=await rpc('skills.status',{agentId:'main'}),skill=result.skills?.find(s=>s.skillKey===req.key);if(!skill)throw Error('invalid_operation');if(!!skill.disabled!==req.expectedDisabled)throw Error('conflict');await rpc('skills.update',{skillKey:req.key,enabled:req.enabled});const after=await rpc('skills.status',{agentId:'main'}),found=after.skills?.find(s=>s.skillKey===req.key);if(!found||!!found.disabled===req.enabled)throw Error('native_error');finish({ok:true});return;
  }
  if(req.op==='catalog'){
   const listing=await rpc('agents.files.list',{agentId:'main'}),skills=await rpc('skills.status',{agentId:'main'}),entries=cfg.agents?.entries,entry=Array.isArray(entries)?entries.find(a=>a.id==='main'):entries?.main;finish({files:(listing.files||[]).filter(f=>names.includes(f.name)).map(f=>({name:f.name,exists:!f.missing,editable:['SOUL.md','AGENTS.md'].includes(f.name)&&!f.missing})),folder:listing.workspace||listing.workspaceDir||entry?.workspace||cfg.agents?.defaults?.workspace||'',cwd:entry?.cwd||'',skills:(skills.skills||[]).map(s=>({name:s.name,description:s.description,enabled:!!s.eligible&&!s.disabled&&!s.blockedByAllowlist,status:s.disabled?'Desactivada':s.blockedByAllowlist?'Excluida':s.eligible?'Disponible':'Requisitos pendientes',source:s.source})),application:'Agente principal completo, también en sus otros canales. El turno iniciado conserva su contexto. Usa una sesión nueva para garantizar la aplicación de las instrucciones.'});return;
  }
  if(!names.includes(req.file))throw Error('invalid_file');
  if(req.op==='read'){const out=await rpc('agents.files.get',{agentId:'main',name:req.file}),file=out.file||out;finish({content:file.content||'',hash:file.hash,exists:!file.missing});return;}
  if(req.op==='write'&&['SOUL.md','AGENTS.md'].includes(req.file)&&typeof req.hash==='string'&&/^[a-f0-9]{64}$/.test(req.hash)&&typeof req.content==='string'&&Buffer.byteLength(req.content)<=100000){await rpc('agents.files.set',{agentId:'main',name:req.file,content:req.content,expectedHash:req.hash});finish({ok:true});return;}
  throw Error('invalid_operation');
 }catch(e){finish({error:/conflict|changed|hash|version/i.test(e.message)?'conflict':'native_error'});}
}});
client.start();timeout=setTimeout(()=>finish({error:'timeout'}),25000);
