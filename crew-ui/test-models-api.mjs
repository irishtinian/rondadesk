// Modelos: defecto del usuario por agente (/api/models/default), prioridad al lanzar un turno y modelo al crear la sesión.
// Servidor aislado en un directorio temporal con un runtime falso que anota el modelo recibido. Sin agentes reales.
import {mkdtempSync,copyFileSync,writeFileSync,readFileSync,existsSync,statSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-models-test-'));
for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json'])copyFileSync(join(root,file),join(dir,file));
// Opciones de prueba: `defaults` del fichero solo para claude, y un proveedor en hermes para comprobar que acompaña al modelo efectivo.
writeFileSync(join(dir,'model-options.json'),JSON.stringify({checkedAt:'fixture',defaults:{claude:'file-default'},
 claude:[{value:'fable[1m]',label:'Fable'},{value:'opus',label:'Opus'},{value:'sonnet',label:'Sonnet'}],
 hermes:[{value:'grok',label:'Grok',provider:'xai-oauth'}],codex:[{value:'gpt',label:'GPT'}]}));
const log=join(dir,'launches.jsonl'),defaultsFile=join(dir,'data','model-defaults.json');
writeFileSync(join(dir,'native-runtime.mjs'),`import {appendFileSync} from 'node:fs';
export function launchNative({agent,request,onEvent}){
 appendFileSync(${JSON.stringify(log)},JSON.stringify({agent,model:request.model,provider:request.provider})+'\\n');
 let ended=false;const promise=new Promise(resolve=>setTimeout(()=>resolve('Respuesta de prueba'),60));
 const finished=promise.then(()=>{ended=true;return {ok:true};});
 return {promise,finished,pending:new Map(),cancel(){},get ended(){return ended;}};
}`);
const owner='owner@rondadesk.local',base='http://127.0.0.1:4306';let child,csrf,errors='';
const request=async(path,data,headers={})=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':owner,Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json',...headers},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};};
const state=async()=>(await request('/api/state')).data;
async function start(){
 errors='';csrf=null;child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4306',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:['ignore','ignore','pipe']});child.stderr.setEncoding('utf8');child.stderr.on('data',s=>errors+=s);
 for(let i=0;i<60&&!csrf;i++){try{csrf=(await request('/api/state')).data.csrf;}catch{await new Promise(r=>setTimeout(r,100));}}
 assert(csrf,errors||'Server did not start');
}
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const exit=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');await exit;}}
const launches=()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[];
// Lanza un turno con el runtime falso y devuelve el modelo y proveedor que recibió.
async function turn(roomId,agent){
 const before=launches().length;
 // El servidor impone 3 s entre envíos a la misma sesión: se espera en vez de saltarse la regla.
 let sent;for(let i=0;i<40;i++){sent=await request('/api/messages',{roomId,requestId:crypto.randomUUID(),text:'Prueba',agents:[agent]});if(sent.status!==429)break;await new Promise(r=>setTimeout(r,250));}
 assert.equal(sent.status,202,JSON.stringify(sent.data));
 for(let i=0;i<100;i++){const s=await state();if(!s.active&&!s.rounds?.length&&launches().length>before)break;await new Promise(r=>setTimeout(r,50));}
 const all=launches();assert.equal(all.length,before+1,'Exactly one native launch');return all.at(-1);
}
const create=async(agentId,extra={})=>request('/api/rooms',{agentId,title:'Sesión de prueba',...extra});
try{
 await start();
 let s=await state();
 assert.deepEqual(s.modelDefaults,{},'Sin fichero no hay defectos del usuario');assert.equal(existsSync(defaultsFile),false);
 // Mismas protecciones que el resto de mutaciones: identidad, CSRF y Origin.
 assert.equal((await request('/api/models/default',{agent:'claude',model:'opus'},{'Tailscale-User-Login':'otra@persona.test'})).status,401);
 assert.equal((await request('/api/models/default',{agent:'claude',model:'opus'},{'X-Crew-CSRF':'x'})).status,403);
 assert.equal((await request('/api/models/default',{agent:'claude',model:'opus'},{Origin:'https://evil.test'})).status,403);
 // Validación contra las opciones verificadas del agente.
 for(const bad of [{agent:'nadie',model:'opus'},{agent:'defaults',model:'file-default'},{agent:'claude',model:'inventado'},{agent:'claude',model:'gpt'},{agent:'claude'},{agent:'claude',model:5},{agent:'claude',model:null},{agent:'openclaw',model:'opus'},{model:'opus'}])
  assert.equal((await request('/api/models/default',bad)).status,400,JSON.stringify(bad));
 assert.deepEqual((await state()).modelDefaults,{});assert.equal(existsSync(defaultsFile),false,'Una petición rechazada no escribe nada');

 // Prioridad 3: sin modelo de sala ni defecto del usuario manda el defecto del fichero de opciones; sin ninguno, el runtime (null).
 const claudeRoom=(await create('claude')).data.id,hermesRoom=(await create('hermes')).data.id,codexRoom=(await create('codex')).data.id;
 assert.deepEqual(await turn(claudeRoom,'claude'),{agent:'claude',model:'file-default',provider:null});
 assert.deepEqual(await turn(codexRoom,'codex'),{agent:'codex',model:null,provider:null});
 // Prioridad 2: el defecto del usuario gana al del fichero.
 const saved=await request('/api/models/default',{agent:'claude',model:'fable[1m]'});assert.equal(saved.status,200);assert.deepEqual(saved.data.modelDefaults,{claude:'fable[1m]'});
 assert.deepEqual((await state()).modelDefaults,{claude:'fable[1m]'});
 assert.deepEqual(JSON.parse(readFileSync(defaultsFile,'utf8')),{version:1,defaults:{claude:'fable[1m]'}});
 assert.equal(statSync(defaultsFile).mode&0o777,0o600);assert.equal(existsSync(defaultsFile+'.tmp'),false,'Escritura atómica: no queda el temporal');
 assert.equal(JSON.parse(readFileSync(join(dir,'model-options.json'),'utf8')).defaults.claude,'file-default','model-options.json no se toca');
 assert.equal(readFileSync(join(dir,'data','rooms.json'),'utf8').includes('modelDefaults'),false,'El defecto no vive en rooms.json');
 assert.equal((await turn(claudeRoom,'claude')).model,'fable[1m]');
 assert.equal((await state()).rooms.find(r=>r.id===claudeRoom).models,undefined,'El defecto no se copia a la sesión');
 // El proveedor acompaña al modelo efectivo también cuando viene del defecto del usuario.
 assert.equal((await request('/api/models/default',{agent:'hermes',model:'grok'})).status,200);
 assert.deepEqual(await turn(hermesRoom,'hermes'),{agent:'hermes',model:'grok',provider:'xai-oauth'});
 // Prioridad 1: el modelo de la sesión gana a todo, y cambiar el defecto no modifica una sesión con modelo propio.
 assert.equal((await request('/api/rooms/model',{roomId:claudeRoom,agent:'claude',model:'opus'})).status,200);
 assert.equal((await turn(claudeRoom,'claude')).model,'opus');
 assert.equal((await request('/api/models/default',{agent:'claude',model:'sonnet'})).status,200);
 assert.equal((await state()).rooms.find(r=>r.id===claudeRoom).models.claude,'opus');
 assert.equal((await turn(claudeRoom,'claude')).model,'opus');
 // Al volver la sesión a «Predeterminado» sigue el defecto vigente del usuario.
 assert.equal((await request('/api/rooms/model',{roomId:claudeRoom,agent:'claude',model:''})).status,200);
 assert.equal((await turn(claudeRoom,'claude')).model,'sonnet');

 // POST /api/rooms con `model` opcional validado.
 const before=(await state()).rooms.length;
 for(const bad of [{agentId:'claude',model:'inventado'},{agentId:'claude',model:'gpt'},{agentId:null,model:'opus'},{agentId:'claude',model:7},{agentId:'openclaw',model:'opus'}])
  assert.equal((await create(bad.agentId,{model:bad.model})).status,400,JSON.stringify(bad));
 assert.equal((await state()).rooms.length,before,'Un modelo inválido no crea la sesión');
 const withModel=await create('claude',{model:'opus'});assert.equal(withModel.status,201);
 assert.deepEqual((await state()).rooms.find(r=>r.id===withModel.data.id).models,{claude:'opus'});
 assert.equal((await turn(withModel.data.id,'claude')).model,'opus');
 for(const extra of [{},{model:''},{model:null}]){const plain=await create('claude',extra);assert.equal(plain.status,201);assert.equal((await state()).rooms.find(r=>r.id===plain.data.id).models,undefined);}
 assert.equal((await create(null)).status,201,'Una sesión de Sala se sigue creando sin modelo');

 // Persistencia tras reiniciar el servidor de prueba.
 await stop();await start();
 assert.deepEqual((await state()).modelDefaults,{claude:'sonnet',hermes:'grok'});
 assert.equal((await turn(claudeRoom,'claude')).model,'sonnet');
 // Quitar el defecto ('' = quitar) vuelve al del fichero de opciones.
 const removed=await request('/api/models/default',{agent:'claude',model:''});assert.equal(removed.status,200);assert.deepEqual(removed.data.modelDefaults,{hermes:'grok'});
 assert.deepEqual(JSON.parse(readFileSync(defaultsFile,'utf8')).defaults,{hermes:'grok'});
 assert.equal((await turn(claudeRoom,'claude')).model,'file-default');
 assert.equal((await request('/api/models/default',{agent:'claude',model:''})).status,200,'Quitar un defecto que no existe es inocuo');
 // Un fichero con entradas que ya no son válidas, o ilegible, no impide arrancar: se ignoran.
 await stop();writeFileSync(defaultsFile,JSON.stringify({version:1,defaults:{claude:'retirado',nadie:'opus',hermes:'grok',codex:5}}));await start();
 assert.deepEqual((await state()).modelDefaults,{hermes:'grok'});
 await stop();writeFileSync(defaultsFile,'{no es json');await start();
 assert.deepEqual((await state()).modelDefaults,{});
 console.log('PASS: user model defaults: validation, identity/CSRF/Origin, atomic own file, restart persistence, priority room → user default → file default → runtime, provider follows effective model, rooms created with a validated model. No real agents.');
}finally{await stop();rmSync(dir,{recursive:true,force:true});}
