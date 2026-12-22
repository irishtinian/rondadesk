// Prueba aislada del conector Antigravity (Gemini): puente real + launchNative real contra un `agy` falso.
// No se contacta ninguna cuenta ni modelo: el falso habla ACP por stdio con mensajes copiados de trazas reales de agy 1.5.
import {mkdtempSync,copyFileSync,writeFileSync,readFileSync,rmSync,mkdirSync,chmodSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {launchNative} from './native-runtime.mjs';
import {runtimeError} from './runtime-errors.mjs';
const source=dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(join(tmpdir(),'crew-antigravity-test-'));
const home=join(root,'home'),emptyHome=join(root,'empty-home'),log=join(root,'agy.log'),originalHome=process.env.HOME,originalPath=process.env.PATH,originalAgyBin=process.env.RONDADESK_AGY_BIN;
for(const file of ['native_bridge.py','codex_connection.py','participants.json'])copyFileSync(join(source,file),join(root,file));
mkdirSync(join(home,'.local','bin'),{recursive:true});mkdirSync(emptyHome);
const FAKE=String.raw`#!/usr/bin/python3
import json,os,sys
log=open(os.environ['FAKE_AGY_LOG'],'a');scenario=os.environ.get('FAKE_AGY_SCENARIO','normal')
def record(kind,data):log.write(json.dumps({'kind':kind,'data':data})+'\n');log.flush()
def out(message):sys.stdout.write(json.dumps({'jsonrpc':'2.0',**message})+'\n');sys.stdout.flush()
def update(sid,value):out({'method':'session/update','params':{'sessionId':sid,'update':value}})
def chunk(sid,text):update(sid,{'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':text}})
record('start',{'argv':sys.argv[1:],'cwd':os.getcwd(),'pid':os.getpid()})
models={'availableModels':[{'modelId':'gemini-4-neon-high','name':'Gemini 4 Neon (High)'}],'currentModelId':'gemini-4-neon-high'}
cmdline='rm nota.txt' if scenario=='permission' else 'cat nota.txt'
command={'CommandLine':cmdline,'WaitMsBeforeAsync':5000}
call={'toolCallId':'call_1','name':'run_command','args':command,'kind':'execute','title':cmdline,'rawInput':command}
pending=None;deferred=None
for line in sys.stdin:
    message=json.loads(line);record('in',message);method=message.get('method');rid=message.get('id');params=message.get('params') or {}
    if method=='initialize':out({'id':rid,'result':{'protocolVersion':1,'agentCapabilities':{'loadSession':True,'promptCapabilities':{'image':True,'audio':False,'embeddedContext':True},'sessionCapabilities':{'resume':{},'additionalDirectories':{}}},'agentInfo':{'name':'Antigravity ACP Server','version':'1.5.15'}}})
    elif method=='session/new':
        if scenario=='auth':out({'id':rid,'error':{'code':-32000,'message':'Authentication required'}})
        else:out({'id':rid,'result':{'sessionId':'fake-conversation-1','models':models}})
    elif method=='session/resume':
        if scenario=='lost':out({'id':rid,'error':{'code':-32603,'message':'Failed to read session '+params.get('sessionId','')+'; retry, or load it with session/load'}})
        else:out({'id':rid,'result':{'sessionId':params['sessionId'],'models':models}})
    elif method=='session/set_model':
        if params.get('modelId')=='no-such-model':out({'id':rid,'error':{'code':-32602,'message':'Unknown model ID: no-such-model'}})
        else:out({'id':rid,'result':{}})
    elif method=='session/set_mode':
        # Como agy 1.5.16 real: su «auto» no está disponible sin el sandbox de terminal del SO.
        if params.get('modeId') not in ('default','accept-edits','plan'):out({'id':rid,'error':{'code':-32602,'message':'Auto mode is not available: it needs the OS terminal sandbox and may not be rolled out to you yet'}})
        else:out({'id':rid,'result':{}});update(params['sessionId'],{'sessionUpdate':'current_mode_update','currentModeId':params['modeId']})
    elif method=='session/prompt':
        sid=params['sessionId'];pending=rid
        chunk('other-session','PRIVATE OTHER')
        update(sid,{'sessionUpdate':'usage_update','used':8769,'size':1048576})
        if scenario=='quota':out({'id':rid,'error':{'code':-32603,'message':'RESOURCE_EXHAUSTED: quota exceeded for this model'}})
        elif scenario=='refusal':out({'id':rid,'result':{'stopReason':'refusal'}})
        elif scenario=='cancel':chunk(sid,'Parcial')
        elif scenario in ('permission','permission-safe'):
            update(sid,{'sessionUpdate':'tool_call',**call,'status':'in_progress'});update(sid,{'sessionUpdate':'tool_call_update',**call,'status':'pending'})
            out({'id':'perm-1','method':'session/request_permission','params':{'sessionId':sid,'toolCall':{'sessionUpdate':'tool_call',**call,'status':'pending'},'options':[{'optionId':'always','name':'Always allow','kind':'allow_always'},{'optionId':'allow','name':'Allow','kind':'allow_once'},{'optionId':'deny','name':'Deny','kind':'reject_once'}]}})
        else:
            out({'id':'fs-1','method':'fs/read_text_file','params':{'sessionId':sid,'path':'/etc/hostname'}})
            deferred=(sid,rid)
    elif rid=='fs-1' and deferred:
        # El turno termina solo tras leer la respuesta a fs-1: así queda anotada antes de que el puente cierre el proceso.
        sid,rid=deferred;deferred=None
        update(sid,{'sessionUpdate':'agent_thought_chunk','content':{'type':'text','text':'pensando'}})
        chunk(sid,'La clave');chunk(sid,' es mandarina.')
        update(sid,{'sessionUpdate':'tool_call',**call,'status':'in_progress'})
        update(sid,{'sessionUpdate':'tool_call_update',**call,'status':'in_progress'})
        update(sid,{'sessionUpdate':'tool_call_update',**call,'status':'completed','rawOutput':{'output':'clave: mandarina','exit_code':0}})
        chunk(sid,'Listo.')
        update(sid,{'sessionUpdate':'usage_update','used':8883,'size':1048576})
        out({'id':rid,'result':{'stopReason':'end_turn','usage':{'inputTokens':10890,'outputTokens':73,'totalTokens':17652}}})
    elif method=='session/cancel':
        if pending is not None:out({'id':pending,'result':{'stopReason':'cancelled'}});pending=None
    elif rid=='perm-1':
        outcome=(message.get('result') or {}).get('outcome') or {}
        if outcome.get('optionId')=='allow':
            update('fake-conversation-1',{'sessionUpdate':'tool_call_update',**call,'status':'completed','rawOutput':{'output':'clave: mandarina','exit_code':0}})
            chunk('fake-conversation-1','Hecho.')
        else:update('fake-conversation-1',{'sessionUpdate':'tool_call_update',**call,'status':'failed'})
        out({'id':pending,'result':{'stopReason':'end_turn'}});pending=None
record('end',{})
`;
writeFileSync(join(home,'.local','bin','agy'),FAKE);chmodSync(join(home,'.local','bin','agy'),0o755);
// Adjuntos de prueba dentro del almacén privado del puente: una vista PNG mínima, un texto y la carpeta de entrega.
const store=join(root,'data','attachments','room'),fileId='11111111-2222-4333-8444-555555555555',outbox=join(store,'outbox','run');
mkdirSync(outbox,{recursive:true});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
writeFileSync(join(store,fileId+'.preview.png'),png);writeFileSync(join(store,fileId+'.txt'),'Acta: KAPPA-31.');
const attachments=[{id:fileId,path:join(store,fileId+'.txt'),mime:'text/plain',name:'acta.txt',textPath:null,imagePaths:[join(store,fileId+'.preview.png')]}];
const entries=()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[];
const received=method=>entries().filter(e=>e.kind==='in'&&e.data.method===method).map(e=>e.data);
const alive=pid=>{try{process.kill(pid,0);return true;}catch{return false;}};
async function turn(scenario,request,{decision,cancelOnText=false,homeDir=home}={}){
 rmSync(log,{force:true});process.env.HOME=homeDir;process.env.PATH=homeDir===emptyHome?emptyHome:(originalPath||'');delete process.env.RONDADESK_AGY_BIN;process.env.FAKE_AGY_LOG=log;process.env.FAKE_AGY_SCENARIO=scenario;
 const events=[];let cancelled=false;
 const runtime=launchNative({root,agent:'gemini',platform:'antigravity',request:{prompt:'Fixture',sessionId:'panel-generated-id',resume:false,model:null,workspace:null,...request},timeoutMs:20000,onEvent:event=>{
  events.push(event);
  if(event.type==='approval'&&decision)setTimeout(()=>runtime.decide(event.id,decision),20);
  if(event.type==='text'&&cancelOnText&&!cancelled){cancelled=true;runtime.cancel();}
 }});
 const outcome=await runtime.promise.then(answer=>({answer}),error=>({error:error.message}));await runtime.finished;
 return {...outcome,events,of:type=>events.filter(e=>e.type===type)};
}
try{
 // Inventario y opciones: Gemini existe como plataforma propia y solo ofrece modelos Gemini.
 const inventory=JSON.parse(readFileSync(join(source,'participants.json'),'utf8')).agents,options=JSON.parse(readFileSync(join(source,'model-options.json'),'utf8'));
 assert.deepEqual({name:inventory.gemini.name,platform:inventory.gemini.platform,available:inventory.gemini.available},{name:'Gemini',platform:'antigravity',available:true});
 assert(options.gemini.length>=10&&options.gemini.every(m=>/^gemini-/.test(m.value)&&m.label));assert.equal(new Set(options.gemini.map(m=>m.value)).size,options.gemini.length);
 assert(!Object.hasOwn(options.defaults||{},'gemini'));

 process.env.RONDADESK_GEMINI_MODE='auto';
 // 1) Turno normal en sesión nueva, con modelo elegido, imagen, texto incrustado y carpeta de entrega.
 let run=await turn('normal',{model:'gemini-4-carbon-low',attachments,outbox});
 assert.equal(run.answer,'La clave es mandarina.\n\nListo.');
 const start=entries().find(e=>e.kind==='start').data;
 assert.deepEqual(start.argv,['acp']);assert.equal(start.cwd,join(root,'workspaces','antigravity'));
 assert(!JSON.stringify(entries()).includes('dangerously'));
 const created=received('session/new')[0].params;
 assert.equal(created.cwd,join(root,'workspaces','antigravity'));assert.deepEqual(created.additionalDirectories,[outbox]);assert.deepEqual(created.mcpServers,[]);
 assert.equal(received('session/resume').length,0);
 assert.deepEqual(received('session/set_model').map(m=>m.params),[{sessionId:'fake-conversation-1',modelId:'gemini-4-carbon-low'}]);
 // «auto» es del puente: agy real lo rechaza, así que recibe accept-edits.
 assert.deepEqual(received('session/set_mode').map(m=>m.params),[{sessionId:'fake-conversation-1',modeId:'accept-edits'}]);
 const sent=received('session/prompt')[0].params;
 assert.equal(sent.sessionId,'fake-conversation-1');assert.deepEqual(sent.prompt[0],{type:'text',text:'Fixture'});
 assert.deepEqual(sent.prompt[1],{type:'resource',resource:{uri:'file://'+join(store,fileId+'.txt'),mimeType:'text/plain',text:'Acta: KAPPA-31.'}});
 assert.deepEqual(sent.prompt[2],{type:'image',mimeType:'image/png',data:png.toString('base64')});
 assert.deepEqual(run.of('session').map(e=>e.sessionId),['fake-conversation-1']);assert.equal(run.of('accepted').length,1);
 assert.deepEqual(run.of('model'),[{type:'model',effective:'gemini-4-carbon-low',source:'requested'}]);
 assert(run.of('management').some(e=>e.cwd===join(root,'workspaces','antigravity')&&e.permissionMode==='auto'));
 assert(run.of('management').some(e=>e.contextTokens===8883&&e.contextWindow===1048576));
 assert.deepEqual(run.of('text').map(e=>[e.itemId,e.text]),[['gemini:0','La clave'],['gemini:0',' es mandarina.'],['gemini:1','Listo.']]);
 assert.deepEqual(run.of('activity').map(e=>[e.toolId,e.name,e.status]),[['call_1','run_command','started'],['call_1','run_command','completed']]);
 assert.deepEqual(run.of('status').map(e=>e.text),['Razonando…']);
 assert(!JSON.stringify(run.events).includes('PRIVATE OTHER'));assert.equal(run.of('approval').length,0);
 // Las peticiones del agente que el panel no ofrece (leer archivos del cliente, terminal) se rechazan.
 // El agy falso anota la respuesta en su registro un instante después de que el puente la envíe: se espera en vez de leer a la primera.
 let refused;for(let i=0;i<100&&!(refused=entries().find(e=>e.kind==='in'&&e.data.id==='fs-1'));i++)await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal(refused?.data.error.code,-32601);
 assert(!alive(start.pid),'agy sigue vivo tras el turno');

 // 2) Retomar: se reanuda la conversación nativa guardada, sin modelo elegido (decide agy) y fijando el modo otra vez.
 run=await turn('normal',{sessionId:'fake-conversation-1',resume:true});
 assert.equal(run.answer,'La clave es mandarina.\n\nListo.');
 assert.equal(received('session/new').length,0);assert.equal(received('session/resume')[0].params.sessionId,'fake-conversation-1');
 assert.equal(received('session/resume')[0].params.additionalDirectories,undefined);
 assert.equal(received('session/set_model').length,0);assert.equal(received('session/set_mode')[0].params.modeId,'accept-edits');
 assert.deepEqual(run.of('model'),[{type:'model',effective:'gemini-4-neon-high',source:'runtime'}]);
 assert.deepEqual(run.of('session').map(e=>e.sessionId),['fake-conversation-1']);

 // 3) Errores con código propio y mensaje claro en español.
 const failures=[['auth',{},'antigravity_auth_required',/sesión de Google/],['quota',{},'antigravity_quota_exhausted',/cuota/],['lost',{sessionId:'gone',resume:true},'antigravity_session_unavailable',/retomar/],['normal',{model:'no-such-model'},'antigravity_model_unavailable',/modelo/],['refusal',{},'antigravity_refused',/rechazó/]];
 for(const [scenario,request,code,text] of failures){
  run=await turn(scenario,request);assert.equal(run.error,code,scenario);assert.match(runtimeError(code),text);assert.equal(run.answer,undefined);
  // Un fallo antes de enviar el mensaje nunca llega a ejecutar el turno.
  if(scenario!=='quota'&&scenario!=='refusal')assert.equal(received('session/prompt').length,0,scenario);
 }
 run=await turn('normal',{},{homeDir:emptyHome});assert.equal(run.error,'antigravity_not_installed');assert.match(runtimeError('antigravity_not_installed'),/no está instalado/);
 assert.equal(entries().length,0);
 // Adjuntos o carpeta de entrega fuera del almacén privado: el agente ni siquiera arranca.
 run=await turn('normal',{outbox:root});assert.equal(run.error,'attachment_path_invalid');assert.equal(entries().length,0);
 run=await turn('normal',{attachments:[{path:'/etc/hostname',mime:'text/plain',imagePaths:[]}]});assert.equal(run.error,'attachment_path_invalid');assert.equal(entries().length,0);
 // Los fotogramas de un vídeo (<id>.frame-N.jpg, como los prepara attachment_cli.py) entran como imágenes.
 writeFileSync(join(store,fileId+'.frame-1.jpg'),png);
 run=await turn('normal',{attachments:[{id:fileId,path:join(store,fileId+'.mp4'),mime:'video/mp4',name:'clip.mp4',textPath:null,imagePaths:[join(store,fileId+'.frame-1.jpg')]}]});
 assert.equal(run.error,undefined);assert.equal(received('session/prompt')[0].params.prompt.filter(part=>part.type==='image').length,1);
 for(const code of ['antigravity_init_failed','antigravity_session_failed','antigravity_mode_failed','antigravity_denied','antigravity_turn_failed','antigravity_disconnected','timeout'])assert.doesNotMatch(runtimeError(code),/no informó un motivo verificable/,code);

 // 4) Modo auto (RONDADESK_GEMINI_MODE=auto): no interrumpe con aprobaciones en el panel.
 run=await turn('permission',{});
 assert.equal(run.answer,'Hecho.');assert.equal(run.of('approval').length,0);
 assert.deepEqual(entries().find(e=>e.kind==='in'&&e.data.id==='perm-1').data.result,{outcome:{outcome:'selected',optionId:'allow'}});
 // En modo accept-edits: acciones destructivas pasan por el flujo de aprobación (un solo uso, nunca permanente).
 run=await turn('permission',{mode:'accept-edits'},{decision:'allow'});
 assert.equal(run.answer,'Hecho.');
 assert.deepEqual(run.of('approval').map(e=>[e.title,e.details.tool,e.details.operation,e.details.input.CommandLine]),[['Gemini · ejecutar comando','run_command','rm nota.txt','rm nota.txt']]);
 assert.deepEqual(run.of('approvalResolved').map(e=>e.status),['approved']);
 assert.deepEqual(entries().find(e=>e.kind==='in'&&e.data.id==='perm-1').data.result,{outcome:{outcome:'selected',optionId:'allow'}});
 assert.deepEqual(run.of('activity').map(e=>e.status),['started','completed']);
 // Un comando reversible en accept-edits tampoco interrumpe: el puente lo concede una sola vez.
 run=await turn('permission-safe',{mode:'accept-edits'});
 assert.equal(run.of('approval').length,0);
 assert.deepEqual(entries().find(e=>e.kind==='in'&&e.data.id==='perm-1').data.result,{outcome:{outcome:'selected',optionId:'allow'}});
 run=await turn('permission',{mode:'accept-edits'},{decision:'deny'});
 assert.equal(run.error,'antigravity_denied');assert.deepEqual(run.of('approvalResolved').map(e=>e.status),['denied']);
 assert.deepEqual(entries().find(e=>e.kind==='in'&&e.data.id==='perm-1').data.result,{outcome:{outcome:'selected',optionId:'deny'}});
 assert.deepEqual(run.of('activity').map(e=>e.status),['started','failed']);

 // 5) «Detener» a mitad: se pide session/cancel a agy, el turno acaba como detenido y no queda ningún proceso.
 const before=Date.now();run=await turn('cancel',{sessionId:'fake-conversation-1',resume:true},{cancelOnText:true});
 assert.equal(run.error,'stopped');assert.deepEqual(run.of('text').map(e=>e.text),['Parcial']);
 assert.deepEqual(received('session/cancel').map(m=>m.params),[{sessionId:'fake-conversation-1'}]);
 assert(Date.now()-before<2500,'la cancelación limpia no debe esperar al cierre forzado');
 assert(!alive(entries().find(e=>e.kind==='start').data.pid),'agy sigue vivo tras detener');
 // Detener con una aprobación pendiente: no se concede nada (agy recibe «cancelada» o «denegada», según qué llegue antes).
 rmSync(log,{force:true});process.env.FAKE_AGY_SCENARIO='permission';const stopped=[];
 const waiting=launchNative({root,agent:'gemini',platform:'antigravity',request:{prompt:'Fixture',sessionId:'x',resume:false,mode:'accept-edits'},timeoutMs:20000,onEvent:event=>{stopped.push(event);if(event.type==='approval')waiting.cancel();}});
 assert.equal(await waiting.promise.then(()=>'answered',error=>error.message),'stopped');await waiting.finished;
 assert.deepEqual(stopped.filter(e=>e.type==='approvalResolved').map(e=>e.status),['cancelled']);
 const reply=entries().find(e=>e.kind==='in'&&e.data.id==='perm-1');
 assert(!reply||reply.data.result.outcome.outcome==='cancelled'||reply.data.result.outcome.optionId==='deny','una aprobación pendiente no puede concederse al detener');
 assert(!alive(entries().find(e=>e.kind==='start').data.pid));

 // 6) Camino completo del panel: server.mjs → launchNative → puente → agy falso, en una sesión privada de Gemini.
 mkdirSync(join(root,'adapters'),{recursive:true});for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','model-options.json'])copyFileSync(join(source,file),join(root,file));
 mkdirSync(join(root,'runtime'));rmSync(join(root,'data'),{recursive:true,force:true});rmSync(log,{force:true});
 const base='http://127.0.0.1:4296';let csrf;
 const server=spawn(process.execPath,[join(root,'server.mjs')],{env:{...process.env,HOME:home,PATH:originalPath||'',RONDADESK_AGY_BIN:'',PORT:'4296',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',LAB_OWNER:'fixture-owner',FAKE_AGY_LOG:log,FAKE_AGY_SCENARIO:'permission'},stdio:'ignore'});
 const request=async(path,data)=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':'fixture-owner',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};};
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 async function waitFor(predicate){for(let i=0;i<200;i++){const s=(await request('/api/state')).data;if(predicate(s))return s;await pause(50);}throw Error('timed out');}
 try{
  for(let i=0;i<80;i++){try{csrf=(await request('/api/state')).data.csrf;if(csrf)break;}catch{await pause(100);}}
  assert(csrf);let s=(await request('/api/state')).data;
  assert.equal(s.agents.gemini.platform,'antigravity');assert(s.modelOptions.gemini.some(m=>m.value==='gemini-4-carbon-low'));
  const created=await request('/api/rooms',{title:'Conversación con Gemini',agentId:'gemini'});assert.equal(created.status,201);const id=created.data.id;
  const mine=state=>state.rooms.find(r=>r.id===id);
  assert.equal((await request('/api/rooms/model',{roomId:id,agent:'gemini',model:'claude-opus-5-5-high'})).status,400);
  assert.equal((await request('/api/rooms/model',{roomId:id,agent:'gemini',model:'gemini-4-carbon-low'})).status,200);
  assert.equal((await request('/api/rooms/mode',{roomId:id,agent:'gemini',mode:'accept-edits'})).status,200);
  assert.equal((await request('/api/messages',{roomId:id,requestId:crypto.randomUUID(),text:'Lee la nota',agents:['claude']})).status,400);
  assert.equal((await request('/api/messages',{roomId:id,requestId:crypto.randomUUID(),text:'Lee la nota',agents:['gemini']})).status,202);
  s=await waitFor(s=>s.pending?.some(item=>item.roomId===id)||s.active?.approvals?.length);
  const approval=(s.active?.approvals||[])[0]||s.pending.find(item=>item.roomId===id);
  assert.equal(approval.title,'Gemini · ejecutar comando');
  assert.equal((await request('/api/approvals',{roomId:id,id:approval.id,decision:'allow'})).status,200);
  s=await waitFor(s=>!s.active&&mine(s).messages.some(m=>m.role==='assistant'));
  let reply=mine(s).messages.at(-1);
  assert.equal(reply.text,'Hecho.');assert.equal(reply.agent,'gemini');assert(!reply.error);
  assert.equal(reply.run.model.effective,'gemini-4-carbon-low');assert.equal(reply.run.model.requested,'gemini-4-carbon-low');
  assert.equal(reply.run.management.permissionMode,'accept-edits');assert.equal(reply.run.management.contextTokens,8769);
  assert.deepEqual(reply.run.tools.map(tool=>[tool.name,tool.status]),[['run_command','completed']]);
  assert.deepEqual({sessionId:mine(s).native.gemini.sessionId,resume:mine(s).native.gemini.resume},{sessionId:'fake-conversation-1',resume:true});
  // La carpeta de entrega del turno es el único directorio añadido al workspace.
  const extra=received('session/new')[0].params.additionalDirectories;
  assert.equal(extra.length,1);assert(extra[0].startsWith(join(root,'data','attachments',id,'outbox')+'/'));
  assert.match(received('session/prompt')[0].params.prompt[0].text,/\nTu turno como Gemini:\n/);
  // Segundo turno: retoma la conversación nativa guardada; denegar deja un error claro y el historial intacto.
  await pause(3100);rmSync(log,{force:true});
  assert.equal((await request('/api/messages',{roomId:id,requestId:crypto.randomUUID(),text:'Otra vez',agents:['gemini']})).status,202);
  s=await waitFor(s=>s.active?.approvals?.length);
  assert.equal((await request('/api/approvals',{roomId:id,id:s.active.approvals[0].id,decision:'deny'})).status,200);
  s=await waitFor(s=>!s.active&&mine(s).messages.at(-1).role==='assistant'&&mine(s).messages.at(-1)!==reply&&mine(s).messages.length>=4);
  reply=mine(s).messages.at(-1);assert(reply.error);assert(reply.text.includes(runtimeError('antigravity_denied')));
  assert.equal(received('session/new').length,0);assert.equal(received('session/resume')[0].params.sessionId,'fake-conversation-1');
  assert.equal(mine(s).native.gemini.sessionId,'fake-conversation-1');
  // Proyecto: Gemini lo admite como Claude y Codex, pero solo antes de su primer turno nativo.
  assert.equal((await request('/api/rooms/project',{roomId:id,agent:'gemini',project:'no-existe'})).status,409);
  const fresh=(await request('/api/rooms',{title:'Otra',agentId:'gemini'})).data.id;
  assert.equal((await request('/api/rooms/project',{roomId:fresh,agent:'gemini',project:'proyecto-inexistente-de-prueba'})).status,400);
 }finally{server.kill('SIGTERM');await new Promise(r=>server.on('exit',r));}
 console.log('PASS: antigravity bridge over ACP — new/resumed native conversation, requested vs runtime model, accept-edits every turn, streamed parts, tools, image+text attachments, outbox scope, one-use approvals (allow/deny), clean cancel, Spanish errors for missing CLI, auth, quota, lost session, unknown model; full server path with model, approval, resume and project rules. No real agy.');
}finally{process.env.HOME=originalHome;process.env.PATH=originalPath;if(originalAgyBin===undefined)delete process.env.RONDADESK_AGY_BIN;else process.env.RONDADESK_AGY_BIN=originalAgyBin;delete process.env.FAKE_AGY_LOG;delete process.env.FAKE_AGY_SCENARIO;rmSync(root,{recursive:true,force:true});}
