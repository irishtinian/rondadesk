// Adaptador «replay»: misma interfaz que native-runtime.mjs (launchNative) pero sin modelos, claves ni procesos.
// Reproduce las respuestas del guion demo-fixtures/scenario.json con sus tiempos: texto por trozos, herramientas
// en curso, relevos [[llamar:…]] y un trabajo largo que entrega el PDF ficticio por el socket interno de trabajos.
// Contrato común de adaptadores: ver adapters/ADAPTERS.md.
import {readFileSync} from 'node:fs';
import net from 'node:net';
import {join} from 'node:path';

const used=new Set(); // respuestas del guion ya reproducidas
const relays=new Set(); // agentes a los que un relevo del guion ya pasó el turno
let cache=null;
function scenario(root){
 if(cache)return cache;
 const data=JSON.parse(readFileSync(join(root,'demo-fixtures','scenario.json'),'utf8'));
 const byAgent=new Map();
 for(const turn of data.scriptedTurns||[])for(const [agent,response] of Object.entries(turn.responses||{})){if(!byAgent.has(agent))byAgent.set(agent,[]);byAgent.get(agent).push({key:turn.step+':'+agent,relay:turn.trigger?.mode==='relay',response});}
 return cache={data,byAgent};
}
const FALLBACK='Este es un **recorrido simulado**: en esta demo los agentes reproducen un guion grabado y no ejecutan nada real.\n\nPara repetirlo, reinicia la demo (`node demo/start-demo.mjs`).';

// Pide al servidor un trabajo largo igual que lo haría mycrewai_job.py, por el socket privado de la demo.
function startJob(root,ticket,job){
 return new Promise((resolve,reject)=>{
  const socket=net.connect({path:join(root,'data','jobs.sock')});let reply='';
  socket.setEncoding('utf8');socket.setTimeout(10000,()=>socket.destroy(Error('timeout')));
  socket.on('connect',()=>socket.write(JSON.stringify({op:'start',ticket,name:job.name,cwd:join(root,'demo-out'),
   outputs:[join(root,'demo-out',job.outputFilename)],timeoutMinutes:5,continueAgent:false,
   command:[process.env.RONDADESK_PYTHON||'python3',join(root,'demo-fixtures','demo-job.py'),JSON.stringify({steps:job.steps,durationMs:job.durationMs,source:join(root,'demo-fixtures',job.outputFilename),output:join(root,'demo-out',job.outputFilename)})]})+'\n'));
  socket.on('data',chunk=>{reply+=chunk;if(reply.includes('\n')){socket.end();try{const parsed=JSON.parse(reply);parsed.ok?resolve(parsed.job):reject(Error(parsed.error));}catch(error){reject(error);}}});
  socket.on('error',reject);
 });
}

export function launchNative({root,agent,request,onEvent,env}){
 // Siguiente respuesta del agente. Las de un paso «relay» solo se usan cuando el relevo del guion ya ocurrió: si en la
 // grabación se marca por error a ese agente antes, responde el aviso y el relevo posterior sigue funcionando.
 const {byAgent}=scenario(root),entry=(byAgent.get(agent)||[]).find(item=>!used.has(item.key)&&(!item.relay||relays.has(agent)));
 const response=entry?.response||{text:FALLBACK,startDelayMs:300,chunkIntervalMs:60,chunkSize:24},index=entry?.key||'extra';
 if(entry){used.add(entry.key);relays.delete(agent);}
 for(const [,target] of String(response.text).matchAll(/^\s*\[\[llamar:([a-z]+)\|/gm))relays.add(target);
 let ended=false,resolveText,rejectText,resolveFinished;const timers=[];
 const promise=new Promise((resolve,reject)=>{resolveText=resolve;rejectText=reject;});
 const finished=new Promise(resolve=>resolveFinished=resolve);
 const later=(delay,fn)=>timers.push(setTimeout(()=>{if(!ended)fn();},delay));
 const start=response.startDelayMs??300,size=response.chunkSize||18,interval=response.chunkIntervalMs||80;
 later(start,()=>{onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});onEvent({type:'model',effective:'replay · guion demo',source:'demo'});onEvent({type:'status',text:'Recorrido simulado · '+(agent)});});
 // Herramientas: cada una aparece «en curso» y se completa medio segundo antes de que empiece el texto.
 const tools=response.toolEvents||[];let toolEnd=start;
 tools.forEach((tool,i)=>{const at=start+tool.delayMs,id='demo-tool-'+agent+'-'+index+'-'+i;toolEnd=Math.max(toolEnd,at+700);
  later(at,()=>onEvent({type:'activity',toolId:id,name:tool.label,status:'started'}));
  later(at+700,()=>onEvent({type:'activity',toolId:id,name:tool.label,status:'completed'}));});
 let textStart=toolEnd+200;
 const job=response.simulatedJob;
 if(job){
  const id='demo-tool-job-'+agent;
  later(textStart,()=>{onEvent({type:'activity',toolId:id,name:'Lanzando trabajo largo: '+job.name,status:'started'});
   startJob(root,env?.MYCREWAI_JOB_TICKET,job).then(()=>onEvent({type:'activity',toolId:id,name:'Lanzando trabajo largo: '+job.name,status:'completed'}),
    error=>onEvent({type:'activity',toolId:id,name:'Trabajo largo no lanzado: '+error.message,status:'failed'}));});
  textStart+=900;
 }
 const parts=String(response.text).match(new RegExp('[\\s\\S]{1,'+size+'}','g'))||[''];
 parts.forEach((text,i)=>later(textStart+i*interval,()=>onEvent({type:'text',text})));
 later(textStart+parts.length*interval+150,()=>{ended=true;resolveText(parts.join(''));resolveFinished({ok:true});});
 return {promise,finished,pending:new Map(),get ended(){return ended;},
  cancel(){if(ended)return;ended=true;timers.forEach(clearTimeout);rejectText(Error('stopped'));resolveFinished({ok:false,error:'stopped'});}};
}
