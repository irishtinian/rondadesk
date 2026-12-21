// Manual browser fixture, deliberately outside run-tests.mjs.
// Start: node test-chat-browser.mjs
// Open: http://127.0.0.1:4316 — Ctrl+C removes all temporary fixture data.
// All messages and agents are fake; settings, terminal, reports and admin APIs are blocked.
import {mkdtempSync,copyFileSync,cpSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import http from 'node:http';

const source=dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(join(tmpdir(),'crew-chat-browser-'));
const serverPort=4315,browserPort=4316,base='http://127.0.0.1:'+browserPort;
for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(source,file),join(root,file));
cpSync(join(source,'public'),join(root,'public'),{recursive:true});mkdirSync(join(root,'data'));
const start=Date.now()-260*60000;
// Markdown ficticio para revisar el render de respuestas: encabezados, listas, tabla y código anchos, y una valla sin cerrar.
const markdownSample=['# Informe ficticio de prueba','','Párrafo con **negrita**, *cursiva*, ~~tachado~~, `código en línea` y un [enlace con texto](https://example.com/docs).','Segunda línea del mismo párrafo con URL suelta: https://example.com/suelta.','',
 '## Lista con viñetas','','- Primer punto con **énfasis**','- Segundo punto','  - Anidado uno con `codigo_anidado`','  - Anidado dos','- [x] Tarea hecha','- [ ] Tarea pendiente','',
 '### Lista numerada','','1. Instalar dependencias','   ```sh','   bun install --frozen-lockfile','   ```','2. Ejecutar las pruebas','3. Revisar el resultado','',
 '#### Cita y regla','','> Esto es una cita ficticia.','> Segunda línea de la cita.','','---','',
 '| Agente | Estado | Latencia media (ms) | Observaciones largas para forzar el ancho de la tabla |','|:--|:-:|--:|:--|','| Vega | Activo | 1234 | Ninguna incidencia registrada durante la prueba aislada |','| Otro agente | En pausa | 87 | `sin_datos` |','',
 '```javascript','// Línea muy larga para comprobar el scroll horizontal propio del bloque de código sin desbordar la página','const resultado = participantes.filter(agente => agente.disponible && !agente.ocupado).map(agente => ({ id: agente.id, nombre: agente.nombre }));','<b>esto no es HTML</b> **ni negrita**','```','',
 'HTML literal: <b>no negrita</b> <img src=x onerror=alert(1)> <script>alert(1)</script>','','Archivo disponible: informe_final_v2.pdf'].join('\n');
const unclosedSample='Respuesta cortada a medias con una tabla incompleta y una valla sin cerrar:\n\n| Columna A | Columna B |\n|---\n\n~~~python\ndef pendiente():\n    return "sin cerrar"';
const streamSample='## Respuesta ficticia en directo\n\nLa conversación **conserva** todos sus mensajes y *no se ha llamado* a ningún agente real.\n\n- Punto uno\n- Punto dos con `código`\n\n| Clave | Valor |\n|---|---|\n| modo | prueba |\n\n```js\nconst directo = true; // bloque que crece mientras llega el texto\nconsole.log(directo);\n```\n\nFin de la respuesta ficticia.';
const messages=Array.from({length:260},(_,index)=>{
 const assistant=index%2===1,huge=index>0&&index%23===0;
 return {id:'long-message-'+index,role:assistant?'assistant':'user',...(assistant?{agent:'hermes',agentName:'Vega'}:{}),time:start+index*60000,
  text:index===259?markdownSample:index===257?unclosedSample:index===258?'Nota del usuario con **asteriscos** y # almohadilla que NO se interpreta: https://example.com/usuario':index===0?'Decisión antigua: proyecto Nébula https://example.com/nebula':huge?('Mensaje extenso '+index+' · contenido ficticio para comprobar desplazamiento.\n\n'+Array.from({length:80},(_,paragraph)=>'Párrafo '+(paragraph+1)+': Este texto de prueba permite revisar conversaciones largas, fijar decisiones y volver a los mensajes antiguos sin modificar ninguna conversación real.').join('\n\n')):'Mensaje de prueba '+index+' de 259. '+(assistant?'Respuesta ficticia de un agente.':'Nota ficticia del dueño.')};
});
writeFileSync(join(root,'data','rooms.json'),JSON.stringify({requests:[],rooms:[
 {id:'long-fixture',title:'Conversación larga de prueba',createdAt:start,closedAt:null,agentId:null,messages},
 {id:'other-fixture',title:'Otra sala para comprobar fijados',createdAt:start,closedAt:null,agentId:null,messages:[
  {id:'other-message-0',role:'user',text:'Decisión exclusiva de la segunda sala: proyecto Cometa.',time:start},
  {id:'other-message-1',role:'assistant',agent:'hermes',agentName:'Vega',text:'Este fijado pertenece únicamente a esta segunda sala.',time:start+60000},
 ]},
]}));
writeFileSync(join(root,'native-runtime.mjs'),`
export function launchNative({agent,request,onEvent}){
 let ended=false,resolveText,rejectText,resolveFinished;const timers=[];
 const promise=new Promise((resolve,reject)=>{resolveText=resolve;rejectText=reject;});
 const finished=new Promise(resolve=>resolveFinished=resolve);
 const parts=${JSON.stringify(streamSample.match(/[\s\S]{1,14}/g))};
 const later=(delay,fn)=>timers.push(setTimeout(()=>{if(!ended)fn();},delay));
 later(100,()=>{onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});onEvent({type:'model',effective:'fixture-model',source:'fixture'});});
 parts.forEach((text,index)=>later(400+index*130,()=>onEvent({type:'text',text})));
 later(700+parts.length*130,()=>{ended=true;resolveText(parts.join(''));resolveFinished({ok:true});});
 return {promise,finished,pending:new Map(),get ended(){return ended;},cancel(){if(ended)return;ended=true;timers.forEach(clearTimeout);rejectText(Error('stopped'));resolveFinished({ok:false,error:'stopped'});}};
}
`);
const child=spawn(process.execPath,[join(root,'server.mjs')],{env:{...process.env,PORT:String(serverPort),LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',LAB_OWNER:'fixture-owner'},stdio:'inherit'});
const readApis=new Set(['/api/state','/api/events','/api/rooms/messages','/api/rooms/messages/search','/api/rooms/pins','/api/rooms/search','/api/rooms/activity','/api/attachments','/api/boards/summary','/api/codex/panel']);
const writeApis=new Set(['/api/messages','/api/stop','/api/queue/stop','/api/queue/remove','/api/invitations','/api/rooms','/api/rooms/pin','/api/rooms/rename','/api/rooms/delete','/api/rooms/close','/api/rooms/reopen','/api/rooms/promote','/api/rooms/model']);
const proxy=http.createServer((req,res)=>{
 const path=new URL(req.url,base).pathname;
 if(path==='/api/projects'){res.writeHead(200,{'Content-Type':'application/json'});res.end('{"projects":[]}');return;}
 if(path.startsWith('/api/')&&!(req.method==='GET'&&readApis.has(path)||req.method==='POST'&&writeApis.has(path))){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Esta prueba aislada solo habilita conversaciones y fijados. No conecta servicios reales.'}));return;}
 const upstream=http.request({hostname:'127.0.0.1',port:serverPort,path:req.url,method:req.method,headers:{...req.headers,'tailscale-user-login':'fixture-owner'}},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res);});
 upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(upstream);res.on('close',()=>upstream.destroy());
});
let stopping=false;
async function shutdown(code=0){
 if(stopping)return;stopping=true;proxy.close();proxy.closeAllConnections();
 if(child.exitCode===null&&child.signalCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),5000);timer.unref();await exited;clearTimeout(timer);}
 rmSync(root,{recursive:true,force:true});process.exit(code);
}
process.on('SIGINT',()=>void shutdown());process.on('SIGTERM',()=>void shutdown());
child.on('error',error=>{console.error(error.message);void shutdown(1);});child.on('exit',code=>{if(!stopping){console.error('Fixture server exited:',code);void shutdown(1);}});
proxy.on('error',error=>{console.error(error.message);void shutdown(1);});
let ready=false;for(let attempt=0;attempt<50&&!stopping;attempt++){try{ready=(await fetch('http://127.0.0.1:'+serverPort+'/health')).ok;if(ready)break;}catch{}await new Promise(resolve=>setTimeout(resolve,100));}
if(!ready){console.error('Fixture server did not become ready');await shutdown(1);}
proxy.listen(browserPort,'127.0.0.1',()=>console.log('Prueba aislada: '+base+' · 260 mensajes ficticios · Ctrl+C limpia los datos temporales.'));
