function renderLive(room){
 const holder=document.querySelector('#live-turn');
 const live=roomRound(room.id)?.live||null;
 if(!live){holder.hidden=true;holder.replaceChildren();return;}
 const agentColorVar=id=>state.agents[id]?(id==='specialist'||id==='analyst'?id:state.agents[id].platform||id):'room';
 holder.hidden=false;holder.style.setProperty('--agent','var(--'+agentColorVar(live.agent)+')');
 let title=holder.querySelector('.author'),model=holder.querySelector('.live-model'),status=holder.querySelector('.live-status'),tools=holder.querySelector('.live-tools'),thought=holder.querySelector('.live-thought'),text=holder.querySelector('.text');
 if(!title){title=document.createElement('div');title.className='author';model=document.createElement('p');model.className='live-model muted';status=document.createElement('p');status.className='live-status';status.setAttribute('role','status');tools=document.createElement('ul');tools.className='live-tools';tools.setAttribute('aria-label','Herramientas del turno');thought=document.createElement('details');thought.className='live-thought';thought.hidden=true;const summary=document.createElement('summary');summary.textContent='Razonamiento';const thoughtBody=document.createElement('div');thoughtBody.className='thought-text';thought.append(summary,thoughtBody);text=document.createElement('div');text.className='text';holder.append(title,model,status,tools,thought,text);}
 title.textContent=(state.agents[live.agent]?.name||live.agent)+' · En directo';
 model.textContent=modelLabel(live.model);
 status.textContent=roomRound(room.id)?.stopping?'Deteniendo…':live.status;
 const thoughtText=typeof live.thought==='string'?live.thought:'';thought.hidden=!thoughtText;if(thoughtText){const thoughtBody=thought.querySelector('.thought-text');if(thoughtBody&&thoughtBody.textContent!==thoughtText)thoughtBody.textContent=thoughtText;}
 const key=JSON.stringify(live.tools);
 if(tools.dataset.key!==key){tools.dataset.key=key;tools.replaceChildren();const all=live.tools||[],visible=[...all.filter(t=>t.status==='started'),...all.filter(t=>t.status!=='started').slice(-3)];for(const tool of visible){const li=document.createElement('li');li.className=tool.status;li.textContent=({commandExecution:'Terminal',Bash:'Terminal',bash:'Terminal',terminal:'Terminal',webSearch:'Búsqueda web',WebFetch:'Consulta web',Read:'Lectura de archivo',fileChange:'Cambio de archivos'}[tool.name]||tool.name)+' · '+({started:'En curso',completed:'Terminada',failed:'Falló',error:'Finalizó con incidencias',interrupted:'Interrumpida'}[tool.status]||tool.status);tools.append(li);}if(all.length>visible.length){const li=document.createElement('li');li.textContent='+'+(all.length-visible.length)+' herramientas anteriores en el historial';tools.append(li);}}
 if(typeof chatLiveMarkdown==='function')chatLiveMarkdown(text,live.text);else if(text.textContent!==live.text)text.textContent=live.text||'';
}
const renderBeforeLive=window.renderSessions;
window.renderSessions=room=>{renderBeforeLive?.(room);renderLive(room);window.studioRenderRound?.(room);};
window.__crewSseConnected=false;
const events=new EventSource('/api/events');
events.onmessage=event=>{
 if(!state)return;
 let snapshot;try{snapshot=JSON.parse(event.data);}catch{return;}
 if(!Array.isArray(snapshot?.rounds))return;
 const roundKey=()=>JSON.stringify(activeRounds().map(r=>[r.roomId,r.live?.id,r.queue?.length,(r.parallel||[]).map(p=>p.live?.id)]));
 const previous=roundKey();state.rounds=snapshot.rounds;state.concurrency=snapshot.concurrency;state.jobs=snapshot.jobs||[];window.workJobsChanged?.();
 const room=state.rooms.find(r=>r.id===roomId);if(room){renderLive(room);window.renderParallelLive?.(room);window.studioRenderRound?.(room);}
 if(previous!==roundKey())refresh();
};
events.onopen=()=>{window.__crewSseConnected=true;refresh();};
events.onerror=()=>{window.__crewSseConnected=false;const holder=document.querySelector('#live-turn .live-status');if(holder)holder.textContent='Reconectando la vista en directo…';};
function renderBackground(room){
 let panel=document.querySelector('#background-work');if(!panel){panel=document.createElement('section');panel.id='background-work';panel.className='card';document.querySelector('#live-turn').before(panel);}
 const workers=(state.backgroundWorkers||[]).filter(w=>w.roomId===room.id),runs=room.backgroundRuns||[];
 const key=JSON.stringify([workers,runs,roomRound(room.id)?.live?.id]);if(panel.dataset.key===key)return;panel.dataset.key=key;
 panel.hidden=!workers.length&&!runs.length&&!['hermes','analyst'].includes(room.agentId);const historyOpen=panel.querySelector('details')?.open;panel.replaceChildren();
 const el=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
 panel.append(el('h3','Subagentes de Hermes'),el('p','Delegaciones en segundo plano de esta sesión. No incluye trabajos de Telegram.'));
 const liveStatus=s=>['running','finalizing','stalling'].includes(s);
 const labels={running:'Trabajando',finalizing:'Terminando',stalling:'Sin progreso reciente',completed:'Terminado',failed:'Falló',error:'Finalizó con incidencias',interrupted:'Interrumpido',cancelled:'Detenido',unknown:'Resultado no confirmado',stalled:'Sin progreso'};
 const all=runs.flatMap(run=>run.tasks.map(task=>({run,task})));
 if(!all.some(x=>liveStatus(x.task.status)))panel.append(el('p','No hay subagentes activos en esta sesión.'));
 const history=document.createElement('details');history.open=!!historyOpen;history.append(el('summary','Delegaciones anteriores'));
 for(const {run,task} of all){
  const resultStatus=task.result?.results?.length&&task.result.results.every(r=>r.status==='interrupted')?'interrupted':task.status;
  const live=liveStatus(task.status),connected=workers.some(w=>w.id===run.id)||(roomRound(room.id)?.live?.id===run.id);
  const card=el('article','');card.className='claw-card';card.append(el('h4',(state.agents[run.agent]?.name||run.agent)+' · '+(labels[resultStatus]||resultStatus)),el('p',task.goal));
  if(task.model)card.append(el('p','Modelo solicitado: '+task.model));
  for(const child of task.children||[]){if((task.children?.length||0)>1)card.append(el('p',child.label+': '+child.goal));if(live)card.append(el('p',child.tool?'Herramienta en curso: '+child.tool:'Sin herramienta activa informada'));}
  card.append(el('small','Actualizado: '+new Date(task.updatedAt).toLocaleTimeString('es')));
  if(live){const button=el('button',task.stopping?'Detención solicitada…':task.children?.length>1?'Detener este grupo':'Detener subagente');button.disabled=!connected||task.stopping;
   button.onclick=async()=>{if(!confirm(task.children?.length>1?'Se detendrán todos los subagentes de este grupo. Las otras delegaciones continuarán. ¿Continuar?':'¿Detener esta delegación? Las acciones ya realizadas no se deshacen.'))return;button.disabled=true;try{await post('/api/subagents/stop',{roomId:room.id,runId:run.id,jobId:task.id});await refresh();}catch(e){notice(e.message);await refresh();}};card.append(button);if(task.stopping)card.append(el('p','Esperando que Hermes confirme el final.'));
   panel.append(card);
  }else history.append(card);
 }
 if(history.children.length>1)panel.append(history);
 for(const worker of workers){const line=el('p','Puedes salir de esta pantalla; los resultados llegarán a esta sesión.'),button=el('button',worker.stopping?'Deteniendo…':'Detener todos los trabajos de este turno');button.disabled=worker.stopping;button.onclick=async()=>{if(!confirm('¿Detener todos los trabajos de Hermes de este turno?'))return;button.disabled=true;try{await post('/api/background/stop',{roomId:room.id,runId:worker.id});await refresh();}catch(e){notice(e.message);button.disabled=false;}};panel.append(line,button);}
}
const renderBeforeBackground=window.renderSessions;
window.renderSessions=room=>{renderBeforeBackground?.(room);renderBackground(room);};
