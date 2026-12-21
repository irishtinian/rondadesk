let settingsAgent=null,settingsDraft=null,settingsBusy=false;
const settingsDialog=document.querySelector('#agent-settings'),settingsContent=document.querySelector('#settings-content'),settingsNotice=document.querySelector('#settings-notice');
function settingsElement(tag,text,className){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;}
function settingsButton(text,action){const b=settingsElement('button',text);b.type='button';b.onclick=async()=>{if(settingsBusy)return;settingsBusy=true;b.disabled=true;settingsNotice.textContent='';try{await action();}catch(e){settingsNotice.textContent=e.message;}finally{settingsBusy=false;b.disabled=false;}};return b;}
function settingsApi(action,data={}){return post('/api/settings/'+action,{agent:settingsAgent,...data});}
function settingsDirty(){return settingsDraft?.input&&settingsDraft.input.value!==settingsDraft.content;}
document.querySelector('#settings-close').onclick=()=>{if(!settingsBusy)settingsDialog.close();};
settingsDialog.addEventListener('cancel',e=>{if(settingsBusy)e.preventDefault();});
async function openAgentSettings(agent){
 if(settingsBusy)return;
 if(settingsAgent!==agent){if(settingsDirty()&&!confirm('Hay un borrador sin guardar. ¿Descartarlo para ver otro agente?'))return;settingsAgent=agent;settingsDraft=null;settingsContent.replaceChildren();}
 document.querySelector('#settings-title').textContent='Configuración · '+(state.agents[agent]?.name||agent);settingsDialog.showModal();
 if(settingsContent.childElementCount){settingsNotice.textContent='El borrador se conserva mientras esta página siga abierta. Al guardar se comprueba la versión actual.';return;}
 settingsBusy=true;try{await settingsHome();}catch(e){settingsNotice.textContent=e.message;settingsContent.append(settingsButton('Reintentar',settingsHome));}finally{settingsBusy=false;}
}
async function settingsHome(){
 const data=await settingsApi('catalog');settingsDraft=null;settingsContent.replaceChildren();settingsNotice.textContent='';
 settingsContent.append(settingsElement('p',data.application,'settings-scope'));
 settingsContent.append(settingsElement('p','Estas opciones afectan al agente, no solo a esta conversación. Las memorias y las skills se muestran en modo consulta.'));
 if(data.busy)settingsContent.append(settingsElement('p','El agente está trabajando. Puedes consultar; el guardado esperará a que termine.'));
 settingsContent.append(settingsElement('h3','Personalidad, instrucciones y memoria'));
 const files=settingsElement('div',undefined,'settings-files');
 for(const file of data.files){files.append(settingsButton(file.name+' · '+(!file.exists?'No existe':file.editable?'Ver y editar':'Solo lectura'),async()=>settingsFile(file.name)));}
 settingsContent.append(files,settingsElement('h3','Carpetas actuales'),settingsElement('p','Identidad y memoria: '+data.folder),settingsElement('p','Trabajo: '+(data.cwd||'Usa la carpeta del agente')));
 settingsContent.append(settingsElement('h3','Skills · solo lectura'));
 const search=settingsElement('input');search.type='search';search.placeholder='Buscar skill';search.setAttribute('aria-label','Buscar skill');const list=settingsElement('div',undefined,'settings-skills');
 function draw(){list.replaceChildren();const found=data.skills.filter(s=>(s.name+' '+s.description).toLowerCase().includes(search.value.toLowerCase()));list.append(settingsElement('p',found.length+' skills'));for(const skill of found){const item=settingsElement('details');item.append(settingsElement('summary',skill.name+' · '+skill.status),settingsElement('p',skill.description||'Sin descripción'),settingsElement('p',skill.source||''));list.append(item);}}
 search.oninput=draw;settingsContent.append(search,list);draw();
}
async function settingsFile(file){
 const data=await settingsApi('read',{file});settingsDraft={...data,file};settingsContent.replaceChildren();settingsNotice.textContent='';
 settingsContent.append(settingsButton('Volver a configuración',async()=>{if(settingsDirty()&&!confirm('¿Descartar el borrador sin guardar?'))return;await settingsHome();}),settingsElement('h3',file));
 settingsContent.append(settingsElement('p',settingsAgent==='hermes'?'Se aplica al perfil completo, incluido Telegram. Empieza una sesión nueva para usar el cambio.':'Se aplica a Atlas completo, incluido Telegram. El turno actual conserva su contexto; una sesión nueva garantiza las instrucciones actualizadas.','settings-scope'));
 if(!data.exists){settingsContent.append(settingsElement('p','El archivo no existe. No se creará desde esta pantalla.'));return;}
 if(!data.editable){settingsContent.append(settingsElement('pre',data.content,'settings-document'));return;}
 settingsContent.append(settingsElement('p','Se detectan cambios respecto a la versión abierta. Evita editar simultáneamente desde otra app; los bloqueos de RondaDesk no detienen ediciones externas. Tu borrador no se guarda automáticamente.'));
 const label=settingsElement('label','Contenido de '+file),input=settingsElement('textarea');input.rows=15;input.value=data.content;input.setAttribute('aria-label','Contenido de '+file);label.append(input);settingsDraft.input=input;
 const review=settingsElement('section',undefined,'settings-review');settingsDraft.review=review;
 input.oninput=()=>{review.replaceChildren();};
 settingsContent.append(label,settingsButton('Revisar cambios',async()=>settingsReview(await settingsApi('review',{file,hash:settingsDraft.hash,content:input.value}))),settingsButton('Recargar versión actual conservando borrador',async()=>{
  const latest=await settingsApi('read',{file});settingsDraft.hash=latest.hash;settingsDraft.content=latest.content;settingsDraft.versions=latest.versions;review.replaceChildren();
  review.append(settingsElement('h4','Versión actual en el agente'),settingsElement('pre',latest.content,'settings-document'));
  settingsNotice.textContent='Tu borrador sigue arriba. Compáralo con la versión actual antes de revisar y guardar.';
 }),review,settingsElement('h3','Restaurar una versión anterior'));
 if(!data.versions.length)settingsContent.append(settingsElement('p','Aún no hay versiones guardadas desde RondaDesk. Se conserva una copia antes de cada guardado.'));
 else{
  const versions=settingsElement('select');versions.setAttribute('aria-label','Versión anterior');
  for(const v of data.versions){const opt=settingsElement('option',new Date(v.time).toLocaleString());opt.value=v.id;versions.append(opt);}
  settingsContent.append(versions,settingsButton('Revisar restauración',async()=>settingsReview(await settingsApi('review',{file,hash:settingsDraft.hash,versionId:versions.value}))));
 }
}
function settingsReview(result){
 const holder=settingsDraft.review;holder.replaceChildren();holder.append(settingsElement('h3',result.restoring?'Revisar restauración':'Revisar cambios'));
 if(result.unchanged){holder.append(settingsElement('p','No hay cambios que guardar.'));return;}
 const old=result.before.split('\n'),next=result.after.split('\n');let start=0,end=0;
 while(start<old.length&&start<next.length&&old[start]===next[start])start++;
 while(end<old.length-start&&end<next.length-start&&old[old.length-1-end]===next[next.length-1-end])end++;
 holder.append(settingsElement('p','− Se quita · + Se añade. Se omiten las líneas iguales al principio y al final.'));
 const diff=settingsElement('pre',undefined,'settings-diff');
 for(const [lines,prefix,cls] of [[old.slice(start,old.length-end),'− ','removed'],[next.slice(start,next.length-end),'+ ','added']])for(const line of lines)diff.append(settingsElement('span',prefix+line+'\n',cls));
 holder.append(diff,settingsElement('p','Al confirmar, se guarda en el agente y se conserva la versión anterior. También afecta a Telegram.'));
 holder.append(settingsButton(result.restoring?'Confirmar restauración':'Confirmar y guardar',async()=>{
  await settingsApi('commit',{file:settingsDraft.file,reviewId:result.id});await settingsFile(settingsDraft.file);settingsNotice.textContent='Guardado. La versión anterior está disponible para restaurar. Empieza una sesión nueva para usar las instrucciones actualizadas.';
 }));holder.scrollIntoView({block:'nearest'});
}
const beforeSettingsRender=window.renderSessions;
window.renderSessions=room=>{beforeSettingsRender?.(room);let button=document.querySelector('#settings-open');if(!button){button=settingsButton('Configuración del agente',async()=>openAgentSettings(roomId&&state.rooms.find(r=>r.id===roomId)?.agentId));button.onclick=()=>openAgentSettings(state.rooms.find(r=>r.id===roomId)?.agentId);button.id='settings-open';document.querySelector('#space-intro').after(button);}button.hidden=!['hermes','openclaw'].includes(room.agentId);};
