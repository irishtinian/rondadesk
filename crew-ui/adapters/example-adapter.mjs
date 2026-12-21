// Minimal documented real-agent adapter implementing the RondaDesk `launchNative` contract.
// Works with any OpenAI-compatible HTTP endpoint (local Ollama, LM Studio, vLLM, OpenAI, OpenRouter, etc.).
//
// Environment variables:
//   EXAMPLE_AGENT_API_URL   (e.g. http://127.0.0.1:11434/v1/chat/completions)
//   EXAMPLE_AGENT_MODEL     (e.g. llama3.2, gpt-4o-mini)
//   EXAMPLE_AGENT_API_KEY   (optional for local endpoints like Ollama)
//
// Contract reference: see adapters/ADAPTERS.md.

export function launchExampleAdapter({agent,request,timeoutMs=120000,onEvent,env=process.env}){
 const apiUrl=env.EXAMPLE_AGENT_API_URL||'';
 const model=request.model||env.EXAMPLE_AGENT_MODEL||'llama3.2';
 const apiKey=env.EXAMPLE_AGENT_API_KEY||'';
 const controller=new AbortController();
 let ended=false,settled=false;

 const timer=setTimeout(()=>controller.abort(Error('timeout')),timeoutMs);
 timer.unref?.();

 const promise=(async()=>{
  if(!apiUrl){
   throw Error('Configura EXAMPLE_AGENT_API_URL (por ejemplo Ollama local o una API compatible con OpenAI) o usa el modo demo con `npm start`.');
  }
  onEvent({type:'session',sessionId:request.sessionId});
  onEvent({type:'accepted'});
  onEvent({type:'model',effective:model,source:'example-adapter'});
  onEvent({type:'status',text:`Consultando adaptador de ejemplo (${agent})…`});

  const headers={'Content-Type':'application/json'};
  if(apiKey)headers.Authorization=`Bearer ${apiKey}`;

  const response=await fetch(apiUrl,{
   method:'POST',
   headers,
   signal:controller.signal,
   body:JSON.stringify({
    model,
    stream:false,
    messages:[
     {role:'system',content:`Eres ${agent} dentro de una sala multiagente RondaDesk. Responde de forma clara y concisa.`},
     {role:'user',content:request.prompt},
    ],
   }),
  });

  if(!response.ok){
   const detail=(await response.text().catch(()=>''))?.slice(0,200);
   throw Error(`El endpoint del adaptador respondió HTTP ${response.status}${detail?': '+detail:''}`);
  }
  const payload=await response.json();
  const text=payload?.choices?.[0]?.message?.content??payload?.message?.content??'';
  if(!text)throw Error('La respuesta del adaptador no contiene texto.');

  onEvent({type:'text',text});
  return text;
 })().finally(()=>{
  clearTimeout(timer);
  ended=true;
 });

 const finished=promise.then(
  ()=>{settled=true;return {ok:true};},
  error=>{settled=true;return {ok:false,error:error?.message||'failed'};},
 );

 return {
  promise,
  finished,
  pending:new Map(),
  get ended(){return ended;},
  cancel(){
   if(settled)return;
   controller.abort(Error('stopped'));
  },
 };
}
