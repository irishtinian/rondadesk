// Trabajos largos: procesos que un agente lanza durante su turno y que siguen aunque el turno termine o RondaDesk se reinicie.
// Cada trabajo corre en su propia unidad transitoria de systemd (--user), fuera del grupo de procesos del turno y del servicio,
// con su registro en data/jobs/<id>/log.txt. El dueño los ve en la sala y puede detenerlos; al terminar, el servidor publica sus
// archivos declarados, avisa y (si se pidió) devuelve el turno al agente.
// Los agentes hablan con este módulo por un socket Unix privado (data/jobs.sock, modo 0600) usando mycrewai_job.py y el ticket de
// su turno: el ticket identifica sala, agente y turno, y caduca poco después de que el turno termine.
import {spawn,spawnSync} from 'node:child_process';
import {PYTHON,childPath} from './runtime-paths.mjs';
import net from 'node:net';
import {closeSync,existsSync,fstatSync,lstatSync,mkdirSync,openSync,readFileSync,readSync,renameSync,statSync,unlinkSync,writeFileSync,chmodSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename,isAbsolute,join,resolve} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACTIVE=new Set(['queued','starting','running','stopping']);
const FINAL=new Set(['completed','failed','cancelled','timeout','interrupted','unknown']);
// Con systemd de usuario los trabajos sobreviven al reinicio del servicio; sin él se lanzan como proceso independiente.
function defaultLauncher(){try{return spawnSync('systemctl',['--user','show-environment'],{stdio:'ignore',timeout:3000}).status===0?'systemd':'direct';}catch{return 'direct';}}
export const jobActive=status=>ACTIVE.has(status);
export const jobLabels={queued:'En cola',starting:'Arrancando',running:'En curso',stopping:'Deteniéndose',completed:'Terminado',failed:'Falló',cancelled:'Detenido',timeout:'Superó su tiempo máximo',interrupted:'Interrumpido',unknown:'Resultado no confirmado'};
// Lanzar otro agente sin que el dueño lo vea está prohibido en RondaDesk. Esto es una barrera de cortesía, no de seguridad.
const AGENT_CLI=/(^|[\s;&|('"`/])(codex\s+exec|claude\s+(-p|--print)|hermes\s+(chat|-q)|agy(\s|$)|openclaw\s+(agent|chat)|gemini\s+-p)/;
const fail=(text,code='invalid')=>Object.assign(Error(text),{code});
const clean=text=>String(text).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g,'').replace(/\x1b\][^\x07]*\x07/g,'');

export function createJobs({root,dataDir,onFinished,onChange=()=>{},maxRunning=Number(process.env.MAX_RUNNING_JOBS||3),launcher=process.env.MYCREW_JOB_LAUNCHER||defaultLauncher(),pollMs=Number(process.env.MYCREW_JOB_POLL_MS||4000),path=process.env.PATH}){
 if(!Number.isInteger(maxRunning)||maxRunning<1||maxRunning>12)throw Error('MAX_RUNNING_JOBS must be 1..12');
 const data=dataDir||join(root,'data'),dir=join(data,'jobs'),indexFile=join(data,'jobs.json'),socketPath=join(data,'jobs.sock');
 mkdirSync(dir,{recursive:true,mode:0o700});
 let jobs=[];
 try{const stored=JSON.parse(readFileSync(indexFile,'utf8'));if(Array.isArray(stored?.jobs))jobs=stored.jobs.filter(job=>UUID.test(job?.id||''));}catch{}
 const tickets=new Map(),delivering=new Set();let closed=false;
 const jobDir=job=>join(dir,job.id);
 function persist(){
  // Conserva todos los activos o sin entregar y los 300 más recientes del resto.
  const keep=jobs.filter(job=>ACTIVE.has(job.status)||!job.delivered),rest=jobs.filter(job=>!keep.includes(job)).slice(-300);
  jobs=jobs.filter(job=>keep.includes(job)||rest.includes(job));
  writeFileSync(indexFile+'.tmp',JSON.stringify({version:1,jobs}),{mode:0o600});renameSync(indexFile+'.tmp',indexFile);
 }
 const changed=job=>{persist();try{onChange(job);}catch{}};
 function readState(job){try{const path=join(jobDir(job),'state.json');if(lstatSync(path).isSymbolicLink())return null;return JSON.parse(readFileSync(path,'utf8'));}catch{return null;}}
 function tail(job,lines=20){
  try{
   const path=join(jobDir(job),'log.txt');if(lstatSync(path).isSymbolicLink())return '';
   const fd=openSync(path,'r');try{const size=fstatSync(fd).size,length=Math.min(size,96*1024),buffer=Buffer.alloc(length);readSync(fd,buffer,0,length,size-length);
    // ffmpeg y similares reescriben la línea con \r: cada \r cuenta como línea nueva y se conservan las últimas.
    return clean(buffer.toString('utf8')).split(/\r\n|\r|\n/).map(line=>line.trimEnd()).filter(Boolean).slice(-Math.max(1,Math.min(400,lines))).join('\n');}finally{closeSync(fd);}
  }catch{return '';}
 }
 function summary(job,{withTail=0}={}){
  const out={id:job.id,roomId:job.roomId,agent:job.agent,name:job.name,status:job.status,label:jobLabels[job.status]||job.status,createdAt:job.createdAt,startedAt:job.startedAt||null,endedAt:job.endedAt||null,exitCode:job.exitCode??null,cwd:job.cwd,command:job.command.join(' ').slice(0,400),outputs:job.outputs.map(path=>({name:basename(path),path})),continueAgent:job.continue,timeoutMinutes:Math.round(job.timeoutSec/60),error:job.error||null,messageId:job.messageId||null};
  if(withTail)out.tail=tail(job,withTail);
  return out;
 }
 function issueTicket({roomId,agent,runId,depth=0}){const token=randomBytes(18).toString('hex');tickets.set(token,{roomId,agent,runId,depth,expiresAt:null});return token;}
 // El turno terminó: el ticket sigue valiendo dos minutos para consultas o lanzamientos rezagados del mismo turno.
 function revokeTicket(token){const ticket=tickets.get(token);if(ticket)ticket.expiresAt=Date.now()+120000;}
 function ticketFor(token){const ticket=typeof token==='string'?tickets.get(token):null;if(!ticket||ticket.expiresAt&&ticket.expiresAt<Date.now())throw fail('Ticket no válido o caducado. Usa el ticket de tu turno actual, que aparece en tus instrucciones de RondaDesk.','ticket');return ticket;}
 function roomJob(ticket,id){const job=jobs.find(item=>item.id===id&&item.roomId===ticket.roomId);if(!job)throw fail('No hay ningún trabajo con ese identificador en esta conversación.','not_found');return job;}
 function running(){return jobs.filter(job=>['starting','running','stopping'].includes(job.status)).length;}
 function start(ticket,request){
  const name=typeof request.name==='string'?request.name.trim():'';if(!name||name.length>120||/[\x00-\x1f]/.test(name))throw fail('Indica un nombre de 1 a 120 caracteres con --name.');
  const command=request.command;if(!Array.isArray(command)||!command.length||command.length>200||command.some(part=>typeof part!=='string'||part.length>8000||part.includes('\0'))||command.join(' ').length>32000)throw fail('Indica el comando después de «--» (hasta 200 argumentos).');
  if(AGENT_CLI.test(' '+command.join(' ')))throw fail('Los trabajos largos no pueden lanzar agentes (codex exec, claude -p, hermes chat, agy…). Si necesitas a otro agente, propón invitarlo a la sala.','forbidden');
  const cwd=typeof request.cwd==='string'?request.cwd:'';let cwdStat;try{cwdStat=statSync(cwd);}catch{}if(!isAbsolute(cwd)||!cwdStat?.isDirectory())throw fail('La carpeta de trabajo (--cwd) debe ser una ruta absoluta que exista.');
  const outputs=Array.isArray(request.outputs)?request.outputs:[];if(outputs.length>4)throw fail('Declara como máximo cuatro archivos con --output.');
  const resolved=outputs.map(output=>{if(typeof output!=='string'||!output.trim()||output.length>1000||output.includes('\0'))throw fail('Ruta de --output no válida.');return resolve(cwd,output.trim());});
  const minutes=request.timeoutMinutes===undefined||request.timeoutMinutes===null?360:Number(request.timeoutMinutes);if(!Number.isInteger(minutes)||minutes<1||minutes>1440)throw fail('--timeout-min debe estar entre 1 y 1440 minutos.');
  const active=jobs.filter(job=>ACTIVE.has(job.status));
  if(active.filter(job=>job.roomId===ticket.roomId).length>=6)throw fail('Esta conversación ya tiene seis trabajos largos activos. Espera a que termine alguno.','limit');
  if(active.length>=20)throw fail('Hay veinte trabajos largos activos en el PC. Espera a que termine alguno.','limit');
  const job={id:randomUUID(),roomId:ticket.roomId,agent:ticket.agent,runId:ticket.runId,depth:ticket.depth,name,command,cwd,outputs:resolved,continue:request.continueAgent!==false,timeoutSec:minutes*60,status:'queued',createdAt:Date.now(),delivered:false};
  mkdirSync(jobDir(job),{mode:0o700});
  writeFileSync(join(jobDir(job),'spec.json'),JSON.stringify({command,cwd,timeoutSec:job.timeoutSec,name}),{mode:0o600});
  jobs.push(job);changed(job);schedule();
  return job;
 }
 function launch(job){
  job.status='starting';job.startedAt=Date.now();job.unit='rondadesk-job-'+job.id;changed(job);
  const runner=join(root,'job_runner.py'),env='PATH='+(path||childPath());
  const failLaunch=()=>{if(job.status!=='starting')return;job.status='failed';job.endedAt=Date.now();job.error='No se pudo lanzar el trabajo en el PC.';changed(job);};
  try{
   if(launcher==='direct'){
    // Sin systemd de usuario (macOS, contenedores, WSL): proceso suelto en su propio grupo.
    const child=spawn(PYTHON,[runner,jobDir(job)],{cwd:job.cwd,detached:true,stdio:'ignore',env:{...process.env,PATH:path||process.env.PATH}});child.on('error',failLaunch);child.unref();
   }else{
    const args=['--user','--unit='+job.unit,'--collect','--quiet','--no-block','--working-directory='+job.cwd,'-p','Nice=10','-p','KillMode=control-group','-p','TimeoutStopSec=25','-p','RuntimeMaxSec='+(job.timeoutSec+300),'--setenv='+env,'--setenv=HOME='+homedir(),'--setenv=LANG=C.UTF-8','--setenv=PYTHONUNBUFFERED=1',PYTHON,runner,jobDir(job)];
    const child=spawn('systemd-run',args,{stdio:'ignore'});child.on('error',failLaunch);child.on('exit',code=>{if(code)failLaunch();});
   }
  }catch{failLaunch();}
 }
 function schedule(){
  if(closed)return;
  for(const job of jobs.filter(item=>item.status==='queued').sort((a,b)=>a.createdAt-b.createdAt)){if(running()>=maxRunning)break;launch(job);}
 }
 function stopJob(job,by='owner'){
  if(!ACTIVE.has(job.status))throw fail('Ese trabajo ya no está activo.','inactive');
  if(job.status==='queued'){job.status='cancelled';job.endedAt=Date.now();job.stoppedBy=by;changed(job);void deliver(job);return job;}
  job.stoppedBy=by;job.status='stopping';changed(job);
  try{writeFileSync(join(jobDir(job),'stop'),JSON.stringify({by,at:Date.now()}),{mode:0o600});}catch{}
  const state=readState(job);
  if(launcher==='direct'){if(state?.childPid)try{process.kill(-state.childPid,'SIGTERM');}catch{}if(state?.pid)try{process.kill(state.pid,'SIGTERM');}catch{}}
  else{const child=spawn('systemctl',['--user','stop','--no-block',job.unit],{stdio:'ignore'});child.on('error',()=>{});}
  return job;
 }
 const alive=pid=>{if(!Number.isInteger(pid)||pid<2)return false;try{process.kill(pid,0);return true;}catch(error){return error.code==='EPERM';}};
 async function deliver(job){
  if(job.delivered||delivering.has(job.id)||!onFinished)return;
  delivering.add(job.id);
  try{const done=await onFinished(job);if(done!==false){job.delivered=true;changed(job);}}
  catch{/* Se reintenta en la siguiente vuelta. */}
  finally{delivering.delete(job.id);}
 }
 function poll(){
  if(closed)return;
  for(const job of jobs){
   if(['starting','running','stopping'].includes(job.status)){
    const state=readState(job);
    if(state&&FINAL.has(state.status)){
     job.status=job.status==='stopping'&&state.status==='interrupted'?'cancelled':state.status;job.exitCode=Number.isInteger(state.exitCode)?state.exitCode:null;job.endedAt=Math.round((state.endedAt||Date.now()/1000)*1000);if(state.error)job.error=String(state.error).slice(0,300);changed(job);
    }else if(state?.status==='running'){
     if(job.status==='starting'){job.status='running';changed(job);}
     else if(!alive(state.pid)){job.status='unknown';job.endedAt=Date.now();job.error='El proceso del trabajo desapareció sin informar del resultado (¿reinicio del PC?).';changed(job);}
    }else if(Date.now()-(job.startedAt||job.createdAt)>90000){job.status='failed';job.endedAt=Date.now();job.error='El trabajo no llegó a arrancar.';changed(job);}
   }
   if(FINAL.has(job.status)&&!job.delivered)void deliver(job);
  }
  schedule();
 }
 // Socket privado: una petición JSON por conexión, una respuesta JSON.
 const handlers={
  start(ticket,request){return {job:summary(start(ticket,request))};},
  list(ticket){return {jobs:jobs.filter(job=>job.roomId===ticket.roomId).slice(-20).map(job=>summary(job))};},
  status(ticket,request){return {job:summary(roomJob(ticket,request.id),{withTail:20})};},
  log(ticket,request){const job=roomJob(ticket,request.id);return {job:summary(job),log:tail(job,Number(request.lines)||80)};},
  stop(ticket,request){return {job:summary(stopJob(roomJob(ticket,request.id),'agent:'+ticket.agent))};},
 };
 const socket=net.createServer(connection=>{
  let input='';connection.setEncoding('utf8');connection.setTimeout(10000,()=>connection.destroy());
  connection.on('data',chunk=>{
   input+=chunk;if(input.length>131072){connection.end(JSON.stringify({ok:false,error:'Petición demasiado grande.'})+'\n');return;}
   const end=input.indexOf('\n');if(end<0)return;
   let reply;try{const request=JSON.parse(input.slice(0,end));const handler=Object.hasOwn(handlers,request?.op)?handlers[request.op]:null;if(!handler)throw fail('Operación no válida.');reply={ok:true,...handler(ticketFor(request.ticket),request)};}
   catch(error){reply={ok:false,error:error.code?error.message:'No se pudo completar la operación.'};}
   connection.end(JSON.stringify(reply)+'\n');
  });
  connection.on('error',()=>{});
 });
 try{if(existsSync(socketPath)&&lstatSync(socketPath).isSocket())unlinkSync(socketPath);}catch{}
 socket.on('error',error=>console.error('jobs socket:',error.message));
 socket.listen(socketPath,()=>{try{chmodSync(socketPath,0o600);}catch{}});
 const timer=setInterval(poll,pollMs);timer.unref?.();setTimeout(poll,200).unref?.();
 return {
  issueTicket,revokeTicket,tail,summary,
  get:id=>jobs.find(job=>job.id===id)||null,
  stop:(roomId,id)=>{const job=jobs.find(item=>item.id===id&&item.roomId===roomId);if(!job)throw fail('Trabajo no encontrado en esta conversación.','not_found');return summary(stopJob(job,'owner'));},
  listRoom:roomId=>jobs.filter(job=>job.roomId===roomId).slice(-30).map(job=>summary(job,{withTail:ACTIVE.has(job.status)?12:0})).reverse(),
  activeSummary:()=>jobs.filter(job=>ACTIVE.has(job.status)).map(job=>({id:job.id,roomId:job.roomId,agent:job.agent,name:job.name,status:job.status,startedAt:job.startedAt||null})),
  activeInRoom:roomId=>jobs.some(job=>job.roomId===roomId&&ACTIVE.has(job.status)),
  context(ticket,{turnMinutes}){
   const cli='python3 '+join(root,'mycrewai_job.py');
   return '\nTrabajos largos: tu turno se corta a los '+turnMinutes+' minutos y al cortarse se detiene todo lo que hayas lanzado dentro de él. '
    +'Para cualquier tarea que pueda durar más de unos 5 minutos (renders de vídeo, conversiones, descargas grandes, entrenamientos, cálculos), no la ejecutes dentro del turno: '
    +'lánzala como trabajo largo con `'+cli+' start --ticket '+ticket+' --name "Nombre breve" --cwd /ruta/de/trabajo --output /ruta/del/resultado.mp4 -- comando argumentos…`. '
    +'Si son varios pasos, ponlos en un script y lanza el script. Declara con --output (hasta cuatro) los archivos finales que el dueño debe recibir: al terminar bien, RondaDesk los publica en la conversación (vídeo y audio hasta 2 GB). '
    +'Haz que el comando escriba cada resultado con un nombre temporal y lo renombre al final, para que un corte nunca deje un archivo roto con el nombre bueno. '
    +'El trabajo sigue aunque tu turno termine; el dueño lo ve en la sala con su registro y puede detenerlo. Al terminar, RondaDesk te devuelve el turno con el resultado para que lo compruebes y se lo entregues (usa --no-continue si no hace falta). '
    +'Después de lanzarlo, di al dueño qué has lanzado y termina tu turno: no esperes dentro del turno a que acabe. '
    +'Consulta: `'+cli+' list|status ID|log ID|stop ID --ticket '+ticket+'`. Nunca uses trabajos largos para lanzar otros agentes.';
  },
  close(){closed=true;clearInterval(timer);try{socket.close();}catch{}},
 };
}
