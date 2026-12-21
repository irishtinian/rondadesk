// Adaptador para cualquier API compatible con OpenAI (Ollama, LM Studio, vLLM, OpenAI, OpenRouter…).
// Variables: EXAMPLE_AGENT_API_URL, EXAMPLE_AGENT_MODEL, EXAMPLE_AGENT_API_KEY (opcional) y EXAMPLE_AGENT_CONTEXT_CHARS.
// Solo conversa: recibe el texto de los adjuntos, pero no ejecuta herramientas. Contrato: adapters/ADAPTERS.md.
//
// La sala envía en cada turno SOLO los mensajes nuevos. Estas API no guardan sesiones, así que el adaptador conserva el
// historial de cada sesión en data/http-sessions/ y lo reenvía.
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const SESSION=/^[A-Za-z0-9-]{1,100}$/;
export function launchExampleAdapter({root,agent,request,timeoutMs=120000,onEvent,env=process.env}){
 const apiUrl=env.EXAMPLE_AGENT_API_URL||'',configured=env.EXAMPLE_AGENT_MODEL||'llama3.2';
 const apiKey=env.EXAMPLE_AGENT_API_KEY||'',limit=Number(env.EXAMPLE_AGENT_CONTEXT_CHARS)||120000;
 const data=env.RONDADESK_DATA_DIR||(root?join(root,'data'):null);
 const file=data&&SESSION.test(request.sessionId||'')?join(data,'http-sessions',request.sessionId+'.json'):null;
 const controller=new AbortController();
 let ended=false,settled=false;
 const timer=setTimeout(()=>controller.abort(Error('timeout')),timeoutMs);
 timer.unref?.();

 function load(){if(!file||!request.resume)return [];try{const saved=JSON.parse(readFileSync(file,'utf8'));return Array.isArray(saved)?saved:[];}catch{return [];}}
 function save(history){if(!file)return;mkdirSync(join(data,'http-sessions'),{recursive:true,mode:0o700});writeFileSync(file+'.tmp',JSON.stringify(history),{mode:0o600});renameSync(file+'.tmp',file);}
 // Conserva lo más reciente que quepa; el mensaje actual va siempre.
 function trim(history){let size=0,from=history.length;while(from>0&&(size+=history[from-1].content.length)<=limit)from--;const kept=history.slice(Math.min(from,history.length-1));while(kept.length>1&&kept[0].role!=='user')kept.shift();return kept;}
 function attached(){return (request.attachments||[]).flatMap(item=>{const path=item.textPath||(item.mime==='text/plain'?item.path:null);if(!path)return [];try{return ['\n\n--- Archivo «'+item.name+'» ---\n'+readFileSync(path,'utf8').slice(0,40000)];}catch{return [];}}).join('');}

 async function readStream(response){
  const decoder=new TextDecoder();let buffer='',text='';
  for await(const chunk of response.body){
   buffer+=decoder.decode(chunk,{stream:true});let i;
   while((i=buffer.indexOf('\n'))>=0){
    const line=buffer.slice(0,i).trim();buffer=buffer.slice(i+1);
    if(!line.startsWith('data:')||line==='data: [DONE]')continue;
    let event;try{event=JSON.parse(line.slice(5));}catch{continue;}
    if(event.error)throw Error('El endpoint del adaptador informó de un error: '+String(event.error.message||event.error).slice(0,200));
    const piece=event.choices?.[0]?.delta?.content;if(piece){text+=piece;onEvent({type:'text',text:piece});}
   }
  }
  return text;
 }

 const promise=(async()=>{
  if(!apiUrl)throw Error('Configura EXAMPLE_AGENT_API_URL (por ejemplo Ollama local o una API compatible con OpenAI) o usa el modo demo con `npm start`.');
  onEvent({type:'session',sessionId:request.sessionId});
  onEvent({type:'model',effective:configured,source:'requested'});
  onEvent({type:'status',text:'Consultando '+configured+'…'});
  const history=trim([...load(),{role:'user',content:request.prompt+attached()}]);
  const headers={'Content-Type':'application/json'};
  if(apiKey)headers.Authorization=`Bearer ${apiKey}`;
  const response=await fetch(apiUrl,{method:'POST',headers,signal:controller.signal,body:JSON.stringify({model:configured,stream:true,messages:[
   {role:'system',content:`Eres ${agent} dentro de una sala multiagente RondaDesk. Responde de forma clara y concisa. No tienes herramientas: no digas que has ejecutado acciones.`},...history]})});
  if(!response.ok){
   const detail=(await response.text().catch(()=>'')).slice(0,200);
   throw Error(`El endpoint del adaptador respondió HTTP ${response.status}${detail?': '+detail:''}`);
  }
  let text;
  if(/event-stream/.test(response.headers.get('content-type')||''))text=await readStream(response);
  else{const payload=await response.json();text=payload?.choices?.[0]?.message?.content??payload?.message?.content??'';if(text)onEvent({type:'text',text});}
  if(!text)throw Error('La respuesta del adaptador no contiene texto.');
  // La sala da por leídos los mensajes con «accepted»: solo cuando ya están en el historial guardado.
  save([...history,{role:'assistant',content:text}]);onEvent({type:'accepted'});
  return text;
 })().finally(()=>{clearTimeout(timer);ended=true;});

 const finished=promise.then(()=>{settled=true;return {ok:true};},error=>{settled=true;return {ok:false,error:error?.message||'failed'};});
 return {promise,finished,pending:new Map(),get ended(){return ended;},decide:()=>false,answerQuestion:()=>false,stopTask:async()=>false,cancel(){if(!settled)controller.abort(Error('stopped'));}};
}
