// Tamaño de contexto por agente y «Empezar de cero»: el puente lo informa, el servidor lo guarda y una sesión nueva recibe la sala.
import {mkdtempSync,copyFileSync,writeFileSync,readFileSync,rmSync,mkdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn,spawnSync} from 'node:child_process';import assert from 'node:assert/strict';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-context-test-'));

// --- 1. Puente real: Claude (uso de la última llamada principal y ventana del modelo), Hermes y OpenClaw ---
const home=join(dir,'home');mkdirSync(join(home,'.local','bin'),{recursive:true});mkdirSync(join(home,'workspaces','claude'),{recursive:true});
writeFileSync(join(home,'.local','bin','claude'),`#!/usr/bin/python3
import sys,json
def out(o):print(json.dumps(o),flush=True)
for line in sys.stdin:
    m=json.loads(line)
    if m.get('type')=='control_request':out({'type':'control_response','response':{'subtype':'success','request_id':'init'}})
    elif m.get('type')=='user':
        out({'type':'system','subtype':'init','model':'claude-test','tools':[]})
        out({'type':'assistant','message':{'model':'claude-test','content':[{'type':'text','text':'a'}],'usage':{'input_tokens':5,'cache_creation_input_tokens':1000,'cache_read_input_tokens':40000,'output_tokens':20}}})
        out({'type':'assistant','parent_tool_use_id':'sub','message':{'model':'claude-sub','content':[],'usage':{'input_tokens':999999}}})
        out({'type':'assistant','message':{'model':'claude-test','content':[{'type':'text','text':'b'}],'usage':{'input_tokens':3,'cache_creation_input_tokens':500,'cache_read_input_tokens':250000,'output_tokens':80}}})
        out({'type':'result','result':'hecho','is_error':False,'num_turns':2,'duration_ms':10,'modelUsage':{'claude-sub':{'contextWindow':200000},'claude-test':{'contextWindow':1000000}}})
        break
`,{mode:0o755});
const bridge=spawnSync('/usr/bin/python3',['-c',`import json,sys,io
sys.path.insert(0,sys.argv[1])
import native_bridge as bridge
from pathlib import Path
bridge.HOME=Path(sys.argv[2]);bridge.ROOT=Path(sys.argv[2])
out=io.StringIO();bridge.OUT=out
answer=bridge.claude({'sessionId':'s1','resume':False,'prompt':'hola'})
claude=[json.loads(l) for l in out.getvalue().splitlines()]
class Compressor:last_prompt_tokens=123456;context_length=200000
class Agent:context_compressor=Compressor()
out=io.StringIO();bridge.OUT=out
bridge.emit_context(*bridge.hermes_context(Agent()));bridge.emit_context(*bridge.hermes_context(object()))
bridge.emit_context(bridge.openclaw_context({'promptTokens':5000}));bridge.emit_context(bridge.openclaw_context({'lastCallUsage':{'input':10,'cacheRead':300000,'cacheWrite':20,'output':5}}));bridge.emit_context(bridge.openclaw_context({}))
others=[json.loads(l) for l in out.getvalue().splitlines()]
print(json.dumps({'answer':answer,'claude':claude,'others':others}))
`,root,home],{encoding:'utf8',timeout:30000});
assert.equal(bridge.status,0,bridge.stderr);
const bridged=JSON.parse(bridge.stdout.trim().split('\n').at(-1));
assert.equal(bridged.answer,'hecho');
const claudeContext=bridged.claude.filter(e=>e.type==='management'&&e.contextTokens);
assert.equal(claudeContext.length,1);
assert.equal(claudeContext[0].contextTokens,3+500+250000+80,'la última llamada principal, sin la del subagente');
assert.equal(claudeContext[0].contextWindow,1000000,'la ventana del modelo principal, no la del subagente');
assert.deepEqual(bridged.others.map(e=>[e.contextTokens,e.contextWindow??null]),[[123456,200000],[5000,null],[300030,null]]);

// --- 2. Servidor: guarda el tamaño por agente y sala; «Empezar de cero» crea sesión nueva con la conversación de la sala ---
mkdirSync(join(dir,'adapters'),{recursive:true});for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,file),join(dir,file));
mkdirSync(join(dir,'runtime'));
writeFileSync(join(dir,'native_bridge.py'),`import sys,json,os,time
r=json.loads(sys.stdin.readline())
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'prompts.jsonl'),'a') as f:f.write(json.dumps({'sessionId':r['sessionId'],'resume':bool(r.get('resume')),'prompt':r['prompt']})+'\\n')
print(json.dumps({'type':'session','sessionId':r['sessionId']}),flush=True)
print(json.dumps({'type':'accepted'}),flush=True)
if 'Slow fixture' in r['prompt']:time.sleep(2)
print(json.dumps({'type':'management','contextTokens':250000,'contextWindow':1000000}),flush=True)
print(json.dumps({'type':'result','text':('x'*90000) if 'Big fixture' in r['prompt'] else 'respuesta-'+r['sessionId'][:8]}),flush=True)
`);
const base='http://127.0.0.1:4374';const child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4374',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:'ignore'});let csrf;
const request=async(path,data,headers={})=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json',...headers},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(predicate){for(let i=0;i<200;i++){const s=(await request('/api/state')).data;if(predicate(s))return s;await pause(50);}throw Error('timed out');}
const prompts=()=>existsSync(join(dir,'prompts.jsonl'))?readFileSync(join(dir,'prompts.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line)):[];
async function say(roomId,text){const before=(await request("/api/state")).data.rooms[0].messages.length;assert.equal((await request("/api/messages",{roomId,requestId:crypto.randomUUID(),text,agents:["claude"]})).status,202);const s=await waitFor(s=>!s.active&&!s.rounds?.length&&s.rooms[0].messages.length>=before+2);await pause(3100);return s;}
try{
 for(let i=0;i<60;i++){try{csrf=(await request('/api/state')).data.csrf;break;}catch{await pause(100);}}
 assert(csrf);let s=(await request('/api/state')).data;const roomId=s.rooms[0].id;
 assert.equal((await request('/api/native/fresh',{roomId,agent:'claude'})).status,400,'sin turno previo no hay sesión que reiniciar');
 s=await say(roomId,'Primer mensaje');
 let native=s.rooms[0].native.claude;const first=native.sessionId;
 assert.deepEqual([native.context.tokens,native.context.window],[250000,1000000]);
 const compact=(await request('/api/state?view=compact')).data.rooms[0];
 assert.equal(compact.native.claude.context.tokens,250000,'la vista compacta del móvil también lo lleva');
 assert.equal((await request('/api/native/fresh',{roomId,agent:'invented'})).status,400);
 assert.equal((await request('/api/native/fresh',{roomId,agent:'codex'})).status,400);
 assert.equal((await request('/api/native/fresh',{roomId:'wrong',agent:'claude'})).status,404);
 assert.equal((await request('/api/native/fresh',{roomId,agent:'claude'},{'X-Crew-CSRF':'wrong'})).status,403);
 assert.equal((await request('/api/native/fresh',{roomId,agent:'claude'},{'Tailscale-User-Login':'other'})).status,401);
 // Con el agente trabajando no se puede.
 assert.equal((await request('/api/messages',{roomId,requestId:crypto.randomUUID(),text:'Slow fixture',agents:['claude']})).status,202);
 await waitFor(s=>s.active);
 assert.equal((await request('/api/native/fresh',{roomId,agent:'claude'})).status,409);
 s=await waitFor(s=>!s.active&&!s.rounds?.length);await pause(3100);
 // Empezar de cero.
 const fresh=await request('/api/native/fresh',{roomId,agent:'claude'});
 assert.equal(fresh.status,200);assert.equal(fresh.data.from,0);
 s=(await request('/api/state')).data;native=s.rooms[0].native.claude;
 assert.notEqual(native.sessionId,first);assert.equal(native.resume,false);assert.equal(native.cursor,0);
 assert.equal(native.context,undefined,'el aviso desaparece hasta que informe de nuevo');
 assert.deepEqual(native.previousSessions,[first]);
 const messagesBefore=s.rooms[0].messages.length;
 s=await say(roomId,'Tras empezar de cero');
 let last=prompts().at(-1);
 assert.equal(last.resume,false);assert.equal(last.sessionId,native.sessionId);
 assert.match(last.prompt,/Sesión nueva: el dueño ha empezado de cero/);assert.match(last.prompt,/conversación de la sala completa/);
 assert.match(last.prompt,/Primer mensaje/,'recibe los mensajes del dueño anteriores');
 assert.match(last.prompt,new RegExp('respuesta-'+first.slice(0,8)),'y sus propias respuestas anteriores');
 assert.equal(s.rooms[0].messages.length,messagesBefore+2);
 native=s.rooms[0].native.claude;assert.equal(native.resume,true);assert.equal(native.context.tokens,250000);
 s=await say(roomId,'Siguiente');
 last=prompts().at(-1);assert.equal(last.resume,true);assert.doesNotMatch(last.prompt,/Sesión nueva/);assert.doesNotMatch(last.prompt,/Primer mensaje/);
 // Sala muy larga: solo los mensajes más recientes que caben.
 await say(roomId,'Big fixture uno');await say(roomId,'Big fixture dos');
 s=(await request('/api/state')).data;assert(s.rooms[0].messages.at(-1).text.length>=90000,'respuesta grande guardada');
 const total=s.rooms[0].messages.length;
 const cut=await request('/api/native/fresh',{roomId,agent:'claude'});
 assert.equal(cut.status,200);assert(cut.data.from>0&&cut.data.from<total,'se recorta el principio');assert.equal(cut.data.total,total);
 s=await say(roomId,'Después del recorte');
 last=prompts().at(-1);
 assert.match(last.prompt,new RegExp('a partir del mensaje '+(cut.data.from+1)+' de '+total));
 assert.doesNotMatch(last.prompt,/Primer mensaje/,'lo que no cabe no se manda');
 assert.equal(s.rooms[0].native.claude.previousSessions.length,2);
 console.log('PASS: context size from Claude/Hermes/OpenClaw bridge, stored per agent and room, fresh start validation, busy guard, room history handed to the new session, trimming of long rooms.');
}finally{child.kill('SIGTERM');await new Promise(r=>child.on('exit',r));rmSync(dir,{recursive:true,force:true});}
