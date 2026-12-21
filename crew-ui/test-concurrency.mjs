import assert from 'node:assert/strict';
import {mkdtempSync,copyFileSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const source=dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(join(tmpdir(),'crew-concurrency-'));
for(const f of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(source,f),join(root,f));
mkdirSync(join(root,'data'));
writeFileSync(join(root,'data','rooms.json'),JSON.stringify({requests:[],rooms:[
 {id:'invite',messages:[],title:'Invite',invitations:[{id:'proposal',author:'openclaw',target:'codex',status:'pending'}]},
 ...['x','y'].map(id=>({id,title:id,messages:[],native:{codex:{sessionId:'shared-test-id',resume:true,cursor:0}}})),
]}));
writeFileSync(join(root,'native-runtime.mjs'),`import {appendFileSync} from 'node:fs';import {join} from 'node:path';
export function launchNative({root,agent,request,onEvent}){
 appendFileSync(join(root,'calls.jsonl'),JSON.stringify({agent,...request})+'\\n');
 let ended=false,resolve,reject,finish;const pending=new Map();
 const finished=new Promise(r=>finish=r),promise=new Promise((a,b)=>{resolve=a;reject=b;});
 function end(){ended=true;finish({ok:true});}
 const timer=setTimeout(()=>{resolve('Reply to '+request.prompt);end();},1800);
 setTimeout(()=>{onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});onEvent({type:'text',itemId:'reply',text:'Live '+request.sessionId});
 if(agent==='hermes'){clearTimeout(timer);onEvent({type:'foregroundFinished'});resolve('Background started');const item={id:'q-'+request.sessionId,kind:'question',agent,title:'Continue?',roomId:'unused'};pending.set(item.id,item);onEvent({type:'question',...item});}
 },10);
 return {promise,finished,pending,get ended(){return ended;},cancel(){clearTimeout(timer);reject(Error('stopped'));end();},answerQuestion(id,text){if(!pending.delete(id))return false;onEvent({type:'approvalResolved',id,status:'answered',answer:text});end();return true;}};
}
`);
const base='http://127.0.0.1:4303',pause=ms=>new Promise(r=>setTimeout(r,ms));let child,csrf;
async function req(path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};}
const state=async()=>(await req('/api/state')).data;
async function wait(fn){for(let i=0;i<100;i++){const s=await state();if(fn(s))return s;await pause(40);}throw Error('Timeout');}
async function start(limit='3'){child=spawn(process.execPath,[join(root,'server.mjs')],{env:{...process.env,PORT:'4303',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',MAX_ACTIVE_CONVERSATIONS:limit},stdio:'inherit'});for(let i=0;i<50;i++){try{csrf=(await state()).csrf;return;}catch{await pause(50);}}throw Error('Startup');}
const msg=(roomId,agents=['codex'],text='MARKER_'+roomId)=>req('/api/messages',{roomId,agents,text,requestId:randomUUID()});
const create=async title=>(await req('/api/rooms',{title})).data.id;
try{
 await start();const ids=await Promise.all(['A','B','C','D'].map(create));const [a,b,c,d]=ids;
 for(const id of [a,b,c])assert.equal((await msg(id)).status,202,'Three rooms, including the same agent, must run together');
 let s=await state();assert.equal(s.rounds.length,3);assert.equal(s.concurrency.limit,3);
 assert.equal((await msg(d)).status,409);assert.equal((await state()).rooms.find(r=>r.id===d).messages.length,0);
 assert.equal((await req('/api/invitations',{roomId:'invite',id:'proposal',decision:'accept'})).status,409);
 assert.equal((await state()).rooms.find(r=>r.id==='invite').invitations[0].status,'pending');
 assert.equal((await msg(a)).status,409);assert.equal((await req('/api/stop',{})).status,400);
 assert.equal((await req('/api/stop',{roomId:'missing'})).status,404);
 assert.equal((await req('/api/rooms/close',{roomId:a})).status,409);
 assert.equal((await req('/api/rooms')).status,404); // GET is not a creation API.
 assert.equal((await req('/api/rooms',{title:'Created while busy'})).status,201);
 await wait(s=>s.rounds.every(r=>r.live?.text));
 const stream=await fetch(base+'/api/events',{headers:{'Tailscale-User-Login':'owner@rondadesk.local'}});const reader=stream.body.getReader();const frame=new TextDecoder().decode((await reader.read()).value);assert.equal(JSON.parse(frame.split('data: ')[1].split('\n')[0]).rounds.length,3);await reader.cancel();
 assert.equal((await req('/api/stop',{roomId:a})).status,200);
 s=await wait(s=>!s.rounds.some(r=>r.roomId===a));assert.equal(s.rounds.length,2);
 assert.equal((await msg(d)).status,202);s=await wait(s=>!s.rounds.length);
 const calls=readFileSync(join(root,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 assert.equal(new Set(calls.map(c=>c.sessionId)).size,4);
 for(const id of ids){const own=calls.find(c=>c.prompt.includes('MARKER_'+id));assert(own);for(const other of ids.filter(x=>x!==id))assert(!own.prompt.includes('MARKER_'+other));}
 const native=s.rooms.find(r=>r.id===b).native.codex.sessionId;
 await pause(3100);await msg(b,['codex'],'Recall the marker');await wait(s=>!s.rounds.length);
 const last=readFileSync(join(root,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse).at(-1);assert.equal(last.sessionId,native);assert.equal(last.resume,true);
 assert.equal((await msg('x')).status,202);assert.equal((await msg('y')).status,409,'Same native thread cannot run twice');await wait(s=>!s.rounds.length);
 await pause(3100);await msg(a,['hermes']);await wait(s=>!s.rounds.length&&s.pending.length===1);
 await msg(b);await msg(c);assert.equal((await msg(d)).status,409,'Background rooms count toward the limit');
 s=await state();assert.equal(s.concurrency.activeRoomIds.length,3);
 assert.equal((await req('/api/questions',{roomId:b,id:s.pending[0].id,answer:'wrong'})).status,409);
 await req('/api/questions',{roomId:a,id:s.pending[0].id,answer:'done'});await wait(s=>s.concurrency.activeRoomIds.length===2);
 await wait(s=>!s.rounds.length);
 await pause(3100);await msg(b,['codex','openclaw']);await msg(c,['codex','openclaw']);
 await req('/api/queue/stop',{roomId:b});s=await state();assert.equal(s.rounds.find(r=>r.roomId===b).queue.length,0);assert.equal(s.rounds.find(r=>r.roomId===c).queue.length,1);
 await wait(s=>s.rounds.every(r=>r.live?.text));child.kill('SIGKILL');await new Promise(r=>child.once('exit',r));await start('6');
 s=await state();for(const id of [b,c])assert.equal(s.rooms.find(r=>r.id===id).messages.at(-1).run.status,'interrupted');assert.equal(s.rounds.length,0);
 const six=await Promise.all(Array.from({length:6},(_,i)=>create('Scale '+i)));
 for(const id of six)assert.equal((await msg(id)).status,202);assert.equal((await state()).rounds.length,6);await wait(s=>!s.rounds.length);
 console.log('PASS: concurrent rooms and scalable limit, rejected admission without mutation, native isolation/resume, scoped stop/queue/questions, SSE list, background capacity, native-thread lock and restart recovery.');
}finally{if(child?.exitCode===null){const done=new Promise(r=>child.once('exit',r));child.kill();await done;}rmSync(root,{recursive:true,force:true});}
