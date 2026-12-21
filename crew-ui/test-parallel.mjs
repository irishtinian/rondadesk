// Rondas «A la vez»: varios agentes trabajan al mismo tiempo en una sala, la vista en directo los muestra todos, detener los para
// todos y el siguiente turno de cada uno ve lo que dijeron los demás. Sin la opción, la ronda sigue siendo de uno en uno.
// También: cada turno recibe su ticket de trabajos largos (en el prompt y en el entorno) y el tiempo máximo configurado.
import {mkdtempSync,copyFileSync,writeFileSync,rmSync,readFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-parallel-'));
for(const f of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,f),join(dir,f));
// Runtime ficticio: anota inicio y fin de cada turno; «LENTO» tarda 8 s y se puede cancelar.
writeFileSync(join(dir,'native-runtime.mjs'),`import {appendFileSync,readFileSync,writeFileSync,existsSync} from 'node:fs';import {join} from 'node:path';
export function launchNative({root,agent,request,onEvent,timeoutMs,env}){
 const file=join(root,'replies.json'),list=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[],reply=list.shift()??'Sin más que añadir.';writeFileSync(file,JSON.stringify(list));
 const started=Date.now();appendFileSync(join(root,'starts.jsonl'),JSON.stringify({agent,started})+'\\n');
 let ended=false,timer,fail;
 const promise=new Promise((resolve,reject)=>{fail=reject;timer=setTimeout(()=>{onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});onEvent({type:'text',text:reply});
  appendFileSync(join(root,'calls.jsonl'),JSON.stringify({agent,prompt:request.prompt,started,ended:Date.now(),ticket:env?.MYCREWAI_JOB_TICKET||null,timeoutMs})+'\\n');resolve(reply);},reply.startsWith('LENTO')?8000:900);});
 const finished=promise.then(()=>{ended=true;return {ok:true};},()=>{ended=true;return {ok:false,error:'cancelled'};});
 return {promise,finished,pending:new Map(),cancel(){clearTimeout(timer);fail(Error('cancelled'));},get ended(){return ended;}};
}`);
const base='http://127.0.0.1:4371',pause=ms=>new Promise(r=>setTimeout(r,ms));let child,csrf;
async function req(path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};}
const state=async()=>(await req('/api/state')).data;
async function wait(fn,label='condición'){for(let i=0;i<300;i++){const s=await state();if(fn(s))return s;await pause(50);}throw Error('timeout: '+label);}
const lines=name=>{try{return readFileSync(join(dir,name),'utf8').trim().split('\n').map(JSON.parse);}catch{return [];}};
const script=replies=>writeFileSync(join(dir,'replies.json'),JSON.stringify(replies));
const send=(roomId,agents,extra={})=>req('/api/messages',{roomId,agents,text:'Mensaje del dueño',requestId:randomUUID(),...extra});
async function start(extra={}){child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4371',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',...extra},stdio:'ignore'});for(let i=0;i<40;i++){try{csrf=(await state()).csrf;return;}catch{await pause(100);}}throw Error('startup');}
try{
 await start({TURN_TIMEOUT_MINUTES:'90'});const a=(await req('/api/rooms',{title:'A la vez'})).data.id;
 // 1. A la vez: los dos arrancan antes de que termine ninguno, y la vista en directo muestra a ambos.
 script(['Respuesta de Claude A.','Respuesta de Gemini A.']);
 assert.equal((await send(a,['claude','gemini'],{parallel:true})).status,202);
 const during=await wait(s=>s.rounds.some(r=>r.roomId===a&&r.live&&r.parallel?.length===1&&r.parallel[0].live),'vista con dos turnos');
 const view=during.rounds.find(r=>r.roomId===a);assert.notEqual(view.agent,view.parallel[0].agent);assert.deepEqual([view.agent,view.parallel[0].agent].sort(),['claude','gemini']);
 let s=await wait(s=>!s.rounds.length&&s.rooms.find(r=>r.id===a).messages.filter(m=>m.role==='assistant').length===2,'fin de la ronda a la vez');
 const starts=lines('starts.jsonl'),calls=lines('calls.jsonl');assert.equal(calls.length,2);
 assert(Math.max(...starts.map(x=>x.started))<Math.min(...calls.map(x=>x.ended)),'el segundo empezó antes de que terminara el primero');
 let room=s.rooms.find(r=>r.id===a);assert(room.messages.every(m=>!m.error));assert(!room.pendingLive&&!room.pendingLives);
 // Cada turno lleva su ticket de trabajos largos en el prompt y en el entorno, y el tiempo máximo configurado.
 for(const call of calls){assert(call.ticket&&call.prompt.includes('--ticket '+call.ticket),'ticket en prompt y entorno');assert.match(call.prompt,/se corta a los 90 minutos/);assert.equal(call.timeoutMs,90*60000);}
 assert.notEqual(calls[0].ticket,calls[1].ticket);
 // 2. Siguiente turno de Claude: ve la respuesta de Gemini (llegó durante su turno) pero no la suya propia (ya la tiene en su sesión).
 await pause(3100);script(['Respuesta de Claude B.']);assert.equal((await send(a,['claude'])).status,202);
 s=await wait(s=>!s.rounds.length&&lines('calls.jsonl').length===3,'turno siguiente');
 const next=lines('calls.jsonl')[2];assert.equal(next.agent,'claude');assert(next.prompt.includes('Respuesta de Gemini A.'),'ve lo que dijo Gemini');assert(!next.prompt.includes('Respuesta de Claude A.'),'no repite lo suyo');
 // 3. Sin la opción, de uno en uno como siempre.
 await pause(3100);script(['Uno.','Dos.']);assert.equal((await send(a,['claude','gemini'])).status,202);
 s=await wait(s=>!s.rounds.length&&lines('calls.jsonl').length===5,'ronda de uno en uno');
 const [first,second]=lines('calls.jsonl').slice(3);assert(second.started>=first.ended,'secuencial: el segundo espera al primero');
 // 4. Detener una ronda a la vez para a todos.
 await pause(3100);script(['LENTO uno','LENTO dos']);assert.equal((await send(a,['claude','gemini'],{parallel:true})).status,202);
 await wait(s=>s.rounds.some(r=>r.roomId===a&&r.parallel?.length===1),'ronda lenta en marcha');
 assert.equal((await req('/api/stop',{roomId:a})).status,200);
 s=await wait(s=>!s.rounds.length,'ronda detenida');room=s.rooms.find(r=>r.id===a);
 const stopped=room.messages.slice(-2);assert(stopped.every(m=>m.error&&/detenido por ti/.test(m.text)),'los dos turnos quedan detenidos');assert(!room.pendingLive&&!room.pendingLives);
 // 5. Un solo agente con la opción marcada: ronda normal.
 await pause(3100);script(['Solo.']);assert.equal((await send(a,['gemini'],{parallel:true})).status,202);
 s=await wait(s=>!s.rounds.length&&s.rooms.find(r=>r.id===a).messages.at(-1).text==='Solo.','ronda de uno con la opción');
 // 6. Al reiniciar con turnos a la vez a medias, ambos quedan como interrumpidos (no se pierden en silencio).
 await pause(3100);script(['LENTO tres','LENTO cuatro']);assert.equal((await send(a,['claude','gemini'],{parallel:true})).status,202);
 await wait(s=>s.rounds.some(r=>r.roomId===a&&r.parallel?.length===1),'segunda ronda lenta');
 child.kill('SIGKILL');await pause(300);await start({TURN_TIMEOUT_MINUTES:'90'});
 room=(await state()).rooms.find(r=>r.id===a);const recovered=room.messages.slice(-2);
 assert(recovered.every(m=>m.error&&m.run?.status==='interrupted'),'recuperados como interrumpidos');assert.deepEqual(recovered.map(m=>m.agent).sort(),['claude','gemini']);
 // 7. Un tiempo de turno fuera de rango no arranca el servidor.
 child.kill();await pause(200);
 const bad=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4372',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',TURN_TIMEOUT_MINUTES:'2'},stdio:'ignore'});
 assert.notEqual(await new Promise(resolve=>bad.on('exit',resolve)),0);
 console.log('PASS: parallel rounds — simultaneous turns, live view of every slot, stop cancels all, cursor keeps others\' replies, sequential default unchanged, restart recovery, per-turn job ticket in prompt and env, configurable turn timeout. No real agents.');
}finally{child?.kill();rmSync(dir,{recursive:true,force:true});}
