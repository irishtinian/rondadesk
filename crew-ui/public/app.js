function modelLabel(model){
 if(!model?.effective)return 'Modelo real: sin confirmar todavía';
 const models=[...new Set([model.effective,...(model.models||[])])];
 return 'Modelo real: '+models.join(' · ')+(model.fallback?' · alternativa activada':'');
}
/* Alias de mención → id de agente. chat.js los usa para la fila de menciones del compositor. */
const mentionAliases={todos:'all',openclaw:'openclaw',atlas:'openclaw',hermes:'hermes',vega:'hermes',claude:'claude',chatgpt:'codex',openai:'codex',codex:'codex',gemini:'gemini',antigravity:'gemini'};
const $=s=>document.querySelector(s);
let currentSpace='room';
const visibleRooms=()=>state.rooms.filter(r=>currentSpace==='room'?!r.agentId:r.agentId===currentSpace||r.historyAgentId===currentSpace);
const roomScopeSuffix=r=>(!r.agentId&&r.historyAgentId===currentSpace?' · en sala':'')+(r.closedAt?' · cerrada':'');
let state=null,roomId=localStorage.getItem('crew-lab-room'),selected=new Set(['openclaw','hermes','claude','codex']),mode=false,seen=new Set(),renderKey='',busy=false,recorder=null,chunks=[],stream=null,recordTimer=null;
const voiceChoices=JSON.parse(localStorage.getItem('crew-lab-voices')||'{}');
function notice(text){$('#notice').textContent=text;if($('#conversation-options')?.open)$('#conversation-options-notice').textContent=text;}
// Llamadas que pueden tardar de forma legítima (transcripción, consola OpenClaw, ajustes nativos, tableros…): sin límite de tiempo.
const SLOW_POSTS=/^\/api\/(transcribe|openclaw\/|settings\/|hermes-admin\/|workflows\/|boards\/|notifications\/|attachments\/|invitations|rooms\/(model|project|promote))/;
const POST_TIMEOUT_MS=20000;
function connectionError(error){const failure=Error(error?.name==='TimeoutError'||error?.name==='AbortError'?'El PC no respondió a tiempo. No se completó la acción; vuelve a intentarlo.':'No hay conexión con el PC. No se completó la acción; vuelve a intentarlo.');failure.offline=true;return failure;}
async function post(path,data,raw=false){
 let response;
 try{response=await fetch(path,{method:'POST',headers:{'X-Crew-CSRF':state.csrf,...(raw?{}:{'Content-Type':'application/json'})},body:raw?data:JSON.stringify(data),...(SLOW_POSTS.test(path)?{}:{signal:AbortSignal.timeout(POST_TIMEOUT_MS)})});}
 catch(error){void refresh();throw connectionError(error);}
 let json=null;try{json=await response.json();}catch{}
 if(!response.ok)throw Error(json?.error||'No se pudo completar la solicitud ('+response.status+').');
 if(json===null)throw Error('El PC devolvió una respuesta que no se pudo leer.');
 return json;
}
// Aviso fijo de conexión: se crea aquí para no tocar la maquetación de index.html.
let offline=false,refreshFailures=0,booted=false;
const offlineBanner=document.createElement('div'),offlineText=document.createElement('span'),offlineRetry=document.createElement('button');
offlineBanner.id='offline-banner';offlineBanner.setAttribute('role','alert');offlineBanner.hidden=true;offlineRetry.type='button';offlineRetry.textContent='Reintentar';offlineRetry.onclick=()=>void refresh();offlineBanner.append(offlineText,offlineRetry);document.body.prepend(offlineBanner);
function setOffline(value,text){offline=value;offlineBanner.hidden=!value;if(value)offlineText.textContent=text;document.documentElement.classList.toggle('crew-offline',value);window.homeRender?.();}
// Límite de 4.000 caracteres (el mismo que aplica el servidor): sin corte silencioso, con contador y conversión a adjunto.
const DRAFT_LIMIT=4000;
const draftLimit=document.createElement('div'),draftCount=document.createElement('span'),draftToFile=document.createElement('button');
draftLimit.id='draft-limit';draftLimit.hidden=true;draftLimit.setAttribute('role','status');draftToFile.type='button';draftToFile.id='draft-to-file';draftToFile.textContent='Adjuntar como .txt';draftLimit.append(draftCount,draftToFile);
$('#composer').before(draftLimit);$('#draft').removeAttribute('maxlength');
let draftConverting=false;
function updateDraftLimit(){
 const length=$('#draft').value.trim().length,over=length>DRAFT_LIMIT,show=length>=DRAFT_LIMIT*0.9&&!$('#composer').hidden;
 const text=length.toLocaleString('es')+' / '+DRAFT_LIMIT.toLocaleString('es')+(over?' · sobran '+(length-DRAFT_LIMIT).toLocaleString('es'):' caracteres');
 if(draftCount.textContent!==text)draftCount.textContent=text;
 draftLimit.classList.toggle('over',over);draftToFile.hidden=!over;
 if(draftLimit.hidden===show){draftLimit.hidden=!show;if(typeof chatLayout==='function')requestAnimationFrame(()=>chatLayout());}
}
draftToFile.onclick=async()=>{
 if(draftConverting||busy||!state)return;
 const id=roomId,value=$('#draft').value,text=value.trim();if(!text)return;
 if(window.attachmentsPending?.(id))return notice('Espera a que terminen de cargarse los archivos y vuelve a pulsar «Adjuntar como .txt».');
 if((window.attachmentsDraftIds?.(id)||[]).length>=4)return notice('Ya hay cuatro archivos en este mensaje. Retira alguno o envíalos antes de adjuntar el texto.');
 draftConverting=true;draftToFile.disabled=true;draftToFile.textContent='Adjuntando…';
 try{
  const now=new Date(),two=n=>String(n).padStart(2,'0'),name='mensaje-'+now.getFullYear()+two(now.getMonth()+1)+two(now.getDate())+'-'+two(now.getHours())+two(now.getMinutes())+two(now.getSeconds())+'.txt';
  let response;
  try{response=await fetch('/api/attachments/upload?'+new URLSearchParams({roomId:id,name}),{method:'POST',headers:{'X-Crew-CSRF':state.csrf,'Content-Type':'application/octet-stream'},body:new Blob([text],{type:'text/plain'}),signal:AbortSignal.timeout(60000)});}
  catch(error){void refresh();throw Error(connectionError(error).message+' Tu texto sigue en el cuadro.');}
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result?.id)throw Error((result?.error||'No se pudo adjuntar el texto.')+' Tu texto sigue en el cuadro.');
  // El borrador solo se vacía cuando el adjunto está confirmado en la caché de adjuntos.
  await window.attachmentsReload?.(id).catch(()=>{});
  if(!(window.attachmentsDraftIds?.(id)||[]).includes(result.id))throw Error('El texto se subió, pero no se pudo confirmar el adjunto. Tu texto sigue en el cuadro; abre Archivos para comprobarlo.');
  if(roomId===id&&$('#draft').value===value)$('#draft').value='';
  if((localStorage.getItem('crew-draft-'+id)||'')===value)localStorage.removeItem('crew-draft-'+id);
  notice('Texto adjuntado como «'+name+'». Añade una nota si quieres y pulsa Enviar.');
 }catch(error){notice(error.message);}
 finally{draftConverting=false;draftToFile.disabled=false;draftToFile.textContent='Adjuntar como .txt';updateDraftLimit();}
};
function voiceList(){return (window.speechSynthesis?.getVoices()||[]).filter(v=>v.lang.startsWith('es'));}
function speak(text,agent){if(!window.speechSynthesis)return notice('Este navegador no ofrece lectura en voz alta.');const u=new SpeechSynthesisUtterance(text);u.lang='es-ES';const voices=voiceList();u.voice=voices.find(v=>v.voiceURI===voiceChoices[agent])||voices[Object.keys(state.agents).indexOf(agent)%Math.max(voices.length,1)]||null;u.rate=1;u.onerror=()=>notice('El navegador bloqueó o interrumpió el audio. Puedes pulsar Escuchar en la respuesta.');speechSynthesis.speak(u);}
function renderVoices(){const list=voiceList();$('#voices').replaceChildren();for(const [id,agent] of Object.entries(state.agents)){const label=document.createElement('label');label.textContent=agent.name;const select=document.createElement('select');select.setAttribute('aria-label','Voz de '+agent.name);const fallback=document.createElement('option');fallback.value='';fallback.textContent='Automática del dispositivo';select.append(fallback);for(const voice of list){const option=document.createElement('option');option.value=voice.voiceURI;option.textContent=voice.name;select.append(option);}select.value=voiceChoices[id]||'';select.onchange=()=>{voiceChoices[id]=select.value;localStorage.setItem('crew-lab-voices',JSON.stringify(voiceChoices));};label.append(select);$('#voices').append(label);}}
function agentColorVar(id){const agent=state?.agents?.[id];if(!agent)return id||'room';return id==='specialist'||id==='analyst'?id:agent.platform||id;}
function render(){if(!state.rooms.some(r=>r.id===roomId))roomId=(visibleRooms().find(r=>!r.closedAt)||visibleRooms()[0]||state.rooms[0]).id;localStorage.setItem('crew-lab-room',roomId);window.recordLocation?.('replace');const room=state.rooms.find(r=>r.id===roomId);$('#title').textContent=room.title;
const picker=$('#room-select');picker.replaceChildren();for(const r of visibleRooms().filter(r=>!r.closedAt||r.id===roomId)){const option=document.createElement('option');option.value=r.id;option.textContent=r.title+roomScopeSuffix(r);picker.append(option);}picker.value=roomId;picker.onchange=()=>selectSession(picker.value);
const sideQuery=($('#sidebar-filter')?.value||'').trim().toLocaleLowerCase('es'),busySet=new Set(workingRooms());
$('#rooms').replaceChildren();for(const r of visibleRooms()){if(sideQuery&&!r.title.toLocaleLowerCase('es').includes(sideQuery))continue;const button=document.createElement('button');button.textContent=r.title+roomScopeSuffix(r);button.setAttribute('aria-current',r.id===roomId);if(busySet.has(r.id))button.dataset.working='true';button.onclick=()=>selectSession(r.id);$('#rooms').append(button);}
$('#participants').replaceChildren();for(const [id,agent] of Object.entries(state.agents)){const b=document.createElement('button');b.style.setProperty('--agent','var(--'+agentColorVar(id)+')');b.setAttribute('aria-pressed',selected.has(id));const name=document.createElement('strong');name.textContent=agent.name;const status=document.createElement('span');status.textContent=!agent.available?'Conexión pendiente':selected.has(id)?'Responderá':'No participa';b.append(name,status);b.onclick=()=>{if(!agent.available)return notice(agent.detail+'. Puedes usar los otros participantes.');selected.has(id)?selected.delete(id):selected.add(id);render();};$('#participants').append(b);}
$('#send').textContent=busy?'Enviando…':currentSpace==='room'?'Enviar a la sala':'Enviar a '+state.agents[currentSpace].name;const active=roomRound(roomId),workflow=(state.workflows||[]).find(flow=>[flow.authorRoomId,flow.reviewerRoomId].includes(roomId));renderConcurrency();$('#active').textContent=active?`${state.agents[active.agent]?.name||'Sala'} ${active.stopping?'deteniéndose…':'está preparando su respuesta…'}${active.roomId!==roomId?' (en otra sala)':''} · ${active.queue.length} turno(s) después`:'';$('#send').disabled=busy||offline||!!active||!!workflow||capacityFull(roomId);if(workflow&&!active)$('#active').textContent='Encargo '+(workflow.status==='paused'?'pausado':'en curso')+' · consulta el seguimiento en Tablero.';$('#stop').disabled=!active;$('#stop-queue').disabled=!active||!active.queue.length;window.renderSessions?.(room);window.attachmentsRender?.(room);window.workflowsRender?.(room);renderConversationLayout(room);updateDraftLimit();window.homeRender?.();window.studioOnRender?.(room);}
let refreshFlight=null,refreshAgain=false;
function refresh(){
 if(refreshFlight){refreshAgain=true;return refreshFlight;}
 refreshFlight=(async()=>{
  do{
   refreshAgain=false;
   // 1) Red: solo un fallo de red o del servidor cuenta como «sin conexión».
   let data=null;
   try{
    const response=await fetch('/api/state?view=compact',{cache:'no-store',signal:AbortSignal.timeout(12000)});
    try{data=await response.json();}catch{}
    if(!response.ok||!data?.rooms)throw Error(data?.error||'El PC respondió con un error ('+response.status+').');
   }catch(error){
    refreshFailures++;
    // Un fallo suelto de sondeo no alarma; dos seguidos (o sin estado, o sin red en el dispositivo) sí.
    if(refreshFailures>=2||!state||navigator.onLine===false){
     const network=error?.name==='TypeError'||error?.name==='TimeoutError'||error?.name==='AbortError';
     setOffline(true,network?'Sin conexión con el PC. Tu borrador está guardado; reintentando…':'El PC no responde bien: '+error.message);
     $('#connection').textContent='Sin conexión con el PC. Reintentando…';$('#send').disabled=true;
    }
    continue;
   }
   refreshFailures=0;if(offline)setOffline(false);state=data;
   // 2) Pintado: un error aquí es de la interfaz, no de la conexión.
   try{
    if(!booted){roomId=(state.rooms.find(r=>r.id===roomId&&!r.agentId)||state.rooms.find(r=>r.title==='Tu primera sala'&&!r.agentId)||state.rooms.find(r=>!r.agentId))?.id;$('#draft').value=localStorage.getItem('crew-draft-'+roomId)||'';renderVoices();}
    render();
    // Primer arranque: vuelve al espacio y la sesión donde estabas (o al enlace ?room= de un aviso).
    if(!booted){booted=true;await window.restoreStartLocation?.();}
    $('#connection').textContent='Conectado al PC · privado · usa las cuotas de tus cuentas';
   }catch(error){console.error(error);$('#connection').textContent='Conectado al PC, pero falló la pantalla: '+error.message+'. Recarga la página si persiste.';}
  }while(refreshAgain);
 })().finally(()=>{refreshFlight=null;});
 return refreshFlight;
}
$('#draft').addEventListener('input',()=>{localStorage.setItem('crew-draft-'+roomId,$('#draft').value);updateDraftLimit();});
$('#composer').onsubmit=async e=>{e.preventDefault();if(busy||!state)return;if(state.rooms.find(r=>r.id===roomId)?.closedAt)return notice('Retoma esta sesión o empieza una nueva.');const sendRoomId=roomId;if(window.attachmentsPending?.(sendRoomId))return notice('Espera a que terminen de cargarse los archivos.');const draftText=$('#draft').value.trim(),attachmentIds=window.attachmentsDraftIds?.(sendRoomId)||[];const text=draftText||(attachmentIds.length?'Consulta los archivos adjuntos.':'');if(!text)return;if(draftConverting)return notice('Espera a que termine de adjuntarse el texto.');if(text.length>DRAFT_LIMIT){updateDraftLimit();return notice('El mensaje tiene '+text.length.toLocaleString('es')+' caracteres y el máximo es '+DRAFT_LIMIT.toLocaleString('es')+'. No se ha enviado y tu texto sigue aquí: acórtalo o pulsa «Adjuntar como .txt».');}const aliases=mentionAliases;const mentioned=[...new Set([...text.matchAll(/(?:^|\s)@([a-z]+)/gi)].flatMap(m=>{const id=aliases[m[1].toLowerCase()];return id==='all'?Object.keys(state.agents).filter(agent=>state.agents[agent].available):id&&state.agents[id]?[id]:[];}))];/* En Sala las menciones eligen destinatarios. En una conversación individual, mencionar a otro agente crea una propuesta visible: el dueño todavía confirma el paso a Sala con el botón existente. */const invitationTargets=currentSpace==='room'?[]:mentioned.filter(id=>id!==currentSpace);const targets=invitationTargets.length?[]:currentSpace!=='room'?[currentSpace]:mentioned.length?mentioned:[...selected];busy=true;render();try{const key='crew-send-'+sendRoomId;let pending;try{pending=JSON.parse(localStorage.getItem(key));}catch{}if(!pending||pending.text!==text||JSON.stringify(pending.attachments||[])!==JSON.stringify(attachmentIds))pending={text,attachments:attachmentIds,requestId:crypto.randomUUID()};localStorage.setItem(key,JSON.stringify(pending));await post('/api/messages',{roomId:sendRoomId,text,agents:targets,attachments:attachmentIds,...(targets.length>1&&window.composerParallel?.(sendRoomId)?{parallel:true}:{}),...(invitationTargets.length?{invitationTargets}:{}),requestId:pending.requestId});window.attachmentsOnSent?.(sendRoomId,attachmentIds);window.chatMessageSent?.(sendRoomId);if(roomId===sendRoomId&&$('#draft').value.trim()===text)$('#draft').value='';if((localStorage.getItem('crew-draft-'+sendRoomId)||'').trim()===text)localStorage.removeItem('crew-draft-'+sendRoomId);localStorage.removeItem(key);notice(invitationTargets.length?'Mención preparada. Confirma debajo para pasar esta conversación a Sala e invitar.':targets.length?'Enviado. Cada agente responderá por turno.':'Mensaje guardado sin invocar agentes.');await refresh();}catch(e){notice(e.offline?e.message+' Tu mensaje sigue en el cuadro.':e.message);}finally{busy=false;render();}};
$('#new-room').onclick=async()=>{if(recorder?.state==='recording'||$('#record').disabled)return notice('Termina el dictado antes de empezar otra sesión.');/* === modelos === La hoja «Nueva sesión» (native-sessions.js) pide el nombre y, en una conversación privada, el modelo. */const agentId=currentSpace==='room'?null:currentSpace,answer=await askNewSession({title:agentId?'Nueva conversación con '+state.agents[agentId].name:'Nueva sala',agent:agentId});if(!answer)return;try{const room=await post('/api/rooms',{title:answer.title,agentId,...(answer.model?{model:answer.model}:{})});roomId=room.id;window.recordLocation?.('push');$('#draft').value='';renderKey='';await refresh();}catch(e){notice(e.message);}};
$('#stop').onclick=async()=>{window.speechSynthesis?.cancel();try{await post('/api/stop',{roomId});notice('Deteniendo el turno y los siguientes de esta sesión.');await refresh();}catch(e){notice(e.message);}};
$('#stop-queue').onclick=async()=>{try{await post('/api/queue/stop',{roomId});notice('El turno actual termina; no se inicia el siguiente.');await refresh();}catch(e){notice(e.message);}};
$('#mute').onclick=()=>{window.speechSynthesis?.cancel();mode=false;$('#voice-mode').setAttribute('aria-pressed','false');$('#voice-mode').textContent='Activar charla';notice('Lectura automática desactivada. Los agentes siguen respondiendo por escrito.');};
$('#voice-mode').onclick=()=>{mode=!mode;$('#voice-mode').setAttribute('aria-pressed',mode);$('#voice-mode').textContent=mode?'Charla activada':'Activar charla';if(mode){speak('Modo charla activado.','hermes');notice('Las próximas respuestas se leerán en orden. Usa Hablar para dictar.');}else window.speechSynthesis?.cancel();};
$('#record').onclick=async()=>{if(recorder?.state==='recording'){recorder.stop();return;}if(!navigator.mediaDevices?.getUserMedia)return notice('Este navegador no permite grabar. Usa texto.');window.speechSynthesis?.cancel();try{stream=await navigator.mediaDevices.getUserMedia({audio:true});chunks=[];recorder=new MediaRecorder(stream);recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onstop=async()=>{clearTimeout(recordTimer);stream.getTracks().forEach(t=>t.stop());$('#record').disabled=true;$('#record').textContent='Transcribiendo…';try{const blob=new Blob(chunks,{type:recorder.mimeType});const result=await post('/api/transcribe',blob,true);$('#draft').value=($('#draft').value+' '+result.text).trim();$('#draft').dispatchEvent(new Event('input'));notice('Transcrito localmente. Revisa el texto y pulsa Enviar.');}catch(e){notice('No se pudo transcribir: '+e.message);}finally{$('#record').disabled=false;$('#record').textContent='Hablar';}};recorder.start();$('#record').textContent='Terminar dictado';notice('Grabando · máximo 60 segundos · el audio se borra tras transcribir');recordTimer=setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},60000);}catch{stream?.getTracks().forEach(t=>t.stop());notice('No se concedió acceso al micrófono. Puedes seguir escribiendo.');}};
window.speechSynthesis?.addEventListener('voiceschanged',()=>{if(state)renderVoices();});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&recorder?.state==='recording')recorder.stop();if(!document.hidden)refresh();});
window.addEventListener('online',()=>void refresh());window.addEventListener('offline',()=>void refresh());
// Presentation only: reuse the existing controls and persist disclosure preferences locally.
let conversationOptionsTrigger=null,conversationOptionsRoom=null,conversationStatusTarget=null;
function focusConversationStatus(){
 const dialog=$('#conversation-options');if(dialog.open){conversationOptionsTrigger=null;dialog.close();}
 const target=conversationStatusTarget;if(!target)return;
 target.setAttribute('tabindex','-1');target.focus({preventScroll:true});
 const top=window.scrollY+target.getBoundingClientRect().top-$('#chat-toolbar').getBoundingClientRect().height-16;
 window.scrollTo({top:Math.max(0,top),behavior:'auto'});
}
function renderConversationLayout(room){
 if($('#conversation-options').open&&conversationOptionsRoom!==room.id+':'+(room.agentId||'room')){conversationOptionsTrigger=null;$('#conversation-options').close();}
 const names=room.agentId?[state.agents[room.agentId]?.name||room.agentId]:[...selected].map(id=>state.agents[id]?.name||id);
 $('#participants-label').textContent=room.agentId?'Agente y accesos':'Participantes';
 const preview=$('#participants-summary');preview.textContent=names.length>2?names.slice(0,2).join(', ')+' y '+(names.length-2)+' más':names.join(' y ')||'Ninguno seleccionado';preview.title=names.join(', ');
 $('#conversation-options-room').textContent=room.title;
 const pending=(state.pending||[]).filter(item=>item.roomId===room.id),active=roomRound(room.id),background=(state.backgroundWorkers||[]).filter(worker=>worker.roomId===room.id),workflow=(state.workflows||[]).find(flow=>[flow.authorRoomId,flow.reviewerRoomId].includes(room.id));
 let label='';conversationStatusTarget=null;
 if(pending.length){label=pending.length===1?'1 solicitud pendiente':pending.length+' solicitudes pendientes';conversationStatusTarget=$('#approvals');}
 else if(active){label=(state.agents[active.agent]?.name||'Agente')+(active.stopping?' · deteniéndose':' · trabajando');conversationStatusTarget=$('#live-turn')?.hidden?$('#active'):$('#live-turn');}
 else if(background.length){label=background.length+' trabajo(s) en segundo plano';conversationStatusTarget=$('#background-work')||$('#active');}
 else if(workflow){label='Encargo '+(workflow.status==='paused'?'pausado':'en curso');conversationStatusTarget=$('#active');}
 for(const id of ['#chat-work-status','#conversation-options-alert']){const button=$(id);button.hidden=!label;button.textContent=label;button.classList.toggle('needs-attention',!!pending.length);}
 $('#chat-idle-status').hidden=!!label;$('#chat-idle-status').textContent=room.closedAt?'Sesión cerrada · guardada en el historial':'Conversación privada';
}
window.openConversationOptions=sectionId=>{
 const dialog=$('#conversation-options');conversationOptionsTrigger=document.activeElement;
 for(const id of ['#chat-more','#chat-audio-menu'])if($(id).contains(conversationOptionsTrigger))conversationOptionsTrigger=$(id).querySelector('summary');
 $('#chat-more').open=false;$('#chat-audio-menu').open=false;
 const optionsRoom=state?.rooms.find(item=>item.id===roomId);
 conversationOptionsRoom=roomId+':'+(optionsRoom?.agentId||'room');$('#conversation-options-notice').textContent='';
 if(!dialog.open)dialog.showModal();
 const room=state?.rooms.find(item=>item.id===roomId);if(room)window.renderSessions?.(room);
 if(sectionId){const section=document.getElementById(sectionId);if(section&&dialog.contains(section)){section.open=true;section.querySelector('summary')?.focus();section.scrollIntoView({block:'nearest'});}}
};
$('#conversation-options-close').onclick=()=>$('#conversation-options').close();
$('#conversation-options').addEventListener('close',()=>{if(conversationOptionsTrigger?.isConnected&&!document.querySelector('dialog[open]'))conversationOptionsTrigger.focus({preventScroll:true});});
$('#history-open').addEventListener('click',()=>{conversationOptionsTrigger=null;if($('#conversation-options').open)$('#conversation-options').close();});
$('#chat-work-status').onclick=focusConversationStatus;
$('#conversation-options-alert').onclick=focusConversationStatus;
$('#chat-voice-options').onclick=()=>window.openConversationOptions('conversation-voices');
for(const disclosure of document.querySelectorAll('[data-layout-pref]')){
 const key='crew-layout-'+disclosure.dataset.layoutPref;
 try{disclosure.open=localStorage.getItem(key)==='open';}catch{}
 disclosure.addEventListener('toggle',()=>{try{localStorage.setItem(key,disclosure.open?'open':'closed');}catch{}});
}
for(const id of ['#chat-more','#chat-audio-menu']){
 const menu=$(id);
 document.addEventListener('click',event=>{if(menu.open&&!menu.contains(event.target))menu.open=false;});
 menu.addEventListener('keydown',event=>{if(event.key==='Escape'&&menu.open){menu.open=false;menu.querySelector('summary').focus();event.preventDefault();event.stopPropagation();}});
}
$('#draft').value=localStorage.getItem('crew-draft-'+roomId)||'';
let pollTick=0;
refresh();setInterval(()=>{if(document.hidden||refreshFlight)return;pollTick++;const fast=!window.__crewSseConnected||offline||workingRooms().length>0||(state?.pending?.length||0)>0;if(fast||pollTick%3===0)void refresh();},1800);
