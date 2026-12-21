import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'crew-claw-action-api-'));
mkdirSync(join(dir,'adapters'),{recursive:true});for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(new URL(file,import.meta.url),join(dir,file));
writeFileSync(join(dir,'agent-settings.mjs'),`
let saving=false;
const wait=value=>new Promise(resolve=>setTimeout(()=>resolve(value),300));
export function nativeSettings(_root,_agent,request){
 if(request.op==='action')return wait({ok:true,status:'accepted'});
 if(request.op==='skill-toggle')return wait({ok:true});
 if(request.op==='console')return Promise.resolve({});
 return Promise.resolve({ok:true});
}
export function createSettings({busy}){return {
 isSaving:agent=>agent==='openclaw'&&saving,
 async handle(action,data){
  if(action!=='commit')return {ok:true};
  if(busy(data.agent)){const error=Error('busy');error.status=409;throw error;}
  saving=true;try{return await wait({ok:true});}finally{saving=false;}
 }
};}
`);
mkdirSync(join(dir,'data'));writeFileSync(join(dir,'data','rooms.json'),JSON.stringify({requests:[],rooms:[{id:'room',title:'Fixture',messages:[],agentId:'openclaw'}]}));

const port=4317,base='http://127.0.0.1:'+port,owner='owner@rondadesk.local',child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:String(port),LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:'ignore'});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try{
 let state;for(let i=0;i<50;i++){try{state=await(await fetch(base+'/api/state',{headers:{'Tailscale-User-Login':owner}})).json();break;}catch{await pause(100);}}
 assert(state?.csrf);
 const goodHeaders={'Tailscale-User-Login':owner,Origin:base,'X-Crew-CSRF':state.csrf,'Content-Type':'application/json'};
 const post=(path,data,headers=goodHeaders)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(data)});
 const fingerprint='a'.repeat(64),action={action:'automation-rerun',id:'job-1',fingerprint,confirmed:true};
 assert.equal((await post('/api/openclaw/action',action,{'Content-Type':'application/json'})).status,401);
 assert.equal((await post('/api/openclaw/action',action,{...goodHeaders,Origin:'https://invalid.example'})).status,403);
 assert.equal((await post('/api/openclaw/action',action,{...goodHeaders,'X-Crew-CSRF':'invalid'})).status,403);
 assert.equal((await post('/api/openclaw/action',{...action,action:'gateway-update'})).status,400);
 assert.equal((await post('/api/openclaw/action',{action:'gateway-restart',fingerprint,confirmed:true})).status,400);

 const actionPending=post('/api/openclaw/action',action);await pause(60);
 assert.equal((await post('/api/openclaw/action',action)).status,409);
 assert.equal((await post('/api/openclaw/skill',{key:'fixture',enabled:false,expectedDisabled:false})).status,409);
 assert.equal((await post('/api/settings/commit',{agent:'openclaw',file:'SOUL.md',reviewId:'fixture'})).status,409);
 assert.equal((await post('/api/messages',{roomId:'room',requestId:randomUUID(),text:'fixture',agents:['openclaw']})).status,409);
 assert.equal((await actionPending).status,200);

 const skillPending=post('/api/openclaw/skill',{key:'fixture',enabled:false,expectedDisabled:false});await pause(60);
 assert.equal((await post('/api/openclaw/action',action)).status,409);
 assert.equal((await post('/api/messages',{roomId:'room',requestId:randomUUID(),text:'fixture',agents:['openclaw']})).status,409);
 assert.equal((await skillPending).status,200);

 const settingsPending=post('/api/settings/commit',{agent:'openclaw',file:'SOUL.md',reviewId:'fixture'});await pause(60);
 assert.equal((await post('/api/openclaw/action',action)).status,409);
 assert.equal((await settingsPending).status,200);
 console.log('PASS: action owner/Origin/CSRF/confirmation gates and symmetric action/skill/settings/work-start locks.');
}finally{child.kill();}
