import {mkdtempSync,copyFileSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-session-test-'));
for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,file==='participants.json'?'participants.example.json':file),join(dir,file));
writeFileSync(join(dir,'native-runtime.mjs'),`export function launchNative({onEvent}){
let ended=false;const promise=new Promise(resolve=>setTimeout(()=>resolve('Test fixture'),300));
const finished=promise.then(()=>{ended=true;return {ok:true};});
return {promise,finished,pending:new Map(),cancel(){},get ended(){return ended;}};
}`);
const base='http://127.0.0.1:4301',child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4301',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:['ignore','ignore','pipe']});let csrf,errors='';child.stderr.setEncoding('utf8');child.stderr.on('data',s=>errors+=s);
const request=async(path,data)=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};};
try{for(let i=0;i<40;i++){try{const r=await request('/api/state');csrf=r.data.csrf;break;}catch{await new Promise(r=>setTimeout(r,100));}}assert(csrf,errors||'Server did not start');
 const s=(await request('/api/state')).data;const room=s.rooms[0];
 assert.equal((await request('/api/rooms/rename',{roomId:room.id,title:' '})).status,400);
 assert.equal((await request('/api/rooms/rename',{roomId:room.id,title:'x'.repeat(81)})).status,400);
 assert.equal((await request('/api/rooms/rename',{roomId:room.id,title:'Renamed session'})).status,200);
 assert.equal((await request('/api/state')).data.rooms.find(r=>r.id===room.id).title,'Renamed session');
 assert.equal((await request('/api/rooms/delete',{roomId:room.id})).status,400);
 assert.equal((await request('/api/messages',{roomId:room.id,requestId:crypto.randomUUID(),text:'Fixture',agents:['openclaw']})).status,202);
 assert.equal((await request('/api/rooms/delete',{roomId:room.id,confirmDelete:true})).status,409);
 while((await request('/api/state')).data.active)await new Promise(r=>setTimeout(r,100));
 const del=await request('/api/rooms/delete',{roomId:room.id,confirmDelete:true});assert.equal(del.status,200);const remaining=(await request('/api/state')).data.rooms;assert.equal(remaining.length,1);assert.equal(remaining[0].messages.length,0);assert.notEqual(remaining[0].id,room.id);
 for(const agentId of ['openclaw','specialist','hermes','analyst','codex','claude']){const created=await request('/api/rooms',{agentId,title:'Fixture'});await request('/api/rooms/close',{roomId:created.data.id});const deleted=await request('/api/rooms/delete',{roomId:created.data.id,confirmDelete:true});assert.equal(deleted.status,200);const r=(await request('/api/state')).data.rooms.find(r=>r.id===deleted.data.replacementId);assert.equal(r.agentId,agentId);assert.equal(r.messages.length,0);}
 console.log('PASS: isolated fixture tests: validation, explicit confirmation, active-round protection, deleting last shared/individual session without context leakage. No real agents invoked.');
}finally{if(child.exitCode===null&&child.signalCode===null){const exit=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');await exit;}rmSync(dir,{recursive:true,force:true});}
