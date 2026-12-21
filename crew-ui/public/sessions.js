function selectSession(id,historyMode='push'){
 if((recorder?.state==='recording'||$('#record').disabled))return notice('Termina el dictado antes de cambiar de sesión.');
 const target=state.rooms.find(r=>r.id===id);if(currentSpace!=='room'&&target&&!target.agentId){$('#session-history').close();return void navigateSpace('room',null,id,...(historyMode==='push'?[]:[historyMode]));}
 window.speechSynthesis?.cancel();roomId=id;window.recordLocation?.(historyMode);renderKey='';$('#draft').value=localStorage.getItem('crew-draft-'+id)||'';render();$('#session-history').close();$('#title').scrollIntoView({block:'start'});
}
let historyRenderKey='',historyQuery='',historySearchRevision='',historySearchIds=null,historySearchStatus='idle',historySearchError='',historySearchRequest=0,historySearchTimer=null;
const historyCount=room=>room.messageCount??room.messages?.length??0;
const historyLastAt=room=>room.lastMessageAt??room.messages?.at(-1)?.time??null;
// Busca en todo el historial guardado (títulos y mensajes de todas las sesiones). Lo usan el Historial y el buscador de Inicio.
async function searchRoomIds(query,signal){
 const failure='No se pudo buscar en todo el historial.';
 try{
  const response=await fetch('/api/rooms/search?q='+encodeURIComponent(query),{cache:'no-store',signal}),data=await response.json();
  if(!response.ok)throw Error(typeof data.error==='string'?data.error:failure);
  if(!Array.isArray(data.roomIds)||data.roomIds.some(id=>typeof id!=='string'))throw Error(failure);
  return new Set(data.roomIds);
 }catch(error){throw error.message==='Failed to fetch'?Error('No se pudo conectar para buscar en todo el historial.'):error;}
}
function queueHistorySearch(query,revision){
 const request=++historySearchRequest;if(historySearchTimer!==null)clearTimeout(historySearchTimer);historySearchTimer=null;
 historyQuery=query;historySearchRevision=revision;historySearchIds=null;historySearchError='';historySearchStatus=query?'loading':'idle';
 if(!query)return;
 historySearchTimer=setTimeout(async()=>{
  historySearchTimer=null;
  try{
   const ids=await searchRoomIds(query);
   if(request!==historySearchRequest)return;historySearchIds=ids;historySearchStatus='ready';
  }catch(error){if(request!==historySearchRequest)return;historySearchStatus='error';historySearchError=error.message;}
  if(request===historySearchRequest){historyRenderKey='';renderHistory();}
 },250);
}
function renderHistory(){
 const query=$('#history-search').value.trim().toLocaleLowerCase('es');
 const revision=JSON.stringify(state.rooms.map(r=>[r.id,r.title,historyCount(r),historyLastAt(r),r.lastMessageId??r.messages?.at(-1)?.id]));
 if(query!==historyQuery||query&&revision!==historySearchRevision)queueHistorySearch(query,revision);
 $('#history-scope').textContent=currentSpace==='room'?'Sesiones de la sala compartida':'Sesiones con '+state.agents[currentSpace].name;
 const sessions=visibleRooms().filter(r=>!query||historySearchIds?.has(r.id));
 const key=JSON.stringify([currentSpace,query,historySearchStatus,historySearchError,activeRounds().map(r=>r.roomId),sessions.map(r=>[r.id,r.title,r.closedAt,r.agentId,r.historyAgentId,historyCount(r),historyLastAt(r)])]);
 if(key===historyRenderKey)return;historyRenderKey=key;
 const list=$('#history-list');list.replaceChildren();
 if(query&&historySearchStatus==='loading'){list.textContent='Buscando en todo el historial…';return;}
 if(query&&historySearchStatus==='error'){
  const message=document.createElement('p');message.textContent=historySearchError||'No se pudo buscar en todo el historial.';
  const retry=document.createElement('button');retry.type='button';retry.textContent='Reintentar búsqueda';retry.onclick=()=>{historySearchRevision='';historyRenderKey='';renderHistory();};list.append(message,retry);return;
 }
 if(!sessions.length){list.textContent='No hay sesiones que coincidan.';return;}
 for(const r of sessions){
  const card=document.createElement('article');card.className='history-card';
  const button=document.createElement('button');button.className='history-session';const title=document.createElement('strong');title.textContent=r.title;const meta=document.createElement('span');const date=r.closedAt||historyLastAt(r)||r.createdAt;const location=!r.agentId&&r.historyAgentId===currentSpace?['En sala',r.closedAt?'Cerrada':'Abierta']:[r.closedAt?'Cerrada':'Abierta'];meta.textContent=[...location,historyCount(r)+' mensajes',date?new Date(date).toLocaleString('es',{dateStyle:'short',timeStyle:'short'}):'Sin mensajes'].join(' · ');button.append(title,meta);button.onclick=()=>selectSession(r.id);
  const actions=document.createElement('div');actions.className='history-actions';
  const rename=document.createElement('button');rename.textContent='Cambiar nombre';rename.setAttribute('aria-label','Cambiar nombre de '+r.title);rename.onclick=()=>renameSession(r);
  const remove=document.createElement('button');remove.textContent='Borrar';remove.className='delete-session';remove.setAttribute('aria-label','Borrar '+r.title);remove.disabled=!!roomRound(r.id);remove.onclick=()=>deleteSession(r);
  const linked=!r.agentId&&r.historyAgentId===currentSpace;actions.append(rename);if(!linked)actions.append(remove);card.append(button,actions);list.append(card);
 }
}
function historyNotice(text){$('#history-notice').textContent=text;}
async function renameSession(room){
 const title=prompt('Nuevo nombre de la sesión (máximo 80 caracteres)',room.title);if(title===null)return;
 try{await post('/api/rooms/rename',{roomId:room.id,title});$('#history-search').value='';await refresh();historyNotice('Nombre actualizado.');}catch(e){historyNotice(e.message);}
}
async function deleteSession(room){
 if(room.id===roomId&&(recorder?.state==='recording'||$('#record').disabled)){historyNotice('Termina el dictado antes de borrar esta sesión.');return;}
 if(!confirm('¿Borrar «'+room.title+'» y sus '+historyCount(room)+' mensajes del historial? No podrás deshacerlo desde la app. Los archivos nativos del agente y las copias de seguridad se conservan.'))return;
 try{
  const result=await post('/api/rooms/delete',{roomId:room.id,confirmDelete:true});
  localStorage.removeItem('crew-draft-'+room.id);localStorage.removeItem('crew-send-'+room.id);
  if(roomId===room.id){window.speechSynthesis?.cancel();roomId=result.replacementId;renderKey='';$('#draft').value=localStorage.getItem('crew-draft-'+roomId)||'';}
  await refresh();historyNotice('Sesión borrada.');
 }catch(e){historyNotice(e.message);}
}
window.renderSessions=room=>{
 const closed=!!room.closedAt;
 $('#closed-session').hidden=!closed;$('#composer').hidden=closed;
 $('#close-session').disabled=closed||!!roomRound(room.id)||(recorder?.state==='recording'||$('#record').disabled);
 $('#close-session').textContent=closed?'Sesión cerrada':'Cerrar sesión';
 $('#new-room').disabled=busy;$('#session-fresh').disabled=busy;
 if($('#session-history').open)renderHistory();
};
$('#history-open').onclick=()=>{if(!state)return;$('#history-search').value='';renderHistory();$('#session-history').showModal();};
$('#history-close').onclick=()=>$('#session-history').close();
$('#history-search').oninput=renderHistory;
$('#close-session').onclick=async()=>{if(!state)return;try{await post('/api/rooms/close',{roomId});window.speechSynthesis?.cancel();await refresh();}catch(e){notice(e.message);}};
$('#session-reopen').onclick=async()=>{try{await post('/api/rooms/reopen',{roomId});await refresh();notice('Sesión retomada. Conserva el contexto de esta conversación.');}catch(e){notice(e.message);}};
$('#session-fresh').onclick=()=>$('#new-room').click();


let promotingSession=false;
async function promoteSession(room){
 if(promotingSession||navBusy)return;
 if(recorder?.state==='recording'||$('#record').disabled)return notice('Termina el dictado antes de pasar a sala.');
 if(!confirm('¿Pasar «'+room.title+'» a Sala? Se conservarán sus mensajes, herramientas y la sesión del agente. La conversación aparecerá en Sala y seguirá enlazada desde el historial de esta pestaña. Los agentes que invites podrán leer su contexto. No se enviará ningún mensaje todavía.'))return;
 promotingSession=true;
 try{
  const source=room.agentId;localStorage.setItem('crew-draft-'+room.id,$('#draft').value);
  const result=await post('/api/rooms/promote',{roomId:room.id,confirm:true});
  // Update this exact session before navigation; no duplicate native session or stale scope.
  await refresh();
  const updated=state.rooms.find(r=>r.id===result.id);if(!updated||updated.agentId)throw Error('La conversación se ha trasladado. Abre Sala para continuar.');
  await navigateSpace('room',null,result.id);selected=new Set([source]);render();await refresh();
  notice('Conversación trasladada a Sala con su contexto. Escribe @claude para incorporarlo o pide una propuesta de invitación.');
 }catch(e){notice(e.message);}finally{promotingSession=false;}
}
const renderBeforePromotion=window.renderSessions;
window.renderSessions=room=>{
 renderBeforePromotion?.(room);
 let button=document.querySelector('#promote-session');if(!button){button=document.createElement('button');button.id='promote-session';button.textContent='Pasar a sala';document.querySelector('.session-actions').append(button);}
 button.hidden=!room.agentId;button.disabled=promotingSession||!!room.closedAt||!!roomRound(room.id)||(state.backgroundWorkers||[]).some(w=>w.roomId===room.id)||recorder?.state==='recording'||$('#record').disabled;
 button.onclick=()=>promoteSession(room);
 let info=document.querySelector('#promoted-context');if(!info){info=document.createElement('p');info.id='promoted-context';info.className='muted';document.querySelector('#native-status').after(info);}
 info.hidden=!room.promotedFromAgent;info.textContent=room.promotedFromAgent?'Conversación iniciada con '+(state.agents[room.promotedFromAgent]?.name||room.promotedFromAgent)+'. Mensajes y continuidad conservados. Puedes incorporar a otro agente con @claude, @hermes, @atlas, @codex o @gemini.':'';
};
