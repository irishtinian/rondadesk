import {mkdtempSync,copyFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-subagents-'));
mkdirSync(join(dir,'adapters'),{recursive:true});for(const f of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,f),join(dir,f));mkdirSync(join(dir,'runtime'));
writeFileSync(join(dir,'native_bridge.py'),`import sys,json,time
r=json.loads(sys.stdin.readline())
def emit(kind,**kw):print(json.dumps(dict(type=kind,**kw)),flush=True)
emit('session',sessionId=r['sessionId']);emit('accepted');emit('foregroundResult',text='Started')
for id in ['one','two']:emit('background',jobId=id,status='running',goal=id,children=[{'label':'Child','goal':id,'tool':'terminal'}])
for line in sys.stdin:
 c=json.loads(line)
 if c.get('type')=='stopDelegation':
  emit('delegationStop',requestId=c['requestId'],jobId=c['jobId'],ok=True)
  emit('background',jobId=c['jobId'],status='interrupted',goal=c['jobId'],result={'summary':'Stopped'})
`);
const base='http://127.0.0.1:4302';let child,csrf;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function req(path,data,token=csrf){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':token||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};}
async function state(){return (await req('/api/state')).data;}
async function wait(fn){for(let i=0;i<100;i++){const s=await state();if(fn(s))return s;await pause(50);}throw Error('timeout');}
try{
 child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4302',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:'ignore'});
 for(let i=0;i<50;i++){try{csrf=(await state()).csrf;break;}catch{await pause(100);}}
 const room=(await req('/api/rooms',{title:'Subagents',agentId:'hermes'})).data.id;
 assert.equal((await req('/api/messages',{roomId:room,agents:['hermes'],text:'test',requestId:randomUUID()})).status,202);
 let s=await wait(s=>s.rooms.find(r=>r.id===room).backgroundRuns?.[0]?.tasks.length===2);
 const run=s.rooms.find(r=>r.id===room).backgroundRuns[0];assert.equal(run.tasks[0].children[0].tool,'terminal');
 const stop={roomId:room,runId:run.id,jobId:'one'};
 assert.equal((await req('/api/subagents/stop',stop,'wrong')).status,403);
 assert.equal((await req('/api/subagents/stop',{...stop,roomId:'wrong'})).status,409);
 assert.equal((await req('/api/subagents/stop',{...stop,jobId:'foreign'})).status,409);
 assert.equal((await req('/api/subagents/stop',stop)).status,200);
 s=await wait(s=>s.rooms.find(r=>r.id===room).backgroundRuns[0].tasks[0].status==='interrupted');
 assert.equal(s.rooms.find(r=>r.id===room).backgroundRuns[0].tasks[1].status,'running');
 assert.equal((await req('/api/subagents/stop',stop)).status,409);
 assert.equal(s.rooms.find(r=>r.id===room).messages.filter(m=>m.backgroundJobId==='one').length,1);
 await req('/api/background/stop',{roomId:room,runId:run.id});await wait(s=>!s.backgroundWorkers.length);
 console.log('PASS API: progress persisted, CSRF, room/job binding, native acknowledgment, sibling survives, deduplication');
}finally{child?.kill('SIGTERM');await pause(400);rmSync(dir,{recursive:true,force:true});}
