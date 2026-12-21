import {mkdtempSync,copyFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-native-test-'));
mkdirSync(join(dir,'adapters'),{recursive:true});for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,file),join(dir,file));
mkdirSync(join(dir,'runtime'));
writeFileSync(join(dir,'native_bridge.py'),`import sys,json,uuid
r=json.loads(sys.stdin.readline())
print(json.dumps({'type':'session','sessionId':r['sessionId']}),flush=True)
print(json.dumps({'type':'accepted'}),flush=True)
question='Question fixture' in r.get('prompt','')
print(json.dumps({'type':'question' if question else 'approval','requestId':'native-request','title':'Fixture write','details':{'file':'disposable.txt','question':'Which test value?','choices':['alpha','beta']}}),flush=True)
decision=json.loads(sys.stdin.readline())
print(json.dumps({'type':'result','text':(decision.get('answer') or 'EMPTY') if question else decision['decision']}),flush=True)
`);
const base='http://127.0.0.1:4299';const child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4299',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:'ignore'});let csrf;
const request=async(path,data,headers={})=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json',...headers},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(predicate){for(let i=0;i<100;i++){const s=(await request('/api/state')).data;if(predicate(s))return s;await pause(50);}throw Error('timed out');}
try{
 for(let i=0;i<60;i++){try{csrf=(await request('/api/state')).data.csrf;break;}catch{await pause(100);}}
 assert(csrf);let s=(await request('/api/state')).data;const room=s.rooms[0];
 assert.equal((await request('/api/rooms/model',{roomId:room.id,agent:'claude',model:'invented'})).status,400);
 assert.equal((await request('/api/rooms/model',{roomId:room.id,agent:'claude',model:'sonnet'})).status,200);
 assert.equal((await request('/api/state')).data.rooms[0].models.claude,'sonnet');
 assert.equal((await request('/api/rooms/model',{roomId:room.id,agent:'claude',model:''})).status,200);
 assert.equal((await request('/api/state',undefined,{'Tailscale-User-Login':'other'})).status,401);
 for(const decision of ['deny','allow']){
  assert.equal((await request('/api/messages',{roomId:room.id,requestId:crypto.randomUUID(),text:'Fixture',agents:['claude']})).status,202);
  s=await waitFor(s=>s.active?.approvals?.length);const approval=s.active.approvals[0];
  assert.equal((await request('/api/rooms/model',{roomId:room.id,agent:'claude',model:'sonnet'})).status,409);
  const payload={roomId:room.id,id:approval.id,decision};
  assert.equal((await request('/api/approvals',payload,{Origin:'https://attacker.invalid'})).status,403);
  assert.equal((await request('/api/approvals',payload,{'X-Crew-CSRF':'wrong'})).status,403);
  assert.equal((await request('/api/approvals',{...payload,roomId:'wrong'})).status,409);
  assert.equal((await request('/api/approvals',{...payload,decision:'allow-always'})).status,409);
  assert.equal((await request('/api/approvals',payload)).status,200);
  assert.equal((await request('/api/approvals',payload)).status,409);
  s=await waitFor(s=>!s.active);assert.equal(s.rooms[0].messages.at(-1).text,decision);
  assert.equal(s.rooms[0].native.claude.sessionId,room.native?.claude?.sessionId||s.rooms[0].native.claude.sessionId);
  room.native=s.rooms[0].native;await pause(3100);
 }
 await request('/api/messages',{roomId:room.id,requestId:crypto.randomUUID(),text:'Question fixture',agents:['claude']});
 s=await waitFor(s=>s.active?.approvals?.[0]?.kind==='question');
 const questionId=s.active.approvals[0].id,questionBody={roomId:room.id,id:questionId,answer:'alpha'};
 assert.equal((await request('/api/approvals',{roomId:room.id,id:questionId,decision:'allow'})).status,409);
 assert.equal((await request('/api/questions',{...questionBody,roomId:'wrong'})).status,409);
 assert.equal((await request('/api/questions',{...questionBody,answer:''})).status,400);
 assert.equal((await request('/api/questions',questionBody,{'X-Crew-CSRF':'wrong'})).status,403);
 assert.equal((await request('/api/questions',questionBody)).status,200);
 assert.equal((await request('/api/questions',questionBody)).status,409);
 s=await waitFor(s=>!s.active);assert.equal(s.rooms[0].messages.at(-1).text,'alpha');
 assert.equal(s.rooms[0].activity.at(-1).answer,'alpha');await pause(3100);
 await request('/api/messages',{roomId:room.id,requestId:crypto.randomUUID(),text:'Cancel fixture',agents:['claude']});
 s=await waitFor(s=>s.active?.approvals?.length);const id=s.active.approvals[0].id;
 await request('/api/stop',{roomId:room.id});await waitFor(s=>!s.active);
 assert.equal((await request('/api/approvals',{roomId:room.id,id,decision:'allow'})).status,409);
 const {launchNative}=await import('./native-runtime.mjs');let expired=false;
 const run=launchNative({root:dir,agent:'claude',platform:'claude',request:{sessionId:'fixture'},approvalTimeoutMs:30,onEvent:e=>{if(e.status==='expired')expired=true;}});
 assert.equal(await run.promise,'deny');assert(expired);
 let questionExpired=false;
 const questionRun=launchNative({root:dir,agent:'claude',platform:'claude',request:{sessionId:'fixture',prompt:'Question fixture'},approvalTimeoutMs:30,onEvent:e=>{if(e.status==='expired')questionExpired=true;}});
 assert.equal(await questionRun.promise,'EMPTY');assert(questionExpired);
 console.log('PASS: authentication, CSRF, origin, exact room/request binding, allow once, deny, duplicate rejection, cancellation, expiry denies, native ID continuity.');
}finally{child.kill('SIGTERM');await new Promise(r=>child.on('exit',r));rmSync(dir,{recursive:true,force:true});}

