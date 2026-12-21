// Explicit owner actions start work; polling only displays saved progress.
const workflowNames={preparing:'Preparando encargo',authoring:'Responsable trabajando',reviewing:'Revisor comprobando',paused:'Pausado antes de la revisión',stopping:'Deteniendo',human_review:'Resultado listo para tu revisión',approved:'Resultado aprobado por ti',changes_requested:'Cambios solicitados · pendiente de nuevo encargo',failed:'Necesita tu atención',stopped:'Detenido',interrupted:'Interrumpido al reiniciar'};
const workflowActive=new Set(['preparing','authoring','reviewing','paused','stopping','human_review']);
let workflowItems=[],workflowRequest=0,workflowMutation=false,workflowLoadError='';
let workflowDecision=null;
function workflowDialog(text,feedback=false){
 if(workflowDecision)return workflowDecision.text===text&&workflowDecision.feedback===feedback?workflowDecision.promise:Promise.resolve(feedback?null:false);
 const dialog=boardNode('dialog',undefined,'board-dialog workflow-dialog'),title=boardNode('h3',feedback?'Pedir cambios':'Confirmar encargo'),description=boardNode('p',text),actions=boardNode('div',undefined,'board-actions'),source=document.activeElement;
 dialog.id='workflow-confirm-dialog';title.id='workflow-confirm-title';dialog.setAttribute('aria-labelledby',title.id);dialog.append(title,description);
 let input;if(feedback){const label=boardNode('label','Cambios que necesitas');input=boardNode('textarea');input.id='workflow-feedback';input.rows=5;input.maxLength=8000;label.htmlFor=input.id;dialog.append(label,input);}
 let resolveDecision,finished=false;const promise=new Promise(resolve=>resolveDecision=resolve);workflowDecision={promise,text,feedback};
 function finish(value){if(finished)return;finished=true;workflowDecision=null;if(dialog.open)dialog.close();dialog.remove();if(source?.isConnected)source.focus({preventScroll:true});else $('#board-task-close')?.focus({preventScroll:true});resolveDecision(value);}
 const cancel=boardButton('Cancelar',()=>finish(feedback?null:false)),accept=boardButton('Confirmar',()=>finish(feedback?input.value.trim():true),'board-primary');cancel.id='workflow-confirm-cancel';accept.id='workflow-confirm-accept';
 if(feedback){accept.disabled=true;input.addEventListener('input',()=>{accept.disabled=!input.value.trim();});}
 actions.append(cancel,accept);dialog.append(actions);dialog.addEventListener('cancel',event=>{event.preventDefault();finish(feedback?null:false);});dialog.addEventListener('close',()=>finish(feedback?null:false));document.body.append(dialog);dialog.showModal();cancel.focus({preventScroll:true});return promise;
}
async function workflowConfirm(text){return workflowDialog(text);}
function workflowFor(task){return workflowItems.filter(item=>item.boardId===boardData?.id&&item.taskId===task?.id).sort((a,b)=>b.createdAt-a.createdAt)[0];}
window.fillWorkflowReviewer=task=>{
 let select=$('#board-task-reviewer');if(!select){const field=boardNode('div'),label=boardNode('label','Revisor opcional');label.htmlFor='board-task-reviewer';select=boardNode('select');select.id='board-task-reviewer';field.append(label,select);$('#board-task-assignee').parentElement.after(field);}
 boardSelectOptions(select,[{id:'',name:'Sin revisor · yo reviso el resultado'},...Object.entries(state.agents).map(([id,agent])=>({id,name:agent.name}))],task?.reviewer);
};
async function workflowRefresh(){
 if(!boardVisible()||workflowMutation||!boardSelectedId)return;
 const boardId=boardSelectedId,request=++workflowRequest;
 try{const data=await boardRequest('/api/workflows?boardId='+encodeURIComponent(boardId));if(request!==workflowRequest||boardSelectedId!==boardId||!boardVisible())return;workflowItems=data.workflows||[];workflowLoadError='';window.renderTaskWorkflow(boardCurrentTask());}
 catch(error){if(request===workflowRequest&&boardSelectedId===boardId){workflowLoadError=error.message;window.renderTaskWorkflow(boardCurrentTask());}}
}
function workflowDraftClean(task){return JSON.stringify(boardEditorValues())===JSON.stringify({title:task.title,desc:task.desc||'',assignee:task.assignee||'',reviewer:task.reviewer||'',roomId:task.roomId||'',deps:[...(task.deps||[])].sort()});}
async function workflowAction(action,w,extra={}){
 if(workflowMutation||boardBusy)return;
 workflowMutation=true;++workflowRequest;boardSetBusy(true);
 try{
  const data=await boardRequest('/api/workflows/'+action,{id:w.id,version:w.version,...extra});
  workflowItems=workflowItems.filter(item=>item.id!==data.workflow.id).concat(data.workflow);
  if(['approve','changes'].includes(action)){await boardLoadDetail(true);if(boardEditor){boardEditor.revision=boardRevision;boardFillEditor(boardCurrentTask());}}
  boardMessage(action==='approve'?'Resultado aprobado.':action==='changes'?'Cambios guardados. El responsable no se volverá a ejecutar hasta que tú lo encargues.':action==='pause'?'Se terminará el paso actual y no se iniciará el siguiente.':action==='resume'?'Revisión solicitada.':'Detención solicitada. Comprueba los efectos del trabajo.',false,'#board-task-status');
 }catch(error){boardMessage(error.message,true,'#board-task-status');}
 finally{workflowMutation=false;boardSetBusy(false);void workflowRefresh();}
}
async function workflowStart(task){
 if(workflowMutation||boardBusy)return;
 if(!workflowDraftClean(task)||!$('#board-task-conflict').hidden){boardMessage('Guarda y revisa los cambios de la tarea antes de ejecutarla.',true,'#board-task-status');return;}
 const boardId=boardData.id,revision=boardRevision,key='crew-workflow-request-'+boardId+'-'+task.id;
 if(!await workflowConfirm('¿Ejecutar «'+task.title+'» con '+boardAgentName(task.assignee)+(task.reviewer?' y después pedir una revisión de lectura a '+boardAgentName(task.reviewer):'')+'? Se abrirán conversaciones visibles. Solo este encargo queda autorizado y tú aceptarás el resultado.'))return;
 if(workflowMutation||boardBusy)return;
 if(boardData?.id!==boardId||boardRevision!==revision||boardCurrentTask()?.id!==task.id||!workflowDraftClean(task)){boardMessage('La tarea cambió mientras confirmabas. Revisa la versión actual antes de ejecutar.',true,'#board-task-status');return;}
 let pending;try{pending=JSON.parse(localStorage.getItem(key));}catch{}if(!pending||pending.revision!==revision)pending={revision,requestId:crypto.randomUUID()};localStorage.setItem(key,JSON.stringify(pending));
 workflowMutation=true;++workflowRequest;boardSetBusy(true);
 try{
  const data=await boardRequest('/api/workflows/start',{boardId,taskId:task.id,revision,requestId:pending.requestId});
  workflowItems=workflowItems.filter(item=>item.id!==data.workflow.id).concat(data.workflow);localStorage.removeItem(key);
  await refresh();await boardLoadDetail(true);if(boardEditor?.boardId===boardId){boardEditor.revision=boardRevision;boardFillEditor(boardCurrentTask());}
  boardMessage('Encargo iniciado. Puedes seguirlo aquí o en sus conversaciones.',false,'#board-task-status');
 }catch(error){boardMessage(error.message,true,'#board-task-status');}
 finally{workflowMutation=false;boardSetBusy(false);void workflowRefresh();}
}
window.renderTaskWorkflow=task=>{
 let panel=$('#task-workflow');if(!panel){panel=boardNode('section',undefined,'task-workflow');panel.id='task-workflow';panel.setAttribute('aria-label','Encargo y revisión');const work=$('#board-task-work'),progress=work.querySelector?.('#board-task-progress');if(progress)progress.append(panel);else work.prepend(panel);}
 panel.hidden=!task;if(!task){panel.replaceChildren();panel.dataset.renderKey='';return;}
 const w=workflowFor(task),active=w&&workflowActive.has(w.status);
 for(const input of $('#board-task-form').querySelectorAll('input,textarea,select,button'))input.disabled=!!(boardBusy||active);
 for(const button of $('#board-task-state-actions').querySelectorAll('button'))button.disabled=!!(boardBusy||active||task.blocked&&['doing','done'].includes(button.dataset.transition));
 $('#board-task-prepare').disabled=!!(boardBusy||active||!task.assignee||task.blocked||['proposed','done'].includes(task.state));
 const key=JSON.stringify([boardData.id,task.id,task.title,task.desc,task.assignee,task.reviewer,task.state,task.blocked,task.deps,task.roomId,w,boardBusy,workflowMutation,workflowLoadError]);
 if(panel.dataset.renderKey===key)return;panel.dataset.renderKey=key;
 const focus=panel.contains(document.activeElement)?document.activeElement?.dataset.workflowFocus:null;panel.replaceChildren();
 const restoreFocus=()=>{for(const button of panel.querySelectorAll('button'))button.dataset.workflowFocus=button.textContent;if(focus){const target=[...panel.querySelectorAll('button')].find(button=>button.dataset.workflowFocus===focus&&!button.disabled);if(target)target.focus({preventScroll:true});else{panel.tabIndex=-1;panel.focus({preventScroll:true});}}};
 const heading=boardNode('h3','Encargo y revisión');panel.append(heading);
 if(workflowLoadError){panel.append(boardNode('p','No se pudo actualizar el seguimiento. '+workflowLoadError,'muted'),boardButton('Reintentar',()=>workflowRefresh()));}
 if(!active){const button=boardButton('Ejecutar encargo',()=>workflowStart(task),'board-primary');button.disabled=boardBusy||workflowMutation||task.state!=='todo'||!task.assignee||!!task.blocked;panel.append(button,boardNode('p','Ejecuta la tarea aprobada y deja el resultado para tu aceptación. Asignar responsables por sí solo no inicia trabajo.','muted'));}
 if(!w){restoreFocus();return;}
 panel.append(boardNode('p',workflowNames[w.status]||w.status,'workflow-status'));
 if(w.pauseRequested&&['authoring','reviewing'].includes(w.status))panel.append(boardNode('p','Pausa solicitada: el paso actual continúa.','muted'));
 if(w.error)panel.append(boardNode('p',w.error,'workflow-error'));
 const links=boardNode('div',undefined,'board-actions');
 for(const [id,label] of [[w.authorRoomId,'Conversación del responsable'],[w.reviewerRoomId,'Conversación del revisor']])if(id)links.append(boardButton(label,()=>boardOpenRoom(id)));panel.append(links);
 const controls=boardNode('div',undefined,'board-actions');
 if(['authoring','reviewing'].includes(w.status)&&!w.pauseRequested)controls.append(boardButton('Pausar tras este paso',()=>workflowAction('pause',w)));
 if(w.status==='paused')controls.append(boardButton('Continuar con la revisión',()=>workflowAction('resume',w)));
 if(active&&w.status!=='stopping')controls.append(boardButton('Detener encargo',()=>workflowAction('stop',w)));
 if(w.status==='human_review'){
  controls.append(boardButton('Aceptar resultado',async()=>{const revision=boardRevision;if(await workflowConfirm('¿Has revisado la evidencia y aceptas el resultado de «'+task.title+'»? Esto marcará la tarea como terminada.'))await workflowAction('approve',w,{revision,confirm:true});},'board-primary'));
  controls.append(boardButton('Pedir cambios',async()=>{const revision=boardRevision,text=await workflowDialog('¿Qué debe cambiar o comprobar el responsable? No se ejecutará de nuevo todavía.',true);if(text)await workflowAction('changes',w,{revision,text});}));
 }
 for(const button of controls.querySelectorAll('button'))button.disabled=boardBusy||workflowMutation;panel.append(controls);restoreFocus();
};
const workflowPreviousOpen=window.openBoardView;
window.openBoardView=async()=>{await workflowPreviousOpen?.();await workflowRefresh();};
$('#board-select').addEventListener('change',()=>{++workflowRequest;void workflowRefresh();});
setInterval(()=>{if(boardVisible()&&!document.hidden)void workflowRefresh();},1800);
