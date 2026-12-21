// Boards organise work. Preparing a draft never invokes an agent.
const boardStates=[['proposed','Propuestas'],['todo','Pendientes'],['doing','En curso'],['review','Para revisar'],['done','Terminadas']];
const boardStateName=value=>boardStates.find(([id])=>id===value)?.[1]||value;
const boardNode=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
const boardVisible=()=>!$('#board-view').hidden;
const boardRoom=()=>state?.rooms.find(room=>room.id===roomId);
let boardItems=[],boardData=null,boardRevision='',boardSelectedId=localStorage.getItem('crew-board')||'',boardFilter='all';
let boardListRequest=0,boardDetailRequest=0,boardBusy=false,boardEditor=null,boardReturnFocus=null,boardPreferredId=null,boardRenderedKey='',boardProjects=[],boardCreateRequest=0;
function boardMessage(text,error=false,target='#board-status'){
 const node=$(target);node.textContent=text;node.dataset.error=String(error);if(error)node.focus({preventScroll:true});
}
async function boardRequest(path,payload){
 const response=await fetch(path,{cache:'no-store',...(payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Crew-CSRF':state.csrf},body:JSON.stringify(payload)})});
 const data=await response.json();if(!response.ok){const error=Error(typeof data.error==='string'?data.error:'No se pudo completar la operación.');error.status=response.status;throw error;}return data;
}
function boardButton(text,callback,className){const button=boardNode('button',text,className);button.type='button';button.onclick=callback;return button;}
function boardRichText(node,text){if(typeof chatLinks==='function')chatLinks(node,String(text||''));else node.textContent=text||'';}
function boardPublicNotes(task){return (task.notes||[]).filter(note=>!/^\[\[mycrewai-room:[0-9a-f-]{36}\]\]$/.test(String(note.text||'').trim()));}
function boardTaskSnapshot(board,task){return task?JSON.stringify([board.id,board.projectId||'',task.id,task.title,task.desc||'',task.assignee||'',task.reviewer||'',task.roomId||'', [...(task.deps||[])].sort(),task.state,!!task.blocked]):null;}
function boardAgentName(id){return id?state?.agents[id]?.name||id:'Sin asignar';}
function boardSelectOptions(select,items,value){
 select.replaceChildren();for(const item of items){const option=boardNode('option',item.name);option.value=item.id;select.append(option);}select.value=value||'';
}
function boardCurrentTask(){return boardEditor?.taskId&&boardData?.id===boardEditor.boardId?boardData.tasks.find(task=>task.id===boardEditor.taskId):null;}
function boardMarkConflict(){
 if(!boardEditor||boardEditor.boardId!==boardData?.id||!$('#board-task-dialog').open||boardEditor.revision===boardRevision)return;
 $('#board-task-conflict').hidden=false;
 const task=boardCurrentTask();
 $('#board-task-current').textContent=task?['Título: '+task.title,'Descripción: '+(task.desc||'Sin descripción'),'Responsable: '+boardAgentName(task.assignee),'Estado: '+boardStateName(task.state),'Conversación: '+(state.rooms.find(room=>room.id===task.roomId)?.title||'Sin asociar')].join('\n\n'):'El tablero tiene una versión más reciente.';
 boardMessage('Hay cambios recientes. Revisa la versión guardada; tu borrador se conserva.',false,'#board-task-status');
}
function boardAccept(data,ownMutation=false){
 if(!data?.board||data.revision===undefined)throw Error('No se pudo leer el tablero.');
 if(data.board.id!==boardSelectedId)return;
 const changed=boardRevision!==data.revision;
 const editing=!ownMutation&&boardEditor?.boardId===data.board.id&&$('#board-task-dialog').open&&boardEditor.revision!==data.revision;
 const clean=editing&&boardEditor.taskId&&boardEditor.base&&JSON.stringify(boardEditorValues())===JSON.stringify(boardTaskFields(boardEditor.base));
 boardData=data.board;boardRevision=data.revision;boardDraw();
 if(clean&&boardCurrentTask()){
  const task=boardCurrentTask();boardEditor.revision=boardRevision;boardEditor.base=JSON.parse(JSON.stringify(task));
  boardFillEditor(task);boardDrawTaskMeta();boardMessage('',false,'#board-task-status');
 }else if(!ownMutation){if(editing&&changed)boardDrawTaskMeta();boardMarkConflict();}
 window.renderTaskWorkflow?.(boardCurrentTask());
}
function boardDrawLink(){
 const room=boardRoom(),linked=room?.boardId===boardSelectedId&&!!boardSelectedId;
 $('#board-link-panel').hidden=!room;
 $('#board-link-label').textContent=room?(linked?'Conversación vinculada: ':'Conversación actual: ')+room.title:'';
 $('#board-link-current').textContent=linked?'Desvincular conversación':'Vincular a este tablero';
 $('#board-link-current').disabled=boardBusy||!boardSelectedId||!room;
 $('#board-back-chat').disabled=boardBusy||!room;
}
function boardDraw(){
 const hasBoard=!!boardData&&boardData.id===boardSelectedId;
 $('#board-task-new').disabled=boardBusy||!hasBoard;
 boardDrawLink();
 const project=boardProjects.find(item=>item.id===boardData?.projectId);
 $('#board-meta').textContent=hasBoard?[boardData.title,boardData.projectId?'Proyecto: '+(project?.name||boardData.projectId):'',boardData.tasks.length+(boardData.tasks.length===1?' tarea':' tareas')].filter(Boolean).join(' · '):'';
 const key=JSON.stringify([boardSelectedId,boardRevision,boardFilter,boardBusy,state?Object.entries(state.agents).map(([id,agent])=>[id,agent.name]):[]]);
 if(key===boardRenderedKey)return;boardRenderedKey=key;
 const columns=$('#board-columns'),filters=$('#board-filters');
 const focus=document.activeElement?.dataset?.boardFocus;
 columns.replaceChildren();filters.replaceChildren();
 $('#board-empty').hidden=hasBoard&&boardData.tasks.length>0;
 $('#board-empty').textContent=hasBoard?'Todavía no hay tareas. Crea la primera para organizar lo que quieres conseguir.':'Crea un tablero para reunir las tareas y conversaciones de un proyecto.';
 filters.hidden=!hasBoard;
 if(!hasBoard)return;
 for(const [id,name] of [['all','Todas'],...boardStates]){
  const count=id==='all'?boardData.tasks.length:boardData.tasks.filter(task=>task.state===id).length;
  const button=boardButton(name+' · '+count,()=>{boardFilter=id;boardRenderedKey='';boardDraw();$('#board-filters').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});});
  button.setAttribute('aria-pressed',String(boardFilter===id));button.dataset.boardFocus='filter-'+id;filters.append(button);
 }
 for(const [id,name] of boardStates){
  const tasks=boardData.tasks.filter(task=>task.state===id),column=boardNode('section',undefined,'board-column');column.dataset.state=id;column.hidden=boardFilter!=='all'&&boardFilter!==id;column.setAttribute('aria-label',name);
  const heading=boardNode('h3',name);heading.append(boardNode('span',String(tasks.length),'board-column-count'));column.append(heading);
  if(!tasks.length)column.append(boardNode('p','Sin tareas en este estado.','board-column-empty'));
  for(const task of tasks){
   const card=boardNode('article',undefined,'board-card');card.dataset.taskId=task.id;
   const open=boardButton(task.title,()=>boardOpenTask(task.id),'board-card-open');open.dataset.boardFocus='task-'+task.id;open.setAttribute('aria-label','Abrir tarea: '+task.title);card.append(open);
   if(task.desc)card.append(boardNode('p',task.desc,'board-card-desc'));
   const assigneeMeta=boardNode('p',undefined,'board-card-meta');
   if(task.assignee){const dot=boardNode('span',undefined,'board-card-dot');const colorId=task.assignee==='specialist'||task.assignee==='analyst'?task.assignee:state?.agents?.[task.assignee]?.platform||task.assignee;dot.style.setProperty('--agent','var(--'+colorId+')');assigneeMeta.append(dot);}
   assigneeMeta.append(document.createTextNode(boardAgentName(task.assignee)));
   card.append(assigneeMeta);
   if(task.blocked)card.append(boardNode('span','Espera a sus dependencias','board-badge'));
   if(boardPublicNotes(task).length)card.append(boardNode('p',boardPublicNotes(task).length+' notas','board-card-meta'));
   const actions=boardNode('div',undefined,'board-actions');
   if(task.state==='proposed'){
    const approve=boardButton('Aprobar',()=>boardCardState(task,'todo'));approve.disabled=boardBusy;actions.append(approve);
   }else if(task.state==='review')actions.append(boardButton('Revisar resultado',()=>boardOpenTask(task.id)));
   if(task.roomId)actions.append(boardButton('Conversación',()=>boardOpenRoom(task.roomId)));
   if(actions.childElementCount)card.append(actions);column.append(card);
  }
  columns.append(column);
 }
 if(focus)for(const button of document.querySelectorAll('[data-board-focus]'))if(button.dataset.boardFocus===focus){button.focus({preventScroll:true});break;}
}
async function boardLoadList(){
 const request=++boardListRequest,targetRoom=roomId;
 const data=await boardRequest('/api/boards?roomId='+encodeURIComponent(targetRoom));
 if(request!==boardListRequest||!boardVisible()||roomId!==targetRoom)return false;
 boardItems=data.boards||[];
 if(boardPreferredId&&boardItems.some(item=>item.id===boardPreferredId))boardSelectedId=boardPreferredId;
 else if(!boardItems.some(item=>item.id===boardSelectedId))boardSelectedId=boardItems.find(item=>item.id===data.roomBoardId)?.id||boardItems[0]?.id||'';
 boardPreferredId=null;
 const signature=JSON.stringify(boardItems.map(item=>[item.id,item.title]));
 if($('#board-select').dataset.options!==signature){boardSelectOptions($('#board-select'),[{id:'',name:boardItems.length?'Elige un tablero':'Todavía no hay tableros'},...boardItems.map(item=>({id:item.id,name:item.title}))],boardSelectedId);$('#board-select').dataset.options=signature;}else $('#board-select').value=boardSelectedId;
 if(boardSelectedId)localStorage.setItem('crew-board',boardSelectedId);
 const room=boardRoom();if(room&&data.roomBoardId!==undefined)room.boardId=data.roomBoardId||null;
 boardDrawLink();return true;
}
async function boardLoadDetail(quiet=false){
 const target=boardSelectedId,request=++boardDetailRequest;
 if(!target){boardData=null;boardRevision='';boardRenderedKey='';boardDraw();return;}
 if(!quiet)boardMessage('Cargando tablero…');
 try{
  const data=await boardRequest('/api/boards/detail?boardId='+encodeURIComponent(target));
  if(request!==boardDetailRequest||!boardVisible()||boardSelectedId!==target)return;
  boardAccept(data);if(!quiet)boardMessage('Tablero actualizado.');
 }catch(error){if(request===boardDetailRequest&&boardVisible()&&boardSelectedId===target)boardMessage(error.message,!quiet);}
}
async function boardReload(quiet=false){
 if(boardBusy||!boardVisible())return;
 try{if(await boardLoadList())await boardLoadDetail(quiet);}catch(error){if(boardVisible())boardMessage(error.message,!quiet);}
}
window.boardVisibilityChanged=visible=>{if(!visible){++boardListRequest;++boardDetailRequest;}else boardDrawLink();};
window.openBoardView=async()=>{await boardReload();};
async function boardProjectCatalog(){
 const data=await boardRequest('/api/projects');boardProjects=data.projects||[];return boardProjects;
}
function boardEditorValues(){
 return {title:$('#board-task-name').value.trim(),desc:$('#board-task-desc').value,assignee:$('#board-task-assignee').value,reviewer:$('#board-task-reviewer')?.value||'',roomId:$('#board-task-room').value,deps:Array.from($('#board-task-deps').querySelectorAll('input:checked')).map(input=>input.value).sort()};
}
function boardTaskFields(task){return {title:task.title||'',desc:task.desc||'',assignee:task.assignee||'',reviewer:task.reviewer||'',roomId:task.roomId||'',deps:[...(task.deps||[])].sort()};}
function boardRememberDisclosure(details){
 const key='crew-board-detail-'+details.id;details.dataset.preference=key;
 try{details.open=localStorage.getItem(key)==='open';}catch{details.open=false;}
 details.addEventListener('toggle',()=>{try{localStorage.setItem(key,details.open?'open':'closed');}catch{}});
}
function boardOrganizeTask(){
 const form=$('#board-task-form'),work=$('#board-task-work');if(form.dataset.organized)return;form.dataset.organized='true';
 const objective=boardNode('h3','Objetivo','board-task-section-title');form.prepend(objective);
 const options=boardNode('details',undefined,'board-task-secondary');options.id='board-task-options';options.append(boardNode('summary','Conversación asociada'),$('#board-task-room').parentElement);
 const dependencies=$('#board-task-dependencies');dependencies.before(options);dependencies.classList.add('board-task-secondary');
 boardRememberDisclosure(options);boardRememberDisclosure(dependencies);
 const progress=boardNode('section',undefined,'board-task-progress');progress.id='board-task-progress';progress.setAttribute('aria-label','Progreso de la tarea');
 const stateRow=$('#board-task-state-label').parentElement,notesHeading=work.querySelector(':scope > h3'),explanation=work.querySelector(':scope > p.muted'),links=$('#board-task-chat').parentElement;
 progress.append(boardNode('h3','Progreso','board-task-section-title'),stateRow);work.prepend(progress);
 const workflow=$('#task-workflow');if(workflow)progress.append(workflow);
 if(notesHeading){notesHeading.textContent='Resultado y decisiones';notesHeading.classList.add('board-task-section-title');links.before(notesHeading);}
 links.classList.add('board-task-evidence-links');
 const decisions=boardNode('div',undefined,'board-task-decisions');decisions.id='board-task-decisions';progress.after(decisions);
 const manual=boardNode('details',undefined,'board-task-secondary');manual.id='board-task-manual';manual.append(boardNode('summary','Acciones manuales'));
 if(explanation)manual.append(explanation);manual.append($('#board-task-state-actions'));
 const prepare=boardNode('div',undefined,'board-actions');prepare.append($('#board-task-prepare'));manual.append(prepare);work.append(manual);boardRememberDisclosure(manual);
}
function boardFillEditor(task){
 $('#board-task-name').value=task?.title||'';$('#board-task-desc').value=task?.desc||'';
 boardSelectOptions($('#board-task-assignee'),[{id:'',name:'Sin asignar'},...Object.entries(state.agents).map(([id,agent])=>({id,name:agent.name}))],task?.assignee);
 window.fillWorkflowReviewer?.(task);
 const rooms=state.rooms.filter(room=>room.boardId===boardData.id);
 if(task?.roomId&&!rooms.some(room=>room.id===task.roomId))rooms.push({id:task.roomId,title:'Conversación vinculada'});
 boardSelectOptions($('#board-task-room'),[{id:'',name:'Sin asociar'},...rooms.map(room=>({id:room.id,name:room.title+(room.closedAt?' · cerrada':'')}))],task?.roomId);
 const deps=$('#board-task-deps');deps.replaceChildren();
 for(const other of boardData.tasks.filter(item=>item.id!==task?.id)){
  const label=boardNode('label'),input=boardNode('input');input.type='checkbox';input.value=other.id;input.checked=(task?.deps||[]).includes(other.id);label.append(input,boardNode('span',other.title+' · '+boardStateName(other.state)));deps.append(label);
 }
 if(!deps.childElementCount)deps.append(boardNode('p','No hay otras tareas que elegir.','muted'));
 const dependencies=$('#board-task-dependencies');if(!dependencies.dataset.preference)dependencies.open=!!task?.deps?.length;
 const dependencySummary=dependencies.querySelector?.('summary');if(dependencySummary)dependencySummary.textContent='Dependencias'+(task?.deps?.length?' · '+task.deps.length:' (opcional)');
 $('#board-task-conflict').hidden=true;
}
function boardDrawTaskMeta(){
 const task=boardCurrentTask(),work=$('#board-task-work');work.hidden=!task;
 $('#board-task-title').textContent=task?'Detalle de la tarea':'Crear tarea';
 $('#board-task-save').textContent=task?'Guardar cambios':'Crear tarea';
 if(!task)return;
 $('#board-task-state-label').textContent=boardStateName(task.state);$('#board-task-blocked').hidden=!task.blocked;
 const actions=$('#board-task-state-actions');actions.replaceChildren();
 if($('#board-task-form').dataset.organized){const destination=$(['review','proposed'].includes(task.state)?'#board-task-decisions':'#board-task-manual');if(actions.parentElement!==destination)destination.append(actions);}
 const transitions={proposed:[['todo','Aprobar propuesta']],todo:[['doing','Pasar a En curso']],doing:[['review','Enviar a revisión'],['todo','Volver a pendientes']],review:[['done','Aprobar resultado'],['doing','Pedir cambios']],done:[['todo','Reabrir tarea']]};
 for(const [next,label] of transitions[task.state]||[]){
  const button=boardButton(label,()=>boardChangeState(next));button.disabled=boardBusy||!!task.blocked&&['doing','done'].includes(next);button.dataset.transition=next;actions.append(button);
 }
 $('#board-task-prepare').disabled=boardBusy||!task.assignee||!!task.blocked||task.state==='proposed'||task.state==='done';
 $('#board-task-prepare').textContent=task.assignee?'Preparar mensaje para '+boardAgentName(task.assignee):'Elige responsable para preparar mensaje';
 $('#board-task-chat').hidden=!task.roomId;$('#board-task-chat').disabled=boardBusy;
 let files=$('#board-task-files');
 if(!files){files=boardButton('Archivos de esta tarea',()=>{const current=boardCurrentTask();if(current?.roomId)void window.openAttachments?.({roomId:current.roomId,taskId:current.id});});files.id='board-task-files';$('#board-task-chat').after(files);}
 files.hidden=!task.roomId||typeof window.openAttachments!=='function';
 const notes=$('#board-task-notes');notes.replaceChildren();
 if(!boardPublicNotes(task).length)notes.append(boardNode('li','Todavía no hay notas.','muted'));
 for(const note of boardPublicNotes(task)){
  const item=boardNode('li',undefined,'board-note');const by=note.by==='user'||note.by==='owner'||note.by==='human'?'Tú':boardAgentName(note.by);
  const stamp=note.at?new Date(note.at).toLocaleString('es',{dateStyle:'short',timeStyle:'short'}):'';
  item.append(boardNode('p',[by,stamp].filter(Boolean).join(' · '),'board-note-meta'));const content=boardNode('p');boardRichText(content,note.text);item.append(content);notes.append(item);
 }
 window.renderTaskWorkflow?.(task);
}
function boardOpenTask(taskId=null){
 if(!boardData||boardBusy)return;
 const task=taskId?boardData.tasks.find(item=>item.id===taskId):null;if(taskId&&!task)return;
 boardOrganizeTask();
 boardReturnFocus=document.activeElement;boardEditor={boardId:boardData.id,taskId,revision:boardRevision,base:task?JSON.parse(JSON.stringify(task)):null};
 boardFillEditor(task);$('#board-note-text').value='';boardDrawTaskMeta();boardMessage('',false,'#board-task-status');$('#board-task-dialog').showModal();$('#board-task-name').focus();
}
function boardCloseTask(){if(boardBusy)return;$('#board-task-dialog').close();boardEditor=null;if(boardReturnFocus?.isConnected)boardReturnFocus.focus({preventScroll:true});else $('#board-task-new').focus({preventScroll:true});}
function boardSetBusy(value){
 boardBusy=value;if(value){++boardDetailRequest;++boardListRequest;}
 $('#board-create-save').disabled=value;$('#board-create-close').disabled=value;$('#board-create-open').disabled=value;$('#board-reload').disabled=value;$('#board-select').disabled=value;
 for(const node of $('#board-task-dialog').querySelectorAll('button,input,textarea,select'))node.disabled=value;
 if(!value&&boardEditor)boardDrawTaskMeta();boardRenderedKey='';boardDraw();
}
async function boardConflictRefresh(){
 const target=boardEditor?.boardId;if(!target)return;
 try{const data=await boardRequest('/api/boards/detail?boardId='+encodeURIComponent(target));if(boardEditor?.boardId===target&&boardSelectedId===target){boardAccept(data);boardMarkConflict();}}catch(error){boardMessage(error.message,true,'#board-task-status');}
}
async function boardTaskMutation(payload,success){
 if(boardBusy||!boardEditor)return null;
 const editor=boardEditor;boardSetBusy(true);
 try{
  const data=await boardRequest('/api/boards/task',{boardId:editor.boardId,revision:editor.revision,...(payload.action==='create'?{}:{taskId:editor.taskId}),...payload});
  if(boardEditor!==editor||boardSelectedId!==editor.boardId)return data;
  boardAccept(data,true);editor.revision=data.revision;$('#board-task-conflict').hidden=true;
  if(payload.action==='create'){
   editor.taskId=data.taskId||data.board.tasks.find(task=>task.id===data.task?.id)?.id||data.board.tasks.filter(task=>!editor.existingIds?.has(task.id)).at(-1)?.id;
  }
  editor.base=boardCurrentTask()?JSON.parse(JSON.stringify(boardCurrentTask())):null;
  boardDrawTaskMeta();boardMessage(success,false,'#board-task-status');return data;
 }catch(error){
  boardMessage(error.message,true,'#board-task-status');if(error.status===409)await boardConflictRefresh();return null;
 }finally{boardSetBusy(false);}
}
async function boardCardState(task,next){
 if(boardBusy)return;boardSetBusy(true);const target=boardSelectedId,revision=boardRevision;
 try{const data=await boardRequest('/api/boards/task',{boardId:target,revision,action:'state',taskId:task.id,state:next});if(boardSelectedId===target){boardAccept(data);boardMessage('Tarea actualizada: '+boardStateName(next)+'.');}}
 catch(error){boardMessage(error.message,true);if(error.status===409)await boardLoadDetail(true);}finally{boardSetBusy(false);}
}
async function boardChangeState(next){
 if(next==='doing'&&boardCurrentTask()?.state==='review'){
  const note=$('#board-note-text').value.trim();
  if(!note){boardMessage('Escribe los cambios que necesitas en la nota y vuelve a pulsar Pedir cambios.',true,'#board-task-status');$('#board-note-text').focus();return;}
  if(!await boardTaskMutation({action:'note',text:note},'Cambios guardados como nota.'))return;
  if($('#board-note-text').value.trim()===note)$('#board-note-text').value='';
 }
 await boardTaskMutation({action:'state',state:next},next==='done'?'Resultado aprobado. La tarea está terminada.':next==='todo'?'Tarea aprobada y pendiente.':'Estado actualizado: '+boardStateName(next)+'.');
}
async function boardOpenRoom(targetId){
 if(boardBusy||navBusy)return;
 try{
  if(recorder?.state==='recording'||$('#record').disabled)throw Error('Termina el dictado antes de cambiar de conversación.');
  let target=state.rooms.find(room=>room.id===targetId);if(!target){await refresh();target=state.rooms.find(room=>room.id===targetId);}
  if(!target)throw Error('Esta conversación ya no está disponible. Elige otra en la tarea.');
  if($('#board-task-dialog').open)boardCloseTask();
  await navigateSpace(target.agentId?state.agents[target.agentId].platform:'room',target.agentId,target.id);
  if(roomId===targetId&&!$('#conversation-view').hidden){requestAnimationFrame(()=>{if(roomId!==targetId||$('#conversation-view').hidden)return;chatLayout();chatPosition($('#chat-end'),true);});}
 }catch(error){boardMessage(error.message,true,$('#board-task-dialog').open?'#board-task-status':'#board-status');}
}
function boardDraftText(board,task){
 return 'Tarea '+task.id+' del tablero «'+board.title+'»: '+task.title+'\n\n'+(task.desc?task.desc.slice(0,2600)+'\n\n':'')+'Trabaja en esta tarea y deja el resultado listo para mi revisión. Si necesitas aclaraciones, pregúntamelas.';
}
async function boardPrepareMessage(){
 if(boardBusy||!boardEditor)return;
 const task=boardCurrentTask(),board=boardData;if(!task?.assignee)return;
 if(!$('#board-task-conflict').hidden){boardMessage('Revisa los cambios del tablero antes de preparar el mensaje.',true,'#board-task-status');return;}
 if(JSON.stringify(boardEditorValues())!==JSON.stringify({title:task.title,desc:task.desc||'',assignee:task.assignee||'',reviewer:task.reviewer||'',roomId:task.roomId||'',deps:[...(task.deps||[])].sort()})){
  boardMessage('Guarda los cambios de la tarea antes de preparar el mensaje.',true,'#board-task-status');return;
 }
 const snapshot=boardTaskSnapshot(board,task);
 const agent=state.agents[task.assignee];if(!agent?.available){boardMessage('Este agente no está disponible ahora.',true,'#board-task-status');return;}
 if(recorder?.state==='recording'||$('#record').disabled){boardMessage('Termina el dictado antes de cambiar de conversación.',true,'#board-task-status');return;}
 boardSetBusy(true);const editor=boardEditor;let createdRoom=null;
 try{
  const fresh=await boardRequest('/api/boards/detail?boardId='+encodeURIComponent(board.id));
  if(boardTaskSnapshot(fresh.board,fresh.board.tasks.find(item=>item.id===task.id))!==snapshot){boardAccept(fresh);throw Error('La tarea cambió mientras preparabas el mensaje. Revisa su versión actual antes de continuar.');}
  const projectAgent=['codex','claude','gemini'].includes(task.assignee);
  let target=state.rooms.find(room=>room.id===task.roomId);
  if(target&&(target.closedAt||target.boardId!==board.id||target.agentId&&target.agentId!==task.assignee||projectAgent&&board.projectId&&(target.projects?.[task.assignee]||'')!==board.projectId))target=null;
  const previous=target?(target.id===roomId?$('#draft').value:localStorage.getItem('crew-draft-'+target.id)||''):'';
  const prepared=boardDraftText(board,task),separator=previous?'\n\n— Borrador que ya tenías —\n\n':'';
  if((prepared+separator+previous).length>4000)throw Error('La conversación tiene un borrador demasiado largo para añadir esta tarea. Se ha conservado: ábrelo y envíalo o acórtalo primero.');
  if(!target){
   createdRoom=await post('/api/rooms',{title:task.title.slice(0,80),agentId:task.assignee});
   if(projectAgent&&board.projectId)await post('/api/rooms/project',{roomId:createdRoom.id,agent:task.assignee,project:board.projectId});
   await boardRequest('/api/boards/link',{roomId:createdRoom.id,boardId:board.id});
   const latest=await boardRequest('/api/boards/detail?boardId='+encodeURIComponent(board.id));
   if(boardTaskSnapshot(latest.board,latest.board.tasks.find(item=>item.id===task.id))!==snapshot){boardAccept(latest);throw Error('La tarea cambió mientras se creaba la conversación. Revísala antes de volver a preparar el mensaje.');}
   const linked=await boardRequest('/api/boards/task',{boardId:board.id,revision:latest.revision,action:'edit',taskId:task.id,roomId:createdRoom.id});
   if(boardEditor===editor){boardAccept(linked,true);editor.revision=linked.revision;}
   await refresh();target=state.rooms.find(room=>room.id===createdRoom.id);if(!target)throw Error('Se creó la conversación. Actualiza el tablero para abrirla.');
  }
  const combined=prepared+separator+previous;
  localStorage.setItem('crew-draft-'+target.id,combined);
  boardSetBusy(false);boardCloseTask();await navigateSpace(target.agentId?state.agents[target.agentId].platform:'room',target.agentId,target.id);
  if(!target.agentId){selected=new Set([task.assignee]);render();}
  if(roomId!==target.id||$('#conversation-view').hidden)throw Error('El mensaje está guardado como borrador. Abre la conversación de la tarea para continuar.');
  $('#draft').value=combined;$('#draft').dispatchEvent(new Event('input'));$('#draft').focus({preventScroll:true});chatLayout();chatPosition($('#chat-end'),true);notice('Mensaje preparado. Revísalo y pulsa Enviar cuando quieras iniciar el trabajo.');
 }catch(error){
  const suffix=createdRoom?' La conversación nueva se conserva; no se ha enviado ningún mensaje.':'';
  boardMessage(error.message+suffix,true,$('#board-task-dialog').open?'#board-task-status':'#board-status');
 }finally{boardSetBusy(false);}
}
$('#board-select').onchange=async()=>{boardSelectedId=$('#board-select').value;localStorage.setItem('crew-board',boardSelectedId);boardData=null;boardRevision='';boardRenderedKey='';boardDraw();await boardLoadDetail();};
$('#board-reload').onclick=()=>boardReload();
$('#board-create-open').onclick=async()=>{
 const request=++boardCreateRequest;
 $('#board-create-name').value='';boardSelectOptions($('#board-create-project'),[{id:'',name:'Sin carpeta asociada'}],'');boardMessage('',false,'#board-create-status');$('#board-create-dialog').showModal();$('#board-create-name').focus();
 try{const projects=await boardProjectCatalog();if(request===boardCreateRequest&&$('#board-create-dialog').open)boardSelectOptions($('#board-create-project'),[{id:'',name:'Sin carpeta asociada'},...projects],'');}catch(error){if(request===boardCreateRequest&&$('#board-create-dialog').open)boardMessage('Puedes crear el tablero sin carpeta. '+error.message,false,'#board-create-status');}
};
$('#board-create-close').onclick=()=>{if(!boardBusy){++boardCreateRequest;$('#board-create-dialog').close();$('#board-create-open').focus();}};
$('#board-create-dialog').addEventListener('cancel',event=>{if(boardBusy)event.preventDefault();else ++boardCreateRequest;});
$('#board-create-form').onsubmit=async event=>{
 event.preventDefault();if(boardBusy)return;boardSetBusy(true);
 try{const data=await boardRequest('/api/boards/create',{title:$('#board-create-name').value.trim(),projectId:$('#board-create-project').value});boardSelectedId=data.board.id;boardPreferredId=data.board.id;localStorage.setItem('crew-board',boardSelectedId);boardAccept(data);$('#board-create-dialog').close();await boardLoadList();boardMessage('Tablero creado. Ya puedes añadir la primera tarea.');$('#board-task-new').focus();}
 catch(error){boardMessage(error.message,true,'#board-create-status');}finally{boardSetBusy(false);}
};
$('#board-task-new').onclick=()=>boardOpenTask();
$('#board-task-close').onclick=boardCloseTask;
$('#board-task-dialog').addEventListener('cancel',event=>{event.preventDefault();boardCloseTask();});
$('#board-task-form').onsubmit=async event=>{
 event.preventDefault();if(!boardEditor)return;
 const values=boardEditorValues();boardEditor.existingIds=new Set(boardData.tasks.map(task=>task.id));
 const result=await boardTaskMutation({action:boardEditor.taskId?'edit':'create',...values},boardEditor.taskId?'Cambios guardados.':'Tarea creada. Elige Preparar mensaje cuando quieras trabajar con el agente.');
 if(result&&boardCurrentTask())boardFillEditor(boardCurrentTask());
};
$('#board-note-form').onsubmit=async event=>{
 event.preventDefault();const text=$('#board-note-text').value.trim();if(!text){$('#board-note-text').focus();return;}
 if(await boardTaskMutation({action:'note',text},'Nota guardada.'))if($('#board-note-text').value.trim()===text)$('#board-note-text').value='';
};
$('#board-conflict-load').onclick=()=>{if(boardBusy)return;const task=boardCurrentTask();boardEditor.revision=boardRevision;boardEditor.base=task?JSON.parse(JSON.stringify(task)):null;boardFillEditor(task);boardDrawTaskMeta();boardMessage('Versión guardada cargada.',false,'#board-task-status');};
$('#board-conflict-keep').onclick=()=>{if(boardBusy)return;boardEditor.revision=boardRevision;$('#board-task-conflict').hidden=true;boardMessage('Borrador conservado. Revísalo y pulsa Guardar cambios para aplicarlo.',false,'#board-task-status');};
$('#board-task-prepare').onclick=boardPrepareMessage;
$('#board-task-chat').onclick=()=>{const task=boardCurrentTask();if(task?.roomId)void boardOpenRoom(task.roomId);};
$('#board-link-current').onclick=async()=>{
 if(boardBusy||!boardSelectedId)return;const room=boardRoom();if(!room)return;const target=room.id,boardId=room.boardId===boardSelectedId?'':boardSelectedId;boardSetBusy(true);
 try{await boardRequest('/api/boards/link',{roomId:target,boardId});const updated=state.rooms.find(item=>item.id===target);if(updated)updated.boardId=boardId||null;await refresh();boardDrawLink();boardMessage(boardId?'Conversación vinculada al tablero.':'Conversación desvinculada.');}
 catch(error){boardMessage(error.message,true);}finally{boardSetBusy(false);}
};
$('#board-back-chat').onclick=()=>boardOpenRoom(roomId);
$('#chat-board').onclick=()=>{$('#chat-more').open=false;boardPreferredId=boardRoom()?.boardId||null;void navigateSpace('board');};
const boardPriorRender=window.renderSessions;
window.renderSessions=room=>{boardPriorRender?.(room);$('#chat-board').textContent=room.boardId?'Abrir tablero del proyecto':'Vincular a un tablero';if(boardVisible())boardDrawLink();};
setInterval(()=>{if(boardVisible()&&!document.hidden&&!boardBusy)void boardReload(true);},5000);
