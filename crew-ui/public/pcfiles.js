/* «Archivos del PC»: carpetas autorizadas del host local, solo lectura. También abre las rutas del PC que escriben los agentes. */
(()=>{
 const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
 const q=id=>document.getElementById(id);
 const icons={folder:'📁',video:'🎬',audio:'🎵',image:'🖼️',pdf:'📄',text:'📝',other:'📦'};
 const KINDS={mp4:'video',m4v:'video',mov:'video',webm:'video',mkv:'video',mp3:'audio',m4a:'audio',wav:'audio',ogg:'audio',oga:'audio',opus:'audio',flac:'audio',jpg:'image',jpeg:'image',png:'image',webp:'image',gif:'image',pdf:'pdf',txt:'text',md:'text',log:'text',csv:'text',json:'text',srt:'text',vtt:'text'};
 const kindOf=name=>KINDS[(name.split('.').pop()||'').toLowerCase()]||'other';
 const size=bytes=>bytes==null?'':bytes<1024*1024?Math.max(1,Math.round(bytes/1024))+' KB':bytes<1024**3?(bytes/1024/1024).toFixed(1)+' MB':(bytes/1024**3).toFixed(2)+' GB';
 const when=ms=>new Date(ms).toLocaleString('es',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
 let roots=null,view={mode:'recent'},token=0;
 async function getJson(path){const response=await fetch(path,{cache:'no-store'});const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||'No se pudo abrir.');return data;}
 const rawUrl=(entry,download=false)=>'/api/pcfiles/raw?'+new URLSearchParams(entry.abs?{abs:entry.abs}:{root:entry.root,path:entry.path,...(download?{download:'1'}:{})})+(entry.abs&&download?'&download=1':'');
 // Vídeo e imagen se ven en el visor de RondaDesk; audio y texto, en una pestaña; lo demás se descarga.
 function open(entry){
  const kind=entry.kind||kindOf(entry.name),url=rawUrl(entry);
  if((kind==='video'||kind==='image')&&typeof window.openMediaLightbox==='function'){window.openMediaLightbox({name:entry.name,media:kind==='video'?'video':undefined,url,previewUrl:kind==='image'?url:undefined,downloadUrl:rawUrl(entry,true)});return;}
  window.open(kind==='audio'||kind==='text'?url:rawUrl(entry,true),'_blank','noopener');
 }
 window.openPcPath=path=>{const name=path.split('/').pop()||path;open({abs:path,name,kind:kindOf(name)});};
 function row(entry,{showPlace=false}={}){
  const li=el('li',undefined,'files-row files-'+entry.kind);
  const main=el('button',undefined,'files-open');main.type='button';
  main.append(el('span',icons[entry.kind]||icons.other,'files-icon'));
  const text=el('span',undefined,'files-text');text.append(el('span',entry.name,'files-name'));
  const meta=[entry.type==='dir'?'Carpeta':size(entry.size),entry.mtime?when(entry.mtime):''];
  if(showPlace)meta.unshift(entry.rootLabel+(entry.path.includes('/')?' / '+entry.path.split('/').slice(0,-1).join(' / '):''));
  text.append(el('span',meta.filter(Boolean).join(' · '),'files-meta muted'));main.append(text);
  main.onclick=()=>entry.type==='dir'?go({mode:'dir',root:entry.root,path:entry.path}):open(entry);
  li.append(main);
  if(entry.type!=='dir'){const download=el('a','Descargar','files-download');download.href=rawUrl(entry,true);download.download=entry.name;li.append(download);}
  return li;
 }
 function renderTabs(){
  const tabs=q('files-tabs');tabs.replaceChildren();
  const tab=(label,target,active)=>{const b=el('button',label);b.type='button';b.setAttribute('aria-pressed',active?'true':'false');b.onclick=()=>go(target);tabs.append(b);};
  tab('Recientes',{mode:'recent'},view.mode==='recent');
  for(const root of roots||[])tab(root.label,{mode:'dir',root:root.id,path:''},view.mode==='dir'&&view.root===root.id);
 }
 function renderCrumbs(data){
  const crumbs=q('files-crumbs');crumbs.replaceChildren();crumbs.hidden=view.mode!=='dir';if(view.mode!=='dir')return;
  const parts=(data?.path||'').split('/').filter(Boolean);
  const crumb=(label,path,last)=>{if(last){crumbs.append(el('span',label,'files-crumb-current'));return;}const b=el('button',label);b.type='button';b.onclick=()=>go({mode:'dir',root:view.root,path});crumbs.append(b,el('span','/','muted'));};
  crumb(data?.root?.label||'Carpeta','',!parts.length);
  parts.forEach((part,index)=>crumb(part,parts.slice(0,index+1).join('/'),index===parts.length-1));
 }
 async function go(target){
  view=target;const mine=++token,list=q('files-list'),status=q('files-status');
  renderTabs();status.textContent='Cargando…';list.replaceChildren();
  try{
   if(view.mode==='recent'){
    const data=await getJson('/api/pcfiles/recent');if(mine!==token)return;renderCrumbs(null);
    status.textContent=data.files.length?'Archivos cambiados en los últimos '+data.days+' días (primero vídeos, audio, imágenes y PDF).':'No hay archivos recientes en las carpetas autorizadas.';
    for(const entry of data.files)list.append(row({...entry,root:entry.root},{showPlace:true}));
   }else{
    const data=await getJson('/api/pcfiles/list?'+new URLSearchParams({root:view.root,path:view.path||''}));if(mine!==token)return;renderCrumbs(data);
    status.textContent=(data.entries.length?data.entries.length+' elementos':'Carpeta vacía')+(data.hidden?' · '+data.hidden+' ocultos o privados no se muestran':'')+(data.truncated?' · lista recortada':'');
    for(const entry of data.entries)list.append(row({...entry,root:view.root}));
   }
  }catch(error){if(mine===token)status.textContent=error.message;}
 }
 window.loadPcFiles=async()=>{
  try{if(!roots)roots=(await getJson('/api/pcfiles/roots')).roots;}catch(error){q('files-status').textContent=error.message;return;}
  await go(view);
 };
})();
