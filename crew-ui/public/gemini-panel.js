// Gemini panel (Gems, Skills, Rules, Plugins, MCP, Google ecosystem) + interactive Canvas workspace.
// Strictly DOM-based (no innerHTML, no inline styles) to satisfy RondaDesk's CSP.
(() => {
 const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
 const currentRoom=()=>state?.rooms?.find(r=>r.id===roomId)||null;

 // === 1. Panel de Gemini (Gems, Skills, MCP, Ecosistema Google) ===
 const panelDialog=el('dialog',undefined,'gemini-dialog');
 panelDialog.id='gemini-panel';
 panelDialog.setAttribute('aria-label','Panel de Gemini y Antigravity');
 document.body.append(panelDialog);

 let panelSection='gems',panelData=null,panelBusy=false,editingGemId='';
 const pHeader=el('div',undefined,'heading');
 const pClose=el('button','Volver al chat');pClose.type='button';pClose.onclick=()=>panelDialog.close();
 pHeader.append(el('h2','Gemini · Panel Ultra'),pClose);
 const pNav=el('nav',undefined,'gemini-tabs');pNav.setAttribute('aria-label','Secciones de Gemini');
 const pNotice=el('p',undefined,'muted');pNotice.setAttribute('role','status');pNotice.setAttribute('aria-live','polite');
 const pBody=el('div',undefined,'gemini-body');
 panelDialog.append(pHeader,pNav,pNotice,pBody);

 function pBtn(label,action,className){
  const b=el('button',label,className);b.type='button';
  b.onclick=async()=>{if(panelBusy)return;panelBusy=true;b.disabled=true;try{await action();}catch(err){pNotice.textContent=err.message;}finally{panelBusy=false;b.disabled=false;}};
  return b;
 }

 for(const [id,label] of [['gems','Gems'],['skills','Skills y Rules'],['mcp','MCP y Plugins'],['google','Ecosistema Google']]){
  const b=pBtn(label,()=>renderGeminiSection(id));b.dataset.section=id;pNav.append(b);
 }
 pNav.append(pBtn('Actualizar',()=>loadGeminiPanel(true)));

 async function loadGeminiPanel(force=false){
  if(!force&&panelData){renderGeminiSection(panelSection);return;}
  pNotice.textContent='Consultando Gemini y Antigravity…';
  const res=await fetch(force?'/api/gemini/panel?refresh=1':'/api/gemini/panel',{cache:'no-store'});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||'No se pudo cargar el panel de Gemini.');
  panelData=data;
  pNotice.textContent='Actualizado '+new Date().toLocaleTimeString('es');
  renderGeminiSection(panelSection);
 }

 function renderGems(body){
  const room=currentRoom(),activeGemId=room?.gemId||'';
  body.append(el('p','Los Gems añaden instrucciones fijas a Gemini en esta conversación (como en la app nativa).','muted'));
  if(activeGemId){
   const active=panelData.gems.find(g=>g.id===activeGemId);
   const bar=el('div',undefined,'gemini-active-gem');
   bar.append(el('strong','Gem activo en esta sesión: '+(active?.name||activeGemId)));
   bar.append(pBtn('Quitar Gem de la sesión',async()=>{
    await post('/api/rooms/gem',{roomId:room.id,gemId:''});
    await refresh();renderGeminiSection('gems');notice('Gem desactivado en esta sesión.');
   }));
   body.append(bar);
  }
  const list=el('div',undefined,'gemini-list');
  for(const gem of panelData.gems||[]){
   const card=el('article',undefined,'gemini-card');
   const isCurrent=gem.id===activeGemId;
   card.append(el('h3',gem.name+(isCurrent?' · Activo':'')));
   if(gem.description)card.append(el('p',gem.description,'muted'));
   const details=el('details');details.append(el('summary','Ver instrucciones'),el('p',gem.instructions,'gemini-instructions'));
   card.append(details);
   const actions=el('div',undefined,'gemini-actions');
   if(room&&(!room.agentId||room.agentId==='gemini')){
    const useBtn=pBtn(isCurrent?'Desactivar':'Usar en esta sesión',async()=>{
     await post('/api/rooms/gem',{roomId:room.id,gemId:isCurrent?'':gem.id});
     await refresh();renderGeminiSection('gems');
     notice(isCurrent?'Gem desactivado en esta sesión.':'Gem «'+gem.name+'» activo para los próximos turnos.');
    },isCurrent?undefined:'primary');
    useBtn.disabled=!!room.closedAt||!!roomRound(room.id);
    actions.append(useBtn);
   }
   actions.append(pBtn('Editar',async()=>{editingGemId=gem.id;renderGeminiSection('gems');}));
   actions.append(pBtn('Borrar',async()=>{
    if(!confirm('¿Borrar el Gem «'+gem.name+'»?'))return;
    const result=await post('/api/gemini/gems/delete',{id:gem.id});
    panelData.gems=result.gems;if(editingGemId===gem.id)editingGemId='';
    await refresh();renderGeminiSection('gems');pNotice.textContent='Gem borrado.';
   }));
   card.append(actions);list.append(card);
  }
  body.append(list);

  // Formulario para crear o editar Gem
  const editing=editingGemId?panelData.gems.find(g=>g.id===editingGemId):null;
  const form=el('form',undefined,'gemini-form');
  form.append(el('h3',editing?'Editar Gem':'Crear nuevo Gem'));
  const nameInput=el('input');nameInput.maxLength=80;nameInput.required=true;nameInput.placeholder='Nombre (ej. Revisor de contratos)';nameInput.value=editing?.name||'';
  const descInput=el('input');descInput.maxLength=200;descInput.placeholder='Descripción breve (opcional)';descInput.value=editing?.description||'';
  const instInput=el('textarea');instInput.rows=4;instInput.maxLength=4000;instInput.required=true;instInput.placeholder='Instrucciones fijas para Gemini cuando este Gem esté activo…';instInput.value=editing?.instructions||'';
  const formActions=el('div',undefined,'gemini-actions');
  const saveBtn=el('button',editing?'Guardar cambios':'Crear Gem','primary');saveBtn.type='submit';
  formActions.append(saveBtn);
  if(editing){const cancel=el('button','Cancelar edición');cancel.type='button';cancel.onclick=()=>{editingGemId='';renderGeminiSection('gems');};formActions.append(cancel);}
  form.append(el('label','Nombre'),nameInput,el('label','Descripción'),descInput,el('label','Instrucciones'),instInput,formActions);
  form.onsubmit=async event=>{
   event.preventDefault();saveBtn.disabled=true;
   try{
    const result=await post('/api/gemini/gems',{id:editing?.id||'',name:nameInput.value,description:descInput.value,instructions:instInput.value});
    panelData.gems=result.gems;editingGemId='';pNotice.textContent='Gem guardado.';await refresh();renderGeminiSection('gems');
   }catch(err){pNotice.textContent=err.message;}finally{saveBtn.disabled=false;}
  };
  body.append(form);
 }

 function renderSkills(body){
  body.append(el('h3','Skills disponibles · '+(panelData.skills?.length||0)));
  if(!panelData.skills?.length)body.append(el('p','No se detectaron skills locales.','muted'));
  for(const skill of panelData.skills||[]){
   const card=el('article',undefined,'gemini-card');
   card.append(el('h4',skill.name+' · '+skill.scope));
   if(skill.description)card.append(el('p',skill.description,'muted'));
   body.append(card);
  }
  body.append(el('h3','Rules · '+(panelData.rules?.length||0)));
  if(!panelData.rules?.length)body.append(el('p','No hay archivos de reglas personalizados (~/.gemini/GEMINI.md, ~/.gemini/config/rules/ o ~/.gemini/antigravity-cli/rules/).','muted'));
  for(const rule of panelData.rules||[]){
   const card=el('article',undefined,'gemini-card');
   card.append(el('h4',rule.name+' · '+rule.scope),el('p',rule.bytes+' bytes','muted'));
   body.append(card);
  }
 }

 function renderMcp(body){
  body.append(el('h3','Servidores MCP'));
  if(!panelData.mcp?.items?.length){
   body.append(el('p','No hay servidores MCP configurados en Antigravity todavía.','muted'));
   body.append(el('p','Para conectar Gmail, Google Drive, Calendar o YouTube a Gemini desde RondaDesk, añade un servidor MCP en la pestaña Terminal con: agy mcp add <nombre> <comando>','muted'));
  }else{
   for(const item of panelData.mcp.items){const card=el('article',undefined,'gemini-card');card.append(el('p',item.label));body.append(card);}
  }
  body.append(el('h3','Plugins'));
  if(!panelData.plugins?.items?.length){
   body.append(el('p','No hay plugins instalados en Antigravity (agy plugin list).','muted'));
  }else{
   for(const item of panelData.plugins.items){
    const card=el('article',undefined,'gemini-card');
    if(item.name){
     card.append(el('h4',item.name+(item.enabled===false?' · desactivado':'')));
     const meta=[item.version,item.source,item.skillsCount?item.skillsCount+(item.skillsCount===1?' skill':' skills'):''].filter(Boolean).join(' · ');
     if(meta)card.append(el('p',meta,'muted'));
    }else card.append(el('p',item.label));
    body.append(card);
   }
  }
 }

 function renderGoogle(body){
  body.append(el('p','Accesos directos a las apps de tu suscripción Google AI Ultra que no tienen API consumer directa en CLI:','muted'));
  const list=el('div',undefined,'gemini-list');
  for(const item of panelData.shortcuts||[]){
   const card=el('article',undefined,'gemini-card');
   const link=el('a',item.name,'gemini-ext-link');link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';
   card.append(link,el('p',item.detail,'muted'));
   list.append(card);
  }
  body.append(list);
 }

 function renderGeminiSection(section){
  panelSection=section;
  for(const b of pNav.querySelectorAll('[data-section]'))b.setAttribute('aria-current',b.dataset.section===section?'page':'false');
  pBody.replaceChildren();
  if(!panelData)return;
  if(section==='gems')renderGems(pBody);
  else if(section==='skills')renderSkills(pBody);
  else if(section==='mcp')renderMcp(pBody);
  else if(section==='google')renderGoogle(pBody);
 }

 // Botón y estado de Gem en la pestaña de Gemini
 const beforeGeminiRender=window.renderSessions;
 window.renderSessions=room=>{
  beforeGeminiRender?.(room);
  let bar=document.querySelector('#gemini-studio-bar');
  if(!bar){
   bar=el('div',undefined,'gemini-bar');bar.id='gemini-studio-bar';
   const openBtn=el('button','Gems, Skills, MCP y Google');openBtn.type='button';openBtn.id='gemini-panel-open';
   openBtn.onclick=async()=>{panelDialog.showModal();try{await loadGeminiPanel(false);}catch(err){pNotice.textContent=err.message;}};
   const badge=el('span',undefined,'gemini-gem-badge');badge.id='gemini-gem-badge';badge.hidden=true;
   bar.append(openBtn,badge);
   document.querySelector('#space-intro')?.after(bar);
  }
  bar.hidden=room?.agentId!=='gemini';
  const badge=bar.querySelector('#gemini-gem-badge');
  if(badge){
   const activeId=room?.gemId||'';
   if(activeId){
    const found=panelData?.gems?.find(g=>g.id===activeId);
    badge.textContent='Gem: '+(found?.name||room?.gemName||activeId);
    badge.hidden=false;
   }else badge.hidden=true;
  }
 };

 // === 2. Canvas interactivo (para mensajes de Gemini y cualquier agente) ===
 const canvasDialog=el('dialog',undefined,'canvas-dialog');
 canvasDialog.id='canvas-dialog';
 canvasDialog.setAttribute('aria-label','Canvas interactivo');
 document.body.append(canvasDialog);

 let canvasPreviewMode=false,canvasDocked=false;
 const cHeader=el('div',undefined,'heading');
 const cTitle=el('h2','Canvas');
 const cClose=el('button','Cerrar');cClose.type='button';cClose.onclick=()=>closeCanvas();
 cHeader.append(cTitle,cClose);

 const cToolbar=el('div',undefined,'canvas-toolbar');
 const cToggle=el('button','Vista previa');cToggle.type='button';
 const cDockBtn=el('button','Acoplar al lado');cDockBtn.type='button';cDockBtn.id='canvas-dock-toggle';
 const cCopy=el('button','Copiar');cCopy.type='button';
 const cDownload=el('button','Descargar .md');cDownload.type='button';
 const cStats=el('span',undefined,'muted canvas-stats');
 cToolbar.append(cToggle,cDockBtn,cCopy,cDownload,cStats);

 const cEditor=el('textarea',undefined,'canvas-editor');cEditor.setAttribute('aria-label','Contenido en Canvas');
 const cPreview=el('div',undefined,'canvas-preview md');cPreview.hidden=true;

 const cIterate=el('form',undefined,'canvas-iterate');
 const cPrompt=el('input');cPrompt.maxLength=500;cPrompt.placeholder='Pide un ajuste sobre este texto (ej. «Hazlo más breve», «Añade ejemplos»)';
 const cSend=el('button','Preparar en el chat','primary');cSend.type='submit';
 cIterate.append(cPrompt,cSend);

 canvasDialog.append(cHeader,cToolbar,cEditor,cPreview,cIterate);

 function updateCanvasStats(){
  const text=cEditor.value||'';
  const words=text.trim()?text.trim().split(/\s+/).length:0;
  cStats.textContent=words+' palabras · '+text.length+' caracteres';
 }
 function setCanvasMode(preview){
  canvasPreviewMode=preview;
  cEditor.hidden=preview;cPreview.hidden=!preview;
  cToggle.textContent=preview?'Editar':'Vista previa';
  if(preview){
   if(typeof chatMarkdown==='function')chatMarkdown(cPreview,cEditor.value);
   else cPreview.textContent=cEditor.value;
  }
 }
 function setCanvasDocked(dock){
  const wide=typeof window!=='undefined'&&window.innerWidth>=1024;
  canvasDocked=!!dock&&wide;
  canvasDialog.classList.toggle('canvas-docked',canvasDocked);
  document.documentElement.classList.toggle('crew-canvas-docked',canvasDocked&&canvasDialog.open);
  cDockBtn.hidden=!wide;
  cDockBtn.textContent=canvasDocked?'Modo ventana':'Acoplar al lado';
  try{if(wide)localStorage.setItem('crew-canvas-docked',canvasDocked?'1':'0');}catch{}
  if(canvasDialog.open){
   const wasModal=canvasDialog.matches?.(':modal');
   if(canvasDocked&&wasModal){canvasDialog.close();canvasDialog.show();}
   else if(!canvasDocked&&!wasModal){canvasDialog.close();canvasDialog.showModal();}
  }
  if(typeof chatLayout==='function')requestAnimationFrame(()=>requestAnimationFrame(()=>chatLayout()));
 }
 function closeCanvas(){
  document.documentElement.classList.remove('crew-canvas-docked');
  if(canvasDialog.open)canvasDialog.close();
  if(typeof chatLayout==='function')requestAnimationFrame(()=>requestAnimationFrame(()=>chatLayout()));
 }
 canvasDialog.addEventListener('close',()=>{
  document.documentElement.classList.remove('crew-canvas-docked');
  if(typeof chatLayout==='function')requestAnimationFrame(()=>requestAnimationFrame(()=>chatLayout()));
 });
 cDockBtn.onclick=()=>setCanvasDocked(!canvasDocked);
 cEditor.oninput=updateCanvasStats;
 cToggle.onclick=()=>setCanvasMode(!canvasPreviewMode);
 cCopy.onclick=()=>{if(typeof chatCopy==='function')chatCopy(cCopy,cEditor.value);else navigator.clipboard?.writeText(cEditor.value);};
 cDownload.onclick=()=>{
  const blob=new Blob([cEditor.value],{type:'text/markdown; charset=utf-8'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='canvas-'+new Date().toISOString().slice(0,10)+'.md';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 cIterate.onsubmit=event=>{
  event.preventDefault();
  const instruction=cPrompt.value.trim()||'Revisa y mejora este borrador:';
  const draft=document.querySelector('#draft');
  if(!draft)return;
  const snippet=cEditor.value.trim().slice(0,3200);
  draft.value=instruction+'\n\n---\n'+snippet;
  draft.dispatchEvent(new Event('input'));
  if(!canvasDocked)closeCanvas();
  draft.focus();
  notice('Borrador de Canvas preparado en el chat.');
 };

 window.openCanvas=(title,text)=>{
  cTitle.textContent=title?('Canvas · '+title):'Canvas';
  cEditor.value=String(text||'');
  cPrompt.value='';
  updateCanvasStats();
  setCanvasMode(false);
  const wide=typeof window!=='undefined'&&window.innerWidth>=1024;
  let pref=true;try{const saved=localStorage.getItem('crew-canvas-docked');if(saved!==null)pref=saved==='1';}catch{}
  canvasDocked=wide&&pref;
  canvasDialog.classList.toggle('canvas-docked',canvasDocked);
  cDockBtn.hidden=!wide;
  cDockBtn.textContent=canvasDocked?'Modo ventana':'Acoplar al lado';
  if(canvasDialog.open)canvasDialog.close();
  if(canvasDocked&&typeof canvasDialog.show==='function')canvasDialog.show();
  else canvasDialog.showModal();
  document.documentElement.classList.toggle('crew-canvas-docked',canvasDocked);
  if(typeof chatLayout==='function')requestAnimationFrame(()=>requestAnimationFrame(()=>chatLayout()));
  cEditor.focus();
 };
})();
