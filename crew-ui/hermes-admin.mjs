// Read-only Hermes admin data for RondaDesk. Reads Hermes files directly (no `hermes serve`):
// state.db is opened read-only, everything else is read with fs. Every payload is whitelisted.
import {readFile,readdir,stat} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {homedir} from 'node:os';
import {join} from 'node:path';

const PROFILE='default',MAX_FILE_BYTES=2*1024*1024;

class RequestError extends Error{constructor(status,message){super(message);this.status=status;}}

function text(value,max=200){
 if(typeof value!=='string')return null;
 const clean=value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
 return clean?clean.slice(0,max):null;
}
function num(value){if(value===null||value===''||typeof value==='boolean'||!['number','string','bigint'].includes(typeof value))return null;const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;}
function bool(value){return typeof value==='boolean'?value:null;}
function compact(object){return Object.fromEntries(Object.entries(object).filter(([,value])=>value!==null&&value!==undefined));}
function errorSummary(value){
 const clean=text(value,500);if(!clean)return null;
 return clean.replace(/(?:[A-Za-z]:\\|\/)(?:[^\s:]+[\\/])*[^\s:]+/g,'[ruta]').replace(/\b(Bearer|token|authorization|api[_-]?key)\s*[:=]?\s*[^\s,;]+/gi,'$1 [redactado]').replace(/\b[A-Za-z0-9_-]{32,}\b/g,'[redactado]').slice(0,240);
}
function query(searchParams,allowed){
 for(const key of searchParams.keys())if(!allowed.includes(key))throw new RequestError(400,'Parámetro no permitido.');
 for(const key of allowed)if(searchParams.getAll(key).length>1)throw new RequestError(400,'Parámetro repetido.');
}
function integer(searchParams,key,{fallback,min,max,values}){
 const raw=searchParams.get(key);if(raw===null)return fallback;
 if(!/^\d+$/.test(raw))throw new RequestError(400,'Parámetro no válido.');
 const value=Number(raw);if(value<min||value>max||values&&!values.includes(value))throw new RequestError(400,'Parámetro fuera de rango.');
 return value;
}
async function readSmall(path){const data=await readFile(path);if(data.length>MAX_FILE_BYTES)throw Error('too_large');return data.toString('utf8');}
async function readJson(path){return JSON.parse(await readSmall(path));}

// Minimal YAML reader for the few keys we need: top-level blocks with 2-space children.
function yamlBlock(yaml,key){
 const lines=yaml.split(/\r?\n/),start=lines.findIndex(line=>line===key+':'||line.startsWith(key+': ')||line.startsWith(key+':\t'));
 if(start<0)return [];const out=[];
 for(const line of lines.slice(start+1)){if(line&&!/^\s/.test(line))break;out.push(line);}
 return out;
}
function yamlScalar(lines,key,indent=2){
 const prefix=' '.repeat(indent)+key+':';
 const line=lines.find(item=>item.startsWith(prefix)&&!/^\s/.test(item.slice(indent)));if(!line)return null;
 const raw=line.slice(prefix.length).replace(/\s+#.*$/,'').trim().replace(/^(['"])(.*)\1$/,'$2');
 if(raw===''||raw==='~'||raw==='null')return null;if(raw==='true')return true;if(raw==='false')return false;
 return /^-?\d+(\.\d+)?$/.test(raw)?Number(raw):raw;
}
function yamlChildren(lines,indent=2){
 const result=[];let current=null;
 for(const line of lines){
  const match=line.match(new RegExp('^ {'+indent+'}([A-Za-z0-9_.-]+):\\s*$'));
  if(match){current={name:match[1],lines:[]};result.push(current);continue;}
  if(current&&(line.startsWith(' '.repeat(indent+1))||!line.trim()))current.lines.push(line);else current=null;
 }
 return result;
}
function yamlList(lines,key,indent=2){
 const out=[];let inside=false;
 for(const line of lines){
  if(line.startsWith(' '.repeat(indent)+key+':')){const inline=line.split(':').slice(1).join(':').trim();if(inline.startsWith('['))return inline.slice(1,-1).split(',').map(item=>item.trim().replace(/^['"]|['"]$/g,'')).filter(Boolean);inside=true;continue;}
  if(inside){const item=line.match(/^\s+-\s+(.+)$/);if(item){out.push(item[1].trim().replace(/^['"]|['"]$/g,''));continue;}if(line.trim())break;}
 }
 return out;
}

function platformRows(value){
 const entries=Array.isArray(value)?value.map(item=>[item?.name,item]):Object.entries(value&&typeof value==='object'?value:{});
 return entries.flatMap(([rawName,raw])=>{
  const scoped=text(rawName,80);if(!scoped)return [];
  if(scoped.includes(':')&&!scoped.startsWith(PROFILE+':'))return [];
  const name=scoped.startsWith(PROFILE+':')?scoped.slice(PROFILE.length+1):scoped;
  const state=text(raw&&typeof raw==='object'?raw.state:raw,60)||'unknown';
  return [{name,state}];
 }).slice(0,30);
}
function healthPayload(raw){
 const gatewayState=text(raw?.gateway_state??raw?.state,80)||'unknown';
 const activeAgents=num(raw?.active_agents);
 return compact({adminAvailable:true,source:'files',version:text(raw?.code_version??raw?.version,80),gatewayRunning:['running','ready','healthy'].includes(gatewayState.toLowerCase()),gatewayState,platforms:platformRows(raw?.platforms),activeSessions:activeAgents});
}
function cronPayload(raw){
 const jobs=Array.isArray(raw)?raw:Array.isArray(raw?.jobs)?raw.jobs:[];
 return {jobs:jobs.filter(job=>!job?.profile||job.profile===PROFILE).slice(0,100).map(job=>{
  const schedule=text(job?.schedule_display??job?.schedule?.display??job?.schedule?.expr??job?.schedule?.run_at??job?.schedule,160);
  return compact({id:text(job?.id,200),name:text(job?.name,160)||'Tarea sin nombre',schedule,enabled:bool(job?.enabled),state:text(job?.state,50),lastRunAt:text(job?.last_run_at,80),nextRunAt:text(job?.next_run_at,80),lastStatus:text(job?.last_status,60),error:errorSummary(job?.last_error??job?.last_delivery_error)});
 }).filter(job=>job.id)};
}

export function createHermesAdmin({hermesHome=process.env.HERMES_HOME_DIR||join(homedir(),'.hermes')}={}){
 const path=(...parts)=>join(hermesHome,...parts);
 async function config(){try{return await readSmall(path('config.yaml'));}catch{return '';}}
 function withDb(fn){
  const db=new DatabaseSync(path('state.db'),{readOnly:true,timeout:3000});
  try{return fn(db);}finally{db.close();}
 }
 async function profileSummary(yaml,skillCount,gatewayRunning){
  const model=yamlBlock(yaml,'model');
  return compact({name:PROFILE,model:text(yamlScalar(model,'default'),160),provider:text(yamlScalar(model,'provider'),120),gatewayRunning,skillCount});
 }
 async function skillsList(yaml){
  const disabled=new Set(yamlList(yamlBlock(yaml,'skills'),'disabled'));const skills=[];
  async function walk(dir,depth,category){
   if(depth>3||skills.length>=500)return;let entries;try{entries=await readdir(dir,{withFileTypes:true});}catch{return;}
   if(entries.some(entry=>entry.isFile()&&entry.name==='SKILL.md')){
    let name=null;try{const head=(await readSmall(join(dir,'SKILL.md'))).slice(0,2000);name=head.match(/^name:\s*["']?([^"'\n]+)["']?\s*$/m)?.[1]??null;}catch{}
    name=text(name,140)||text(dir.split('/').pop(),140);skills.push(compact({name,category:text(category,100),enabled:!disabled.has(name)}));return;
   }
   for(const entry of entries)if(entry.isDirectory()&&!entry.name.startsWith('.'))await walk(join(dir,entry.name),depth+1,depth===0?entry.name:category);
  }
  await walk(path('skills'),0,null);
  return skills.sort((a,b)=>a.name.localeCompare(b.name));
 }
 async function gatewayState(){try{return await readJson(path('gateway_state.json'));}catch{return null;}}

 async function health(){
  const raw=await gatewayState();
  if(!raw)return {adminAvailable:false,source:'none',gatewayRunning:false,gatewayState:'unknown',platforms:[]};
  return healthPayload(raw);
 }
 async function cron(){return cronPayload(await readJson(path('cron','jobs.json')));}
 function runs(id){
  return {runs:withDb(db=>db.prepare("SELECT id,started_at,ended_at,end_reason,model,message_count,last_activity_at FROM sessions WHERE source='cron' AND id LIKE ? ESCAPE '\\' ORDER BY started_at DESC LIMIT 10").all('cron\\_'+id.replace(/[\\%_]/g,'\\$&')+'\\_%')).map(run=>compact({id:text(run.id,200),startedAt:num(run.started_at),endedAt:num(run.ended_at),lastActive:num(run.last_activity_at),status:text(run.end_reason,60)||(run.ended_at?null:'running'),source:'cron',model:text(run.model,160),messageCount:num(run.message_count)}))};
 }
 async function usage(days){
  const yaml=await config(),cutoff=Date.now()/1000-days*86400;
  const {totals,models}=withDb(db=>({
   totals:db.prepare('SELECT SUM(input_tokens) ti,SUM(output_tokens) tout,SUM(cache_read_tokens) tc,SUM(reasoning_tokens) tr,COALESCE(SUM(estimated_cost_usd),0) cost,COUNT(*) ts,SUM(COALESCE(api_call_count,0)) ta FROM sessions WHERE started_at>?').get(cutoff),
   models:db.prepare("SELECT u.model,u.billing_provider provider,SUM(u.input_tokens) input_tokens,SUM(u.output_tokens) output_tokens,SUM(u.cache_read_tokens) cache_read_tokens,SUM(u.reasoning_tokens) reasoning_tokens,SUM(COALESCE(u.api_call_count,0)) api_calls,COUNT(DISTINCT u.session_id) sessions,MAX(u.last_seen) last_used_at,COALESCE(SUM(u.estimated_cost_usd),0) estimated_cost FROM session_model_usage u JOIN sessions s ON s.id=u.session_id WHERE s.started_at>? AND u.model IS NOT NULL AND u.model!='' GROUP BY u.model,u.billing_provider ORDER BY SUM(u.input_tokens)+SUM(u.output_tokens) DESC LIMIT 50").all(cutoff),
  }));
  const toolCalls=withDb(db=>num(db.prepare('SELECT SUM(COALESCE(tool_call_count,0)) n FROM sessions WHERE started_at>?').get(cutoff)?.n))||0;
  const modelRows=models.map(item=>compact({model:text(item.model,160),provider:text(item.provider,120)||null,inputTokens:num(item.input_tokens),outputTokens:num(item.output_tokens),cacheReadTokens:num(item.cache_read_tokens),reasoningTokens:num(item.reasoning_tokens),apiCalls:num(item.api_calls),sessions:num(item.sessions),lastUsedAt:num(item.last_used_at),estimatedCostUsd:num(item.estimated_cost)}));
  const effective=[...modelRows].sort((a,b)=>(b.lastUsedAt||0)-(a.lastUsedAt||0))[0]||null;
  return {days,configured:await profileSummary(yaml),effective:effective?compact({model:effective.model,provider:effective.provider,lastUsedAt:effective.lastUsedAt}):null,totals:compact({totalInput:num(totals?.ti),totalOutput:num(totals?.tout),totalCacheRead:num(totals?.tc),totalReasoning:num(totals?.tr),totalApiCalls:num(totals?.ta),totalSessions:num(totals?.ts),toolCalls,estimatedCostUsd:num(totals?.cost)||0}),models:modelRows};
 }
 function sessions(limit,offset){
  return withDb(db=>{
   const rows=db.prepare('SELECT id,source,title,started_at,ended_at,last_activity_at,message_count,model FROM sessions WHERE COALESCE(archived,0)=0 AND COALESCE(hidden,0)=0 AND parent_session_id IS NULL ORDER BY COALESCE(last_activity_at,started_at) DESC LIMIT ? OFFSET ?').all(limit,offset);
   const counts=db.prepare('SELECT COUNT(*) total,SUM(CASE WHEN COALESCE(archived,0)=0 AND parent_session_id IS NULL THEN 1 ELSE 0 END) active,SUM(CASE WHEN COALESCE(archived,0)=1 THEN 1 ELSE 0 END) archived,SUM(COALESCE(message_count,0)) messages FROM sessions').get();
   const bySource=Object.fromEntries(db.prepare('SELECT source,COUNT(*) n FROM sessions GROUP BY source ORDER BY n DESC LIMIT 30').all().flatMap(row=>{const name=text(row.source,60);return name?[[name,num(row.n)]]:[];}));
   return {sessions:rows.map(item=>compact({id:text(item.id,200),source:text(item.source,60),title:text(item.title,200),startedAt:num(item.started_at),endedAt:num(item.ended_at),lastActive:num(item.last_activity_at)??num(item.started_at),messageCount:num(item.message_count),model:text(item.model,160),isActive:item.ended_at===null?true:false})),total:num(counts?.active)||0,limit,offset,stats:compact({total:num(counts?.total),activeStore:num(counts?.active),archived:num(counts?.archived),messages:num(counts?.messages),bySource})};
  });
 }
 async function inventory(){
  const yaml=await config(),skills=await skillsList(yaml),gateway=await gatewayState();
  const size=async name=>{try{return (await stat(path('memories',name))).size;}catch{return 0;}};
  const memoryBlock=yamlBlock(yaml,'memory'),curatorBlock=yamlBlock(yaml,'curator');
  let curatorState={};try{curatorState=await readJson(path('skills','.curator_state'));}catch{}
  const mcp=yamlChildren(yamlBlock(yaml,'mcp_servers')).slice(0,100).map(server=>compact({name:text(server.name,140),transport:yamlScalar(server.lines,'url',4)?'http':yamlScalar(server.lines,'command',4)?'stdio':null,enabled:yamlScalar(server.lines,'enabled',4)!==false}));
  return {
   profile:await profileSummary(yaml,skills.length,['running','ready','healthy'].includes(String(gateway?.gateway_state||'').toLowerCase())),
   memory:compact({active:text(yamlScalar(memoryBlock,'provider'),100)||'built-in',builtinFiles:{memory:await size('MEMORY.md'),user:await size('USER.md')},providers:[]}),
   skills,
   curator:compact({enabled:bool(yamlScalar(curatorBlock,'enabled')),paused:bool(curatorState?.paused),intervalHours:num(yamlScalar(curatorBlock,'interval_hours')),lastRunAt:text(curatorState?.last_run_at,80),minIdleHours:num(yamlScalar(curatorBlock,'min_idle_hours')),staleAfterDays:num(yamlScalar(curatorBlock,'stale_after_days')),archiveAfterDays:num(yamlScalar(curatorBlock,'archive_after_days'))}),
   mcp,
  };
 }

 return {async handle(method,url){
  const route=url.pathname;
  if(method!=='GET')return {status:405,body:{error:'El panel de Hermes es de solo lectura.'}};
  try{
   if(route==='/api/hermes-admin/health'){query(url.searchParams,[]);return {status:200,body:await health()};}
   if(route==='/api/hermes-admin/cron'){query(url.searchParams,[]);return {status:200,body:await cron()};}
   const runMatch=route.match(/^\/api\/hermes-admin\/cron\/([^/]+)\/runs$/);if(runMatch){query(url.searchParams,[]);const id=runMatch[1];if(!/^[\w.-]{1,200}$/.test(id))throw new RequestError(400,'Identificador de tarea no válido.');return {status:200,body:runs(id)};}
   if(route==='/api/hermes-admin/usage'){query(url.searchParams,['days']);const days=integer(url.searchParams,'days',{fallback:7,min:7,max:30,values:[7,30]});return {status:200,body:await usage(days)};}
   if(route==='/api/hermes-admin/sessions'){query(url.searchParams,['limit','offset']);const limit=integer(url.searchParams,'limit',{fallback:20,min:1,max:50}),offset=integer(url.searchParams,'offset',{fallback:0,min:0,max:10000});return {status:200,body:sessions(limit,offset)};}
   if(route==='/api/hermes-admin/inventory'){query(url.searchParams,[]);return {status:200,body:await inventory()};}
   return {status:404,body:{error:'Consulta de Hermes no permitida.'}};
  }catch(error){if(error instanceof RequestError)return {status:error.status,body:{error:error.message}};return {status:503,body:{error:'Admin Hermes no disponible. La configuración y los datos no se han modificado.'}};}
 }};
}
