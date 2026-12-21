// End-to-end live-mode integration test:
// Verifies P1.1 (adapter receives EXAMPLE_AGENT_* env), P1.2 (.env auto-loaded by server.mjs
// and overridden by explicit shell env vars), and P2.1 (RONDADESK_DATA_DIR holds rooms + jobs.sock).
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE=dirname(fileURLToPath(import.meta.url));
const SERVER=join(HERE,'server.mjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function freePort(){
 const srv=http.createServer();
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 const {port}=srv.address();
 await new Promise(r=>srv.close(r));
 return port;
}

const received=[];
const mockApi=http.createServer((req,res)=>{
 let body='';
 req.on('data',c=>body+=c);
 req.on('end',()=>{
  const parsed=JSON.parse(body||'{}');
  received.push({auth:req.headers.authorization||'',model:parsed.model,messages:parsed.messages});
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({
   choices:[{message:{content:`Respuesta live E2E verificada (modelo=${parsed.model}).`}}],
  }));
 });
});

async function runLiveFlow({cwd,extraEnv={},expectedModel,expectedAuth,owner,port,dataDir}){
 const origin=`http://127.0.0.1:${port}`;
 let logs='';
 const env={
  PATH:process.env.PATH||'/usr/local/bin:/usr/bin:/bin',
  HOME:cwd,
  LANG:'C.UTF-8',
  RONDADESK_RUNTIME:'http',
  ...extraEnv,
 };
 const child=spawn(process.execPath,[SERVER],{cwd,env,stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',d=>logs+=d);
 child.stderr.on('data',d=>logs+=d);
 try{
  // Wait for /health
  let ready=false;
  for(let i=0;i<60;i++){
   if(child.exitCode!==null)throw Error(`server exited early (${child.exitCode}): ${logs}`);
   try{
    const r=await fetch(`${origin}/health`);
    if(r.ok){ready=true;break;}
   }catch{}
   await sleep(100);
  }
  assert.ok(ready,`server did not become ready on ${origin}: ${logs}`);

  // Verify jobs.sock lives inside RONDADESK_DATA_DIR (P2.1)
  assert.ok(existsSync(join(dataDir,'jobs.sock')),'jobs.sock must be created inside RONDADESK_DATA_DIR');

  // Authenticate as configured LAB_OWNER
  const stateRes=await fetch(`${origin}/api/state`,{headers:{'Tailscale-User-Login':owner}});
  assert.equal(stateRes.status,200,`expected 200 on /api/state, got ${stateRes.status}`);
  const state=await stateRes.json();
  assert.ok(state.csrf,'missing csrf token');
  const roomId=state.rooms[0]?.id;
  assert.ok(roomId,'missing initial room');

  // Send a live message targeting codex (routed through native-runtime -> example-adapter)
  const beforeCount=received.length;
  const postRes=await fetch(`${origin}/api/messages`,{
   method:'POST',
   headers:{
    'Content-Type':'application/json',
    'Tailscale-User-Login':owner,
    'Origin':origin,
    'X-Crew-CSRF':state.csrf,
   },
   body:JSON.stringify({roomId,text:'Comprueba el flujo live del adaptador',agents:['codex'],requestId:randomUUID()}),
  });
  assert.ok([200,202].includes(postRes.status),`expected 200/202 on /api/messages, got ${postRes.status}: ${await postRes.text().catch(()=>'')}`);

  // Poll until assistant message is persisted in the room
  let savedReply=null;
  for(let i=0;i<80;i++){
   const st=await (await fetch(`${origin}/api/state`,{headers:{'Tailscale-User-Login':owner}})).json();
   const room=st.rooms.find(r=>r.id===roomId);
   const msg=(room?.messages||[]).find(m=>m.role==='assistant'&&m.agent==='codex');
   if(msg){savedReply=msg;break;}
   await sleep(100);
  }
  assert.ok(savedReply,`assistant reply was not saved in room; logs: ${logs}`);
  assert.equal(savedReply.error,undefined,`assistant turn failed: ${savedReply.text}`);
  assert.equal(savedReply.text,`Respuesta live E2E verificada (modelo=${expectedModel}).`);

  // Verify mock endpoint received the exact model & API key
  assert.equal(received.length,beforeCount+1);
  const call=received[received.length-1];
  assert.equal(call.model,expectedModel);
  assert.equal(call.auth,expectedAuth);
 }finally{
  child.kill('SIGTERM');
  await new Promise(resolve=>{
   const t=setTimeout(()=>{child.kill('SIGKILL');resolve();},3000);
   child.once('exit',()=>{clearTimeout(t);resolve();});
  });
 }
}

await new Promise(r=>mockApi.listen(0,'127.0.0.1',r));
const apiPort=mockApi.address().port;
const apiUrl=`http://127.0.0.1:${apiPort}/v1/chat/completions`;
const work=mkdtempSync(join(tmpdir(),'rd-live-'));

try{
 // Path A: automatic .env loading (no exported EXAMPLE_AGENT_* / LAB_OWNER in shell)
 const portA=await freePort();
 const dataA=join(work,'data-a');
 writeFileSync(join(work,'.env'),[
  '# Live E2E test .env',
  `PORT=${portA}`,
  `LAB_ORIGIN=http://127.0.0.1:${portA}`,
  'LAB_OWNER=e2e-owner@rondadesk.local',
  `RONDADESK_DATA_DIR=${dataA}`,
  `EXAMPLE_AGENT_API_URL="${apiUrl}"`,
  'EXAMPLE_AGENT_MODEL=dotenv-model-v1',
  "EXAMPLE_AGENT_API_KEY='dotenv-secret-token'",
  'MYCREW_JOB_LAUNCHER=direct',
 ].join('\n')+'\n');

 await runLiveFlow({
  cwd:work,
  extraEnv:{},
  expectedModel:'dotenv-model-v1',
  expectedAuth:'Bearer dotenv-secret-token',
  owner:'e2e-owner@rondadesk.local',
  port:portA,
  dataDir:dataA,
 });

 // Path B: explicit shell env vars override .env values
 const portB=await freePort();
 const dataB=join(work,'data-b');
 await runLiveFlow({
  cwd:work,
  extraEnv:{
   PORT:String(portB),
   LAB_ORIGIN:`http://127.0.0.1:${portB}`,
   RONDADESK_DATA_DIR:dataB,
   EXAMPLE_AGENT_MODEL:'shell-override-model',
   EXAMPLE_AGENT_API_KEY:'shell-override-key',
  },
  expectedModel:'shell-override-model',
  expectedAuth:'Bearer shell-override-key',
  owner:'e2e-owner@rondadesk.local',
  port:portB,
  dataDir:dataB,
 });

 console.log('PASS: live E2E (.env auto-load, shell override, adapter env merge, auth -> mock API -> room persistence, unified RONDADESK_DATA_DIR).');
}finally{
 mockApi.closeAllConnections?.();
 mockApi.close();
 rmSync(work,{recursive:true,force:true});
}
