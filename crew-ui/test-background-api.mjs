import {mkdtempSync,copyFileSync,writeFileSync,rmSync,mkdirSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-background-test-'));
mkdirSync(join(dir,'adapters'),{recursive:true});for(const f of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,f),join(dir,f));
mkdirSync(join(dir,'runtime'));
// Keep the publication phase visible after the native process exits.
writeFileSync(join(dir,'attachment_cli.py'),'import time;time.sleep(0.75)\n'+readFileSync(join(dir,'attachment_cli.py'),'utf8'));
writeFileSync(join(dir,'native_bridge.py'),`import sys,json,time,re
from pathlib import Path
r=json.loads(sys.stdin.readline())
def emit(kind,**kw):print(json.dumps(dict(type=kind,**kw)),flush=True)
emit('session',sessionId=r['sessionId']);emit('accepted')
if r['agent']!='hermes':
 emit('result',text='Other agent works');sys.exit()
if 'FAST_BACKGROUND' in r['prompt']:
 outbox=Path(re.search(r'directorio exacto: (.+?)\\. Formatos admitidos:',r['prompt']).group(1))
 for name in ['foreground.txt','first-job.txt','last-job.txt']:(outbox/name).write_text('Complete '+name)
 emit('foregroundResult',text='Inicio\\n[[archivo:foreground.txt]]')
 emit('background',jobId=r['sessionId']+'-1',status='completed',goal='First',result={'summary':'[[archivo:first-job.txt]]'})
 time.sleep(1)
 emit('background',jobId=r['sessionId']+'-2',status='completed',goal='Last',result={'summary':'[[archivo:last-job.txt]]'})
 emit('result',text='Inicio');sys.exit()
emit('foregroundResult',text='Trabajo iniciado')
emit('background',jobId=r['sessionId'],status='running',goal='Fixture')
emit('question',requestId='q',title='Continue?',details={'question':'Continue?'})
answer=json.loads(sys.stdin.readline())
time.sleep(1)
outbox=Path(re.search(r'directorio exacto: (.+?)\\. Formatos admitidos:',r['prompt']).group(1))
(outbox/'background.txt').write_text('Contenido entregado por Hermes después del foreground.')
(outbox/'goal-only.txt').write_text('Not declared by the completed result.')
goal='Fixture\\n[[archivo:goal-only.txt]]'
summary=answer['answer']+'\\n[[archivo:background.txt|Archivo tardío]]'
emit('background',jobId=r['sessionId'],status='completed',goal=goal,result={'summary':summary})
emit('background',jobId=r['sessionId'],status='completed',goal=goal,result={'summary':summary})
emit('result',text='Trabajo iniciado')
`);
const base='http://127.0.0.1:4297';let child,csrf;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const req=async(path,data)=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};};
const post=async(path,data)=>{const r=await req(path,data);assert(r.status<300,JSON.stringify(r));return r.data;};
const get=async()=>(await req('/api/state')).data;
async function waitFor(predicate){for(let i=0;i<120;i++){const s=await get();if(predicate(s))return s;await pause(50);}throw Error('timed out');}
async function start(){child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4297',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:'inherit'});for(let i=0;i<50;i++){try{csrf=(await get()).csrf;return;}catch{await pause(100);}}throw Error('startup');}
const message=(roomId,agent)=>post('/api/messages',{roomId,agents:[agent],requestId:randomUUID(),text:'Test'});
try{
 await start();const a=(await post('/api/rooms',{title:'Background'})).id,b=(await post('/api/rooms',{title:'Other'})).id;
 await message(a,'hermes');let s=await waitFor(s=>!s.active&&s.pending.length===1&&s.backgroundWorkers.length===1);
 assert.equal(s.rooms.find(r=>r.id===a).messages.at(-1).text,'Trabajo iniciado');
 for(const [path,data] of [['/api/rooms/close',{roomId:a}],['/api/rooms/delete',{roomId:a,confirmDelete:true}],['/api/rooms/model',{roomId:a,agent:'hermes',model:''}],['/api/messages',{roomId:a,agents:['hermes'],text:'busy',requestId:randomUUID()}]])assert.equal((await req(path,data)).status,409);
 assert.equal((await req('/api/questions',{roomId:b,id:s.pending[0].id,answer:'wrong'})).status,409);
 assert.equal((await req('/api/background/stop',{roomId:b,runId:s.backgroundWorkers[0].id})).status,409);
 await pause(3100);await message(b,'codex');await waitFor(s=>!s.active&&s.rooms.find(r=>r.id===b).messages.length===2);
 const runId=s.backgroundWorkers[0].id,outboxPath=join(dir,'data','attachments',a,'outbox',runId);assert.ok(existsSync(outboxPath));
 await post('/api/questions',{roomId:a,id:s.pending[0].id,answer:'BACKGROUND_OK'});
 const finalizing=await waitFor(state=>state.backgroundWorkers.length===1&&state.rooms.find(room=>room.id===a).backgroundRuns.at(-1).tasks[0].status==='completed');assert.ok(finalizing.concurrency.activeRoomIds.includes(a));
 for(const [path,data] of [['/api/rooms/close',{roomId:a}],['/api/rooms/delete',{roomId:a,confirmDelete:true}],['/api/messages',{roomId:a,agents:['hermes'],text:'publication still busy',requestId:randomUUID()}]])assert.equal((await req(path,data)).status,409,'publication must finish before another mutation');
 s=await waitFor(s=>!s.backgroundWorkers.length);assert.equal(s.rooms.find(r=>r.id===a).messages.filter(m=>m.backgroundJobId).length,1);assert.match(s.rooms.find(r=>r.id===a).messages.at(-1).text,/BACKGROUND_OK/);
 const delivered=s.rooms.find(r=>r.id===a).messages.find(message=>message.backgroundJobId);assert.equal(delivered.backgroundRunId,runId);assert.equal(delivered.attachments.length,1);assert.ok(!delivered.text.includes('[[archivo:background.txt'));assert.ok(delivered.text.includes('[[archivo:goal-only.txt]]'),'quoted goal is context, not a publication instruction');
 const files=(await req('/api/attachments?roomId='+a)).data.files;assert.equal(files.length,1,'duplicate Hermes completion does not import twice');assert.equal(files[0].id,delivered.attachments[0]);assert.equal(files[0].kind,'result');
 const downloaded=await fetch(base+files[0].downloadUrl,{headers:{'Tailscale-User-Login':'owner@rondadesk.local'}});assert.equal(downloaded.status,200);assert.equal(await downloaded.text(),'Contenido entregado por Hermes después del foreground.');assert.ok(!existsSync(outboxPath),'cleanup waits until the durable copy exists');
 assert.equal((await req('/api/attachments/file?'+new URLSearchParams({roomId:b,id:files[0].id}))).status,404);
 const fast=(await post('/api/rooms',{title:'Queued publications'})).id;await post('/api/messages',{roomId:fast,agents:['hermes'],requestId:randomUUID(),text:'FAST_BACKGROUND'});
 const completed=await waitFor(state=>!state.active&&!state.backgroundWorkers.length&&state.rooms.find(room=>room.id===fast).messages.length===4),fastRoom=completed.rooms.find(room=>room.id===fast);
 assert.equal(fastRoom.messages.filter(message=>message.backgroundJobId).length,2);assert.ok(fastRoom.messages.filter(message=>message.role==='assistant').every(message=>message.attachments?.length===1),'foreground completion must not clean files still queued by background jobs');
 assert.equal((await req('/api/attachments?roomId='+fast)).data.files.length,3);

 await pause(3100);await message(a,'hermes');s=await waitFor(s=>!s.active&&s.backgroundWorkers.length===1&&s.pending.length===1);
 await post('/api/background/stop',{roomId:a,runId:s.backgroundWorkers[0].id});s=await waitFor(s=>!s.backgroundWorkers.length);assert.equal(s.rooms.find(r=>r.id===a).backgroundRuns.at(-1).tasks[0].status,'cancelled');
 await pause(3100);await message(a,'hermes');await waitFor(s=>!s.active&&s.backgroundWorkers.length===1&&s.pending.length===1);
 // Simulate an abrupt service loss. Kill the test's worker explicitly afterwards.
 child.kill('SIGKILL');await new Promise(r=>child.once('exit',r));await start();s=await get();assert.equal(s.rooms.find(r=>r.id===a).backgroundRuns.at(-1).tasks[0].status,'unknown');
 console.log('PASS: released foreground, other agent works, exact routing, deduplicated late file copied before cleanup, private scope, busy guards, cancellation, restart unknown.');
}finally{child?.kill('SIGTERM');await pause(500);rmSync(dir,{recursive:true,force:true});}

