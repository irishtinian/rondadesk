// Trabajos largos: lanzamiento por el socket privado con el CLI real, registro, salida, cola, detener, tiempo máximo,
// fallo, aislamiento entre salas, guarda contra lanzar agentes y supervivencia a un reinicio del servidor.
// Lanzador «direct» (procesos sueltos) en un directorio temporal: sin systemd, sin agentes ni modelos.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,cpSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';
const source=dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(join(tmpdir(),'mycrewai-jobs-')),work=join(root,'work');
for(const file of ['job_runner.py','mycrewai_job.py'])cpSync(join(source,file),join(root,file));
mkdirSync(join(root,'data'));mkdirSync(work);
const {createJobs}=await import('./jobs.mjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// El CLI habla con el socket de este mismo proceso: nunca spawnSync (bloquearía al servidor).
const cli=(...args)=>new Promise(resolve=>{const child=spawn('/usr/bin/python3',[join(root,'mycrewai_job.py'),...args],{cwd:work});let out='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d);child.on('close',code=>resolve({code,out}));});
const until=async(check,label,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){const value=check();if(value)return value;await sleep(100);}throw Error('Timeout esperando: '+label);};
const alive=pid=>{try{process.kill(pid,0);return true;}catch{return false;}};
let finished=[],jobs=createJobs({root,onFinished:job=>{finished.push({...job});},launcher:'direct',pollMs:150,maxRunning:2});
try{
 const ticket=jobs.issueTicket({roomId:'room-a',agent:'claude',runId:'run-1',depth:1}),other=jobs.issueTicket({roomId:'room-b',agent:'codex',runId:'run-2'});
 const context=jobs.context(ticket,{turnMinutes:60});assert.match(context,/60 minutos/);assert(context.includes('mycrewai_job.py start --ticket '+ticket));assert.match(context,/nombre temporal/);
 // Lanzamiento normal con salida declarada: termina, deja registro y se entrega con su salida resuelta.
 const started=await cli('start','--ticket',ticket,'--name','Render de prueba','--cwd',work,'--output','final.txt','--','sh','-c','echo empezando; printf "frame 1\\rframe 2\\r"; sleep 1; echo hecho > final.tmp && mv final.tmp final.txt; echo fin');
 assert.equal(started.code,0,started.out);assert.match(started.out,/Render de prueba/);
 const id=/([0-9a-f-]{36})/.exec(started.out)[1];
 const done=await until(()=>finished.find(job=>job.id===id),'entrega del primer trabajo');
 assert.equal(done.status,'completed');assert.equal(done.exitCode,0);assert.deepEqual(done.outputs,[join(work,'final.txt')]);assert.equal(done.agent,'claude');assert.equal(done.depth,1);assert.equal(done.continue,true);
 assert.equal(readFileSync(join(work,'final.txt'),'utf8'),'hecho\n');
 const log=jobs.tail(jobs.get(id),50);assert.match(log,/empezando/);assert.match(log,/frame 2/);assert.match(log,/fin/);assert(!log.includes('\r'));
 await until(()=>jobs.get(id).delivered,'marcado como entregado');
 const status=await cli('status',id,'--ticket',ticket);assert.equal(status.code,0);assert.match(status.out,/Terminado/);
 const listed=await cli('list','--ticket',ticket);assert.match(listed.out,/Render de prueba/);
 // Otra sala no ve ni detiene trabajos ajenos; un ticket inventado no vale.
 const foreign=await cli('status',id,'--ticket',other);assert.notEqual(foreign.code,0);assert.match(foreign.out,/No hay ningún trabajo/);
 const forged=await cli('list','--ticket','0'.repeat(36));assert.notEqual(forged.code,0);assert.match(forged.out,/Ticket no válido/);
 // Guardas: no se lanzan agentes ni carpetas inexistentes.
 for(const command of [['codex','exec','hola'],['sh','-c','claude -p hola'],['agy','--prompt','x']]){const refused=await cli('start','--ticket',ticket,'--name','Agente','--cwd',work,'--',...command);assert.notEqual(refused.code,0);assert.match(refused.out,/no pueden lanzar agentes/);}
 const badCwd=await cli('start','--ticket',ticket,'--name','X','--cwd','/no/existe','--','true');assert.match(badCwd.out,/ruta absoluta que exista/);
 // Fallo con código de salida y --no-continue.
 const failing=await cli('start','--ticket',ticket,'--name','Falla','--no-continue','--cwd',work,'--','sh','-c','echo roto >&2; exit 3');
 const failId=/([0-9a-f-]{36})/.exec(failing.out)[1];const failed=await until(()=>finished.find(job=>job.id===failId),'trabajo fallido');
 assert.equal(failed.status,'failed');assert.equal(failed.exitCode,3);assert.equal(failed.continue,false);assert.match(jobs.tail(jobs.get(failId)),/roto/);
 // Cola: como máximo dos a la vez; el tercero espera y arranca cuando hay hueco.
 const ids=[];for(const n of [1,2,3]){const r=await cli('start','--ticket',ticket,'--name','Espera '+n,'--cwd',work,'--','sleep','30');ids.push(/([0-9a-f-]{36})/.exec(r.out)[1]);}
 await until(()=>jobs.get(ids[0]).status==='running'&&jobs.get(ids[1]).status==='running','dos en marcha');
 assert.equal(jobs.get(ids[2]).status,'queued');assert.equal(jobs.activeSummary().length,3);assert(jobs.activeInRoom('room-a'));assert(!jobs.activeInRoom('room-b'));
 assert.throws(()=>jobs.stop('room-b',ids[0]),/no encontrado/);
 // Detener desde la sala (el dueño): muere el grupo de procesos entero; el de la cola se cancela sin arrancar.
 const runnerState=JSON.parse(readFileSync(join(root,'data','jobs',ids[0],'state.json'),'utf8'));assert(alive(runnerState.childPid));
 jobs.stop('room-a',ids[2]);assert.equal(jobs.get(ids[2]).status,'cancelled');
 jobs.stop('room-a',ids[0]);
 const stopped=await until(()=>finished.find(job=>job.id===ids[0]),'detención');assert.equal(stopped.status,'cancelled');assert.equal(stopped.stoppedBy,'owner');
 await until(()=>!alive(runnerState.childPid),'fin del proceso detenido');
 // El agente también puede detener los suyos por el CLI.
 const agentStop=await cli('stop',ids[1],'--ticket',ticket);assert.equal(agentStop.code,0,agentStop.out);
 const byAgent=await until(()=>finished.find(job=>job.id===ids[1]),'detención por el agente');assert.equal(byAgent.status,'cancelled');assert.equal(byAgent.stoppedBy,'agent:claude');
 // Supervivencia a un reinicio: el trabajo sigue sin servidor y la nueva instancia lo entrega al terminar.
 const survivor=await cli('start','--ticket',ticket,'--name','Sobrevive','--cwd',work,'--output','sobrevive.txt','--','sh','-c','sleep 2; echo ok > sobrevive.txt');
 const survivorId=/([0-9a-f-]{36})/.exec(survivor.out)[1];await until(()=>jobs.get(survivorId).status==='running','arranque del superviviente');
 jobs.close();finished=[];await sleep(3000);
 jobs=createJobs({root,onFinished:job=>{finished.push({...job});},launcher:'direct',pollMs:150,maxRunning:2});
 const survived=await until(()=>finished.find(job=>job.id===survivorId),'entrega tras reinicio');assert.equal(survived.status,'completed');assert(existsSync(join(work,'sobrevive.txt')));
 assert.equal(finished.filter(job=>job.id===id).length,0,'lo ya entregado no se repite tras reiniciar');
 // Los tickets no sobreviven al reinicio (eran del turno).
 const stale=await cli('list','--ticket',ticket);assert.match(stale.out,/Ticket no válido/);
 // Tiempo máximo: el ejecutor corta el trabajo y lo marca como «timeout» (se prueba directo: el mínimo del CLI es un minuto).
 const folder=join(root,'timeout-job');mkdirSync(folder);writeFileSync(join(folder,'spec.json'),JSON.stringify({command:['sleep','30'],cwd:work,timeoutSec:1,name:'Corto'}));
 const runner=spawn('/usr/bin/python3',[join(root,'job_runner.py'),folder]);const code=await new Promise(resolve=>runner.on('close',resolve));
 assert.equal(code,0);const timeoutState=JSON.parse(readFileSync(join(folder,'state.json'),'utf8'));assert.equal(timeoutState.status,'timeout');assert.match(readFileSync(join(folder,'log.txt'),'utf8'),/Tiempo máximo alcanzado/);
 // Un comando que no existe falla con mensaje claro.
 const missing=join(root,'missing-job');mkdirSync(missing);writeFileSync(join(missing,'spec.json'),JSON.stringify({command:['/no/existe'],cwd:work,timeoutSec:60,name:'Nada'}));
 await new Promise(resolve=>spawn('/usr/bin/python3',[join(root,'job_runner.py'),missing]).on('close',resolve));
 const missingState=JSON.parse(readFileSync(join(missing,'state.json'),'utf8'));assert.equal(missingState.status,'failed');assert.match(missingState.error,/No se pudo ejecutar/);
 console.log('PASS: long jobs — CLI over private socket, outputs, log with \\r progress, failure codes, queue limit, stop by el dueño and by agent (process group killed), room isolation, forged ticket, agent-launch guard, survives server restart, runner timeout. No systemd, agents or models.');
}finally{jobs.close();for(const job of jobs.activeSummary())try{jobs.stop(job.roomId,job.id);}catch{}rmSync(root,{recursive:true,force:true});}
