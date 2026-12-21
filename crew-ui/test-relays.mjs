import {mkdtempSync,copyFileSync,writeFileSync,rmSync,readFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
// Relevo entre agentes: [[llamar:ID|petición]] da el turno a otro participante de la sala dentro de la misma ronda.
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-relays-'));
for(const f of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,f),join(dir,f));
// Runtime ficticio: cada turno consume la siguiente respuesta de replies.json; sin guion responde texto neutro.
writeFileSync(join(dir,'native-runtime.mjs'),`import {appendFileSync,readFileSync,writeFileSync,existsSync} from 'node:fs';import {join} from 'node:path';
export function launchNative({root,agent,request,onEvent}){
 appendFileSync(join(root,'calls.jsonl'),JSON.stringify({agent,prompt:request.prompt})+'\\n');
 const file=join(root,'replies.json'),list=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[],reply=list.shift()??'Sin más que añadir.';writeFileSync(file,JSON.stringify(list));
 let ended=false;const promise=new Promise(resolve=>setTimeout(()=>{onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});resolve(reply);},60));
 const finished=promise.then(()=>{ended=true;return {ok:true};});return {promise,finished,pending:new Map(),cancel(){},get ended(){return ended;}};
}`);
const base='http://127.0.0.1:4296',pause=ms=>new Promise(r=>setTimeout(r,ms));let child,csrf;
async function req(path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};}
const state=async()=>(await req('/api/state')).data;
async function wait(fn){for(let i=0;i<160;i++){const s=await state();if(fn(s))return s;await pause(50);}throw Error('timeout');}
const calls=()=>{try{return readFileSync(join(dir,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);}catch{return [];}};
const script=replies=>writeFileSync(join(dir,'replies.json'),JSON.stringify(replies));
// Envía, espera a que termine la ronda y respeta la pausa mínima entre envíos.
async function turn(roomId,agents,replies){script(replies);const before=calls().length;assert.equal((await req('/api/messages',{roomId,agents,text:'Mensaje del dueño',requestId:randomUUID()})).status,202);await wait(()=>calls().length>before);const s=await wait(s=>!s.active&&!s.rounds.length);await pause(3100);return {room:s.rooms.find(r=>r.id===roomId),made:calls().slice(before)};}
async function start(extra={}){child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4296',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',MAX_AGENT_RELAYS:'3',...extra},stdio:'ignore'});for(let i=0;i<40;i++){try{csrf=(await state()).csrf;return;}catch{await pause(100);}}throw Error('startup');}
try{
 await start();const a=(await req('/api/rooms',{title:'Relevos'})).data.id;
 // 1. Quien aún no participa no recibe turno: la llamada se convierte en propuesta de invitación.
 let r=await turn(a,['claude'],['Hace falta implementarlo.\n[[llamar:gemini|Implementa el paso 1]]']);
 assert.deepEqual(r.made.map(c=>c.agent),['claude']);assert.equal(r.room.invitations.length,1);assert.equal(r.room.invitations[0].target,'gemini');assert(!r.room.messages.at(-1).text.includes('[['));
 assert(!r.made[0].prompt.includes('Relevo dentro de esta sala'));
 assert.equal((await req('/api/invitations',{roomId:a,id:r.room.invitations[0].id,decision:'dismiss'})).status,200);
 // 2. Ambos pasan a ser participantes con un turno normal.
 r=await turn(a,['claude','gemini'],['Listo.','Listo.']);assert.deepEqual(r.made.map(c=>c.agent),['claude','gemini']);
 // 3. Relevo encadenado claude→gemini→claude con un solo mensaje del dueño; autollamadas e IDs inválidos se ignoran.
 r=await turn(a,['claude'],['Revisado, faltan dos cosas.\n[[llamar:gemini|Corrige la sincronización]]\n[[llamar:claude|Yo mismo]]\n[[llamar:nadie|No existe]]','Corregido en el commit abc.\n[[llamar:claude|Revisa el commit abc]]','Aprobado.']);
 assert.deepEqual(r.made.map(c=>c.agent),['claude','gemini','claude']);
 const tail=r.room.messages.slice(-3);assert.deepEqual(tail.map(m=>m.agent),['claude','gemini','claude']);
 assert.equal(tail[0].text,'Revisado, faltan dos cosas.\nPaso el turno a Gemini: Corrige la sincronización');assert(tail[1].text.endsWith('Paso el turno a Claude Code: Revisa el commit abc'));assert.equal(tail[2].text,'Aprobado.');
 assert(r.made[0].prompt.includes('Relevo dentro de esta sala')&&r.made[0].prompt.includes('gemini=Gemini')&&r.made[0].prompt.includes('máximo de 3 relevos'));
 assert(r.made[1].prompt.includes('Paso el turno a Gemini: Corrige la sincronización'));assert(r.made[2].prompt.includes('Revisa el commit abc'));
 assert.equal(r.room.messages.filter(m=>m.role==='user').length,3);assert.equal(r.room.invitations.length,1);
 // 4. Tope antibucle: 3 relevos automáticos y el cuarto queda como texto, sin turno.
 const ping=['[[llamar:gemini|Sigue]]','[[llamar:claude|Sigue]]','[[llamar:gemini|Sigue]]','[[llamar:claude|Sigue]]','[[llamar:gemini|Sigue]]','[[llamar:claude|Sigue]]'];
 r=await turn(a,['claude'],ping);assert.deepEqual(r.made.map(c=>c.agent),['claude','gemini','claude','gemini']);
 assert(r.room.messages.at(-1).text.startsWith('Relevo a Claude Code no ejecutado: esta ronda ya encadenó 3 relevos automáticos'));assert(r.room.messages.at(-1).text.includes('@claude'));
 // 5. Dos llamadas al mismo destinatario en una respuesta dan un único turno.
 r=await turn(a,['claude'],['[[llamar:gemini|Una]]\n[[llamar:gemini|Dos]]','Hecho.']);assert.deepEqual(r.made.map(c=>c.agent),['claude','gemini']);
 // 6. En una conversación individual la llamada es solo una propuesta que confirma el dueño.
 const solo=(await req('/api/rooms',{title:'Individual',agentId:'claude'})).data.id;
 r=await turn(solo,['claude'],['[[llamar:gemini|Ayúdame]]']);assert.deepEqual(r.made.map(c=>c.agent),['claude']);assert.equal(r.room.agentId,'claude');assert.equal(r.room.invitations[0].target,'gemini');assert.equal(r.room.invitations[0].status,'pending');
 // 7. Con MAX_AGENT_RELAYS=0 no hay relevos ni se anuncian en las reglas.
 child.kill();await new Promise(done=>child.once('exit',done));await start({MAX_AGENT_RELAYS:'0'});
 r=await turn(a,['claude'],['[[llamar:gemini|Sigue]]']);assert.deepEqual(r.made.map(c=>c.agent),['claude']);assert(r.room.messages.at(-1).text.includes('los relevos automáticos están desactivados'));assert(!r.made[0].prompt.includes('Relevo dentro de esta sala'));
 console.log('PASS: non-participant call becomes an invitation, chained relay inside one round with context, self/invalid calls ignored, relay cap, one turn per recipient, individual rooms stay proposal-only, relays can be disabled');
}finally{child?.kill();await pause(300);rmSync(dir,{recursive:true,force:true});}
