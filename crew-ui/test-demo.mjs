// RondaDesk Demo Replay E2E + Guard isolation test.
// 1) Guard blocks external process spawning, outside fs read/write, outbound fetch & TCP.
// 2) Public demo proxy serves fictional identity, blocks admin/host APIs (403).
// 3) Full scenario: parallel round (claude+codex) -> automatic relay (hermes) -> human decision -> background job -> downloadable PDF.
// 4) Zero serious guard violations during the full run and clean temporary workspace removal on exit.
import {fork,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,existsSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const here=dirname(fileURLToPath(import.meta.url)),pause=ms=>new Promise(r=>setTimeout(r,ms));

// 1. Standalone guard probe
{
 const box=mkdtempSync(join(tmpdir(),'demo-guard-')),probe=join(box,'probe.mjs');
 writeFileSync(probe,`import {spawn,execFileSync} from 'node:child_process';import {readFileSync,writeFileSync} from 'node:fs';import net from 'node:net';
const out={};const tryIt=(k,f)=>{try{f();out[k]='allowed';}catch(e){out[k]=e.code||e.message;}};
tryIt('spawn',()=>spawn('/bin/ls',['/']));tryIt('execFile',()=>execFileSync('/bin/true'));
tryIt('readOutside',()=>readFileSync('/etc/hostname'));tryIt('readInside',()=>readFileSync(${JSON.stringify(probe)}));
tryIt('writeOutside',()=>writeFileSync(${JSON.stringify(join(tmpdir(),'demo-guard-escape-'+process.pid))},'x'));
try{await fetch('http://127.0.0.1:9/');out.fetch='allowed';}catch(e){out.fetch=e.code;}
out.tcp=await new Promise(r=>{const s=net.connect({host:'127.0.0.1',port:9});s.on('error',e=>r(e.code));s.on('connect',()=>r('allowed'));});
console.log(JSON.stringify(out));`);
 const run=spawnSync(process.execPath,['--import',join(here,'demo','guard.mjs'),probe],{env:{PATH:'/usr/bin:/bin',MYCREWAI_DEMO:'1',MYCREWAI_DEMO_ROOT:box},encoding:'utf8'});
 const out=JSON.parse(run.stdout.trim());
 assert.deepEqual(out,{spawn:'EACCES',execFile:'EACCES',readOutside:'EACCES',readInside:'allowed',writeOutside:'EACCES',fetch:'EACCES',tcp:'EACCES'},'guard must block everything except inside reads');
 const kinds=readFileSync(join(box,'guard-violations.jsonl'),'utf8').trim().split('\n').map(l=>JSON.parse(l).kind);
 for(const kind of ['proceso','lectura','escritura','red'])assert.ok(kinds.includes(kind),'violation logged: '+kind);
 const refused=spawnSync(process.execPath,['--import',join(here,'demo','guard.mjs'),'-e','1'],{env:{PATH:'/usr/bin:/bin'},encoding:'utf8'});
 assert.notEqual(refused.status,0,'guard refuses to load outside MYCREWAI_DEMO=1');
 rmSync(box,{recursive:true,force:true});
}

// 2. Full demo run through public proxy
const port=4391,base='http://127.0.0.1:'+port;
const demo=fork(join(here,'demo','start-demo.mjs'),['--port',String(port)],{stdio:['ignore','ignore','inherit','ipc']});
let root;
try{
 root=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('demo startup timeout')),15000);demo.on('message',m=>{if(m.ready){clearTimeout(t);resolve(m.root);}});demo.on('exit',code=>reject(Error('demo exited: '+code)));});
 let csrf='';
 const req=async(path,data)=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Origin:base,'X-Crew-CSRF':csrf,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const text=await r.text();let json;try{json=JSON.parse(text);}catch{json=text;}return {status:r.status,data:json};};
 const state=async()=>(await req('/api/state')).data;
 async function wait(fn,label,tries=400){for(let i=0;i<tries;i++){const s=await state();const v=fn(s);if(v)return {s,v};await pause(50);}throw Error('timeout: '+label);}
 const first=await state();csrf=first.csrf;
 const html=(await req('/')).data;
 assert.match(html,/RondaDesk/i);assert.match(html,/demo-banner/);
 assert.doesNotMatch(JSON.stringify(first),/@gmail\.com|\.ts\.net|\/home\/[^/]+\/\.(ssh|env)/i,'no private endpoints or emails in demo state');
 assert.deepEqual(Object.keys(first.agents||{}).sort(),['claude','codex','gemini','hermes','openclaw']);
 for(const path of ['/api/claude/panel','/api/settings/claude','/api/pcfiles/roots','/api/openclaw/console','/api/v1/terminal/attach'])assert.equal((await req(path)).status,403,'blocked: '+path);
 assert.equal((await req('/api/system/restart',{})).status,403);
 assert.equal((await req('/api/attachments/upload',{})).status,403);
 const board=(await req('/api/boards')).data.boards[0];assert.equal((await req('/api/boards/detail?boardId='+board.id)).data.board.tasks.length,3,'seeded Kanvas board');
 assert.equal((await req('/api/workflows/start',{})).status,403);
 const room=first.rooms.find(r=>/SolNaciente/.test(r.title));assert.ok(room,'seeded demo room exists');

 // Step 1: Parallel round ("A la vez")
 const sent=await req('/api/messages',{roomId:room.id,agents:['claude','codex'],parallel:true,text:'Estudio de viabilidad SolNaciente: Claude presupuesto, Codex horarios, a la vez.',requestId:randomUUID()});
 assert.ok([200,202].includes(sent.status),JSON.stringify(sent.data));
 await wait(s=>s.rounds?.some(r=>r.roomId===room.id&&r.live&&r.parallel?.length===1&&r.parallel[0].live),'two agents running in parallel');

 // Step 2: Automatic relay to Vega (Hermes)
 const {s:afterRelay}=await wait(s=>{const msgs=s.rooms.find(r=>r.id===room.id).messages;return msgs.some(m=>m.agent==='hermes'&&/Opción B/.test(m.text))&&!s.rounds?.some(r=>r.roomId===room.id);},'automatic relay to hermes',600);
 const msgs=afterRelay.rooms.find(r=>r.id===room.id).messages;
 const order=msgs.filter(m=>m.role==='assistant').slice(-3).map(m=>m.agent);
 assert.deepEqual(order.slice(-1),['hermes']);assert.ok(order.includes('claude')&&order.includes('codex'));
 assert.ok(!msgs.some(m=>/\[\[llamar:/.test(m.text||'')),'relay marker stripped from visible messages');
 assert.equal(msgs.filter(m=>m.role==='user').length,1,'relay required no second user message');

 // Step 3: Human approval -> Gemini background job -> PDF delivered
 assert.equal((await req('/api/messages',{roomId:room.id,agents:['gemini'],text:'Aprobado: Opción B y 12% de contingencia. Gemini, genera el PDF.',requestId:randomUUID()})).status,202);
 const {v:delivered}=await wait(s=>s.rooms.find(r=>r.id===room.id).messages.find(m=>m.jobId&&(m.attachments||m.results||[]).length),'PDF delivered by background job',600);
 assert.equal(delivered.jobStatus,'completed');assert.match(delivered.text,/Archivo disponible: informe-solnaciente-2026\.pdf/);
 const pdf=await fetch(base+'/api/attachments/file?roomId='+room.id+'&id='+delivered.attachments[0]);
 assert.equal(pdf.status,200);assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-','fictional PDF downloads from room');

 // 4. Zero serious guard violations
 const log=join(root,'guard-violations.jsonl');
 const violations=existsSync(log)?readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l)):[];
 const serious=violations.filter(v=>v.kind!=='ruta');
 assert.deepEqual(serious,[],'no blocked processes/reads/writes/network during demo');
 console.log('PASS: RondaDesk isolated demo replay ('+violations.length+' path probes blocked, 0 processes/reads/network).');
}finally{
 demo.kill('SIGTERM');await new Promise(r=>demo.exitCode!==null||demo.signalCode!==null?r():demo.once('exit',r));
 if(root)assert.ok(!existsSync(root),'demo temp folder removed on exit');
}
