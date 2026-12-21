const spaceInfo={
 openclaw:{title:'OpenClaw',tag:'TUS AGENTES',description:'Habla con Atlas o Atlas, con su identidad, memoria y herramientas habituales.',prompts:['Ayúdame a ordenar mis prioridades.','Cuestiona este plan antes de ejecutarlo.']},
 hermes:{title:'Hermes',tag:'TUS AGENTES',description:'Elige un agente con chat directo. Cada perfil conserva su identidad y capacidades.',prompts:['Explora distintas maneras de resolver esto.','Encuentra los supuestos que debería comprobar.']},
 codex:{title:'OpenAI · Codex',tag:'IDEAS Y TRABAJO TÉCNICO',description:'Tu cuenta ChatGPT mediante Codex. Acceso total, sin aprobaciones: puede modificar archivos y ejecutar comandos sin pedir confirmación. Los chats de ChatGPT no se importan.',prompts:['Revisa este código y explícame los riesgos.','Convierte esta idea en pasos pequeños.']},
 claude:{title:'Claude Code',tag:'ESCRIBIR Y REVISAR',description:'Tu cuenta Claude mediante Claude Code. Conserva su modo configurado dontAsk: ejecuta herramientas permitidas sin preguntas de permiso; las operaciones no permitidas por sus reglas se deniegan.',prompts:['Revisa este texto para que sea claro y directo.','¿Qué ángulo estoy pasando por alto?']},
 antigravity:{title:'Gemini',tag:'GOOGLE AI ULTRA · ANTIGRAVITY',description:'Tu cuenta de Google mediante Antigravity. Acceso total sin aprobaciones (modo auto; puedes cambiar a plan o accept-edits en Opciones). Incluye búsqueda web, generación de imágenes, Gems y Canvas. Los chats de la app Gemini no se importan.',prompts:['Genera una imagen de ','Investiga a fondo (Deep Research) sobre ','Dame una segunda opinión sobre este plan.','Explícame este error y cómo comprobar la causa.']}
};
// El botón «Gemini» nombra al agente; su espacio, como los demás, se identifica por la plataforma.
const spaceAlias={gemini:'antigravity'};
let navBusy=false,toolSession=null,reports=[],terminal=null,fit=null,terminalSocket=null,terminalId=null;
const terminalDocument=new Proxy(document,{get(target,key){if(key==='createElement')return (tag,...args)=>{const el=target.createElement(tag,...args);if(tag.toLowerCase()==='style')el.nonce=document.querySelector('meta[name="terminal-style-nonce"]').content;return el;};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
function openTerminalWithStyles(term,element){
 // xterm's viewport uses window.document even with documentOverride.
 // Limit the nonce hook to this synchronous trusted constructor, then restore it.
 const create=document.createElement;
 document.createElement=function(tag,...args){const el=create.call(this,tag,...args);if(tag.toLowerCase()==='style')el.nonce=document.querySelector('meta[name="terminal-style-nonce"]').content;return el;};
 try{term.open(element);}finally{document.createElement=create;}
}
// --- Ubicación (espacio + sesión): historial del navegador y recuerdo entre recargas ---
// Cada cambio hecho por el usuario añade UNA entrada (pushState); los repintados solo corrigen la entrada actual (replaceState).
// La URL lleva ?room=<id> para que una recarga o una pestaña descartada por Android vuelva a la misma sesión.
// Inicio no lleva nada en la URL: abrir la app en «/» muestra Inicio. Tablero, Reportes y Terminal llevan ?view=<vista> para que una recarga vuelva a ellas.
const LOCATION_KEY='crew-lab-location',toolViews=['board','reports','terminal','files'];
const plainView=view=>view==='home'||toolViews.includes(view);
const startParams=new URL(location.href).searchParams;
let currentView=startParams.get('room')?'room':toolViews.includes(startParams.get('view'))?startParams.get('view'):'home',locationReady=false,restoreTimer=null;
// Última sesión en la que estuvo el usuario (tarjeta «Continuar» de Inicio): la recordada al cargar y, después, cada sesión que se abre.
let lastRoomId=(()=>{try{const saved=JSON.parse(localStorage.getItem(LOCATION_KEY));return (saved&&'lastRoomId' in saved?saved.lastRoomId:saved?.roomId)||null;}catch{return null;}})();
const currentLocation=()=>({crew:1,view:currentView,agentId:currentSpace==='room'?null:currentSpace,roomId});
const locationKey=loc=>!loc?.crew?'':plainView(loc.view)?loc.view:loc.view+'|'+(loc.roomId||'');
function locationUrl(loc){const url=new URL(location.href);if(loc.roomId&&!plainView(loc.view))url.searchParams.set('room',loc.roomId);else url.searchParams.delete('room');if(toolViews.includes(loc.view))url.searchParams.set('view',loc.view);else url.searchParams.delete('view');return url.pathname+url.search+url.hash;}
window.recordLocation=(mode='replace')=>{
 if(!locationReady||!state||mode==='none')return;
 const loc=currentLocation();
 if(!plainView(loc.view))lastRoomId=loc.roomId;
 try{localStorage.setItem(LOCATION_KEY,JSON.stringify({...loc,lastRoomId}));}catch{}
 if(locationKey(history.state)===locationKey(loc))return;
 try{history[mode==='push'?'pushState':'replaceState'](loc,'',locationUrl(loc));}catch{}
};
// Muestra una sola vista y marca su botón. Con Inicio visible, la conversación entera (dock y flotantes incluidos) queda oculta.
function showView(space){
 $('#home-view').hidden=space!=='home';$('#conversation-view').hidden=plainView(space);$('#reports-view').hidden=space!=='reports';$('#terminal-view').hidden=space!=='terminal';$('#files-view').hidden=space!=='files';$('#board-view').hidden=space!=='board';
 document.documentElement.classList.toggle('crew-home',space==='home');document.documentElement.classList.toggle('crew-chat',!plainView(space));
 const mark=(button,on)=>{if(on)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');};
 document.querySelectorAll('[data-space]').forEach(b=>mark(b,(spaceAlias[b.dataset.space]||b.dataset.space)===space));
 // En la barra inferior los espacios de agente se agrupan en «Agentes», y Reportes y Terminal en «Más».
 mark($('#nav-agents-open'),!!spaceInfo[space]);mark($('#nav-more-open'),space==='reports'||space==='terminal'||space==='files');
}
async function navigateSpace(space, participant, preferredRoomId, historyMode='push'){
 space=spaceAlias[space]||space;
 if(!state||navBusy)return false;
 if((recorder?.state==='recording'||$('#record').disabled)){notice('Termina el dictado antes de cambiar de espacio.');return false;}
 navBusy=true;
 try{
  if(spaceInfo[space]||space==='room'){
   const agentId=space==='room'?null:participant||Object.keys(state.agents).find(id=>state.agents[id].platform===space);
   if(space!=='room'&&(!agentId||state.agents[agentId]?.platform!==space))throw Error('Agente no disponible.');
   const scoped=state.rooms.filter(r=>space==='room'?!r.agentId:r.agentId===agentId);let room=preferredRoomId?scoped.find(r=>r.id===preferredRoomId):(scoped.find(r=>!r.closedAt)||scoped[0]);
   if(preferredRoomId&&!room)throw Error('No se pudo abrir esa sala. Actualiza y selecciónala en el historial.');
   if(!room){const created=await post('/api/rooms',{title:space==='room'?'Nueva sala':'Conversación con '+state.agents[agentId].name,agentId});await refresh();room=state.rooms.find(r=>r.id===created.id);}
   currentSpace=agentId||'room';roomId=room.id;currentView=space;window.recordLocation(historyMode);selected=new Set(space==='room'?['openclaw','hermes','claude','codex']:[agentId]);renderKey='';
   $('#draft').value=localStorage.getItem('crew-draft-'+roomId)||'';
   $('#participants').hidden=space!=='room';$('.help').hidden=space!=='room';
   const intro=$('#space-intro');intro.replaceChildren();intro.hidden=space==='room';
   if(spaceInfo[space]){const info=spaceInfo[space];intro.style.setProperty('--agent','var(--'+space+')');const tag=document.createElement('p');tag.className='eyebrow';tag.textContent=info.tag;const title=document.createElement('h1');title.textContent=info.title;const description=document.createElement('p');description.className='muted';description.textContent=info.description;const prompts=document.createElement('div');prompts.className='prompt-ideas';for(const idea of info.prompts){const b=document.createElement('button');b.textContent=idea;b.onclick=()=>{$('#draft').value=idea;$('#draft').dispatchEvent(new Event('input'));$('#draft').focus();};prompts.append(b);}intro.append(tag,title,description);
    const chooser=document.createElement('div');chooser.className='agent-chooser';
    for(const [id,a] of Object.entries(state.agents).filter(([,a])=>a.platform===space)){
     const b=document.createElement('button');b.textContent=a.name+' · '+a.detail;b.setAttribute('aria-pressed',id===agentId);b.disabled=!a.available;b.onclick=()=>navigateSpace(space,id);chooser.append(b);
    }
    intro.append(chooser,prompts);if(space==='hermes'){const warning=document.createElement('p');warning.className='muted';warning.textContent='Los trabajos en segundo plano continúan al terminar la respuesta. El resultado vuelve a esta sesión. Mantén el PC encendido.';intro.append(warning);}
    if(['openclaw','hermes'].includes(space)){
     const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='En segundo plano y reportes · solo lectura';details.append(summary);
     const items=(state.background||[]).filter(a=>a.platform===space);
     for(const a of items){const p=document.createElement('p');p.textContent=a.name+' — '+a.detail;details.append(p);}
     const stamp=document.createElement('p');stamp.className='muted';stamp.textContent=(items.length?'':'No se han identificado otros agentes sin chat. ')+'Inventario revisado: '+state.inventoryCheckedAt+'. Las tareas programadas no son agentes independientes.';details.append(stamp);intro.append(details);
    }}
   render();
  }
  showView(space);window.boardVisibilityChanged?.(space==='board');
  if(plainView(space)){currentView=space;window.recordLocation(historyMode);}
  if(space==='home'){window.homeRender();window.scrollTo(0,0);}
  if(space==='board')await window.openBoardView?.();
  if(space==='reports')await loadReports();
  if(space==='files')await window.loadPcFiles?.();
  if(space==='terminal'){await listTerminals();requestAnimationFrame(()=>fit?.fit());}
 }catch(e){notice(e.message);$('#reports-status').textContent=e.message;$('#terminal-status').textContent=e.message;return false;}
 finally{navBusy=false;}
 return true;
}
document.querySelectorAll('[data-space]').forEach(b=>b.onclick=()=>{b.closest('dialog')?.close();void navigateSpace(b.dataset.space);});
async function toolsFetch(path,body){
 const mutation=body!==undefined;
 const response=await fetch('/api/v1/'+path,{method:mutation?'POST':'GET',headers:mutation?{'Content-Type':'application/json','X-Crew-CSRF':state.csrf,'X-CSRF-Token':toolSession?.csrfToken||'','X-RondaDesk-Intent':'mutation'}:{},body:mutation?JSON.stringify(body):undefined,cache:'no-store'});
 const data=await response.json();if(!response.ok){if(response.status===401)toolSession=null;throw Error(data.message||data.error?.message||(typeof data.error==='string'?data.error:'No se pudo completar la solicitud.'));}return data;
}
async function ensureTools(){if(!toolSession)toolSession=await toolsFetch('session/bootstrap',{});}
async function loadReports(){try{$('#reports-status').textContent='Cargando informes…';await ensureTools();reports=(await toolsFetch('reports')).items;renderReports();}catch(e){$('#reports-status').textContent='No se pudieron cargar los reportes: '+e.message;}}
function renderReports(){const search=$('#report-search').value.toLocaleLowerCase('es'),kind=$('#report-filter').value;const filtered=reports.filter(r=>(!kind||r.reportKind===kind)&&[r.title,r.summary,r.source].join(' ').toLocaleLowerCase('es').includes(search));$('#reports-status').textContent=filtered.length+' informes';$('#report-list').replaceChildren();for(const report of filtered){const details=document.createElement('details');details.className='report-card';const summary=document.createElement('summary');const title=document.createElement('strong');title.textContent=report.title;const meta=document.createElement('p');meta.className='muted';meta.textContent=[report.scoutLabel||report.source,report.createdAt?new Date(report.createdAt).toLocaleDateString('es'):null].filter(Boolean).join(' · ');summary.append(title,meta);const actions=document.createElement('div');actions.className='report-actions';const copyBtn=document.createElement('button');copyBtn.type='button';copyBtn.textContent='Copiar informe';copyBtn.onclick=()=>{if(typeof chatCopy==='function')void chatCopy(copyBtn,report.content||'');else navigator.clipboard?.writeText(report.content||'');};const discussBtn=document.createElement('button');discussBtn.type='button';discussBtn.className='primary';discussBtn.textContent='Comentar en Sala';discussBtn.onclick=async()=>{const ok=await navigateSpace('room');if(!ok)return;const draft=$('#draft');if(!draft)return;const excerpt=String(report.content||'').trim().slice(0,2200);draft.value='Sobre el informe «'+report.title+'»:\n\n'+excerpt+'\n\n¿Qué conclusiones o acciones destacarías?';draft.dispatchEvent(new Event('input',{bubbles:true}));draft.focus();notice('Informe preparado en el borrador de la sala.');};actions.append(copyBtn,discussBtn);const content=document.createElement('div');content.className='report-content';if(typeof chatMarkdown==='function'){content.className='report-content md';chatMarkdown(content,report.content||'');window.studioHighlightContainer?.(content);}else content.textContent=report.content||'';details.append(summary,actions,content);$('#report-list').append(details);}}
$('#report-search').oninput=renderReports;$('#report-filter').onchange=renderReports;
async function listTerminals(){await ensureTools();const data=await toolsFetch('terminal/sessions');$('#terminal-sessions').replaceChildren();for(const session of data.items.filter(s=>s.profile==='shell'&&!s.exited)){const b=document.createElement('button');b.textContent='Retomar terminal · '+new Date(session.createdAt).toLocaleTimeString('es');b.onclick=()=>openTerminal(session.id);$('#terminal-sessions').append(b);}}
async function openTerminal(sessionId){
 try{$('#terminal-open').disabled=true;$('#terminal-status').textContent='Confirmando tu identidad…';await ensureTools();await toolsFetch('session/step-up',{});const ticket=await toolsFetch('terminal/ticket',{profile:'shell',...(sessionId?{sessionId}:{})});terminalSocket?.close();terminal?.dispose();terminal=new Terminal({documentOverride:terminalDocument,convertEol:false,fontSize:14,fontFamily:'ui-monospace, monospace',theme:{background:'#18191d',foreground:'#f0f0f3'},scrollback:3000});fit=new FitAddon.FitAddon();terminal.loadAddon(fit);$('#terminal-screen').replaceChildren();openTerminalWithStyles(terminal,$('#terminal-screen'));fit.fit();const socket=new WebSocket(location.origin.replace(/^http/,'ws')+'/api/v1/terminal/attach?ticket='+encodeURIComponent(ticket.ticket));terminalSocket=socket;
 socket.onmessage=event=>{if(terminalSocket!==socket)return;const data=JSON.parse(event.data);if(data.type==='output')terminal.write(data.data);if(data.type==='ready'){terminalId=data.sessionId;localStorage.setItem('crew-terminal-session',terminalId);$('#terminal-close').disabled=false;$('#terminal-status').textContent='Terminal conectada al PC';socket.send(JSON.stringify({type:'resize',cols:terminal.cols,rows:terminal.rows}));}if(['error','detached','exit'].includes(data.type))$('#terminal-status').textContent=data.message||data.reason||'La sesión terminó.';};
 socket.onclose=()=>{if(terminalSocket===socket)$('#terminal-status').textContent='Desconectado. Puedes retomar la sesión.';};socket.onerror=()=>{$('#terminal-status').textContent='No se pudo conectar la terminal. Vuelve a confirmar tu identidad.';};terminal.onData(data=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'input',data}));});terminal.focus();
 }catch(e){$('#terminal-status').textContent=e.message;}finally{$('#terminal-open').disabled=false;}
}
$('#terminal-open').onclick=()=>openTerminal();
$('#terminal-close').onclick=async()=>{try{if(!terminalId)return;await toolsFetch('terminal/sessions/'+terminalId,{});const closingSocket=terminalSocket;terminalSocket=null;closingSocket?.close();terminalId=null;$('#terminal-close').disabled=true;$('#terminal-status').textContent='Sesión cerrada.';await listTerminals();}catch(e){$('#terminal-status').textContent=e.message;}};
document.querySelectorAll('[data-key]').forEach(b=>b.onclick=()=>{const data={escape:'\x1b',tab:'\t',interrupt:'\x03',up:'\x1b[A',down:'\x1b[B'}[b.dataset.key];if(terminalSocket?.readyState===WebSocket.OPEN){terminalSocket.send(JSON.stringify({type:'input',data}));terminal.focus();}});
window.addEventListener('resize',()=>{if(!$('#terminal-view').hidden&&fit){fit.fit();if(terminalSocket?.readyState===WebSocket.OPEN)terminalSocket.send(JSON.stringify({type:'resize',cols:terminal.cols,rows:terminal.rows}));}});
// El service worker (sw.js) solo recibe lo que Android comparte hacia la app; nunca guarda en caché conversaciones ni datos de la API.
// Se comprueba si hay versión nueva en cada carga y cada vez que la app vuelve a primer plano (una PWA instalada puede pasar días sin recargar).
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).then(registration=>document.addEventListener('visibilitychange',()=>{if(!document.hidden)registration.update().catch(()=>{});})).catch(()=>{});


// Notification links reopen exactly their conversation, including individual-agent tabs.
window.openRoomLink=async(historyMode='replace')=>{
 const targetId=new URL(location.href).searchParams.get('room');
 if(!targetId)return;
 const target=state?.rooms.find(room=>room.id===targetId);
 if(!target){notice('Esa conversación ya no está disponible.');return;}
 const platform=target.agentId?state.agents[target.agentId]?.platform:'room';
 if(!platform)return;
 await navigateSpace(platform,target.agentId||null,target.id,historyMode);
};
const roomPlatform=room=>room.agentId?state.agents[room.agentId]?.platform:'room';
// Arranque: con ?room= (aviso, recarga o pestaña restaurada) se abre esa sesión; con ?view= esa herramienta; sin ellos, la app abre en Inicio.
window.restoreStartLocation=async()=>{
 try{
  if(new URL(location.href).searchParams.get('room'))await window.openRoomLink('none');
  else await navigateSpace(currentView,undefined,undefined,'none');
 }finally{locationReady=true;window.recordLocation('replace');}
 // Atajos y contenido compartido pueden crear una sesión y refrescar el estado: esperan a que termine esta primera carga.
 void refreshFlight.then(startExtras);
};
// Atrás/Adelante: vuelve a la entrada guardada sin crear entradas nuevas. Los <dialog> los cierra el navegador antes de llegar aquí.
async function restoreLocation(loc){
 if(!state)return;
 if(navBusy){clearTimeout(restoreTimer);restoreTimer=setTimeout(()=>void restoreLocation(history.state),120);return;}
 try{
  if(!loc?.crew)await window.openRoomLink('none');
  else if(plainView(loc.view))await navigateSpace(loc.view,undefined,undefined,'none');
  else{
   const room=state.rooms.find(item=>item.id===loc.roomId),platform=room&&roomPlatform(room);
   if(!platform){notice('Esa sesión ya no existe. Has vuelto a Sala.');await navigateSpace('room',null,undefined,'none');}
   else if(currentView===platform&&currentSpace===(room.agentId||'room'))selectSession(room.id,'none');
   else await navigateSpace(platform,room.agentId||null,room.id,'none');
  }
 }finally{window.recordLocation('replace');}
}
window.addEventListener('popstate',event=>{if(state&&locationReady)void restoreLocation(event.state);});

// === inicio ===
// Vista «Inicio»: resumen de lo pendiente, lo que está en marcha, el equipo y las sesiones recientes.
// Solo lee `state` (/api/state); cada bloque se repinta únicamente si cambia su clave de contenido.
const homeEl=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
const homeOpenRoom=room=>void navigateSpace(roomPlatform(room)||'room',room.agentId||null,room.id);
const homeAgentName=id=>state.agents[id]?.name||id||'Agente';
const homeRoomWith=room=>room.agentId?homeAgentName(room.agentId):'Sala';
const homeRoomTime=room=>room.lastMessageAt??room.createdAt??0;
function homeGreeting(now){const hour=now.getHours();return hour>=6&&hour<12?'Buenos días':hour>=12&&hour<21?'Buenas tardes':'Buenas noches';}
// Hora relativa mientras es reciente; después, «ayer» o la fecha.
function homeWhen(time,now){
 if(!time)return '';
 const minutes=Math.floor((now-time)/60000);
 if(minutes<1)return 'ahora';if(minutes<60)return 'hace '+minutes+' min';
 const date=new Date(time),days=Math.round((new Date(now.getFullYear(),now.getMonth(),now.getDate())-new Date(date.getFullYear(),date.getMonth(),date.getDate()))/86400000);
 if(days<=0)return 'hace '+Math.floor(minutes/60)+' h';if(days===1)return 'ayer';
 return date.toLocaleDateString('es',{day:'numeric',month:'short',...(date.getFullYear()===now.getFullYear()?{}:{year:'numeric'})});
}
// Tarjeta táctil: título, detalle y una clave estable para devolver el foco tras un repintado.
function homeCard(key,title,detail,action,className){
 const card=homeEl('button','home-card'+(className?' '+className:''));card.type='button';card.dataset.homeKey=key;
 card.append(homeEl('strong','',title));if(detail)card.append(homeEl('span','',detail));card.onclick=action;return card;
}
function homeSection(id,key,build){
 const section=$('#'+id);if(section.dataset.key===key)return;section.dataset.key=key;
 const focused=section.contains(document.activeElement)?document.activeElement.dataset.homeKey:null;
 section.replaceChildren();build(section);
 if(focused)[...section.querySelectorAll('[data-home-key]')].find(node=>node.dataset.homeKey===focused)?.focus({preventScroll:true});
}
// Todo lo que espera una decisión tuya: solicitudes de los agentes, invitaciones propuestas y encargos pausados.
function homeAttentionItems(){
 const items=[];
 for(const item of state.pending||[]){const room=state.rooms.find(r=>r.id===item.roomId);if(room)items.push({key:'pending:'+item.id,title:homeAgentName(item.agent)+(item.kind==='question'?' te pregunta':' pide aprobación'),detail:[item.title,room.title].filter(Boolean).join(' · '),room});}
 for(const room of state.rooms)if(!room.closedAt)for(const invite of room.invitations||[])if(invite.status==='pending')items.push({key:'invite:'+invite.id,title:homeAgentName(invite.author)+' propone invitar a '+homeAgentName(invite.target),detail:room.title,room});
 for(const flow of state.workflows||[])if(flow.status==='paused'){const room=state.rooms.find(r=>r.id===flow.authorRoomId);if(room)items.push({key:'flow:'+flow.id,title:'Encargo pausado antes de la revisión',detail:flow.title||room.title,room});}
 return items;
}
function homeWorkingItems(){
 return workingRooms().map(id=>{
  const room=state.rooms.find(r=>r.id===id);if(!room)return null;
  const active=roomRound(id),background=(state.backgroundWorkers||[]).filter(worker=>worker.roomId===id);
  const detail=active?homeAgentName(active.agent)+(active.stopping?' · deteniéndose':' · trabajando')+(active.queue?.length?' · '+active.queue.length+' turno(s) después':''):(background.map(worker=>homeAgentName(worker.agent)).join(', ')||'Agente')+' · en segundo plano';
  return {key:'working:'+id,title:room.title,detail,room,agent:active?.agent||background[0]?.agent||room.agentId};
 }).filter(Boolean);
}
const homeAgentColor=(node,id)=>{const agent=state.agents[id];if(agent)node.style.setProperty('--agent','var(--'+(id==='specialist'||id==='bro'?id:agent.platform||id)+')');};
const homeRoomDetail=(room,now)=>[homeRoomWith(room),homeWhen(homeRoomTime(room),now)].filter(Boolean).join(' · ');
const homeOpenRooms=()=>state.rooms.filter(room=>!room.closedAt).sort((a,b)=>homeRoomTime(b)-homeRoomTime(a));
function homeTeam(){
 const busyAgents=new Set([...activeRounds().map(round=>round.agent),...(state.backgroundWorkers||[]).map(worker=>worker.agent)]);
 return Object.entries(state.agents).map(([id,agent])=>({id,agent,status:!agent.available?'No disponible':busyAgents.has(id)?'Trabajando':'Disponible'}));
}
// Fila de sesión (Inicio y hoja de cambio de sesión): la tarjeta abre la sesión y la estrella la fija o la suelta.
function homeSessionRow(room,now,open){
 const row=homeEl('div','session-row'),fixed=pinnedRoomIds().includes(room.id);
 const card=homeCard('room:'+room.id,room.title,homeRoomDetail(room,now),()=>open(room),'home-recent-card');if(room.agentId)homeAgentColor(card,room.agentId);
 const star=homeEl('button','session-star',fixed?'★':'☆');star.type='button';star.dataset.homeKey='star:'+room.id;
 star.setAttribute('aria-pressed',String(fixed));star.setAttribute('aria-label','Fijar sesión: '+room.title);star.title=fixed?'Quitar de fijadas':'Fijar';
 star.onclick=()=>{
  // La fila cambia de bloque al fijarla: el foco vuelve a su estrella allí donde quede.
  const scope=star.closest('dialog,main');togglePinnedRoom(room.id);window.homeRender();
  [...(scope?.querySelectorAll('[data-home-key]')||[])].find(node=>node.dataset.homeKey==='star:'+room.id)?.focus({preventScroll:true});
 };
 row.append(card,star);return row;
}
// --- Buscador global: títulos y mensajes de todas las sesiones (abiertas y cerradas), con el mismo endpoint que el Historial ---
let homeSearchQuery='',homeSearchIds=null,homeSearchState='idle',homeSearchError='',homeSearchRequest=0,homeSearchTimer=null,homeSearchAbort=null;
const homeSearchLimit=20;
function homeSearch(force=false){
 const query=$('#home-search-input').value.trim();
 if(query===homeSearchQuery&&!force)return;
 // Cada pulsación invalida la espera y la respuesta anteriores: solo pinta la última búsqueda.
 const request=++homeSearchRequest;clearTimeout(homeSearchTimer);homeSearchAbort?.abort();homeSearchAbort=null;
 homeSearchQuery=query;homeSearchIds=null;homeSearchError='';homeSearchState=query.length<2?'idle':'loading';homeSearchRender();
 if(homeSearchState==='idle')return;
 homeSearchTimer=setTimeout(async()=>{
  const abort=homeSearchAbort=new AbortController();
  try{const ids=await searchRoomIds(query,abort.signal);if(request!==homeSearchRequest)return;homeSearchIds=ids;homeSearchState='ready';}
  catch(error){if(request!==homeSearchRequest)return;homeSearchState='error';homeSearchError=error.message;}
  homeSearchRender();
 },300);
}
function homeSearchRender(){
 if(!state)return;
 const now=new Date(),found=homeSearchState==='ready'?state.rooms.filter(room=>homeSearchIds.has(room.id)).sort((a,b)=>homeRoomTime(b)-homeRoomTime(a)):[],shown=found.slice(0,homeSearchLimit);
 const text=homeSearchState==='loading'?'Buscando…':homeSearchState==='error'?homeSearchError||'No se pudo buscar.':homeSearchState!=='ready'?'':!found.length?'Sin resultados':found.length===1?'1 sesión encontrada':found.length+' sesiones encontradas'+(found.length>shown.length?' · se muestran las '+shown.length+' más recientes':'');
 const status=$('#home-search-status');status.hidden=!text;if(status.textContent!==text)status.textContent=text;
 $('#home-search-results').hidden=!shown.length&&homeSearchState!=='error';
 const items=shown.map(room=>({room,detail:homeRoomDetail(room,now)+(room.closedAt?' · Cerrada':'')}));
 homeSection('home-search-results',JSON.stringify([homeSearchState,items.map(item=>[item.room.id,item.room.title,item.detail])]),list=>{
  if(homeSearchState==='error'){const retry=homeEl('button','','Reintentar búsqueda');retry.type='button';retry.dataset.homeKey='search-retry';retry.onclick=()=>homeSearch(true);list.append(retry);return;}
  for(const {room,detail} of items){const card=homeCard('search:'+room.id,room.title,detail,()=>homeOpenRoom(room),'home-recent-card');if(room.agentId)homeAgentColor(card,room.agentId);list.append(card);}
 });
}
$('#home-search-input').oninput=()=>homeSearch();
window.homeRender=()=>{
 // El contador de pendientes y las hojas abiertas se actualizan aunque Inicio no esté a la vista.
 navRender();
 if($('#home-view').hidden)return;
 const now=new Date(),greeting=homeGreeting(now),status=!state?'Conectando al PC…':offline?'Sin conexión con el PC. Reintentando…':'Conectado al PC · privado';
 if($('#home-greeting').textContent!==greeting)$('#home-greeting').textContent=greeting;
 if($('#home-status').textContent!==status)$('#home-status').textContent=status;
 if(!state)return;
 // «Continuar»: la última sesión visitada si sigue abierta; si no, la abierta más reciente.
 const open=homeOpenRooms(),resume=open.find(room=>room.id===lastRoomId)||open[0]||null,resumeDetail=resume?homeRoomDetail(resume,now):'';
 $('#home-continue').hidden=!resume;
 homeSection('home-continue',JSON.stringify(resume?[resume.id,resume.title,resumeDetail]:null),section=>{
  if(!resume)return;
  section.append(homeEl('h2','','Continuar donde lo dejaste'));
  const card=homeCard('continue:'+resume.id,resume.title,resumeDetail,()=>homeOpenRoom(resume),'home-continue-card');if(resume.agentId)homeAgentColor(card,resume.agentId);section.append(card);
 });
 homeSearchRender();
 const attention=homeAttentionItems();
 homeSection('home-attention',JSON.stringify(attention.map(item=>[item.key,item.title,item.detail])),section=>{
  const heading=homeEl('h2','','Necesita tu atención');if(attention.length)heading.append(homeEl('span','home-count',String(attention.length)));section.append(heading);
  if(!attention.length){section.append(homeEl('p','home-empty','Nada pendiente'));return;}
  const list=homeEl('div','home-list');for(const item of attention)list.append(homeCard(item.key,item.title,item.detail,()=>homeOpenRoom(item.room),'home-attention-card'));section.append(list);
 });
 const working=homeWorkingItems(),limit=state.concurrency?.limit||3;
 $('#home-working').hidden=!working.length;
 homeSection('home-working',JSON.stringify([limit,working.map(item=>[item.key,item.title,item.detail,item.agent])]),section=>{
  if(!working.length)return;
  const heading=homeEl('h2','','Trabajando ahora');heading.append(homeEl('span','home-count',working.length+' de '+limit));section.append(heading);
  const list=homeEl('div','home-list');for(const item of working){const card=homeCard(item.key,item.title,item.detail,()=>homeOpenRoom(item.room),'home-working-card');homeAgentColor(card,item.agent);list.append(card);}section.append(list);
 });
 const team=homeTeam();
 homeSection('home-team',JSON.stringify(team.map(item=>[item.id,item.agent.name,item.agent.platform,item.status])),section=>{
  section.append(homeEl('h2','','Tu equipo'));
  const grid=homeEl('div','home-team');grid.append(homeCard('team:room','Sala','Todos juntos',()=>void navigateSpace('room'),'home-team-card'));
  for(const {id,agent,status} of team){const card=homeCard('team:'+id,agent.name,status,()=>void navigateSpace(agent.platform,id),'home-team-card');homeAgentColor(card,id);card.disabled=!agent.available;grid.append(card);}
  section.append(grid);
 });
 // «Fijadas» va encima de «Sesiones recientes»; las recientes no repiten ni la de «Continuar» ni las fijadas.
 const fixed=pinnedRooms(),recent=open.filter(room=>room!==resume&&!fixed.includes(room)).slice(0,5);
 const rowsKey=list=>list.map(room=>[room.id,room.title,homeRoomDetail(room,now)]);
 const rows=(section,list)=>{const box=homeEl('div','home-list');for(const room of list)box.append(homeSessionRow(room,now,homeOpenRoom));section.append(box);};
 $('#home-pinned').hidden=!fixed.length;
 homeSection('home-pinned',JSON.stringify(rowsKey(fixed)),section=>{if(!fixed.length)return;section.append(homeEl('h2','','Fijadas'));rows(section,fixed);});
 homeSection('home-recent',JSON.stringify([open.length,rowsKey(recent)]),section=>{
  section.append(homeEl('h2','','Sesiones recientes'));
  if(!recent.length){section.append(homeEl('p','home-empty',open.length?'No hay más sesiones abiertas':'No hay sesiones abiertas'));return;}
  rows(section,recent);
 });
 window.studioRenderHome?.();
};
// «＋ Nueva sesión» crea una sesión de Sala y la abre con una sola entrada de historial.
// Con `presetTitle` (atajo del icono o contenido compartido) no pregunta el nombre. Devuelve el id de la sesión abierta, o null.
async function homeNewSession(presetTitle,historyMode='push'){
 if(!state||navBusy)return null;
 // === modelos === Sin `presetTitle` pregunta el nombre en la hoja «Nueva sesión»; una sesión de Sala no elige modelo al crearse.
 const title=presetTitle||(await askNewSession({title:'Nueva sala',agent:null}))?.title;if(!title?.trim())return null;
 try{const created=await post('/api/rooms',{title,agentId:null});await refresh();return await navigateSpace('room',null,created.id,historyMode)?created.id:null;}
 catch(error){$('#home-status').textContent=error.message;notice(error.message);return null;}
}
$('#home-new-session').onclick=()=>void homeNewSession();
// --- Reinicio del panel en el PC: el primer toque avisa, el segundo (antes de 6 s) reinicia; con turnos en curso hay que forzarlo ---
let homeRestartTimer=null,homeRestartForce=false;
function homeRestartArm(label,status,force=false){
 const button=$('#home-restart');clearTimeout(homeRestartTimer);homeRestartForce=force;
 if(label){button.dataset.armed='1';button.textContent=label;homeRestartTimer=setTimeout(()=>homeRestartArm(),6000);}
 else{delete button.dataset.armed;button.textContent='↻ Reiniciar RondaDesk';}
 $('#home-restart-status').textContent=status||'';
}
async function homeRestart(){
 const button=$('#home-restart'),status=$('#home-restart-status');
 if(!button.dataset.armed){const working=homeWorkingItems().length;return working?homeRestartArm('Forzar reinicio',(working===1?'Hay una conversación trabajando':'Hay '+working+' conversaciones trabajando')+': reiniciar cortará su turno. Toca otra vez para forzarlo.',true):homeRestartArm('Confirmar reinicio','El panel se detendrá unos segundos en el PC. Toca otra vez para confirmar.');}
 const force=homeRestartForce;homeRestartArm();button.disabled=true;status.textContent='Pidiendo el reinicio…';
 try{
  const response=await fetch('/api/system/restart',{method:'POST',headers:{'X-Crew-CSRF':state.csrf,'Content-Type':'application/json'},body:JSON.stringify({force}),signal:AbortSignal.timeout(15000)}),json=await response.json().catch(()=>null);
  if(response.status===409&&json?.busy){button.disabled=false;return homeRestartArm('Forzar reinicio',json.error+' Toca otra vez para forzarlo.',true);}
  if(!response.ok)throw Error(json?.error||'No se pudo pedir el reinicio ('+response.status+').');
 }catch(error){button.disabled=false;status.textContent=error.name==='TimeoutError'||error instanceof TypeError?'El PC no respondió. Comprueba la conexión antes de repetir.':error.message;return;}
 // Espera a que el servidor caiga y vuelva; al volver recarga para tomar también la interfaz nueva.
 status.textContent='Reiniciando…';let down=false;
 for(let attempt=0;attempt<45;attempt++){
  await new Promise(resolve=>setTimeout(resolve,1000));
  try{const check=await fetch('/api/state',{cache:'no-store',signal:AbortSignal.timeout(3000)});if(check.ok&&(down||attempt>=8)){status.textContent='Listo. Recargando…';location.reload();return;}if(!check.ok)down=true;}catch{down=true;}
 }
 button.disabled=false;status.textContent='El panel no ha vuelto tras 45 s. Revisa el servicio en el PC.';
}
$('#home-restart').onclick=()=>void homeRestart();
// La marca vuelve a Inicio sin recargar la página.
$('.brand').addEventListener('click',event=>{event.preventDefault();void navigateSpace('home');});
// Antes de que llegue el estado ya se ve la vista correcta: Inicio, o la conversación si la URL trae ?room=.
showView(currentView);window.homeRender();
// === fin inicio ===

// === navegacion-movil ===
// Barra inferior (móvil), hojas de Agentes / Más / cambio de sesión, contador de pendientes, sesiones fijadas y atajos de teclado.
// Las sesiones fijadas son un recuerdo de este navegador (localStorage); no tienen relación con los mensajes fijados de una sala.
const PINNED_ROOMS_KEY='crew-pinned-rooms';
function pinnedRoomIds(){try{const ids=JSON.parse(localStorage.getItem(PINNED_ROOMS_KEY));return Array.isArray(ids)?ids.filter(id=>typeof id==='string'):[];}catch{return [];}}
// Solo cuentan las que siguen existiendo y abiertas, en el orden en que se fijaron.
const pinnedRooms=()=>pinnedRoomIds().map(id=>state.rooms.find(room=>room.id===id&&!room.closedAt)).filter(Boolean);
function togglePinnedRoom(id){
 // Al guardar se descartan las sesiones borradas; las cerradas se conservan por si se retoman.
 const ids=pinnedRoomIds().filter(item=>state.rooms.some(room=>room.id===item)),next=ids.includes(id)?ids.filter(item=>item!==id):[...ids,id];
 try{localStorage.setItem(PINNED_ROOMS_KEY,JSON.stringify(next));}catch{}
}
// Las hojas son <dialog> modales: Esc y Atrás las cierra el navegador; aquí, el botón Cerrar y el toque fuera.
for(const id of ['session-switcher','nav-agents','nav-more']){
 const sheet=$('#'+id);$('#'+id+'-close').onclick=()=>sheet.close();
 // Con algo compartido a la espera, un toque fuera no cierra la hoja: se perdería lo compartido por accidente.
 sheet.addEventListener('click',event=>{if(event.target===sheet&&!(id==='session-switcher'&&sharePending))sheet.close();});
}
// Número de «Necesita tu atención» sobre Inicio, en la barra inferior y en la superior.
let navBadgeCount=-1;
function navBadge(){
 const count=homeAttentionItems().length;if(count===navBadgeCount)return;navBadgeCount=count;
 for(const button of [$('#bottom-nav [data-space=home]'),$('.spaces-nav [data-space=home]')]){
  if(count){button.dataset.count=count>99?'99+':String(count);button.setAttribute('aria-label','Inicio, '+count+(count===1?' pendiente':' pendientes'));}
  else{delete button.dataset.count;button.removeAttribute('aria-label');}
 }
}
// Hoja «Agentes»: las mismas tarjetas que «Tu equipo»; cada una abre el espacio de su agente.
function navAgentsRender(){
 const team=homeTeam(),current=plainView(currentView)?null:currentSpace;
 homeSection('nav-agents-list',JSON.stringify([current,team.map(item=>[item.id,item.agent.name,item.agent.platform,item.status])]),list=>{
  for(const {id,agent,status} of team){
   const card=homeCard('agent:'+id,agent.name,status,()=>{$('#nav-agents').close();void navigateSpace(agent.platform,id);},'home-team-card');
   homeAgentColor(card,id);card.disabled=!agent.available;if(id===current)card.setAttribute('aria-current','true');list.append(card);
  }
 });
}
$('#nav-agents-open').onclick=()=>{if(!state)return;navAgentsRender();$('#nav-agents').showModal();};
$('#nav-more-open').onclick=()=>$('#nav-more').showModal();
// Hoja de cambio de sesión: sesiones abiertas de todos los espacios, fijadas primero; el filtro mira solo el título.
let switcherIndex=0;
const switcherRows=()=>[...$('#session-switcher-list').querySelectorAll('.session-row')];
function switcherMark(reveal=false){
 switcherRows().forEach((row,index)=>{const active=index===switcherIndex;row.classList.toggle('session-row-active',active);if(active&&reveal)row.scrollIntoView({block:'nearest'});});
}
function switcherRender(){
 if(!state||!$('#session-switcher').open)return;
 const now=new Date(),query=$('#session-switcher-filter').value.trim().toLocaleLowerCase('es');
 const open=homeOpenRooms().filter(room=>!query||room.title.toLocaleLowerCase('es').includes(query));
 const fixed=pinnedRooms().filter(room=>open.includes(room)),recent=open.filter(room=>!fixed.includes(room)).slice(0,30),current=plainView(currentView)?null:roomId;
 // En modo «Compartir en…» la sesión elegida recibe lo compartido en su borrador.
 const pick=room=>{const shared=sharePending;sharePending=null;$('#session-switcher').close();if(shared)void shareDeliver(room,shared);else homeOpenRoom(room);};
 homeSection('session-switcher-list',JSON.stringify([current,fixed.length,[...fixed,...recent].map(room=>[room.id,room.title,homeRoomDetail(room,now)])]),list=>{
  if(!fixed.length&&!recent.length){list.append(homeEl('p','home-empty',query?'Ninguna sesión abierta coincide':'No hay sesiones abiertas'));return;}
  const rows=rooms=>{for(const room of rooms){const row=homeSessionRow(room,now,pick);if(room.id===current)row.firstChild.setAttribute('aria-current','true');list.append(row);}};
  if(fixed.length){list.append(homeEl('h3','','Fijadas'));rows(fixed);if(recent.length)list.append(homeEl('h3','','Recientes'));}
  rows(recent);
 });
 switcherIndex=Math.max(0,Math.min(switcherIndex,fixed.length+recent.length-1));switcherMark();
}
function openSessionSwitcher(focusFilter=false){
 if(!state)return;
 const sheet=$('#session-switcher'),filter=$('#session-switcher-filter');
 if(!sheet.open){filter.value='';switcherIndex=0;sheet.showModal();}
 switcherRender();if(focusFilter)filter.focus();
}
$('#chat-title').onclick=()=>openSessionSwitcher();
$('#session-switcher-filter').oninput=()=>{switcherIndex=0;switcherRender();};
// Con el foco en el filtro: flechas mueven la selección y Enter abre la sesión marcada.
$('#session-switcher-filter').addEventListener('keydown',event=>{
 const rows=switcherRows();
 if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();if(!rows.length)return;switcherIndex=Math.max(0,Math.min(rows.length-1,switcherIndex+(event.key==='ArrowDown'?1:-1)));switcherMark(true);}
 else if(event.key==='Enter'){event.preventDefault();rows[switcherIndex]?.querySelector('.home-card')?.click();}
});
$('#session-switcher-new').onclick=()=>{const shared=sharePending;sharePending=null;$('#session-switcher').close();if(shared)void shareDeliverNew(shared);else void homeNewSession();};
function navRender(){
 if(!state)return;
 navBadge();if($('#nav-agents').open)navAgentsRender();switcherRender();
}
// Ctrl+K / ⌘K abre el cambio de sesión con el foco en el filtro. En la terminal las teclas son de la terminal, y no se apila sobre otro diálogo.
document.addEventListener('keydown',event=>{
 if(!(event.ctrlKey||event.metaKey)||event.altKey||event.shiftKey||event.key?.toLowerCase()!=='k')return;
 if(!$('#terminal-view').hidden||document.querySelector('dialog[open]:not(#session-switcher)'))return;
 event.preventDefault();openSessionSwitcher(true);
});
// === fin navegacion-movil ===

// === atajos-compartir ===
// Atajos del icono de la app (manifest.shortcuts): /?action=new y /?space=<room|agente>. «Compartir → RondaDesk»: sw.js guarda lo recibido y abre /?shared=1.
// Los parámetros se leen una sola vez y se quitan de la URL enseguida: recargar o restaurar la pestaña no repite la acción.
const startAction=startParams.get('action'),startSpace=startParams.get('space'),startShared=startParams.get('shared');
if(startAction!==null||startSpace!==null||startShared!==null){
 const url=new URL(location.href);for(const name of ['action','space','shared'])url.searchParams.delete(name);
 try{history.replaceState(history.state,'',url.pathname+url.search+url.hash);}catch{}
}
// Nombre de una sesión creada sin diálogo: «Sesión 22 nov, 14:05».
const sessionStamp=()=>'Sesión '+new Date().toLocaleString('es',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
// Un enlace ?room= manda sobre los atajos. Un espacio desconocido o un agente no disponible dejan la app en Inicio, sin error.
async function startExtras(){
 if(!startParams.get('room')){
  if(startAction==='new')await homeNewSession(sessionStamp(),'replace');
  else if(startSpace==='room')await navigateSpace('room',null,undefined,'replace');
  else if(startSpace&&Object.hasOwn(state.agents,startSpace)&&state.agents[startSpace].available)await navigateSpace(state.agents[startSpace].platform,startSpace,undefined,'replace');
 }
 await shareStart();
}
// --- Compartir hacia RondaDesk ---
const SHARE_CACHE='crew-share-v1',SHARE_TTL_MS=10*60*1000;
// Lo compartido que espera destino mientras la hoja «Compartir en…» está abierta: {text,files}.
let sharePending=null;
const shareSize=bytes=>bytes<1024*1024?Math.max(1,Math.round(bytes/1024))+' KB':(bytes/(1024*1024)).toFixed(1)+' MB';
// Recoge lo que dejó sw.js y lo borra del almacén en el mismo paso. Lo que lleve más de 10 minutos esperando se descarta.
async function shareTake(){
 if(!('caches' in window)||!await caches.has(SHARE_CACHE))return null;
 try{
  const cache=await caches.open(SHARE_CACHE),meta=await (await cache.match('/__share__/meta'))?.json();
  if(!meta)return null;
  if(Date.now()-meta.at>SHARE_TTL_MS)return {expired:true};
  const files=[];
  for(const [index,info] of meta.files.entries()){const stored=await cache.match('/__share__/file-'+index);if(stored)files.push(new File([await stored.blob()],info.name,{type:info.type,lastModified:info.lastModified}));}
  // Android suele repetir el enlace dentro del texto, y el título dentro de ambos: cada dato aparece una sola vez.
  const body=[meta.text,meta.url].filter((part,index,all)=>part&&!(index&&all[0].includes(part)));
  const text=[...(meta.title&&!body.some(part=>part.includes(meta.title))?[meta.title]:[]),...body].join('\n');
  return {text,files,rejected:meta.rejected||[],extra:meta.extra||0};
 }finally{await caches.delete(SHARE_CACHE);}
}
// Abre la hoja de cambio de sesión en modo «Compartir en…». Sin nada que entregar solo enseña el motivo.
function shareSheet(shared,lines){
 sharePending=shared;
 $('#session-switcher-title').textContent='Compartir en…';
 const info=$('#session-switcher-share');info.textContent=lines.join(' ');info.hidden=false;
 $('#session-switcher').classList.toggle('share-empty',!shared);
 openSessionSwitcher();
}
// Al cerrarse, la hoja vuelve a ser la de cambio de sesión; cerrarla sin elegir destino descarta lo compartido.
$('#session-switcher').addEventListener('close',()=>{
 const dropped=sharePending;sharePending=null;
 $('#session-switcher-title').textContent='Cambiar de sesión';$('#session-switcher-share').hidden=true;$('#session-switcher').classList.toggle('share-empty',false);
 if(dropped)notice('Lo compartido se descartó sin adjuntarlo.');
});
// En cada arranque: ofrece lo compartido reciente y descarta lo caducado. Con ?shared= siempre se explica qué pasó.
async function shareStart(){
 let shared=null,failed=startShared==='error';
 try{shared=await shareTake();}catch{failed=true;}
 if(!startShared&&(!shared||shared.expired))return;
 if(failed||!shared||shared.expired){
  shareSheet(null,[failed?'No se pudo recibir lo compartido.':shared?'Lo compartido llevaba más de 10 minutos esperando y se descartó.':'No hay nada compartido pendiente.','Vuelve a compartirlo desde la otra app.']);return;
 }
 const lines=[];
 for(const file of shared.rejected)lines.push('«'+file.name+'» pesa '+shareSize(file.size)+' y es demasiado grande para adjuntarlo (máximo 20 MB).');
 if(shared.extra)lines.push('Solo caben 4 archivos por mensaje: '+shared.extra+(shared.extra===1?' se queda fuera.':' se quedan fuera.'));
 if(!shared.files.length&&!shared.text){shareSheet(null,lines.length?lines:['No llegó ningún archivo ni texto.','Vuelve a compartirlo desde la otra app.']);return;}
 const parts=[...(shared.files.length?[shared.files.length===1?'«'+shared.files[0].name+'»':shared.files.length+' archivos']:[]),...(shared.text?['un texto']:[])];
 shareSheet(shared,['Vas a compartir '+parts.join(' y ')+'. Elige la sesión: quedará en el borrador, sin enviar.',...lines]);
}
// Deja lo compartido en el borrador de la sesión: el texto en el cuadro y los archivos por el mismo camino que «＋ Archivo».
async function shareDeliver(room,shared,opened=false){
 if(!opened&&!await navigateSpace(roomPlatform(room)||'room',room.agentId||null,room.id)){shareSheet(shared,['No se pudo abrir esa sesión. Elige otra o vuelve a intentarlo.']);return;}
 if(shared.text){const draft=$('#draft'),previous=draft.value.trimEnd();draft.value=(previous?previous+'\n':'')+shared.text;draft.dispatchEvent(new Event('input',{bubbles:true}));}
 if(shared.files.length)await window.attachmentsAddFiles(shared.files,room.id);
 else notice('Texto compartido en el cuadro. Revísalo y pulsa Enviar.');
}
async function shareDeliverNew(shared){
 const id=await homeNewSession(sessionStamp());
 if(!id){shareSheet(shared,['No se pudo crear la sesión. Elige una existente o vuelve a intentarlo.']);return;}
 await shareDeliver(state.rooms.find(room=>room.id===id),shared,true);
}
// === fin atajos-compartir ===
