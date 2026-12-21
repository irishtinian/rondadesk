import {mkdtempSync,copyFileSync,writeFileSync,rmSync,readFileSync,mkdirSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-promotion-'));
for(const f of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,f),join(dir,f));
mkdirSync(join(dir,'data'));writeFileSync(join(dir,'data','rooms.json'),JSON.stringify({requests:[],rooms:[{id:'legacy-promoted',createdAt:1,closedAt:null,agentId:null,promotedFromAgent:'openclaw',messages:[]}]}));
writeFileSync(join(dir,'native-runtime.mjs'),`import {appendFileSync} from 'node:fs';import {join} from 'node:path';
export function launchNative({root,agent,request,onEvent}){
 appendFileSync(join(root,'calls.jsonl'),JSON.stringify({agent,...request})+'\\n');
 let ended=false;const promise=new Promise(resolve=>setTimeout(()=>{onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});resolve(agent==='openclaw'?'Propongo una revisión.\\n[[invitar:claude|Revisar el plan]]\\n[[invitar:claude|Duplicada]]\\n[[invitar:openclaw|Yo mismo]]\\n[[invitar:invalid|No existe]]':agent==='codex'?'[[invitar:hermes|Otro enfoque]]':'He recibido el contexto.');},120));
 const finished=promise.then(()=>{ended=true;return {ok:true};});return {promise,finished,pending:new Map(),cancel(){},get ended(){return ended;}};
}`);
const base='http://127.0.0.1:4292',pause=ms=>new Promise(r=>setTimeout(r,ms));let child,csrf;
async function req(path,data,token=csrf,owner=true){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{...(owner?{'Tailscale-User-Login':'owner@rondadesk.local'}:{}),Origin:base,'X-Crew-CSRF':token||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};}
const state=async()=>(await req('/api/state')).data;
async function wait(fn){for(let i=0;i<80;i++){const s=await state();if(fn(s))return s;await pause(50);}throw Error('timeout');}
const msg=(roomId,agent,text='Context marker UNIQUE_CONTEXT_591')=>req('/api/messages',{roomId,agents:[agent],text,requestId:randomUUID()});
async function start(){child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4292',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:'ignore'});for(let i=0;i<40;i++){try{csrf=(await state()).csrf;return;}catch{await pause(100);}}throw Error('startup');}
try{
 await start();assert.equal(Object.hasOwn((await state()).rooms.find(r=>r.id==='legacy-promoted'),'historyAgentId'),false);const roomId=(await req('/api/rooms',{title:'Original Atlas',agentId:'openclaw'})).data.id;
 assert.equal((await req('/api/rooms/model',{roomId,agent:'openclaw',model:''})).status,200);
 assert.equal((await msg(roomId,'openclaw','CONTEXT_PROMOTION_829')).status,202);
 const promote={roomId,confirm:true};assert.equal((await req('/api/rooms/promote',promote)).status,409);
 let s=await wait(s=>!s.active),before=s.rooms.find(r=>r.id===roomId);const nativeId=before.native.openclaw.sessionId;
 assert.equal((await req('/api/rooms/promote',promote,'wrong')).status,403);assert.equal((await req('/api/rooms/promote',promote,csrf,false)).status,401);
 assert.equal((await req('/api/rooms/promote',{roomId})).status,400);assert.equal((await req('/api/rooms/promote',{roomId:'missing',confirm:true})).status,404);
 await req('/api/rooms/close',{roomId});assert.equal((await req('/api/rooms/promote',promote)).status,409);await req('/api/rooms/reopen',{roomId});
 assert.equal((await req('/api/rooms/promote',promote)).status,200);assert.equal((await req('/api/rooms/promote',promote)).status,200);
 s=await state();let after=s.rooms.find(r=>r.id===roomId);assert.equal(s.rooms.filter(r=>r.id===roomId).length,1);assert.equal(after.agentId,null);assert.equal(after.promotedFromAgent,'openclaw');assert.equal(after.historyAgentId,'openclaw');assert.equal(Object.hasOwn(s.rooms.find(r=>r.id==='legacy-promoted'),'historyAgentId'),false);
 for(const field of ['id','title','messages','native','models','activity','createdAt'])assert.deepEqual(after[field],before[field],field);
 assert.equal(readFileSync(join(dir,'calls.jsonl'),'utf8').trim().split('\n').length,1);
 child.kill();await new Promise(r=>child.once('exit',r));await start();const restarted=await state();assert.equal(restarted.rooms.find(r=>r.id===roomId).agentId,null);assert.equal(restarted.rooms.find(r=>r.id===roomId).historyAgentId,'openclaw');assert.equal(Object.hasOwn(restarted.rooms.find(r=>r.id==='legacy-promoted'),'historyAgentId'),false);
 await pause(3100);assert.equal((await msg(roomId,'claude','Aporta tu opinión usando el contexto anterior.')).status,202);await wait(s=>!s.active);
 let calls=readFileSync(join(dir,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.equal(calls[1].agent,'claude');assert(calls[1].prompt.includes('CONTEXT_PROMOTION_829'));assert(calls[1].prompt.includes('Propongo una revisión.'));
 await pause(3100);assert.equal((await msg(roomId,'openclaw','Continúa con lo que acaba de decir Claude.')).status,202);await wait(s=>!s.active);
 calls=readFileSync(join(dir,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.equal(calls[2].sessionId,nativeId);assert.equal(calls[2].resume,true);assert(calls[2].prompt.includes('He recibido el contexto.'));
 console.log('PASS: owner/CSRF/confirmation, future history link without legacy migration, busy and closed guards, same room and native session, exact preserved data, idempotence, no automatic turns, restart, invited peer receives earlier context, original agent resumes');
}finally{child?.kill();await pause(300);rmSync(dir,{recursive:true,force:true});}
