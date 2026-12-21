// Isolated end-to-end fixture: no real agents, accounts, projects, or messages.
// node test-enhancements-browser.mjs [--check] — browser at http://127.0.0.1:4394
import {mkdtempSync,readdirSync,copyFileSync,cpSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import assert from 'node:assert/strict';
const source=dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(join(tmpdir(),'crew-enhancements-'));
const base='http://127.0.0.1:4394',initialRoom=randomUUID(),notices=[];
for(const name of readdirSync(source))if(!name.startsWith('test-')&&/\.(mjs|py|json)$/.test(name))copyFileSync(join(source,name),join(root,name));
for(const folder of ['public','vendor'])cpSync(join(source,folder),join(root,folder),{recursive:true});
mkdirSync(join(root,'data'));mkdirSync(join(root,'runtime'));
writeFileSync(join(root,'projects.mjs'),'export const projectCatalog=()=>[];export const resolveProject=()=>null;');
writeFileSync(join(root,'data','rooms.json'),JSON.stringify({requests:[],rooms:[{id:initialRoom,title:'Prueba de archivos y avisos',messages:[]}]}));
writeFileSync(join(root,'data','notifications.json'),JSON.stringify({version:1,enabled:true,muted:false,events:[]}));
writeFileSync(join(root,'native-runtime.mjs'),`
import {readFileSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import {spawnSync} from 'node:child_process';
export function launchNative({root,agent,request,onEvent}){
 let ended=false,resolve,reject,done;const promise=new Promise((a,b)=>{resolve=a;reject=b;}),finished=new Promise(a=>done=a);
 onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});
 const timer=setTimeout(()=>{
  try{
   const room=JSON.parse(readFileSync(join(root,'data','rooms.json'))).rooms.find(r=>r.native?.[agent]?.sessionId===request.sessionId);
   let text='He leído '+(request.attachments?.length||0)+' archivos de esta prueba aislada.';
   if(room.workflowStage==='author'){
    if(!(request.attachments||[]).some(file=>readFileSync(file.path,'utf8').includes('Referencia ficticia')))throw Error('Author did not receive task attachment');
    const flow=JSON.parse(readFileSync(join(root,'data','workflows.json'))).workflows.find(w=>w.id===room.workflowId);
    const outbox=request.prompt.match(/este directorio exacto: (.+?)\\. Formatos/)[1];
    writeFileSync(join(outbox,'resultado.txt'),'Informe de prueba: ALFA 42. Datos ficticios.');
    const result=spawnSync('python3',[join(root,'vendor','kanvas','kanvas.py'),'--board',join(root,'data','boards',room.boardId,'kanvas.json'),'--as',agent,'finish',flow.taskId,'-m','Archivo de prueba creado y contenido comprobado.'],{encoding:'utf8'});
    if(result.status!==0)throw Error('Fixture CLI could not submit task');
    text='Informe creado y comprobado.\\n[[archivo:resultado.txt|Informe de prueba|'+flow.taskId+']]';
   }else if(room.workflowStage==='reviewer'){
    if(!(request.attachments||[]).some(file=>readFileSync(file.path,'utf8').includes('ALFA 42')))throw Error('Reviewer did not receive author result');
    text='Revisión de prueba: el archivo contiene ALFA 42. No he modificado el resultado. Pendiente de tu aceptación.';
   }
   onEvent({type:'text',text});ended=true;resolve(text);done({ok:true});
  }catch(error){ended=true;reject(error);done({ok:false,error:error.message});}
 },800);
 return {promise,finished,pending:new Map(),get ended(){return ended;},cancel(){if(ended)return;ended=true;clearTimeout(timer);reject(Error('stopped'));done({ok:false,error:'stopped'});}};
}
`);
const ntfy=http.createServer(async(req,res)=>{let bytes='';for await(const chunk of req)bytes+=chunk;notices.push(JSON.parse(bytes));res.writeHead(200,{'Content-Type':'application/json'});res.end('{"id":"fixture"}');});
await new Promise(resolve=>ntfy.listen(4392,'127.0.0.1',resolve));
const child=spawn(process.execPath,[join(root,'server.mjs')],{env:{...process.env,PORT:'4393',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',LAB_OWNER:'fixture-owner',MYCREW_NTFY_URL:'http://127.0.0.1:4392',MYCREW_NTFY_TOPIC:'fixture',MYCREW_NTFY_TOKEN:'fixture-token',MYCREW_NTFY_PUBLIC_URL:'https://example.test',MYCREW_NTFY_PHONE_USER:'',MYCREW_NTFY_PHONE_PASSWORD:''},stdio:['ignore','inherit','inherit']});
const allowed=/^\/api\/(state|events|rooms(?:\/.*)?|messages|stop|queue\/stop|boards(?:\/.*)?|workflows(?:\/.*)?|attachments(?:\/.*)?|notifications(?:\/.*)?|projects|models\/default|claude\/panel)$/;
const proxy=http.createServer((req,res)=>{
 const path=new URL(req.url,base).pathname;if(path.startsWith('/api/')&&!allowed.test(path)){res.writeHead(503,{'Content-Type':'application/json'});res.end('{"error":"No disponible en esta prueba aislada."}');return;}
 const upstream=http.request({hostname:'127.0.0.1',port:4393,path:req.url,method:req.method,headers:{...req.headers,'tailscale-user-login':'fixture-owner'}},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res);});
 upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(upstream);res.on('close',()=>upstream.destroy());
});
let closing=false;
async function close(code=0){if(closing)return;closing=true;proxy.close();proxy.closeAllConnections();ntfy.close();ntfy.closeAllConnections();if(child.exitCode===null&&child.signalCode===null){const ended=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');await ended;}rmSync(root,{recursive:true,force:true});process.exit(code);}
process.on('SIGINT',()=>void close());process.on('SIGTERM',()=>void close());
child.on('exit',code=>{if(!closing){console.error('Fixture server exited',code);void close(1);}});
await new Promise(resolve=>proxy.listen(4394,'127.0.0.1',resolve));
let state;for(let i=0;i<100;i++){try{state=await(await fetch(base+'/api/state')).json();if(state.csrf)break;}catch{}await new Promise(r=>setTimeout(r,50));}
if(!state?.csrf){console.error('Fixture did not start');await close(1);}
async function post(path,data,raw=false){const r=await fetch(base+path,{method:'POST',headers:{Origin:base,'X-Crew-CSRF':state.csrf,...(raw?{}:{'Content-Type':'application/json'})},body:raw?data:JSON.stringify(data)});const body=await r.json();if(!r.ok)throw Error(r.status+': '+JSON.stringify(body));return body;}
let board=await post('/api/boards/create',{title:'Proyecto de prueba'});
await post('/api/boards/link',{roomId:initialRoom,boardId:board.board.id});
board=await post('/api/boards/task',{boardId:board.board.id,revision:board.revision,action:'create',title:'Crear un informe de prueba',desc:'Entrega un archivo de texto con ALFA 42 y somételo a revisión.',assignee:'codex',reviewer:'claude',roomId:initialRoom});
const uploaded=await post('/api/attachments/upload?roomId='+initialRoom+'&name=referencia.txt&taskId='+board.board.tasks[0].id,Buffer.from('Referencia ficticia para el informe.'),true);
if(process.argv.includes('--check')){
 try{
  const file=uploaded.file||uploaded;assert(file.id);
  await post('/api/messages',{roomId:initialRoom,requestId:randomUUID(),text:'Referencia para el encargo.',agents:[],attachments:[file.id]});
  const started=await post('/api/workflows/start',{boardId:board.board.id,taskId:board.board.tasks[0].id,revision:board.revision,requestId:randomUUID()});
  let workflow;for(let i=0;i<100;i++){const result=await(await fetch(base+'/api/workflows?boardId='+board.board.id)).json();workflow=result.workflows.find(w=>w.id===started.workflow.id);if(['human_review','failed','interrupted'].includes(workflow.status))break;await new Promise(r=>setTimeout(r,100));}
  assert.equal(workflow.status,'human_review',workflow.error);
  const files=await(await fetch(base+'/api/attachments?roomId='+workflow.authorRoomId)).json();assert.equal(files.files.filter(f=>f.kind==='result').length,1);assert(files.files[0].taskId);
  const latest=await(await fetch(base+'/api/boards/detail?boardId='+board.board.id)).json();assert.equal(latest.board.tasks[0].state,'review');
  await post('/api/workflows/approve',{id:workflow.id,version:workflow.version,revision:latest.revision,confirm:true});
  const accepted=await(await fetch(base+'/api/boards/detail?boardId='+board.board.id)).json();assert.equal(accepted.board.tasks[0].state,'done');
  assert(notices.some(n=>n.click.includes(workflow.reviewerRoomId)));
  const failedTask=await post('/api/boards/task',{boardId:board.board.id,revision:accepted.revision,action:'create',title:'Autor sin referencia',desc:'Fallo intencionado para comprobar el aviso.',assignee:'codex',reviewer:'claude'});
  const failedStart=await post('/api/workflows/start',{boardId:board.board.id,taskId:failedTask.board.tasks.find(t=>t.title==='Autor sin referencia').id,revision:failedTask.revision,requestId:randomUUID()});
  let failedFlow;for(let i=0;i<100;i++){const result=await(await fetch(base+'/api/workflows?boardId='+board.board.id)).json();failedFlow=result.workflows.find(w=>w.id===failedStart.workflow.id);if(failedFlow.status==='failed'&&notices.some(n=>n.click.includes(failedFlow.authorRoomId)))break;await new Promise(r=>setTimeout(r,100));}
  assert.equal(failedFlow.status,'failed');assert(notices.some(n=>n.click.includes(failedFlow.authorRoomId)));assert(!notices.some(n=>n.click.includes(failedFlow.reviewerRoomId)));
  console.log('PASS: integrated upload→native author→published result→independent reviewer receives file→human approval→private notification. No real agents.');
  await close();
 }catch(error){console.error(error);await close(1);}
}
console.log('Prueba aislada de avisos, archivos y encargos: '+base+' · root='+root+' · Ctrl+C limpia los datos.');
