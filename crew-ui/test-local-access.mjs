// Instalación local sin Tailscale: acceso directo por loopback, reportes, terminal real y memoria del adaptador HTTP.
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-local-')),pause=ms=>new Promise(r=>setTimeout(r,ms));
const free=async()=>{const s=http.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const {port}=s.address();await new Promise(r=>s.close(r));return port;};
const port=await free(),base='http://127.0.0.1:'+port,prompts=[];
const api=http.createServer((req,res)=>{let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{const data=JSON.parse(raw);prompts.push(data);res.writeHead(200,{'Content-Type':'text/event-stream'});for(const word of ['respuesta ','por ','trozos'])res.write('data: '+JSON.stringify({choices:[{delta:{content:word}}]})+'\n\n');res.end('data: [DONE]\n\n');});});
await new Promise(r=>api.listen(0,'127.0.0.1',r));
const notes=join(dir,'notas');mkdirSync(join(notes,'sub'),{recursive:true});
writeFileSync(join(notes,'sub','Informe semanal.md'),'---\nreport_kind: scout\nseries: Semanal\ndate: 2026-01-02\n---\n# Informe semanal\ntoken: secreto-123\nTexto visible.');
writeFileSync(join(notes,'Lista de la compra.md'),'# Lista\npan');
const start=async(extra={})=>{
 const child=spawn(process.execPath,[join(here,'server.mjs')],{cwd:dir,stdio:'ignore',env:{PATH:process.env.PATH,HOME:dir,SHELL:'/bin/sh',PORT:String(port),LAB_ORIGIN:base,RONDADESK_ENV_FILE:join(dir,'no.env'),RONDADESK_DATA_DIR:join(dir,'data'),RONDADESK_RUNTIME:'http',EXAMPLE_AGENT_API_URL:'http://127.0.0.1:'+api.address().port,EXAMPLE_AGENT_MODEL:'modelo-prueba',...extra}});
 for(let i=0;i<80;i++){try{if((await fetch(base+'/health')).ok)return child;}catch{}await pause(50);}throw Error('El servidor no arrancó');
};
const stop=child=>new Promise(r=>{child.once('exit',r);child.kill('SIGTERM');});
// fetch no deja fijar Host: se usa http para simular DNS rebinding y proxies.
const raw=headers=>new Promise((resolve,reject)=>http.get({host:'127.0.0.1',port,path:'/api/state',headers},r=>{r.resume();resolve(r.statusCode);}).on('error',reject));
let csrf,child;
const req=async(path,data)=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};};
try{
 child=await start({RONDADESK_REPORTS_DIR:notes,RONDADESK_TERMINAL:'1'});
 // 1. Un navegador normal entra; otro Host, un proxy o una identidad distinta, no.
 assert.equal((await fetch(base+'/')).status,200);
 assert.equal(await raw({Host:'127.0.0.1:'+port}),200);assert.equal(await raw({Host:'evil.example:'+port}),401);
 for(const header of ['X-Forwarded-For','Forwarded','Tailscale-Funnel-Request'])assert.equal(await raw({Host:'127.0.0.1:'+port,[header]:'1'}),401,header);
 assert.equal(await raw({Host:'127.0.0.1:'+port,'Tailscale-User-Login':'otra@example.com'}),401);
 const state=(await req('/api/state')).data;csrf=state.csrf;assert.match(state.agents.claude.detail,/API compatible.*modelo-prueba/);
 assert.deepEqual(state.modelOptions.claude.map(m=>m.value),['modelo-prueba']);

 // 2. El agente recuerda el turno anterior aunque la sala solo envíe lo nuevo, también tras reiniciar.
 const id=(await req('/api/rooms',{title:'Memoria'})).data.id;
 const say=async text=>{const before=prompts.length;assert.equal((await req('/api/messages',{roomId:id,agents:['claude'],text,requestId:crypto.randomUUID()})).status,202);for(let i=0;i<100;i++){const s=(await req('/api/state')).data;if(prompts.length>before&&!s.rounds.length)return s.rooms.find(r=>r.id===id).messages.at(-1);await pause(50);}throw Error('sin respuesta');};
 assert.equal((await say('Mi clave es PLATANO77')).text,'respuesta por trozos');
 await stop(child);child=await start({RONDADESK_REPORTS_DIR:notes,RONDADESK_TERMINAL:'1'});csrf=(await req('/api/state')).data.csrf;
 await say('¿Cuál era mi clave?');
 assert.deepEqual(prompts.at(-1).messages.map(m=>m.role),['system','user','assistant','user']);assert.match(prompts.at(-1).messages[1].content,/PLATANO77/);

 // 3. Reportes: solo informes, con credenciales ocultas.
 const reports=(await req('/api/v1/reports')).data.items;assert.equal(reports.length,1);assert.equal(reports[0].reportKind,'scout');assert.match(reports[0].content,/Texto visible/);assert.doesNotMatch(JSON.stringify(reports),/secreto-123/);

 // 4. Terminal: exige confirmación, ticket de un solo uso y sobrevive a la desconexión.
 assert.equal((await req('/api/v1/terminal/ticket',{profile:'shell'})).status,403);
 const ticket=async sessionId=>{assert.equal((await req('/api/v1/session/step-up',{})).status,200);return (await req('/api/v1/terminal/ticket',{profile:'shell',...(sessionId?{sessionId}:{})})).data.ticket;};
 const connect=t=>new Promise((resolve,reject)=>{
  const key=Buffer.from('0123456789abcdef').toString('base64'),up=http.request({host:'127.0.0.1',port,path:'/api/v1/terminal/attach?ticket='+t,headers:{Origin:base,Upgrade:'websocket',Connection:'Upgrade','Sec-WebSocket-Key':key,'Sec-WebSocket-Version':'13'}});
  up.on('response',r=>reject(Error('HTTP '+r.statusCode)));up.on('error',reject);
  up.on('upgrade',(r,socket,head)=>{let bytes=head;const messages=[];const read=()=>{while(bytes.length>=2){let n=bytes[1]&127,o=2;if(n===126){if(bytes.length<4)return;n=bytes.readUInt16BE(2);o=4;}else if(n===127){if(bytes.length<10)return;n=Number(bytes.readBigUInt64BE(2));o=10;}if(bytes.length<o+n)return;if((bytes[0]&15)===1)messages.push(JSON.parse(bytes.subarray(o,o+n)));bytes=bytes.subarray(o+n);}};read();socket.on('data',d=>{bytes=Buffer.concat([bytes,d]);read();});socket.on('error',()=>{});
   resolve({messages,close:()=>socket.destroy(),send:value=>{const p=Buffer.from(JSON.stringify(value)),m=Buffer.from([1,2,3,4]);socket.write(Buffer.concat([Buffer.from([0x81,0x80|p.length]),m,p.map((b,i)=>b^m[i&3])]));}});});up.end();});
 const output=async(ws,pattern)=>{for(let i=0;i<100;i++){if(pattern.test(ws.messages.filter(m=>m.type==='output').map(m=>m.data).join('')))return;await pause(50);}throw Error('terminal sin salida esperada');};
 const used=await ticket(),ws=await connect(used);ws.send({type:'resize',cols:90,rows:30});ws.send({type:'input',data:'echo ñ$((40+2)); stty size\n'});await output(ws,/ñ42[\s\S]*30 90/);
 await assert.rejects(connect(used),/403/);
 const sessionId=ws.messages.find(m=>m.type==='ready').sessionId;ws.close();await pause(200);
 const again=await connect(await ticket(sessionId));await output(again,/ñ42/);assert.equal(again.messages[0].resumed,true);
 assert.equal((await req('/api/v1/terminal/sessions/'+sessionId,{})).status,200);assert.equal((await req('/api/v1/terminal/sessions')).data.items.length,0);
 await stop(child);

 // 5. Por defecto la terminal está apagada; sin carpeta de reportes se explica cómo configurarla.
 child=await start();csrf=(await req('/api/state')).data.csrf;
 assert.equal((await req('/api/v1/session/step-up',{})).status,503);assert.match((await req('/api/v1/reports')).data.error,/RONDADESK_REPORTS_DIR/);
 await stop(child);
 // 6. Con origen de Tailscale no hay acceso local.
 child=await start({LAB_ORIGIN:'https://rondadesk.example.ts.net'});assert.equal((await fetch(base+'/')).status,401);
 console.log('PASS: local loopback access, anti-rebinding/proxy checks, HTTP agent memory + streaming, reports redaction, PTY terminal.');
}finally{if(child&&child.exitCode===null&&child.signalCode===null)await stop(child);api.close();rmSync(dir,{recursive:true,force:true});}
