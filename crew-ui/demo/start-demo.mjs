// RondaDesk · modo demo replay. Arranque: node demo/start-demo.mjs   (opciones: --port 4399 --keep)
// Abre http://127.0.0.1:4399. Ctrl+C para la demo y borra su carpeta temporal (salvo --keep).
//
// Qué hace:
//  1. Copia el servidor a una carpeta temporal nueva (la «carpeta demo») con datos 100 % ficticios de demo/fixtures.
//  2. Sustituye native-runtime.mjs por el adaptador replay: ningún agente real, modelo, clave ni CLI.
//  3. Arranca server.mjs con MYCREWAI_DEMO=1 y demo/guard.mjs precargado: sin procesos externos, sin red saliente
//     y sin leer fuera de la carpeta demo (cada intento queda en guard-violations.jsonl).
//  4. Publica en loopback un proxy con identidad ficticia y lista blanca de APIs de conversación. Ajustes, terminal,
//     archivos del PC, consolas de agentes, reinicios y notificaciones responden 403.
// No toca datos de producción ni carpetas fuera del directorio temporal.
import {mkdtempSync,copyFileSync,cpSync,writeFileSync,rmSync,mkdirSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import {PYTHON} from '../runtime-paths.mjs';
import {createKanvas} from '../kanvas.mjs';

const here=dirname(fileURLToPath(import.meta.url)),source=dirname(here);
const arg=(name,fallback)=>{const i=process.argv.indexOf(name);return i>0?process.argv[i+1]:fallback;};
const publicPort=Number(arg('--port',process.env.DEMO_PORT||4399)),serverPort=publicPort+1,keep=process.argv.includes('--keep');
const base=process.env.DEMO_ORIGIN||('http://127.0.0.1:'+publicPort),OWNER='alex@demo.local';
const root=mkdtempSync(join(tmpdir(),'rondadesk-demo-'));
const scenario=JSON.parse(readFileSync(join(here,'fixtures','scenario.json'),'utf8'));

// 1. Copia mínima del servidor (sin data/, runtime/ ni workspaces/ del origen).
for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','model-options.json','kanvas.mjs','kanvas-store.py'])copyFileSync(join(source,file),join(root,file));
cpSync(join(source,'public'),join(root,'public'),{recursive:true});
cpSync(join(source,'vendor'),join(root,'vendor'),{recursive:true});
copyFileSync(join(here,'replay-runtime.mjs'),join(root,'native-runtime.mjs'));
copyFileSync(join(here,'guard.mjs'),join(root,'demo-guard.mjs'));
mkdirSync(join(root,'demo-fixtures'));mkdirSync(join(root,'demo-out'));
for(const file of ['scenario.json',scenario.deliverables.solnacienteFilename])copyFileSync(join(here,'fixtures',file),join(root,'demo-fixtures',file));
copyFileSync(join(here,'demo-job.py'),join(root,'demo-fixtures','demo-job.py'));
for(const dir of ['data','runtime','workspaces','workspaces/codex','workspaces/claude'])mkdirSync(join(root,dir),{recursive:true});

// 2. Participantes y salas ficticias. Cada participante ya «está» en la sala para que los relevos funcionen sin invitación.
writeFileSync(join(root,'participants.json'),JSON.stringify({agents:scenario.agents,background:[],checkedAt:'demo'},null,1));
const start=Date.now()-45*60000;
const rooms=scenario.initialRooms.map((room,r)=>({id:randomUUID(),title:room.title,createdAt:start+r*60000,closedAt:null,agentId:null,
 native:Object.fromEntries(room.participants.map(agent=>[agent,{sessionId:randomUUID(),resume:false,cursor:0}])),
 messages:room.messages.map((m,i)=>({...m,id:randomUUID(),time:start+r*60000+i*30000}))}));
writeFileSync(join(root,'data','rooms.json'),JSON.stringify({requests:[],rooms}));

// Tablero de ejemplo, con el mismo almacén que usa la interfaz.
{
 const store=createKanvas({root,dataDir:join(root,'data'),agents:scenario.agents,getRooms:()=>rooms,saveRooms:()=>{},isBusy:()=>false,projectCatalog:()=>[]});
 let board=await store.post('/api/boards/create',{title:scenario.demoBoard.title});
 const act=async(action,fields)=>{board=await store.post('/api/boards/task',{boardId:board.board.id,revision:board.revision,action,...fields});};
 for(const task of scenario.demoBoard.tasks){
  const state={done:'done',review:'review',in_progress:'doing'}[task.status]||'todo';
  await act('create',{title:task.title,desc:'Tarea ficticia de la demo.',state,assignee:task.author});
 }
}

// 3. Servidor con guardián. Sin claves en el entorno: se pasa un entorno mínimo, no el del usuario.
const env={PATH:'/usr/local/bin:/usr/bin:/bin',RONDADESK_PYTHON:PYTHON,HOME:join(root,'runtime'),LANG:'C.UTF-8',PORT:String(serverPort),LAB_ORIGIN:base,LAB_EXTRA_ORIGINS:'http://localhost:'+publicPort,LAB_OWNER:OWNER,RONDADESK_DATA_DIR:join(root,'data'),
 MYCREWAI_DEMO:'1',MYCREWAI_DEMO_ROOT:root,MYCREW_JOB_LAUNCHER:'direct',MYCREW_JOB_POLL_MS:'500',MAX_AGENT_RELAYS:'6',BUILD_CHECK_MS:'0'};
const child=spawn(process.execPath,['--import',join(root,'demo-guard.mjs'),join(root,'server.mjs')],{cwd:root,env,stdio:['ignore','inherit','inherit']});

// 4. Proxy: identidad ficticia, lista blanca de APIs y marca «Demo simulada».
const GET=new Set(['/api/state','/api/events','/api/rooms/messages','/api/rooms/messages/search','/api/rooms/pins','/api/rooms/search','/api/rooms/activity','/api/attachments','/api/attachments/file','/api/jobs','/api/jobs/log','/api/boards','/api/boards/detail','/api/boards/summary']);
const POST=new Set(['/api/messages','/api/stop','/api/queue/stop','/api/queue/remove','/api/invitations','/api/rooms','/api/rooms/pin','/api/rooms/rename','/api/rooms/close','/api/rooms/reopen','/api/rooms/promote','/api/rooms/mode','/api/jobs/stop','/api/boards/create','/api/boards/link','/api/boards/task']);
const STUB={'/api/projects':{projects:[]},'/api/notifications':{enabled:false}};
// La página tiene CSP con nonce: el estilo del distintivo reutiliza el nonce de esa respuesta.
const banner=nonce=>'<style nonce="'+nonce+'">#demo-banner{position:sticky;top:0;z-index:99999;background:#b45309;color:#fff;text-align:center;font:600 11px/1.35 system-ui,sans-serif;padding:3px 10px;letter-spacing:.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}body>header{top:21px!important}</style><div id="demo-banner">'+scenario.badge+'</div>';
const textual=type=>/^(text\/|application\/(json|javascript)|application\/manifest)/.test(type||'');
const proxy=http.createServer((req,res)=>{
 const path=new URL(req.url,base).pathname;
 if(STUB[path]&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(STUB[path]));return;}
 if(path.startsWith('/api/')&&!(req.method==='GET'&&GET.has(path)||req.method==='POST'&&POST.has(path))){res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'No disponible en la demo: aquí solo se reproducen conversaciones ficticias.'}));return;}
 const headers={...req.headers,'tailscale-user-login':OWNER};delete headers['accept-encoding'];
 const upstream=http.request({hostname:'127.0.0.1',port:serverPort,path:req.url,method:req.method,headers},response=>{
  const type=response.headers['content-type'];
  if(!textual(type)){res.writeHead(response.statusCode,response.headers);response.pipe(res);return;}
  const out={...response.headers};delete out['content-length'];delete out['etag'];res.writeHead(response.statusCode,out);
  if(/event-stream/.test(type)){response.setEncoding('utf8');response.on('data',chunk=>res.write(chunk));response.on('end',()=>res.end());return;}
  const chunks=[];response.on('data',c=>chunks.push(c));response.on('end',()=>{let text=Buffer.concat(chunks).toString('utf8');if(/text\/html/.test(type)){const nonce=/style-src[^;]*'nonce-([^']+)'/.exec(response.headers['content-security-policy']||'')?.[1]||'';text=text.replace('<body>','<body>'+banner(nonce));}res.end(text);});
 });
 upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(upstream);res.on('close',()=>upstream.destroy());
});

let stopping=false;
async function shutdown(code=0){
 if(stopping)return;stopping=true;proxy.close();proxy.closeAllConnections?.();
 if(child.exitCode===null&&child.signalCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');const t=setTimeout(()=>child.kill('SIGKILL'),5000);t.unref();await exited;clearTimeout(t);}
 if(keep)console.log('Carpeta demo conservada: '+root);else rmSync(root,{recursive:true,force:true});
 process.exit(code);
}
process.on('SIGINT',()=>void shutdown());process.on('SIGTERM',()=>void shutdown());
child.on('exit',code=>{if(!stopping){console.error('El servidor demo terminó:',code);void shutdown(1);}});
proxy.on('error',error=>{console.error(error.message);void shutdown(1);});
let ready=false;for(let i=0;i<80&&!stopping;i++){try{ready=(await fetch('http://127.0.0.1:'+serverPort+'/health')).ok;if(ready)break;}catch{}await new Promise(r=>setTimeout(r,100));}
if(!ready){console.error('El servidor demo no arrancó');await shutdown(1);}
const bindHost=process.env.DEMO_HOST||'127.0.0.1';
proxy.listen(publicPort,bindHost,()=>{
 console.log(`${scenario.brandName} demo replay lista: ${base}`);
 console.log('Datos ficticios · sin agentes reales · carpeta '+root);
 if(process.send)process.send({ready:true,root,base});
});
export {root};
