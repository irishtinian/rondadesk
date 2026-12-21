let approvalRenderKey='',activityRenderKey='',modelRenderKey='';
const questionDrafts=new Map();
let activityView=null,activityRequest=0,activityDisclosure=null;
function drawActivityHistory(history,events,key,status='',retry=null){
 if(activityRenderKey===key)return;
 const openIds=new Set([...history.querySelectorAll('details')].filter(item=>item.open).map(item=>item.getAttribute?.('data-activity-id')));
 activityRenderKey=key;history.replaceChildren();
 const note=document.createElement('p');note.className='muted';note.textContent='Cada agente conserva su sesión nativa, incluidas herramientas y resultados. Aquí se muestran actividad y decisiones. El runtime puede compactar el contexto que envía al modelo; el archivo nativo se conserva.';history.append(note);
 if(status){const notice=document.createElement('p');notice.setAttribute('role','status');notice.textContent=status;history.append(notice);}
 if(retry){const button=document.createElement('button');button.type='button';button.textContent='Reintentar';button.onclick=retry;history.append(button);}
 for(const [index,event] of events.entries()){
  const details=document.createElement('details'),summary=document.createElement('summary'),id=String(event.id??index);details.setAttribute('data-activity-id',id);details.open=openIds.has(id);
  summary.textContent=(state.agents[event.agent]?.name||event.agent)+' · '+event.title+' · '+({answered:'Respondido',pending:'Pendiente',approved:'Aprobado',denied:'Rechazado',expired:'Caducado',cancelled:'Cancelado',interrupted:'Interrumpido',started:'Iniciado',completed:'Completado'}[event.status]||event.status);details.append(summary);
  if(event.details){const pre=document.createElement('pre');pre.textContent=JSON.stringify(event.details,null,2);details.append(pre);}
  if(event.answer){const answer=document.createElement('p');answer.textContent='Tu respuesta: '+event.answer;details.append(answer);}history.append(details);
 }
}
function renderActivityHistory(room){
 const history=document.querySelector('#tool-history');
 if(room.activityVersion===undefined){
  if(activityView){++activityRequest;activityView=null;history.replaceChildren();activityRenderKey='';}
  const events=room.activity||[];drawActivityHistory(history,events,room.id+JSON.stringify(events));return;
 }
 const disclosure=history.parentElement;
 if(disclosure&&activityDisclosure!==disclosure){
  activityDisclosure=disclosure;disclosure.addEventListener('toggle',()=>{if(disclosure.open&&activityView)renderActivityHistory(activityView.room);});
 }
 if(activityView?.room.id!==room.id){
  ++activityRequest;activityView={room,version:room.activityVersion,covered:new Set(),events:[],loadedVersion:null,loading:false,error:null};history.replaceChildren();activityRenderKey='';
 }
 const view=activityView;view.room=room;
 if(view.version!==room.activityVersion){++activityRequest;view.version=room.activityVersion;view.loading=false;view.error=null;}
 const container=history.closest?.('dialog');
 const open=disclosure?.open&&(!container||container.open)&&!document.querySelector('#conversation-view')?.hidden;
 if(open&&!view.covered.has(view.version)&&!view.loading&&!view.error){
  view.loading=true;const request=++activityRequest,version=view.version;
  void (async()=>{
   try{
    const response=await fetch('/api/rooms/activity?roomId='+encodeURIComponent(room.id),{cache:'no-store'}),data=await response.json();
    if(!response.ok)throw Error(data.error||'No se pudo cargar la actividad.');
    if(data.roomId!==room.id||!Array.isArray(data.activity)||data.activityVersion===undefined)throw Error('La respuesta de actividad no es válida.');
    if(request!==activityRequest||activityView!==view||typeof roomId!=='undefined'&&roomId!==room.id)return;
    view.events=data.activity;view.loadedVersion=data.activityVersion;view.covered=new Set([version,data.activityVersion]);view.loading=false;view.error=null;renderActivityHistory(view.room);
   }catch(error){
    if(request!==activityRequest||activityView!==view||typeof roomId!=='undefined'&&roomId!==room.id)return;
    view.loading=false;view.error=error.message||'No se pudo cargar la actividad.';renderActivityHistory(view.room);
   }
  })();
 }
 const status=view.loading?'Cargando actividad…':view.error?'No se pudo cargar la actividad. '+view.error:!view.covered.has(view.version)?'Abre esta sección para consultar la actividad.':!view.events.length?'Todavía no hay actividad en esta sesión.':'';
 const retry=view.error?()=>{if(activityView!==view)return;view.error=null;renderActivityHistory(view.room);}:null;
 drawActivityHistory(history,view.events,JSON.stringify(['activity',room.id,view.version,view.loadedVersion,view.loading,view.error]),status,retry);
}
function renderNativeSession(room){
 const pending=state.pending||[];
 const approvals=pending.filter(item=>item.roomId===room.id);
 for(const id of questionDrafts.keys())if(!pending.some(item=>item.id===id))questionDrafts.delete(id);
 const panel=document.querySelector('#approvals');
 const elsewhere=[...new Set(pending.filter(item=>item.roomId!==room.id).map(item=>item.roomId))];
 const key=JSON.stringify([room.id,approvals,elsewhere]);
 if(key!==approvalRenderKey){
  approvalRenderKey=key;panel.replaceChildren();panel.hidden=!approvals.length&&!elsewhere.length;
  for(const id of elsewhere){const target=state.rooms.find(r=>r.id===id);if(!target)continue;const button=document.createElement('button');button.textContent='Solicitud pendiente · '+(target.title||'Abrir sesión');button.onclick=()=>navigateSpace(target.agentId?state.agents[target.agentId].platform:'room',target.agentId,target.id);panel.append(button);}
  for(const item of approvals){
   const card=document.createElement('article'),title=document.createElement('h3'),details=document.createElement('pre'),info=document.createElement('p');
   if(item.kind==='question'){
    title.textContent=item.title;info.textContent=item.details?.question||'El agente necesita una aclaración.';
    const input=document.createElement('textarea');input.maxLength=4000;input.setAttribute('aria-label','Tu respuesta al agente');input.value=questionDrafts.get(item.id)||'';input.oninput=()=>questionDrafts.set(item.id,input.value);
    card.append(title,info,input);
    for(const choice of Array.isArray(item.details?.choices)?item.details.choices:[]){const button=document.createElement('button');button.textContent=typeof choice==='string'?choice:String(choice.label||choice.text||choice.value||'Opción');button.onclick=()=>{input.value=button.textContent;input.oninput();input.focus();};card.append(button);}
    const sendAnswer=document.createElement('button');sendAnswer.textContent='Enviar respuesta';sendAnswer.onclick=async()=>{
     if(!input.value.trim())return notice('Escribe una respuesta para el agente.');
     sendAnswer.disabled=true;
     try{await post('/api/questions',{roomId:room.id,id:item.id,answer:input.value});await refresh();}
     catch(e){notice(e.message);sendAnswer.disabled=false;}
    };card.append(sendAnswer);panel.append(card);continue;
   }
   title.textContent=item.title;details.textContent=JSON.stringify(item.details,null,2);info.textContent='Esta autorización sirve para esta solicitud. Si no respondes, se rechazará al caducar.';
   card.append(title,details,info);
   for(const [decision,label] of [['allow','Aprobar una vez'],['deny','Rechazar']]){
    const button=document.createElement('button');button.textContent=label;button.onclick=async()=>{
     card.querySelectorAll('button').forEach(b=>b.disabled=true);
     try{await post('/api/approvals',{roomId:room.id,id:item.id,decision});await refresh();}
     catch(e){notice(e.message);card.querySelectorAll('button').forEach(b=>b.disabled=false);}
    };card.append(button);
   }panel.append(card);
  }
 }
 renderActivityHistory(room);renderModelChip(room);
 document.querySelector('#native-status').textContent=Object.keys(room.native||{}).length?'Continuidad nativa activa · herramientas conservadas por agente':'La continuidad nativa se iniciará con el próximo mensaje. Los mensajes anteriores se conservarán como contexto.';
 const modelPanel=document.querySelector('#session-models');
 const modelKey=JSON.stringify([room.id,room.models,room.closedAt,activeRounds().map(r=>r.roomId),state.modelDefaults]);
 if(modelRenderKey!==modelKey){
  modelRenderKey=modelKey;modelPanel.replaceChildren();
  const explanation=document.createElement('p');explanation.className='muted';explanation.textContent='Solo cambia el modelo de este agente en esta sesión, a partir del próximo turno. No cambia Telegram ni la configuración global. Disponibilidad y cuotas dependen del proveedor; el runtime puede usar su alternativa configurada.';modelPanel.append(explanation);
  for(const [id,agent] of Object.entries(state.agents).filter(([id])=>!room.agentId||room.agentId===id)){
   const label=document.createElement('label');label.textContent=agent.name;const select=document.createElement('select');select.setAttribute('aria-label','Modelo de '+agent.name);
   for(const item of [{value:'',label:modelDefaultText(id,'Predeterminado del agente')},...(state.modelOptions?.[id]||[])]){const option=document.createElement('option');option.value=item.value;option.textContent=item.label;select.append(option);}
   select.value=room.models?.[id]||'';select.disabled=!!room.closedAt||!!roomRound(room.id);
   select.onchange=async()=>{select.disabled=true;try{await post('/api/rooms/model',{roomId:room.id,agent:id,model:select.value});await refresh();notice('Modelo guardado para el próximo turno de esta sesión.');}catch(e){notice(e.message);modelRenderKey='';renderNativeSession(room);}};
   label.append(select);modelPanel.append(label);
  }
 }
}
// === modelos ===
// Chip de la cabecera, hoja «Modelo de <agente>» y hoja «Nueva sesión». Todo trata del modelo ELEGIDO para los próximos turnos;
// el que el runtime usó de verdad sigue siendo «Modelo real» bajo cada respuesta (app.js) y no se mezcla aquí.
let modelChipKey='',modelSheetKey='',modelSheetBusy=false,modelSheetRoomId=null,newSessionResolve=null;
const modelNode=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
const modelChoices=agent=>Array.isArray(state.modelOptions?.[agent])?state.modelOptions[agent]:[];
const modelName=(agent,value)=>modelChoices(agent).find(item=>item.value===value)?.label||value;
// Defecto del usuario (solo si sigue entre las opciones) y defecto efectivo: usuario → fichero de opciones → '' (lo decide el runtime).
const modelUserDefault=agent=>{const value=state.modelDefaults?.[agent];return modelChoices(agent).some(item=>item.value===value)?value:'';};
const modelEffectiveDefault=agent=>modelUserDefault(agent)||state.modelOptions?.defaults?.[agent]||'';
const modelDefaultText=(agent,prefix='Predeterminado')=>{const value=modelEffectiveDefault(agent);return prefix+(value?' · '+modelName(agent,value):'');};
const modelSheetAgents=room=>Object.entries(state.agents).filter(([id])=>(!room.agentId||room.agentId===id)&&modelChoices(id).length);
// Mismo criterio que el <select> de Opciones: no se cambia con la sesión cerrada ni con un turno en curso.
const modelLock=room=>room.closedAt?'Esta sesión está cerrada: retómala para cambiar su modelo.':roomRound(room.id)?'Hay un turno en curso: podrás cambiar el modelo cuando termine.':'';
function renderModelChip(room){
 const chip=document.querySelector('#model-chip'),list=modelSheetAgents(room),key=JSON.stringify([room.id,room.agentId,room.models,state.modelDefaults,list.map(([id])=>id)]);
 if(key!==modelChipKey){
  modelChipKey=key;chip.hidden=!list.length;
  if(room.agentId&&list.length){
   const [id,agent]=list[0],chosen=room.models?.[id]||'',fallback=modelEffectiveDefault(id),text=chosen?modelName(id,chosen):modelDefaultText(id);
   // Dos tramos para que la cabecera en una línea (style.css) pueda dejar solo el nombre del modelo, o retirar el chip si no hay nombre que enseñar.
   chip.className=chosen||fallback?'':'model-chip-plain';
   chip.replaceChildren(...(chosen?[]:[modelNode('span','model-chip-prefix',fallback?'Predeterminado · ':'Predeterminado')]),...(chosen||fallback?[modelNode('span','model-chip-name',modelName(id,chosen||fallback))]:[]));
   chip.title='Modelo elegido: '+text+' · Cambiar';chip.setAttribute('aria-label','Modelo elegido para '+agent.name+': '+text+'. Cambiar modelo');
  }else{chip.className='';chip.replaceChildren(modelNode('span','model-chip-name','Modelos'));chip.title='Modelos elegidos en esta sesión · Cambiar';chip.setAttribute('aria-label','Modelos elegidos en esta sesión. Cambiar modelos');}
 }
 if(document.querySelector('#model-sheet').open)renderModelSheet(room);
}
function modelSheetNotice(text){document.querySelector('#model-sheet-status').textContent=text;notice(text);}
// `focus`=[agente,valor,'option'|'default'] devuelve el foco al mismo control tras repintar.
function renderModelSheet(room,focus=null){
 const sheet=document.querySelector('#model-sheet'),box=document.querySelector('#model-sheet-list'),list=modelSheetAgents(room),lock=modelLock(room);
 const key=JSON.stringify([room.id,room.agentId,room.models,state.modelDefaults,lock,modelSheetBusy,list.map(([id])=>id)]);
 if(key===modelSheetKey&&!focus)return;
 if(modelSheetRoomId!==room.id){modelSheetRoomId=room.id;document.querySelector('#model-sheet-status').textContent='';}
 modelSheetKey=key;
 document.querySelector('#model-sheet-title').textContent=room.agentId&&list.length?'Modelo de '+list[0][1].name:'Modelos de esta sesión';
 const lockNote=document.querySelector('#model-sheet-lock');lockNote.hidden=!lock;lockNote.textContent=lock?lock+' «Usar siempre» sí está disponible.':'';
 let target=null;const groups=[];
 for(const [id,agent] of list){
  const group=modelNode('div','model-group'),chosen=room.models?.[id]||'',userDefault=modelUserDefault(id),effective=modelEffectiveDefault(id),radios=[];
  group.setAttribute('role','radiogroup');group.setAttribute('aria-label','Modelo de '+agent.name);
  if(!room.agentId)group.append(modelNode('h3','',agent.name));
  for(const item of [{value:'',label:'Predeterminado del agente'},...modelChoices(id)]){
   const row=modelNode('div','model-row'),option=modelNode('button','model-option'),text=modelNode('span','model-option-text');
   option.type='button';option.setAttribute('role','radio');option.setAttribute('aria-checked',String(item.value===chosen));option.disabled=!!lock||modelSheetBusy;
   text.append(modelNode('strong','',item.label));
   if(!item.value)text.append(modelNode('span','model-option-detail',effective?'Ahora: '+modelName(id,effective):'Lo decide el propio agente'));
   else if(item.value===effective)text.append(modelNode('span','model-badge','Predeterminado'));
   option.append(text);option.onclick=()=>void modelChoose(room.id,id,item.value);
   radios.push(option);row.append(option);
   if(item.value){
    const isDefault=item.value===userDefault,action=modelNode('button','model-default-action',isDefault?'Quitar como predeterminado':'Usar siempre');
    action.type='button';action.disabled=modelSheetBusy;action.setAttribute('aria-label',(isDefault?'Quitar '+item.label+' como predeterminado de ':'Usar siempre '+item.label+' con ')+agent.name);
    action.onclick=()=>void modelSetDefault(room.id,id,isDefault?'':item.value,item.label,agent.name);
    row.append(action);if(focus&&focus[0]===id&&focus[1]===item.value&&focus[2]==='default')target=action;
   }
   if(focus&&focus[0]===id&&focus[1]===item.value&&focus[2]==='option')target=option;
   group.append(row);
  }
  // Flechas: se mueven entre las opciones del grupo, como en un grupo de radio.
  group.onkeydown=event=>{
   const step={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[event.key],index=radios.indexOf(event.target);
   if(!step||index<0)return;event.preventDefault();radios[(index+step+radios.length)%radios.length].focus();
  };
  groups.push(group);
 }
 box.replaceChildren(...groups);
 if(target&&!target.disabled)target.focus();else if(focus)document.querySelector('#model-sheet-close').focus();
 return sheet;
}
const modelSheetRoom=id=>state.rooms.find(room=>room.id===id);
async function modelSheetRun(targetRoomId,focus,work){
 if(modelSheetBusy)return;
 modelSheetBusy=true;const before=modelSheetRoom(targetRoomId);if(before)renderModelSheet(before);
 let message;
 try{message=await work();await refresh();}catch(error){message=error.message;}
 modelSheetBusy=false;modelRenderKey='';
 const room=modelSheetRoom(targetRoomId);
 if(room){modelSheetKey='';if(document.querySelector('#model-sheet').open)renderModelSheet(room,focus);renderNativeSession(room);}
 modelSheetNotice(message);
}
// Mismo POST y mismo aviso que el <select> de Opciones.
function modelChoose(targetRoomId,agent,model){
 return modelSheetRun(targetRoomId,[agent,model,'option'],async()=>{await post('/api/rooms/model',{roomId:targetRoomId,agent,model});return 'Modelo guardado para el próximo turno de esta sesión.';});
}
function modelSetDefault(targetRoomId,agent,model,label,agentName){
 return modelSheetRun(targetRoomId,[agent,model||modelUserDefault(agent),'default'],async()=>{
  await post('/api/models/default',{agent,model});
  return model?label+' queda como predeterminado de '+agentName+'. No cambia las sesiones que ya tienen un modelo propio.':label+' ya no es el predeterminado de '+agentName+'.';
 });
}
document.querySelector('#model-chip').onclick=()=>{
 const room=modelSheetRoom(roomId),sheet=document.querySelector('#model-sheet');if(!room||sheet.open)return;
 document.querySelector('#model-sheet-status').textContent='';modelSheetKey='';modelSheetRoomId=room.id;renderModelSheet(room);sheet.showModal();
 const agent=modelSheetAgents(room)[0]?.[0];if(agent)renderModelSheet(room,[agent,room.models?.[agent]||'','option']);
};
document.querySelector('#model-sheet-close').onclick=()=>document.querySelector('#model-sheet').close();
// Hoja «Nueva sesión»: sustituye al cuadro nativo que pedía el nombre. Devuelve {title,model} o null si se cancela (botón, Esc o fondo).
// El selector de modelo solo aparece en una conversación privada con un agente que tiene opciones, prellenado con el defecto del usuario.
function askNewSession({title,agent=null}){
 const dialog=document.querySelector('#new-session-dialog');if(dialog.open||newSessionResolve)return Promise.resolve(null);
 const name=document.querySelector('#new-session-name'),select=document.querySelector('#new-session-model'),choices=agent?modelChoices(agent):[];
 name.value=title;document.querySelector('#new-session-status').textContent='';
 document.querySelector('#new-session-model-field').hidden=!choices.length;select.replaceChildren();
 if(choices.length){
  document.querySelector('#new-session-model-label').textContent='Modelo de '+state.agents[agent].name;
  for(const item of [{value:'',label:modelDefaultText(agent)},...choices]){const option=modelNode('option','',item.label);option.value=item.value;select.append(option);}
 }
 select.value=choices.length?modelUserDefault(agent):'';
 return new Promise(resolve=>{newSessionResolve=resolve;dialog.showModal();name.focus();name.select?.();});
}
function newSessionFinish(answer){const resolve=newSessionResolve;newSessionResolve=null;resolve?.(answer);}
// Enter en el nombre envía el formulario; un nombre vacío no crea nada y lo explica.
document.querySelector('#new-session-form').onsubmit=event=>{
 event.preventDefault();
 const title=document.querySelector('#new-session-name').value.trim();
 if(!title){document.querySelector('#new-session-status').textContent='Escribe un nombre para la sesión.';document.querySelector('#new-session-name').focus();return;}
 const answer={title,model:document.querySelector('#new-session-model-field').hidden?'':document.querySelector('#new-session-model').value};
 newSessionFinish(answer);document.querySelector('#new-session-dialog').close();
};
document.querySelector('#new-session-cancel').onclick=()=>document.querySelector('#new-session-dialog').close();
document.querySelector('#new-session-dialog').onclose=()=>newSessionFinish(null);
// === fin modelos ===
const priorRenderSessions=window.renderSessions;
window.renderSessions=room=>{priorRenderSessions?.(room);renderNativeSession(room);};
