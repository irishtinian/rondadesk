import {mkdtempSync,copyFileSync,mkdirSync,writeFileSync,readFileSync,rmSync,utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {boundActivityDetails,appendActivity,ACTIVITY_DETAILS_BYTES,ACTIVITY_MAX_EVENTS} from './live-state.mjs';

// Datos, agentes y bridge ficticios y aislados. No se invoca ningún agente real ni se toca producción.
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-activity-store-'));
process.on('exit',()=>rmSync(dir,{recursive:true,force:true})); // también limpia si falla una aserción previa al servidor
const size=value=>Buffer.byteLength(typeof value==='string'?value:JSON.stringify(value),'utf8');
const BLOB='QUJD'.repeat(2000),NOTE=' recortado, ';

// --- Unidad: recorte de `details` ---
assert.equal(boundActivityDetails(undefined),undefined);assert.equal(boundActivityDetails(null),null);
const small={command:'ls -la',exit:0};assert.deepEqual(boundActivityDetails(small),small,'small details are stored untouched');
const long=boundActivityDetails('ñ'.repeat(9000));assert(long.endsWith('…'+NOTE+'18000 bytes'));assert(size(long)<=ACTIVITY_DETAILS_BYTES+40);assert(!long.includes('�'),'multibyte text is never cut mid-character');
const image=boundActivityDetails({content:[{type:'image',source:{type:'base64',media_type:'image/png',data:BLOB}},{type:'text',text:'data:image/png;base64,'+BLOB+' fin'}]});
assert(!JSON.stringify(image).includes('QUJDQUJD'),'base64 payloads are removed');assert.equal(image.content[0].source.data,'[binario omitido, 8000 bytes]');assert(image.content[1].text.endsWith(' fin'));assert.equal(image.content[0].type,'image');
const structured=boundActivityDetails({command:'cat big.log',output:'línea útil\n'.repeat(3000),exit_code:0});
assert.equal(structured.command,'cat big.log');assert.equal(structured.exit_code,0);assert(structured.output.startsWith('línea útil'));assert(structured.output.includes(NOTE));assert(size(structured)<=ACTIVITY_DETAILS_BYTES,'structure survives when clipping long strings is enough');
const wide=boundActivityDetails(Object.fromEntries(Array.from({length:600},(_,i)=>['key'+i,'value '+i])));
assert.equal(typeof wide,'string');assert(wide.includes(NOTE));assert(size(wide)<=ACTIVITY_DETAILS_BYTES+40,'last resort is bounded plain text');

// --- Unidad: tope por sala ---
const capped={activity:Array.from({length:ACTIVITY_MAX_EVENTS+50},(_,i)=>({id:'old-'+i,status:i===0?'pending':'completed'}))};
const stored=appendActivity(capped,{id:'new',status:'started',details:{output:'x'.repeat(20000)}});
assert.equal(capped.activity.length,ACTIVITY_MAX_EVENTS);assert.equal(capped.activity.at(-1),stored);assert(size(stored.details)<=ACTIVITY_DETAILS_BYTES);
assert.equal(capped.activity[0].id,'old-0','a request still pending is never dropped');assert.equal(capped.activity[1].id,'old-52','oldest settled events go first');
const fresh={};appendActivity(fresh,{id:'only',status:'requested'});assert.deepEqual(fresh.activity,[{id:'only',status:'requested'}]);

// --- El enmascarado real (native-runtime.displayDetails) sigue aplicándose antes de almacenar ---
writeFileSync(join(dir,'native_bridge.py'),`import json,sys
sys.stdin.readline()
print(json.dumps({'type':'activity','name':'Read','toolId':'t1','status':'completed','details':{'api_key':'PLAIN_KEY_VALUE','output':'Bearer abcdefghijklmnop.qrstuv '+'y'*30000,'image':'${BLOB}'}}),flush=True)
print(json.dumps({'type':'result','text':'ok'}),flush=True)
`);
copyFileSync(join(root,'native-runtime.mjs'),join(dir,'native-runtime-real.mjs'));copyFileSync(join(root,'runtime-paths.mjs'),join(dir,'runtime-paths.mjs'));mkdirSync(join(dir,'adapters'),{recursive:true});copyFileSync(join(root,'adapters/example-adapter.mjs'),join(dir,'adapters/example-adapter.mjs'));
const {launchNative}=await import(join(dir,'native-runtime-real.mjs'));
const masked={},bridge=launchNative({root:dir,agent:'claude',platform:'claude',request:{sessionId:'fixture'},onEvent:event=>{if(event.type==='activity')appendActivity(masked,{id:'m',type:'tool',status:event.status,details:event.details});}});
assert.equal(await bridge.promise,'ok');await bridge.finished;
const maskedText=JSON.stringify(masked.activity);assert.equal(masked.activity.length,1);assert(!maskedText.includes('PLAIN_KEY_VALUE'));assert(!maskedText.includes('abcdefghijklmnop'));assert(maskedText.includes('[oculto]'));assert(maskedText.includes('[credencial oculta]'));assert(!maskedText.includes('QUJDQUJD'));assert(size(masked.activity[0].details)<=ACTIVITY_DETAILS_BYTES);

// --- Servidor: almacenamiento, versión barata y campo build ---
for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,file),join(dir,file));
mkdirSync(join(dir,'data'));mkdirSync(join(dir,'public'));writeFileSync(join(dir,'public','chat.js'),'/* build one */');
writeFileSync(join(dir,'native-runtime.mjs'),`export function launchNative({agent,request,onEvent}){
 let ended=false,complete;const pending=new Map();const promise=new Promise(resolve=>{complete=resolve;setTimeout(()=>{
  onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});
  const count=Number(/EVENTS_(\\d+)/.exec(request.prompt)?.[1]||0);
  for(let i=0;i<count;i++)onEvent({type:'activity',name:'Tool '+i,toolId:'tool-'+i,status:'completed',details:{command:'fixture '+i,output:'NEW_OUTPUT_'.repeat(4000),image:'${BLOB}'}});
  resolve('Isolated fixture reply');
 },40);});
 const finished=promise.then(()=>{ended=true;return {ok:true};});return {promise,finished,pending,cancel(){complete('Cancelled fixture');},get ended(){return ended;}};
}`);
const legacy=Array.from({length:ACTIVITY_MAX_EVENTS+5},(_,i)=>({id:'legacy-'+i,type:'tool',agent:'codex',title:'Legacy '+i,status:'completed',details:{output:'LEGACY_OUTPUT_'.repeat(i===ACTIVITY_MAX_EVENTS+4?1000:2)},time:1000+i}));
const seed={rooms:[{id:'legacy',title:'Con historial',messages:[],activity:legacy},{id:'quiet',title:'Sin cambios',messages:[],activity:[{id:'quiet-1',type:'tool',agent:'codex',title:'Quiet',status:'completed',time:1}]}],requests:[]};
writeFileSync(join(dir,'data','rooms.json'),JSON.stringify(seed));
const PORT='4357',base='http://127.0.0.1:'+PORT,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));let child,csrf,errors='';
async function request(path,data){const response=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});return {status:response.status,data:await response.json()};}
const state=async(compact=false)=>(await request('/api/state'+(compact?'?view=compact':''))).data;
const activity=async id=>(await request('/api/rooms/activity?roomId='+id)).data;
const saved=()=>JSON.parse(readFileSync(join(dir,'data','rooms.json'),'utf8'));
async function start(){
 errors='';child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT,LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',BUILD_CHECK_MS:'150'},stdio:['ignore','ignore','pipe']});child.stderr.setEncoding('utf8');child.stderr.on('data',value=>errors+=value);
 for(let i=0;i<50;i++){try{csrf=(await state()).csrf;if(csrf)return;}catch{}if(child.exitCode!==null)break;await pause(60);}throw Error('Fixture server did not start: '+errors);
}
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');await exited;}child=null;}
async function idle(){for(let i=0;i<80;i++){const value=await state();if(!value.rounds.length&&!value.backgroundWorkers.length)return value;await pause(30);}throw Error('Fixture turn did not complete');}
try{
 await start();
 // Arranque: el historial guardado no se recorta ni se compacta.
 assert.deepEqual((await activity('legacy')).activity,legacy);assert.deepEqual(saved().rooms[0].activity,legacy,'startup never rewrites stored activity');
 const before=await state(true),room=id=>value=>value.rooms.find(r=>r.id===id);
 const v1=room('legacy')(before).activityVersion,quiet1=room('quiet')(before).activityVersion;
 assert.equal(typeof v1,'string');assert(v1.length>0&&v1.length<40,'version is a cheap revision, not a content hash');assert.equal(room('legacy')(before).activityCount,ACTIVITY_MAX_EVENTS+5);assert.deepEqual(room('legacy')(before).activity,[]);
 assert.equal(room('legacy')(await state(true)).activityVersion,v1,'version is stable while nothing changes');assert.equal((await activity('legacy')).activityVersion,v1,'activity endpoint and compact state agree');
 assert.equal(typeof before.build,'string');assert.match(before.build,/^[a-f0-9]{12}$/);assert.equal((await state()).build,before.build,'full state carries the same build');

 // Tres eventos nuevos con salida enorme e imagen base64.
 assert.equal((await request('/api/messages',{roomId:'legacy',requestId:randomUUID(),text:'EVENTS_3',agents:['codex']})).status,202);await idle();
 const after=await state(true),now=await activity('legacy');
 assert.notEqual(now.activityVersion,v1,'new events change the version');assert.equal(room('legacy')(after).activityVersion,now.activityVersion);assert.equal(room('quiet')(after).activityVersion,quiet1,'other rooms keep their version');
 assert.equal(now.activity.length,ACTIVITY_MAX_EVENTS,'room is capped when a new event is stored');assert.equal(room('legacy')(after).activityCount,ACTIVITY_MAX_EVENTS);
 assert.deepEqual(now.activity.slice(0,ACTIVITY_MAX_EVENTS-3),legacy.slice(8),'oldest events are dropped; surviving stored events are untouched');
 assert.equal(now.activity[ACTIVITY_MAX_EVENTS-4].details.output.length,14000,'details stored before this change are not rewritten');
 const added=now.activity.slice(-3);assert.deepEqual(added.map(event=>event.title),['Tool 0','Tool 1','Tool 2']);
 for(const event of added){assert(size(event.details)<=ACTIVITY_DETAILS_BYTES);assert.equal(event.details.command.startsWith('fixture '),true);assert(event.details.output.includes(NOTE));assert.equal(event.details.image,'[binario omitido, 8000 bytes]');assert.equal(event.type,'tool');assert.equal(event.status,'completed');}
 const disk=saved().rooms[0];assert.deepEqual(disk.activity,now.activity,'bounded events are what gets persisted');assert(!Object.hasOwn(disk,'activityVersion'));assert(!JSON.stringify(disk.activity.slice(-3)).includes('QUJDQUJD'));
 assert(JSON.stringify(disk.activity.slice(-3)).length<3*(ACTIVITY_DETAILS_BYTES+600));

 // build: estable sin cambios; cambia al desplegar estáticos sin reiniciar; vuelve al valor anterior si el contenido vuelve.
 await pause(200);assert.equal((await state(true)).build,before.build,'build is stable while public/ is unchanged');
 writeFileSync(join(dir,'public','chat.js'),'/* build two, longer */');await pause(200);
 const second=(await state(true)).build;assert.match(second,/^[a-f0-9]{12}$/);assert.notEqual(second,before.build,'changed static content yields a new build without restart');
 writeFileSync(join(dir,'public','chat.js'),'/* build one */');utimesSync(join(dir,'public','chat.js'),new Date(),new Date(Date.now()+5000));await pause(200);
 assert.equal((await state(true)).build,before.build,'build depends on content, not on timestamps');

 // Reinicio: el contador no se persiste, pero la versión nunca coincide con la de antes del reinicio.
 await stop();await start();const restarted=await state(true);
 assert.notEqual(room('legacy')(restarted).activityVersion,now.activityVersion);assert.equal(restarted.build,before.build,'same static content gives the same build after restart');assert.deepEqual((await activity('legacy')).activity,now.activity);
 console.log('PASS: bounded activity details (base64 removed, masking preserved), 400-event room cap applied only on append, untouched stored history, cheap stable activity version, content-based build id. No real agents invoked.');
}finally{await stop();rmSync(dir,{recursive:true,force:true});}
