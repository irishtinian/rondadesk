import {mkdtempSync,copyFileSync,writeFileSync,rmSync,mkdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';
import {beginLive,applyLive,finishLive} from './live-state.mjs';
const live=beginLive('claude','requested');
applyLive(live,{type:'text',itemId:'one',text:'Ho'});applyLive(live,{type:'text',itemId:'one',text:'la'});
applyLive(live,{type:'text',itemId:'one',text:'Hola',replace:true});assert.equal(live.text,'Hola');
applyLive(live,{type:'thought',text:'Analizando '});applyLive(live,{type:'thought',text:'pasos.'});assert.equal(live.thought,'Analizando pasos.');assert.equal(live.status,'Razonando…');
applyLive(live,{type:'activity',toolId:'a',name:'terminal',status:'started'});
applyLive(live,{type:'activity',toolId:'b',name:'terminal',status:'started'});
applyLive(live,{type:'activity',toolId:'b',name:'terminal',status:'completed'});
assert.equal(live.tools[0].status,'started');assert.equal(finishLive(live,'interrupted').tools[0].status,'interrupted');
assert.equal(live.model.effective,undefined);
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-live-test-'));
mkdirSync(join(dir,'adapters'),{recursive:true});for(const f of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,f),join(dir,f));
mkdirSync(join(dir,'runtime'));
writeFileSync(join(dir,'native_bridge.py'),`import sys,json,time
r=json.loads(sys.stdin.readline())
def emit(kind,**kw):print(json.dumps(dict(type=kind,**kw)),flush=True)
emit('session',sessionId=r['sessionId']);emit('accepted')
emit('model',effective='native-confirmed',source='response')
emit('management',contextTokens=123,contextWindow=1000,toolsCount=2)
emit('text',text='Texto parcial')
emit('activity',toolId='one',name='terminal',status='started')
time.sleep(2)
emit('activity',toolId='one',name='terminal',status='completed')
emit('text',text=' completo')
time.sleep(1)
emit('result',text='Texto parcial completo')
`);
const base='http://127.0.0.1:4298',headers={'Tailscale-User-Login':'owner@rondadesk.local',Origin:base};
let child,csrf;const pause=ms=>new Promise(r=>setTimeout(r,ms));
const get=async()=>{const r=await fetch(base+'/api/state',{headers});return r.json();};
const post=async(path,data)=>{const r=await fetch(base+path,{method:'POST',headers:{...headers,'X-Crew-CSRF':csrf,'Content-Type':'application/json'},body:JSON.stringify(data)});assert(r.ok,await r.text());};
const start=async()=>{child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4298',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:'ignore'});for(let i=0;i<50;i++){try{csrf=(await get()).csrf;return;}catch{await pause(100);}}throw Error('start failed');};
const wait=async fn=>{for(let i=0;i<120;i++){const s=await get();if(fn(s))return s;await pause(50);}throw Error('state timeout');};
const stop=async()=>{child.kill('SIGTERM');await new Promise(r=>child.once('exit',r));};
const controller=new AbortController();let frames=[];let pump;
try{
 await start();const room=(await get()).rooms[0];
 assert.equal((await fetch(base+'/api/events')).status,401);
 const stream=await fetch(base+'/api/events',{headers,signal:controller.signal});assert.match(stream.headers.get('content-type'),/event-stream/);
 pump=(async()=>{const reader=stream.body.getReader();let buffer='';try{while(true){const {value,done}=await reader.read();if(done)return;buffer+=new TextDecoder().decode(value);let i;while((i=buffer.indexOf('\n\n'))>=0){const frame=buffer.slice(0,i);buffer=buffer.slice(i+2);if(frame.startsWith('data: '))frames.push(JSON.parse(frame.slice(6)));}}}catch(e){if(e.name!=='AbortError')throw e;}})();
 await post('/api/messages',{roomId:room.id,requestId:crypto.randomUUID(),text:'fixture',agents:['claude']});
 let s=await wait(s=>s.active?.live?.text==='Texto parcial');assert.equal(s.active.live.model.effective,'native-confirmed');assert.equal(s.active.live.management.contextTokens,123);assert.equal(s.active.live.tools[0].status,'started');
 assert.equal(s.rooms[0].messages.length,1); // No invented final answer while streaming.
 s=await wait(s=>!s.active);assert.equal(s.rooms[0].messages.at(-1).text,'Texto parcial completo');assert.equal(s.rooms[0].messages.length,2);
 assert.equal(s.rooms[0].messages.at(-1).run.tools[0].status,'completed');
 assert(frames.some(f=>f?.rounds?.some(r=>r.live?.text==='Texto parcial')));await pause(300);
 await post('/api/messages',{roomId:room.id,requestId:crypto.randomUUID(),text:'cancel fixture',agents:['claude']});
 await wait(s=>s.active?.live?.text);await post('/api/stop',{roomId:room.id});s=await wait(s=>!s.active);
 assert(s.rooms[0].messages.at(-1).text.includes('Texto parcial'));assert(s.rooms[0].messages.at(-1).error);
 assert.equal(s.rooms[0].messages.at(-1).run.tools[0].status,'interrupted');
 controller.abort();await pump;await stop();
 const db=JSON.parse(readFileSync(join(dir,'data/rooms.json')));const pending=beginLive('hermes',null);applyLive(pending,{type:'text',text:'Antes del reinicio'});db.rooms[0].pendingLive=pending;writeFileSync(join(dir,'data/rooms.json'),JSON.stringify(db));
 await start();s=await get();assert(s.rooms[0].messages.at(-1).text.includes('Antes del reinicio'));assert.equal(s.rooms[0].messages.at(-1).run.status,'interrupted');
 console.log('PASS: authenticated SSE, real-time partial before completion, native model, matched tools, no duplicate final, cancellation and restart preserve partial, unknown model stays unknown.');
}finally{controller.abort();if(child?.exitCode===null)await stop();rmSync(dir,{recursive:true,force:true});}

