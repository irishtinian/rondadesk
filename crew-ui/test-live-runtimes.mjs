import {launchNative} from './native-runtime.mjs';
import {beginLive,applyLive,publicLive} from './live-state.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
const root=new URL('.',import.meta.url).pathname;
const defaults=JSON.parse(readFileSync(root+'model-options.json')).defaults;
for(const agent of process.argv.slice(2).length?process.argv.slice(2):['claude','codex','hermes','openclaw']){
 const live=beginLive(agent,defaults[agent]);const counts={};let firstText=null,lastResult=null;const start=Date.now();
 const events=[];
 const run=launchNative({root,agent,platform:agent,request:{sessionId:randomUUID(),resume:false,model:defaults[agent]||null,prompt:'Prueba técnica autorizada de RondaDesk. Solo lectura. Primero di una frase breve de progreso. Luego usa tu herramienta de terminal para ejecutar: sleep 3; uname -s . No leas archivos personales, no modifiques nada, no delegues ni envíes mensajes externos. Después explica en 150 palabras para qué sirve uname y confirma el resultado observado. No hace falta investigar ni leer el vault para esta prueba aislada.'},onEvent:e=>{
  counts[e.type]=(counts[e.type]||0)+1;applyLive(live,e);
  if(e.type==='text'&&e.text&&!firstText)firstText=Date.now()-start;
  if(e.type==='approval'||e.type==='question')throw Error('Unexpected interactive request in read-only smoke');
  if(e.type!=='text')events.push({...e,details:undefined});
 },timeoutMs:240000});
 try{const answer=await run.promise;lastResult=Date.now()-start;console.log(JSON.stringify({agent,ok:true,counts,firstText,lastResult,model:live.model,tools:live.tools,textLength:answer.length}));}
 catch(e){console.log(JSON.stringify({agent,ok:false,error:e.message,counts,events}));}
 writeFileSync(root+'proof-'+agent+'.json',JSON.stringify({counts,firstText,lastResult,live:publicLive(live),events}));
}
