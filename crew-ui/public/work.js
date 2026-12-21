/* Trabajos largos, rondas a la vez y turnos en paralelo en directo. */
(()=>{
 const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
 const room=()=>state?.rooms?.find(item=>item.id===roomId)||null;
 const agentName=id=>state?.agents?.[id]?.name||id;
 const colorVar=id=>state?.agents?.[id]?(id==='specialist'||id==='analyst'?id:state.agents[id].platform||id):'room';
 const elapsed=(from,to=Date.now())=>{const s=Math.max(0,Math.round((to-from)/1000));return s<60?s+' s':s<3600?Math.floor(s/60)+' min '+String(s%60).padStart(2,'0')+' s':Math.floor(s/3600)+' h '+String(Math.floor(s%3600/60)).padStart(2,'0')+' min';};
 const activeStatus=status=>['queued','starting','running','stopping'].includes(status);

 // === Trabajos largos de la conversación ===
 const cache=new Map();let loading=null,timer=null,openLogs=new Set();
 async function load(id){
  if(loading)return loading;
  loading=fetch('/api/jobs?'+new URLSearchParams({roomId:id}),{cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{if(data)cache.set(id,data.jobs||[]);}).catch(()=>{}).finally(()=>{loading=null;});
  return loading;
 }
 function panel(){
  let node=document.getElementById('jobs-work');
  if(!node){const live=document.getElementById('live-turn');if(!live)return null;node=el('section',undefined,'card jobs-work');node.id='jobs-work';node.setAttribute('aria-label','Trabajos largos');live.before(node);}
  return node;
 }
 function render(){
  const current=room(),node=panel();if(!node)return;
  if(!current){node.hidden=true;return;}
  const list=cache.get(current.id)||[],active=list.filter(job=>activeStatus(job.status)),done=list.filter(job=>!activeStatus(job.status));
  node.hidden=!list.length;if(!list.length){node.replaceChildren();return;}
  const historyOpen=node.querySelector('details.jobs-history')?.open;
  node.replaceChildren();
  const head=el('div',undefined,'jobs-head');head.append(el('h3','Trabajos largos'),el('span',active.length?active.length+' en marcha':'Ninguno en marcha','muted'));
  node.append(head);
  if(active.length)node.append(el('p','Siguen aunque termine el turno o cierres la app. Al acabar, el resultado llega a esta conversación y te avisa.','muted'));
  for(const job of active)node.append(card(current,job,true));
  if(done.length){const history=el('details',undefined,'jobs-history');history.open=!!historyOpen;history.append(el('summary','Trabajos terminados ('+done.length+')'));for(const job of done.slice(0,10))history.append(card(current,job,false));node.append(history);}
 }
 function card(current,job,live){
  const item=el('article',undefined,'job-card job-'+job.status);item.style.setProperty('--agent','var(--'+colorVar(job.agent)+')');
  const title=el('div',undefined,'job-title');title.append(el('strong',job.name),el('span',agentName(job.agent)+' · '+job.label,'job-status'));
  item.append(title);
  const meta=[];if(job.startedAt)meta.push((live?'Lleva ':'Duró ')+elapsed(job.startedAt,job.endedAt||Date.now()));else if(job.status==='queued')meta.push('Esperando hueco: hay otros trabajos en marcha');
  if(job.exitCode!==null&&job.status==='failed')meta.push('código '+job.exitCode);
  if(job.outputs?.length)meta.push('Entregará: '+job.outputs.map(o=>o.name).join(', '));
  if(meta.length)item.append(el('p',meta.join(' · '),'muted job-meta'));
  if(job.error)item.append(el('p',job.error,'job-error'));
  if(live&&job.tail){const last=job.tail.split('\n').filter(Boolean).at(-1);if(last)item.append(el('p',last.slice(0,240),'job-last'));}
  const actions=el('div',undefined,'job-actions');
  const logButton=el('button',openLogs.has(job.id)?'Ocultar registro':'Ver registro');logButton.type='button';
  logButton.onclick=async()=>{if(openLogs.has(job.id))openLogs.delete(job.id);else openLogs.add(job.id);render();if(openLogs.has(job.id))await showLog(current.id,job.id);};
  actions.append(logButton);
  if(live){const stop=el('button',job.status==='stopping'?'Deteniendo…':'Detener');stop.type='button';stop.disabled=job.status==='stopping';
   stop.onclick=async()=>{if(!confirm('¿Detener «'+job.name+'»? Lo que ya hizo no se deshace.'))return;stop.disabled=true;try{await post('/api/jobs/stop',{roomId:current.id,id:job.id});await load(current.id);render();}catch(e){notice(e.message);stop.disabled=false;}};actions.append(stop);}
  if(job.messageId&&typeof window.chatJumpToMessage==='function'){const go=el('button','Ver resultado');go.type='button';go.onclick=()=>window.chatJumpToMessage(job.messageId);actions.append(go);}
  item.append(actions);
  if(openLogs.has(job.id)){const pre=el('pre','Cargando registro…','job-log');pre.dataset.job=job.id;item.append(pre);}
  return item;
 }
 async function showLog(id,jobId){
  try{const response=await fetch('/api/jobs/log?'+new URLSearchParams({roomId:id,id:jobId}),{cache:'no-store'});const data=await response.json();const pre=document.querySelector('pre.job-log[data-job="'+jobId+'"]');if(pre){pre.textContent=data.log||'Sin salida todavía.';pre.scrollTop=pre.scrollHeight;}}
  catch{const pre=document.querySelector('pre.job-log[data-job="'+jobId+'"]');if(pre)pre.textContent='No se pudo leer el registro.';}
 }
 // Mientras haya trabajos activos en la conversación abierta, se refresca cada 5 s (y los registros abiertos).
 function schedule(){
  clearTimeout(timer);const current=room();if(!current)return;
  const activeHere=(state.jobs||[]).some(job=>job.roomId===current.id)||(cache.get(current.id)||[]).some(job=>activeStatus(job.status));
  timer=setTimeout(async()=>{const now=room();if(!now||document.hidden){schedule();return;}await load(now.id);render();for(const id of openLogs)await showLog(now.id,id);schedule();},activeHere?5000:30000);
 }
 let lastRoom=null,lastJobsKey='';
 window.workJobsChanged=()=>{
  const current=room();if(!current)return;
  const key=JSON.stringify((state.jobs||[]).filter(job=>job.roomId===current.id).map(job=>[job.id,job.status]));
  if(key!==lastJobsKey){lastJobsKey=key;load(current.id).then(render);}
 };

 // === Rondas a la vez ===
 const parallelKey=id=>'crew-parallel-'+id;
 window.composerParallel=id=>{try{return localStorage.getItem(parallelKey(id))==='1';}catch{return false;}};
 function renderToggle(){
  const composer=document.getElementById('composer');if(!composer)return;
  let box=document.getElementById('parallel-toggle');
  if(!box){
   box=el('label',undefined,'parallel-toggle');box.id='parallel-toggle';
   const input=el('input');input.type='checkbox';input.id='parallel-input';
   input.onchange=()=>{try{if(input.checked)localStorage.setItem(parallelKey(roomId),'1');else localStorage.removeItem(parallelKey(roomId));}catch{}};
   box.append(input,el('span','A la vez'),el('small','cada agente trabaja por su cuenta, sin esperar al anterior','muted'));
   box.title='Varios agentes a la vez: todos empiezan en cuanto envías y no ven las respuestas de los demás hasta su siguiente turno. Útil para encargos independientes («hacedme uno cada uno»).';
   composer.before(box);
  }
  const current=room(),visible=!!current&&!current.agentId&&currentSpace==='room';
  box.hidden=!visible;if(visible)box.querySelector('input').checked=window.composerParallel(current.id);
 }

 // === Turnos a la vez en directo: tarjetas además de la principal ===
 function renderParallelLive(current){
  const main=document.getElementById('live-turn');if(!main)return;
  let holder=document.getElementById('live-parallel');
  if(!holder){holder=el('div',undefined,'live-parallel');holder.id='live-parallel';main.after(holder);}
  const round=current?roomRound(current.id):null,slots=round?.parallel||[];
  holder.hidden=!slots.length;
  const seen=new Set();
  for(const slot of slots){
   if(!slot.live)continue;seen.add(slot.agent);
   let card=holder.querySelector('[data-agent="'+slot.agent+'"]');
   if(!card){card=el('article',undefined,'msg live-turn live-parallel-card');card.dataset.agent=slot.agent;card.append(el('div',undefined,'author'),el('p',undefined,'live-model muted'),el('p',undefined,'live-status'),el('div',undefined,'text'));holder.append(card);}
   card.style.setProperty('--agent','var(--'+colorVar(slot.agent)+')');
   card.querySelector('.author').textContent=agentName(slot.agent)+' · En directo, a la vez';
   card.querySelector('.live-model').textContent=typeof modelLabel==='function'?modelLabel(slot.live.model):(slot.live.model||'');
   const running=(slot.live.tools||[]).filter(t=>t.status==='started').map(t=>t.name);
   card.querySelector('.live-status').textContent=(round.stopping?'Deteniendo…':slot.live.status||'Trabajando')+(running.length?' · '+running.join(', '):'');
   const text=card.querySelector('.text');if(typeof chatLiveMarkdown==='function')chatLiveMarkdown(text,slot.live.text||'');else text.textContent=slot.live.text||'';
  }
  for(const card of [...holder.children])if(!seen.has(card.dataset.agent))card.remove();
 }
 window.renderParallelLive=renderParallelLive;

 // === Aviso de conversación demasiado grande, con «Empezar de cero» ===
 // Cada agente informa al terminar su turno de cuántos tokens relee en cada paso (room.native[agente].context).
 const CONTEXT_WARN_TOKENS=200000,CONTEXT_WARN_RATIO=0.7,CONTEXT_FULL_RATIO=0.85;
 const contextDismissKey=(id,agent)=>'crew-context-dismiss-'+id+'-'+agent;
 const thousands=n=>(Math.round(n/1000)*1000).toLocaleString('es');
 function heavyContexts(current){
  return Object.entries(current?.native||{}).flatMap(([agent,native])=>{
   const c=native?.context;if(!c||!Number.isFinite(c.tokens))return [];
   if(!(c.tokens>=CONTEXT_WARN_TOKENS||c.window&&c.tokens>=c.window*CONTEXT_WARN_RATIO))return [];
   let dismissed=0;try{dismissed=Number(localStorage.getItem(contextDismissKey(current.id,agent)))||0;}catch{}
   // «Ahora no» lo oculta hasta que la conversación crezca otro 25 %.
   return dismissed&&c.tokens<dismissed*1.25?[]:[{agent,tokens:c.tokens,window:c.window||null}];
  });
 }
 let contextKey='';
 function renderContext(current){
  const composer=document.getElementById('composer');if(!composer)return;
  let box=document.getElementById('context-warning');
  if(!box){box=el('section',undefined,'card context-warning');box.id='context-warning';box.setAttribute('aria-label','Conversaciones demasiado grandes');(document.getElementById('parallel-toggle')||composer).before(box);}
  // Vale para salas y conversaciones individuales; fuera de la conversación, #conversation-view ya está oculto.
  const list=current?heavyContexts(current):[];
  const key=(current?.id||'')+'|'+list.map(item=>item.agent+':'+item.tokens).join(',');
  box.hidden=!list.length;if(key===contextKey)return;contextKey=key;box.replaceChildren();
  for(const item of list){
   const name=agentName(item.agent),full=item.window&&item.tokens>=item.window*CONTEXT_FULL_RATIO;
   const row=el('article',undefined,'context-item');row.style.setProperty('--agent','var(--'+colorVar(item.agent)+')');
   row.append(el('strong',full?'La conversación de '+name+' está casi llena':name+' carga una conversación muy grande'));
   row.append(el('p','Relee unos '+thousands(item.tokens)+' tokens en cada paso'+(item.window?' (su máximo es '+thousands(item.window)+')':'')+'. Así gasta mucho más de tu límite y puede despistarse.','muted'));
   const actions=el('div',undefined,'context-actions'),fresh=el('button','Empezar de cero'),later=el('button','Ahora no','secondary');fresh.setAttribute('aria-label','Empezar de cero con '+name);
   fresh.onclick=async()=>{
    if(!confirm('¿Empezar de cero con '+name+' en esta conversación?\n\nRecibirá los mensajes de la sala (los tuyos y las respuestas), pero no el detalle de lo que hizo con sus herramientas: si necesita algo de antes, lo volverá a mirar. Su sesión anterior no se borra.'))return;
    fresh.disabled=later.disabled=true;
    try{await post('/api/native/fresh',{roomId:current.id,agent:item.agent});try{localStorage.removeItem(contextDismissKey(current.id,item.agent));}catch{}notice(name+' empezará de cero en su próximo turno.');contextKey='';await refresh();}
    catch(e){notice(e.message);fresh.disabled=later.disabled=false;}
   };
   later.onclick=()=>{try{localStorage.setItem(contextDismissKey(current.id,item.agent),String(item.tokens));}catch{}contextKey='';renderContext(current);};
   actions.append(fresh,later);row.append(actions);box.append(row);
  }
 }

 const before=window.renderSessions;
 window.renderSessions=current=>{
  before?.(current);
  renderToggle();renderParallelLive(current);renderContext(current);
  if(current&&current.id!==lastRoom){lastRoom=current.id;openLogs=new Set();cache.has(current.id)?render():load(current.id).then(render);}
  else render();
  schedule();
 };
})();
