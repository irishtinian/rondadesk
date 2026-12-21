import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtempSync,mkdirSync,writeFileSync,copyFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {createHermesAdmin} from './hermes-admin.mjs';

// Fixture HERMES_HOME seeded with secrets that must never reach a payload.
const secret='HERMES_TOKEN_MUST_NOT_LEAK';
const dir=mkdtempSync(join(tmpdir(),'crew-hermes-admin-')),home=join(dir,'hermes');
for(const sub of ['cron','memories','skills/tools/skill-one','skills/tools/skill-two','skills/.archive/old-skill'])mkdirSync(join(home,sub),{recursive:true});
writeFileSync(join(home,'gateway_state.json'),JSON.stringify({code_version:'0.22.2',gateway_state:'running',active_agents:1,platforms:{telegram:{state:'connected',error_message:'PLATFORM_SECRET',token:secret},'analyst:telegram':{state:'connected'}},pid:999,argv:['/secret/bin'],session_store:'/secret/store',token:secret}));
writeFileSync(join(home,'cron','jobs.json'),JSON.stringify({jobs:[
 {id:'job-1',name:'Diario',schedule:{kind:'cron',expr:'0 9 * * *',display:'0 9 * * *'},schedule_display:'0 9 * * *',enabled:true,state:'scheduled',last_run_at:'2026-10-22T09:00:00Z',next_run_at:'2026-10-23T09:00:00Z',last_status:'error',last_error:'falló /secret/workdir token='+secret,prompt:'PROMPT_SECRET',script:'SCRIPT_SECRET',workdir:'/secret/workdir',origin:{chat_id:'CHAT_SECRET'}},
 {id:'job-analyst',name:'Otro perfil',profile:'analyst',prompt:'PROMPT_SECRET'}]}));
writeFileSync(join(home,'config.yaml'),['model:','  default: configured-model','  provider: provider-a','  api_key: MODEL_CONFIG_SECRET','memory:','  memory_enabled: true',"  provider: ''",'skills:','  disabled:','    - skill-two','curator:','  enabled: true','  interval_hours: 168','  min_idle_hours: 2','mcp_servers:','  voicestudio:','    url: http://secret','    headers:','      Authorization: '+secret,'    enabled: true','  local-tool:','    command: SECRET_COMMAND','    args: [SECRET_ARG]','    enabled: false','telegram:','  bot_token: '+secret,''].join('\n'));
writeFileSync(join(home,'memories','MEMORY.md'),'MEMORY_CONTENT_SECRET');writeFileSync(join(home,'memories','USER.md'),'USER_SECRET!');
writeFileSync(join(home,'skills','tools','skill-one','SKILL.md'),'---\nname: skill-one\ndescription: x\n---\nSKILL_CONTENT_SECRET');
writeFileSync(join(home,'skills','tools','skill-two','SKILL.md'),'---\nname: skill-two\n---\nSKILL_CONTENT_SECRET');
writeFileSync(join(home,'skills','.archive','old-skill','SKILL.md'),'---\nname: archived-skill\n---\n');
writeFileSync(join(home,'skills','.curator_state'),JSON.stringify({paused:false,last_run_at:'2026-10-20T00:00:00Z',last_report_path:'/secret/report'}));
const now=Date.now()/1000,db=new DatabaseSync(join(home,'state.db'));
db.exec(`CREATE TABLE sessions(id TEXT PRIMARY KEY,source TEXT,model TEXT,model_config TEXT,system_prompt TEXT,parent_session_id TEXT,started_at REAL,ended_at REAL,end_reason TEXT,message_count INTEGER,tool_call_count INTEGER,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,reasoning_tokens INTEGER,estimated_cost_usd REAL,api_call_count INTEGER,title TEXT,archived INTEGER,hidden INTEGER,chat_id TEXT,cwd TEXT,last_activity_at REAL);
CREATE TABLE messages(id INTEGER PRIMARY KEY,session_id TEXT,content TEXT);
CREATE TABLE session_model_usage(session_id TEXT,model TEXT,billing_provider TEXT,api_call_count INTEGER,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,reasoning_tokens INTEGER,estimated_cost_usd REAL,last_seen REAL,task TEXT);`);
const ins=db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
ins.run('session-1','telegram','model-a','MODEL_CONFIG_SECRET','SYSTEM_PROMPT_SECRET',null,now-100,now-80,'done',8,6,10,20,3,4,0.25,5,'Conversación externa',0,0,'CHAT_SECRET','/secret/cwd',now-81);
ins.run('cron_job-1_20261022_090000','cron','model-a',null,'SYSTEM_PROMPT_SECRET',null,now-50,now-40,'cron_complete',2,0,1,1,0,0,0,1,null,0,0,null,null,now-41);
ins.run('cron_job-10_20261022_090000','cron','model-a',null,null,null,now-30,now-20,'cron_complete',2,0,1,1,0,0,0,1,null,0,0,null,null,now-21);
ins.run('child','subagent','model-a',null,null,'session-1',now-90,now-85,'done',1,0,0,0,0,0,0,0,null,0,0,null,null,now-85);
db.prepare('INSERT INTO messages VALUES (1,?,?)').run('session-1','MESSAGE_BODY_SECRET');
db.prepare('INSERT INTO session_model_usage VALUES (?,?,?,?,?,?,?,?,?,?,?)').run('session-1','effective-model','provider-a',5,10,20,3,4,0.25,now-80,'');
db.close();

const admin=createHermesAdmin({hermesHome:home});
async function direct(path,method='GET'){return admin.handle(method,new URL('http://local'+path));}
const responses=[];
for(const path of ['/api/hermes-admin/health','/api/hermes-admin/cron','/api/hermes-admin/cron/job-1/runs','/api/hermes-admin/usage?days=7','/api/hermes-admin/sessions?limit=50','/api/hermes-admin/inventory']){const result=await direct(path);assert.equal(result.status,200,path+' '+JSON.stringify(result.body));responses.push(result.body);}
const rendered=JSON.stringify(responses);
for(const forbidden of [secret,'SYSTEM_PROMPT_SECRET','PROMPT_SECRET','MESSAGE_BODY_SECRET','MODEL_CONFIG_SECRET','SCRIPT_SECRET','MEMORY_CONTENT_SECRET','USER_SECRET','SKILL_CONTENT_SECRET','SECRET_COMMAND','SECRET_ARG','CHAT_SECRET','PLATFORM_SECRET','/secret','http://secret',home])assert(!rendered.includes(forbidden),forbidden);
const [health,cron,runs,usage,sessions,inventory]=responses;
assert.equal(health.adminAvailable,true);assert.equal(health.version,'0.22.2');assert.deepEqual(health.platforms,[{name:'telegram',state:'connected'}]);
assert.equal(cron.jobs.length,1);assert.equal(cron.jobs[0].schedule,'0 9 * * *');assert(cron.jobs[0].error.includes('[ruta]'));
assert.equal(runs.runs.length,1,'job-1 runs must not include job-10');assert.equal(runs.runs[0].status,'cron_complete');
assert.equal(usage.configured.model,'configured-model');assert.equal(usage.effective.model,'effective-model');assert.equal(usage.totals.totalInput,12);assert.equal(usage.totals.toolCalls,6);
assert.equal(sessions.sessions.length,3,'children are hidden');assert(!sessions.sessions.some(item=>item.id==='child'));assert.equal(sessions.stats.total,4);assert.equal(sessions.stats.messages,13);
assert.deepEqual(inventory.mcp,[{name:'voicestudio',transport:'http',enabled:true},{name:'local-tool',transport:'stdio',enabled:false}]);
assert.deepEqual(inventory.skills.map(item=>[item.name,item.enabled]),[['skill-one',true],['skill-two',false]]);assert.equal(inventory.profile.skillCount,2);
assert.deepEqual(inventory.memory.builtinFiles,{memory:21,user:12});assert.equal(inventory.curator.intervalHours,168);assert.equal(inventory.curator.lastRunAt,'2026-10-20T00:00:00Z');

assert.equal((await direct('/api/hermes-admin/sessions?full=1')).status,400);
assert.equal((await direct('/api/hermes-admin/sessions?profile=analyst')).status,400);
assert.equal((await direct('/api/hermes-admin/sessions/session-1/messages')).status,404);
assert.equal((await direct('/api/hermes-admin/config/raw')).status,404);
assert.equal((await direct('/api/hermes-admin/cron/job%2Fescape/runs')).status,400);
assert.equal((await direct('/api/hermes-admin/health','POST')).status,405);

// Read-only: a database opened the same way as the panel must refuse writes.
assert.throws(()=>{const ro=new DatabaseSync(join(home,'state.db'),{readOnly:true});try{ro.exec("DELETE FROM sessions");}finally{ro.close();}});

const browserSource=readFileSync(new URL('./public/hermes-admin.js',import.meta.url),'utf8'),html=readFileSync(new URL('./public/index.html',import.meta.url),'utf8'),css=readFileSync(new URL('./public/style.css',import.meta.url),'utf8'),moduleSource=readFileSync(new URL('./hermes-admin.mjs',import.meta.url),'utf8');
assert(html.includes('src="/hermes-admin.js"'));assert(css.includes('width:calc(100vw - 24px)'));assert(!browserSource.includes('9119'));
assert(!/node:http|fetch\(|HERMES_ADMIN_TOKEN/.test(moduleSource),'admin module must not call hermes serve');

const missing=createHermesAdmin({hermesHome:join(dir,'missing')});
const missingHealth=await missing.handle('GET',new URL('http://local/api/hermes-admin/health'));assert.equal(missingHealth.status,200);assert.equal(missingHealth.body.adminAvailable,false);
assert.equal((await missing.handle('GET',new URL('http://local/api/hermes-admin/sessions'))).status,503);

mkdirSync(join(dir,'adapters'),{recursive:true});for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(new URL(file==='participants.json'?'participants.example.json':file,import.meta.url),join(dir,file));
mkdirSync(join(dir,'data'),{recursive:true});writeFileSync(join(dir,'data','rooms.json'),JSON.stringify({requests:[],rooms:[{id:'room',title:'Hermes',agentId:'hermes',messages:[]}]}));
const probe=http.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const base='http://127.0.0.1:'+port,headers={'Tailscale-User-Login':'owner@rondadesk.local',Origin:base};
const child=spawn(process.execPath,['--no-warnings',join(dir,'server.mjs')],{env:{...process.env,PORT:String(port),LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',HERMES_HOME_DIR:home},stdio:['ignore','pipe','pipe']});
let stderr='';child.stderr.on('data',chunk=>stderr+=chunk);
try{
 for(let i=0;i<50;i++){try{if((await fetch(base+'/health')).ok)break;}catch{}await new Promise(resolve=>setTimeout(resolve,100));}
 assert.equal((await fetch(base+'/api/hermes-admin/health')).status,401);
 const stateResponse=await fetch(base+'/api/state',{headers});assert.equal(stateResponse.status,200,stderr);const state=await stateResponse.json();headers['X-Crew-CSRF']=state.csrf;
 const throughServer=await fetch(base+'/api/hermes-admin/inventory',{headers});assert.equal(throughServer.status,200,stderr);const body=await throughServer.text();assert(!body.includes(secret));assert(body.includes('skill-one'));
 assert.equal((await fetch(base+'/api/hermes-admin/sessions?full=1',{headers})).status,400);
 assert.equal((await fetch(base+'/api/hermes-admin/config/raw',{headers})).status,404);
 assert.equal((await fetch(base+'/api/hermes-admin/health',{method:'POST',headers:{'Tailscale-User-Login':headers['Tailscale-User-Login']}})).status,403);
 assert.equal((await fetch(base+'/api/hermes-admin/health',{method:'POST',headers})).status,405);
}finally{child.kill();await new Promise(resolve=>child.once('exit',resolve));}
console.log('PASS: Hermes direct-file reader, owner/CSRF gates, field whitelists, default profile, read-only DB, no serve dependency.');
