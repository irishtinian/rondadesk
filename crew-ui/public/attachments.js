/* Private conversation files. The server owns drafts; a refresh cannot lose them. */
(()=>{
 const cache=new Map(),flights=new Map(),uploading=new Set(),sent=new Map(),boards=new Map(),errors=new Map(),progress=new Map();
 let viewedRoom=null,panelRoom=null,panelTask='',panelVersion=0,panelTab='files';
 const q=id=>document.getElementById(id),node=(tag,text,className)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;};
 const button=(text,fn)=>{const el=node('button',text);el.type='button';el.onclick=fn;return el;};
 const currentRoom=id=>state?.rooms.find(room=>room.id===id);
 const status=(text,focus=false)=>{q('attachments-status').textContent=text;if(focus)q('attachments-status').focus();};
 const panelOpen=()=>{const scope=window.chatOrganizerState?.();return q('chat-pins').open&&scope?.roomId===panelRoom&&scope.tab!=='pins';};
 const size=bytes=>bytes<1024*1024?Math.max(1,Math.round(bytes/1024))+' KB':(bytes/(1024*1024)).toFixed(1)+' MB';
 async function get(path){const response=await fetch(path,{cache:'no-store'});const data=await response.json();if(!response.ok)throw Error(data.error||'No se pudieron cargar los archivos.');return data;}
 function activeFiles(id){return (cache.get(id)?.files||[]).filter(file=>!sent.get(id)?.has(file.id));}
 function syncDrafts(){
  if(!viewedRoom)return;
  const list=q('attachments-drafts'),files=activeFiles(viewedRoom).filter(file=>file.draft),key=JSON.stringify(files.map(file=>[file.id,file.name]));
  if(list.dataset.key!==viewedRoom+key){list.dataset.key=viewedRoom+key;list.replaceChildren();for(const file of files){const chip=node('div',undefined,'attachment-draft');chip.append(node('span',file.name));const remove=button('Retirar',()=>removeDraft(viewedRoom,file.id));remove.setAttribute('aria-label','Retirar '+file.name+' del mensaje');chip.append(remove);list.append(chip);}}
  list.hidden=!files.length;
  q('attachments-add').disabled=!!currentRoom(viewedRoom)?.closedAt||uploading.has(viewedRoom)||files.length>=4;
  q('attachments-open').textContent='Archivos'+(cache.get(viewedRoom)?.files.length?' ('+cache.get(viewedRoom).files.length+')':'');
  // Botón de icono: el número va en una insignia (data-count) y en el nombre accesible.
  {const open=q('attachments-open'),total=cache.get(viewedRoom)?.files.length||0,label='Archivos de la conversación'+(total?' ('+total+')':'');if(total)open.dataset.count=total>99?'99+':String(total);else delete open.dataset.count;open.setAttribute('aria-label',label);open.title=label;}
  const failure=!uploading.has(viewedRoom)&&errors.get(viewedRoom),line=q('attachments-upload-status');
  line.classList.toggle('attachment-upload-error',!!failure);line.setAttribute('role',failure?'alert':'status');
  line.textContent=failure||(uploading.has(viewedRoom)?(progress.get(viewedRoom)||'Subiendo y preparando el archivo…'):flights.has(viewedRoom)?'Cargando archivos…':cache.has(viewedRoom)?(files.length?'Se enviarán '+files.length+(files.length===1?' archivo.':' archivos.'):''):'');
  const photo=q('attachments-photo');if(photo)photo.disabled=q('attachments-add').disabled;
  if(typeof chatLayout==='function')requestAnimationFrame(()=>chatLayout());
 }
 function refreshMessageNodes(id){for(const el of document.querySelectorAll('.attachment-message[data-room]'))if(el.dataset.room===id)fillMessageNode(el);}
 function fillMessageNode(el){
  const files=(cache.get(el.dataset.room)?.files||[]).filter(file=>el._attachmentIds.includes(file.id));
  const key=JSON.stringify(files.map(file=>[file.id,file.taskId,file.previewUrl||'',file.media||'']));if(el.dataset.key===key)return;el.dataset.key=key;el.replaceChildren();
  const mediaGrid=node('div',undefined,'media-inline-grid');
  for(const file of files){
   if(file.media==='audio'&&file.url){
    const box=node('div',undefined,'media-inline-audio'),label=node('span',file.name+(file.duration?' · '+clock(file.duration):'')),audio=node('audio');
    audio.controls=true;audio.preload='none';audio.src=file.url;box.append(label,audio);mediaGrid.append(box);
   }else if(file.previewUrl){
    const thumb=node('button',undefined,'media-inline-thumb');thumb.type='button';
    thumb.setAttribute('aria-label','Ampliar '+(file.kind==='result'?'resultado: ':'archivo: ')+file.name);
    const img=node('img');img.src=file.previewUrl;img.alt=file.name;img.loading='lazy';
    thumb.append(img);
    if(file.media==='video')thumb.append(node('span','▶ '+(file.duration?clock(file.duration):'Vídeo'),'media-inline-badge'));
    else if(file.mime==='application/pdf'&&file.pages)thumb.append(node('span','PDF · '+file.pages+' p.','media-inline-badge'));
    thumb.append(node('span',file.name,'media-inline-caption'));
    thumb.onclick=()=>{if(typeof window.openMediaLightbox==='function')window.openMediaLightbox(file,()=>openPanel({roomId:el.dataset.room,fileId:file.id,tab:file.kind==='result'?'results':'files'}));else openPanel({roomId:el.dataset.room,fileId:file.id,tab:file.kind==='result'?'results':'files'});};
    mediaGrid.append(thumb);
   }else{
    const item=button((file.kind==='result'?'Resultado: ':'Archivo: ')+file.name,()=>openPanel({roomId:el.dataset.room,fileId:file.id,tab:file.kind==='result'?'results':'files'}));item.className='attachment-message-file';el.append(item);
   }
  }
  if(mediaGrid.childElementCount)el.prepend(mediaGrid);
  if(!files.length){const item=button('Ver archivos del mensaje',()=>openPanel({roomId:el.dataset.room}));el.append(item);}
 }
 function update(id){if(viewedRoom===id)syncDrafts();refreshMessageNodes(id);if(panelOpen()&&panelRoom===id)renderPanel();}
 async function load(id,force=false){
  if(flights.has(id))return flights.get(id);
  if(!force&&cache.has(id))return cache.get(id);
  const promise=get('/api/attachments?'+new URLSearchParams({roomId:id})).then(data=>{cache.set(id,{...data,loadedAt:Date.now()});const known=sent.get(id);if(known)for(const file of data.files)if(!file.draft)known.delete(file.id);return data;}).finally(()=>{flights.delete(id);update(id);});
  flights.set(id,promise);if(viewedRoom===id)syncDrafts();return promise;
 }
 async function removeDraft(id,fileId){
  if(uploading.has(id))return;errors.delete(id);
  try{await post('/api/attachments/remove',{roomId:id,id:fileId});const data=cache.get(id);if(data)data.files=data.files.filter(file=>file.id!==fileId);update(id);if(panelRoom===id)status('Adjunto retirado.');}
  catch(error){if(panelRoom===id&&panelOpen())status(error.message,true);else notice(error.message);}
 }
 // Las fotos del móvil suelen superar 8 MB o 25 MP: se reducen aquí antes de subir. Vídeo, audio y comprimidos admiten 200 MB; el resto, 20 MB.
 const MEDIA_BYTES=200*1024*1024,MEDIA=/\.(mp4|m4v|mov|webm|mkv|mp3|m4a|wav|ogg|oga|opus|flac)$/i,isMedia=file=>MEDIA.test(file.name)||/^(audio|video)\/(mp4|quicktime|webm|x-matroska|mpeg|x-m4a|wav|x-wav|ogg|flac|x-flac)$/.test(file.type);
 // Comprimidos: hasta 200 MB, como el vídeo. Los agentes reciben la lista del contenido y los extraen ellos.
 const ARCHIVE=/\.(zip|rar|7z)$/i,isArchive=file=>ARCHIVE.test(file.name)||/^application\/(zip|x-zip-compressed|vnd\.rar|x-rar-compressed|x-rar|x-7z-compressed)$/.test(file.type);
 const clock=seconds=>{seconds=Math.round(seconds);return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');};
 const MAX_BYTES=20*1024*1024,PHOTO_BYTES=8*1024*1024,MAX_SIDE=4096,SAFE_PIXELS=20e6,NATIVE=new Set(['image/jpeg','image/png','image/webp']);
 const BINARY=/\.(doc|xls|ppt|od[tsp]|pages|numbers|key|gz|tar|apk|exe|avi|wmv|flv|3gp|aac|wma|amr)$/i,OFFICE=/\.(docx|xlsx|pptx)$/i,PHOTO=/\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?)$/i,MODERN=/\.(heic|heif|avif)$/i;
 const isImage=file=>file.type.startsWith('image/')||PHOTO.test(file.name);
 const isBinary=file=>!isImage(file)&&!isMedia(file)&&!isArchive(file)&&!OFFICE.test(file.name)&&(BINARY.test(file.name)||/^(audio|video)\//.test(file.type)||/^application\/(zip|msword|vnd\.|x-(zip|rar|7z|tar|gzip))/.test(file.type));
 async function imageSize(file){
  // Lee solo la cabecera: descodificar entera una foto de 200 MP puede agotar la memoria del móvil.
  try{
   const view=new DataView(await file.slice(0,262144).arrayBuffer()),length=view.byteLength;
   if(length>24&&view.getUint32(0)===0x89504e47)return {width:view.getUint32(16),height:view.getUint32(20)};
   if(length>30&&view.getUint32(0)===0x52494646&&view.getUint32(8)===0x57454250){
    const kind=view.getUint32(12);
    if(kind===0x56503858)return {width:1+(view.getUint8(24)|view.getUint8(25)<<8|view.getUint8(26)<<16),height:1+(view.getUint8(27)|view.getUint8(28)<<8|view.getUint8(29)<<16)};
    if(kind===0x56503820)return {width:view.getUint16(26,true)&0x3fff,height:view.getUint16(28,true)&0x3fff};
    if(kind===0x5650384c){const bits=view.getUint32(21,true);return {width:1+(bits&0x3fff),height:1+(bits>>>14&0x3fff)};}
   }
   if(length>4&&view.getUint16(0)===0xffd8){
    let offset=2;
    while(offset+9<length){
     if(view.getUint8(offset)!==0xff)break;
     const marker=view.getUint8(offset+1);
     if(marker===0xff){offset++;continue;}
     if(marker>=0xc0&&marker<=0xcf&&marker!==0xc4&&marker!==0xc8&&marker!==0xcc)return {width:view.getUint16(offset+7),height:view.getUint16(offset+5)};
     if(marker===0xd8||marker===0x01||marker>=0xd0&&marker<=0xd7){offset+=2;continue;}
     offset+=2+view.getUint16(offset+2);
    }
   }
  }catch{}
  return null;
 }
 function encode(bitmap,scale,quality){
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.imageSmoothingQuality='high';context.drawImage(bitmap,0,0,canvas.width,canvas.height);
  return new Promise(resolve=>canvas.toBlob(blob=>{canvas.width=canvas.height=0;resolve(blob);},'image/jpeg',quality));
 }
 async function prepareFile(file){
  if(!file.size)throw Error('«'+file.name+'» está vacío.');
  if(isBinary(file))throw Error('«'+file.name+'» no es un formato admitido. Se admiten fotos, PDF, texto, vídeo (mp4, mov, webm), audio (mp3, m4a, wav, ogg), Office (docx, xlsx, pptx) y comprimidos (zip, rar, 7z).');
  if(!isImage(file)){
   if(isMedia(file)){if(file.size>MEDIA_BYTES)throw Error('«'+file.name+'» pesa '+size(file.size)+' y el máximo para vídeo y audio es 200 MB. Recórtalo o compártelo en menor calidad.');return file;}
   if(isArchive(file)){if(file.size>MEDIA_BYTES)throw Error('«'+file.name+'» pesa '+size(file.size)+' y el máximo para comprimidos es 200 MB. Divídelo en partes o déjalo en una carpeta del PC y diles la ruta.');return file;}
   if(file.size>MAX_BYTES)throw Error('«'+file.name+'» pesa '+size(file.size)+' y el máximo es 20 MB.'+(/\.pdf$/i.test(file.name)||file.type==='application/pdf'?' Comprime el PDF o divídelo en partes.':''));
   return file;
  }
  const native=NATIVE.has(file.type)||/\.(jpe?g|png|webp)$/i.test(file.name),dims=await imageSize(file),pixels=dims?dims.width*dims.height:0;
  if(native&&file.size<=PHOTO_BYTES&&dims&&pixels<=SAFE_PIXELS)return file;
  if(typeof createImageBitmap!=='function'){if(native&&file.size<=MAX_BYTES)return file;throw Error('Este navegador no puede reducir «'+file.name+'». Envíala como JPG de menos de 20 MB.');}
  let bitmap;
  try{
   // Solo se pide el ancho: el alto mantiene la proporción y la foto nunca se deforma ni se amplía.
   const huge=dims&&(pixels>SAFE_PIXELS||Math.max(dims.width,dims.height)>MAX_SIDE);
   bitmap=await createImageBitmap(file,huge?{resizeWidth:Math.min(3072,dims.width,dims.height),resizeQuality:'high'}:undefined);
  }catch{
   if(native&&file.size<=MAX_BYTES&&(!dims||pixels<=25e6))return file;
   throw Error(MODERN.test(file.name)||/hei[cf]|avif/.test(file.type)?'«'+file.name+'» está en un formato (HEIC/AVIF) que este navegador no puede convertir. Guárdala o compártela como JPG y vuelve a adjuntarla.':'No se pudo leer «'+file.name+'» como foto. Envíala como JPG o PNG'+(file.size>MAX_BYTES?' de menos de 20 MB.':'.'));
  }
  try{
   const fit=Math.min(1,MAX_SIDE/Math.max(bitmap.width,bitmap.height));let blob=null;
   for(const [scale,quality] of [[fit,.86],[fit*.75,.8],[fit*.5,.72]]){blob=await encode(bitmap,scale,quality);if(blob&&blob.size<=PHOTO_BYTES)break;}
   if(!blob||blob.size>MAX_BYTES)throw Error('No se pudo reducir «'+file.name+'» por debajo de 20 MB. Envía una versión más pequeña.');
   return new File([blob],file.name.replace(/\.[^.]*$/,'')+'.jpg',{type:'image/jpeg'});
  }finally{bitmap.close?.();}
 }
 const fail=(id,text)=>{errors.set(id,text);if(panelRoom===id&&panelOpen())status(text,true);else if(viewedRoom===id)notice('No se adjuntó el archivo. Mira el aviso junto a los botones.');};
 async function uploadFiles(files,id,taskId=''){
  if(!id||uploading.has(id))return;
  errors.delete(id);progress.delete(id);uploading.add(id);syncDrafts();
  try{
   await load(id);const count=activeFiles(id).filter(file=>file.draft).length;
   if(count+files.length>4)throw Error('Puedes adjuntar hasta cuatro archivos por mensaje. Retira alguno o envía los pendientes.');
   let index=0;
   for(const original of files){
    const label=files.length>1?' '+(++index)+' de '+files.length:'';
    progress.set(id,'Preparando'+label+'…');if(viewedRoom===id)syncDrafts();
    const file=await prepareFile(original);
    progress.set(id,(file===original?'Subiendo':'Foto reducida a '+size(file.size)+'. Subiendo')+label+'…');if(viewedRoom===id)syncDrafts();
    const params=new URLSearchParams({roomId:id,name:file.name});if(taskId)params.set('taskId',taskId);
    let response;try{response=await fetch('/api/attachments/upload?'+params,{method:'POST',headers:{'X-Crew-CSRF':state.csrf,'Content-Type':'application/octet-stream'},body:file});}catch{throw Error('No hay conexión con el PC. «'+original.name+'» no se subió; reinténtalo.');}
    let result;try{result=await response.json();}catch{throw Error('El servidor no respondió al subir «'+file.name+'». Comprueba la conexión y reinténtalo.');}
    if(!response.ok)throw Error(result.error?'«'+original.name+'»: '+result.error:'No se pudo adjuntar «'+original.name+'».');
    cache.get(id).files.push(result);update(id);
   }
   if(viewedRoom===id)notice('Archivo preparado. Revísalo y envía el mensaje cuando quieras.');
   if(panelRoom===id&&panelOpen())status('Archivo preparado para el próximo mensaje.');
  }catch(error){fail(id,error.message);}
  finally{uploading.delete(id);progress.delete(id);if(viewedRoom===id)syncDrafts();}
 }
 async function taskOptions(id){const room=currentRoom(id);if(!room?.boardId)return [];const detail=await get('/api/boards/detail?'+new URLSearchParams({boardId:room.boardId}));boards.set(room.boardId,detail.board);return detail.board.tasks||[];}
 function card(file){
  const article=node('article',undefined,'attachment-card');article.dataset.file=file.id;
  article.append(node('h3',file.name),node('p',(file.draft?'Pendiente de enviar':file.kind==='result'?'Resultado de '+(state?.agents[file.agent]?.name||'agente'):'Adjunto enviado')+' · '+size(file.size)+(file.pages?' · '+file.pages+' páginas':'')+(file.duration?' · '+clock(file.duration):''),'attachment-meta'));
  if(file.previewUrl){const preview=node('img');preview.src=file.previewUrl;preview.alt=(file.mime==='application/pdf'?'Primera página de ':file.media==='video'?'Fotograma de ':'Vista previa de ')+file.name;preview.loading='lazy';preview.className='attachment-preview';article.append(preview);}
  if(file.taskId)article.append(node('p','Tarea '+file.taskId,'attachment-meta'));
  for(const warning of file.warnings||[])article.append(node('p',warning,'attachment-warning'));
  const actions=node('div',undefined,'attachment-actions');
  if(file.previewUrl){const a=node('a','Abrir vista');a.href=file.previewUrl;a.target='_blank';a.rel='noopener noreferrer';actions.append(a);}
  if(file.mime==='text/plain')actions.append(button('Leer texto',()=>showText(file,article)));
  const download=node('a','Descargar');download.href=file.downloadUrl;download.download=file.name;actions.append(download);
  if(file.draft)actions.append(button('Retirar',()=>removeDraft(file.roomId,file.id)));
  article.append(actions);
  const room=currentRoom(file.roomId);
  if(room?.boardId){
   const details=node('details'),summary=node('summary','Vincular a una tarea'),label=node('label','Tarea del tablero'),select=node('select');select.setAttribute('aria-label','Tarea de '+file.name);select.append(new Option('Sin tarea',''));const tasks=boards.get(room.boardId)?.tasks||[];for(const task of tasks)select.append(new Option(task.id+' · '+task.title,task.id));select.value=file.taskId||'';select.dataset.saved=select.value;label.append(select);
   const save=button('Guardar vínculo',async()=>{save.disabled=true;try{const result=await post('/api/attachments/link',{roomId:file.roomId,id:file.id,taskId:select.value});const entry=cache.get(file.roomId);entry.files=entry.files.map(item=>item.id===file.id?result:item);select.dataset.saved=select.value;if(panelRoom===file.roomId&&panelOpen())status('Vínculo guardado.');update(file.roomId);}catch(error){if(panelRoom===file.roomId&&panelOpen())status(error.message,true);}finally{save.disabled=false;}});
   details.append(summary,label,save);article.append(details);
   details.addEventListener('toggle',()=>{if(details.open&&!boards.has(room.boardId)){select.disabled=true;void taskOptions(file.roomId).then(items=>{if(!details.isConnected)return;for(const task of items)select.append(new Option(task.id+' · '+task.title,task.id));select.value=file.taskId||'';select.dataset.saved=select.value;}).catch(error=>{if(panelRoom===file.roomId&&panelOpen())status(error.message);}).finally(()=>{select.disabled=false;});}});
  }
  return article;
 }
 async function showText(file,article){
  const existing=article.querySelector('.attachment-text');if(existing){existing.hidden=!existing.hidden;return;}
  const text=node('pre','Cargando texto…','attachment-text');text.tabIndex=0;text.setAttribute('aria-label','Contenido de '+file.name);article.append(text);
  try{const response=await fetch(file.url,{cache:'no-store'});if(!response.ok)throw Error('No se pudo leer el archivo.');const value=await response.text();text.textContent=value.slice(0,60000)+(value.length>60000?'\n\nVista limitada; descarga el archivo para leerlo completo.':'');}
  catch(error){text.textContent=error.message;}
 }
 function renderPanel(){
  const data=cache.get(panelRoom);if(!data)return;
  const list=q('attachments-list'),files=data.files.filter(file=>!panelTask||file.taskId===panelTask),key=panelRoom+':'+panelTask+':'+JSON.stringify(files);
  q('organizer-tab-files').textContent='Archivos'+(files.some(file=>file.kind==='input')?' · '+files.filter(file=>file.kind==='input').length:'');
  q('organizer-tab-results').textContent='Resultados'+(files.some(file=>file.kind==='result')?' · '+files.filter(file=>file.kind==='result').length:'');
  if(list.dataset.key===key)return;
  if(list.dataset.scope===panelRoom+':'+panelTask&&[...list.querySelectorAll('select[data-saved]')].some(select=>select.value!==select.dataset.saved)){status('Hay archivos actualizados. Guarda el vínculo que estás editando para verlos.');return;}
  list.dataset.scope=panelRoom+':'+panelTask;list.dataset.key=key;
  // Both tabs keep their DOM, including an open preview or unfinished task link.
  for(const [kind,name] of [['input','files'],['result','results']]){
   const section=q('organizer-'+name+'-panel'),group=files.filter(file=>file.kind===kind);section.replaceChildren();
   if(!group.length)section.append(node('p',panelTask?(kind==='input'?'Esta tarea todavía no tiene archivos adjuntados.':'Esta tarea todavía no tiene resultados vinculados.'):(kind==='input'?'Adjunta fotos, PDF o texto para tenerlos a mano en esta conversación.':'Los archivos que entreguen los agentes aparecerán aquí.'),'attachment-empty'));
   for(const file of group)section.append(card(file));
  }
  q('attachments-note').textContent=data.nativeNote||'';
 }
 async function showOrganizerFiles({roomId:id,taskId='',tab='files',force=false,fileId}={}){
  if(!currentRoom(id))return;
  const changed=panelRoom!==id||panelTask!==taskId;panelRoom=id;panelTask=taskId;panelTab=tab;const version=++panelVersion;
  q('attachments-title').textContent=tab==='results'?'Resultados':'Archivos';
  q('attachments-room').textContent=taskId?'Archivos vinculados a la tarea '+taskId+'.':tab==='results'?'Entregas de los agentes, listas para consultar.':'Fotos, documentos y referencias de esta conversación.';
  q('attachments-show-all').hidden=!taskId;q('attachments-panel-add').disabled=!!currentRoom(id).closedAt;
  if(changed){q('attachments-list').dataset.key='';q('attachments-list').dataset.scope='';q('organizer-files-panel').replaceChildren();q('organizer-results-panel').replaceChildren();q('organizer-tab-files').textContent='Archivos';q('organizer-tab-results').textContent='Resultados';}
  if(cache.has(id))renderPanel();else status('Cargando archivos…');
  try{await load(id,force);if(version!==panelVersion||panelRoom!==id||!panelOpen())return;status('');renderPanel();if(fileId){const target=[...q('attachments-list').querySelectorAll('[data-file]')].find(el=>el.dataset.file===fileId);target?.scrollIntoView({block:'nearest'});}}
  catch(error){if(version===panelVersion&&panelOpen())status(error.message,true);}
 }
 function openPanel({roomId:id=roomId,taskId='',fileId,tab}={}){
  if(!currentRoom(id))return notice('La conversación de estos archivos ya no está disponible.');
  const item=cache.get(id)?.files.find(file=>file.id===fileId);
  return window.openChatOrganizer(tab||(item?.kind==='result'?'results':'files'),{roomId:id,taskId,fileId});
 }

 function mount(){
  const actions=q('composer')?.querySelector('.compose-actions');if(!actions)return;
  const input=node('input');input.type='file';input.id='attachments-input';input.accept='image/png,image/jpeg,image/webp,application/pdf,text/plain,text/markdown,text/csv,application/json,video/mp4,video/quicktime,video/webm,audio/*,.txt,.md,.csv,.json,.log,.mp4,.mov,.webm,.mkv,.mp3,.m4a,.wav,.ogg,.opus,.flac,.docx,.xlsx,.pptx,.zip,.rar,.7z,application/zip,application/x-zip-compressed,application/vnd.rar,application/x-rar-compressed,application/x-7z-compressed';input.multiple=true;input.hidden=true;
  let pickRoom=null,pickTask='';const pick=(id,task='')=>{pickRoom=id;pickTask=task;input.value='';input.click();};
  input.onchange=()=>{const files=[...input.files];if(files.length)void uploadFiles(files,pickRoom,pickTask);};
  const photoInput=node('input');photoInput.type='file';photoInput.id='attachments-photo-input';photoInput.accept='image/*';photoInput.multiple=true;photoInput.hidden=true;
  photoInput.onchange=()=>{const files=[...photoInput.files];if(files.length)void uploadFiles(files,pickRoom,pickTask);};
  const photo=button('＋ Foto',()=>{pickRoom=viewedRoom;pickTask='';photoInput.value='';photoInput.click();});photo.id='attachments-photo';photo.setAttribute('aria-label','Adjuntar fotos de la galería o la cámara');
  const add=button('＋ Archivo',()=>pick(viewedRoom));add.id='attachments-add';add.setAttribute('aria-label','Adjuntar PDF, texto o fotos al mensaje');
  const open=button('Archivos',()=>openPanel({roomId:viewedRoom}));open.id='attachments-open';open.setAttribute('aria-haspopup','dialog');
  // En el compositor compacto son botones de icono (style.css, bloque compact-view): el texto sigue en el DOM y el título lo explica.
  photo.title='Adjuntar foto';add.title='Adjuntar archivo (PDF, texto o fotos)';open.title='Archivos de la conversación';open.setAttribute('aria-label','Archivos de la conversación');
  actions.prepend(photo,add,open);q('composer').append(input,photoInput);
  const drafts=node('div',undefined,'attachment-drafts');drafts.id='attachments-drafts';drafts.hidden=true;drafts.setAttribute('aria-label','Archivos pendientes del mensaje');q('draft').after(drafts);
  const uploadStatus=node('span',undefined,'attachment-upload-status');uploadStatus.id='attachments-upload-status';uploadStatus.setAttribute('role','status');drafts.after(uploadStatus);
  const dialog=q('attachments-dialog'),title=node('h3','Archivos','organizer-visually-hidden');title.id='attachments-title';dialog.append(title);
  const room=node('p',undefined,'attachment-scope');room.id='attachments-room';dialog.append(room);
  const controls=node('div',undefined,'attachment-actions'),panelAdd=button('＋ Adjuntar',()=>pick(panelRoom,panelTask));panelAdd.id='attachments-panel-add';const reload=button('Actualizar',async()=>{const id=panelRoom,version=panelVersion;status('Actualizando…');try{await load(id,true);if(version===panelVersion&&panelOpen())status('Archivos actualizados.');}catch(error){if(version===panelVersion&&panelOpen())status(error.message,true);}}),all=button('Quitar filtro de tarea',()=>{panelTask='';window.chatOrganizerTask?.('');q('attachments-room').textContent=panelTab==='results'?'Entregas de los agentes, listas para consultar.':'Fotos, documentos y referencias de esta conversación.';all.hidden=true;renderPanel();});all.id='attachments-show-all';controls.append(panelAdd,reload,all);dialog.append(controls);
  const help=node('details',undefined,'attachment-help'),summary=node('summary','Formatos y límites');help.append(summary,node('p','Fotos, PDF, texto UTF-8, vídeo, audio, Office (docx, xlsx, pptx) y comprimidos (zip, rar, 7z). Las fotos grandes se reducen solas antes de subir; vídeo, audio y comprimidos hasta 200 MB, PDF y Office hasta 20 MB y texto hasta 2 MB. De un comprimido, los agentes reciben la lista de su contenido y lo extraen ellos. De un vídeo o audio se preparan fotogramas y una transcripción en el PC, así que la subida puede tardar. Cuatro archivos por mensaje. Los adjuntos pendientes permanecen al recargar.'));dialog.append(help);
  const panelStatus=node('p');panelStatus.id='attachments-status';panelStatus.tabIndex=-1;panelStatus.setAttribute('role','status');panelStatus.setAttribute('aria-live','polite');
  const list=node('div');list.id='attachments-list';list.append(q('organizer-files-panel'),q('organizer-results-panel'));
  const noteHelp=node('details',undefined,'attachment-help'),note=node('p');note.id='attachments-note';noteHelp.append(node('summary','Cómo leen los archivos los agentes'),note);dialog.append(panelStatus,list,noteHelp);
  q('composer').addEventListener('submit',event=>{if(window.attachmentsPending(roomId)){event.preventDefault();event.stopImmediatePropagation();notice('Espera a que terminen de cargarse los archivos. Puedes consultar o actualizar el panel Archivos.');}},{capture:true});
 }
 window.attachmentsDraftIds=id=>activeFiles(id).filter(file=>file.draft).map(file=>file.id);
 window.attachmentsPending=id=>uploading.has(id)||!cache.has(id);
 window.attachmentsOnSent=(id,ids)=>{errors.delete(id);let set=sent.get(id);if(!set){set=new Set();sent.set(id,set);}for(const fileId of ids)set.add(fileId);update(id);void load(id,true).catch(()=>{});};
 window.attachmentsRender=room=>{
  viewedRoom=room.id;syncDrafts();
  const item=cache.get(room.id),visible=!q('conversation-view')?.hidden;
  if(!item||(visible&&Date.now()-item.loadedAt>7000))void load(room.id,true).catch(error=>{if(viewedRoom===room.id)notice(error.message+' Abre Archivos para reintentar.');});
 };
 window.attachmentsMessageNode=(message,id)=>{const ids=[...new Set([...(message.attachments||[]),...(message.results||[])])];if(!ids.length)return null;const el=node('div',undefined,'attachment-message');el.dataset.room=id;el._attachmentIds=ids;fillMessageNode(el);void load(id).then(()=>fillMessageNode(el)).catch(()=>{});return el;};
 window.openAttachments=openPanel;
 window.attachmentsOrganizerShow=showOrganizerFiles;
 window.attachmentsOrganizerClosed=()=>{++panelVersion;};
 // Recarga forzada tras una subida hecha fuera de este fichero (texto largo convertido en .txt).
 // Contenido compartido desde otra app (spaces.js): entra por el mismo camino que «＋ Archivo».
 window.attachmentsAddFiles=(files,id)=>uploadFiles(files,id);
 window.attachmentsReload=async id=>{await flights.get(id)?.catch(()=>{});return load(id,true);};
 window.attachmentsOrganizerReset=()=>{++panelVersion;panelRoom=null;panelTask='';q('attachments-list').dataset.key='';q('attachments-list').dataset.scope='';q('organizer-files-panel').replaceChildren();q('organizer-results-panel').replaceChildren();status('');};
 mount();if(state){const room=currentRoom(roomId);if(room)window.attachmentsRender(room);}
})();
