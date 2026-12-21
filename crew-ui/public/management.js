let managementKey='',managementProjects=null;
async function loadManagementProjects(){if(managementProjects)return managementProjects;const r=await fetch('/api/projects',{cache:'no-store'});if(!r.ok)throw Error('No se pudo consultar la lista de proyectos.');return managementProjects=(await r.json()).projects;}
function renderManagement(room){
 let box=document.querySelector('#session-management');if(!box){box=document.createElement('details');box.id='session-management';const summary=document.createElement('summary');summary.textContent='Gestionar esta sesión';box.append(summary,document.createElement('div'));document.querySelector('#native-status').after(box);}
 const content=box.lastElementChild;
 const current=roomRound(room.id)?.live||null;
 const ids=room.agentId?[room.agentId]:['openclaw','hermes','codex','claude','gemini'];
 const runs=ids.map(id=>current?.agent===id?current:room.recentRuns?.[id]||[...room.messages].reverse().find(m=>m.agent===id&&m.run)?.run);
 const key=JSON.stringify([room.id,room.projects,room.modes,room.closedAt,room.native,!!roomRound(room.id),runs.map(r=>[r?.id,r?.management,r?.model,r?.status])]);if(key===managementKey)return;managementKey=key;content.replaceChildren();
 const el=settingsElement;
 for(let i=0;i<ids.length;i++){
  const id=ids[i],run=runs[i],m=run?.management||{},card=el('article',undefined,'claw-card');card.append(el('h3',state.agents[id].name));
  card.append(el('p',run&&current&&run.id===current.id?'Datos del turno en curso':run?'Último turno: '+new Date(run.endedAt||run.startedAt).toLocaleString('es'):'Todavía no hay datos nativos de esta sesión.'));
  card.append(el('p','Carpeta: '+(m.cwd||room.native?.[id]?.workspace||room.projects?.[id]||'Se confirmará al iniciar el próximo turno')));
  if(run?.model)card.append(el('p',modelLabel(run.model)));
  if(m.profile)card.append(el('p','Perfil: '+m.profile));
  if(m.permissionMode)card.append(el('p','Permisos informados: '+m.permissionMode+(m.sandbox?' · '+m.sandbox:'')));
  if(m.reasoningEffort)card.append(el('p','Esfuerzo: '+m.reasoningEffort));
  if(m.contextTokens!==undefined)card.append(el('p','Tokens del último contexto informado: '+m.contextTokens.toLocaleString('es')+(m.contextWindow?' / '+m.contextWindow.toLocaleString('es'):'')));
  for(const [field,label] of [['toolsCount','Herramientas cargadas'],['skillsCount','Skills cargadas'],['turns','Turnos internos'],['denialsCount','Operaciones denegadas']])if(m[field]!==undefined)card.append(el('p',label+': '+m[field]));
  if(m.durationMs!==undefined)card.append(el('p','Duración informada: '+Math.round(m.durationMs/1000)+' s'));
  if(m.toolsets?.length){const detail=el('details');detail.append(el('summary','Grupos de herramientas habilitados'),el('p',m.toolsets.join(', ')));card.append(detail);}
  if(m.connectors){const detail=el('details');detail.append(el('summary','Conectores al iniciar el turno · '+m.connectors.length));for(const c of m.connectors)detail.append(el('p',c.name+' · '+c.status));card.append(detail);}
  if(['claude','codex','gemini'].includes(id)){
   const button=el('button','Elegir proyecto');button.type='button';button.disabled=!!room.native?.[id]||!!room.closedAt||!!roomRound(room.id);
   button.onclick=async()=>{button.disabled=true;try{const projects=await loadManagementProjects();if(document.querySelector('#session-management')?.lastElementChild!==content||!card.isConnected)return;const label=el('label','Proyecto de '+state.agents[id].name),select=el('select');select.setAttribute('aria-label','Proyecto de '+state.agents[id].name);for(const p of [{id:'',name:'Workspace propio de RondaDesk'},...projects]){const option=el('option',p.name);option.value=p.id;select.append(option);}select.value=room.projects?.[id]||'';label.append(select);const save=el('button','Usar proyecto');save.type='button';save.onclick=async()=>{save.disabled=true;try{await post('/api/rooms/project',{roomId:room.id,agent:id,project:select.value});managementKey='';await refresh();notice('Proyecto guardado para esta sesión.');}catch(e){notice(e.message);save.disabled=false;}};button.replaceWith(label,save);}catch(e){notice(e.message);button.disabled=false;}};
   card.append(button,el('p','Se elige antes del primer turno. Para cambiarlo después, crea una sesión nueva. Se aplicarán las instrucciones y ajustes nativos de ese proyecto.'));
  }
  if(id==='gemini'){
   const label=el('label','Modo de ejecución de Gemini'),select=el('select');select.setAttribute('aria-label','Modo de ejecución de Gemini');
   for(const [value,text] of [['auto','Sin pedir permisos (auto)'],['accept-edits','Preguntar solo en acciones irreversibles (accept-edits)'],['plan','Planificar sin editar archivos (plan)']]){const option=el('option',text);option.value=value;select.append(option);}
   select.value=room.modes?.gemini||state.agents.gemini?.defaultMode||'accept-edits';select.disabled=!!room.closedAt||!!roomRound(room.id);
   select.onchange=async()=>{select.disabled=true;try{await post('/api/rooms/mode',{roomId:room.id,agent:'gemini',mode:select.value});managementKey='';await refresh();notice('Modo de Gemini guardado para el próximo turno.');}catch(e){notice(e.message);managementKey='';renderManagement(room);}};
   label.append(select);card.append(label,el('p','Se aplica a partir del próximo turno de esta sesión. El modo inicial se define con RONDADESK_GEMINI_MODE.'));
  }
  content.append(card);
 }
 content.append(el('p','Solo se muestran datos que el runtime haya comunicado. Un conector cargado no garantiza que todas sus operaciones funcionen. No se estiman costes de suscripciones.','muted'));
}
const beforeManagementRender=window.renderSessions;
window.renderSessions=room=>{beforeManagementRender?.(room);renderManagement(room);};
events.addEventListener('message',()=>{const room=state?.rooms.find(r=>r.id===roomId);if(room)renderManagement(room);});
