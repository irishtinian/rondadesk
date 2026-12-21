// RondaDesk Studio layer: themes, SVG agent sigils, round/relay queue, in-chat search,
// media lightbox, CSP-safe syntax highlighter, composer targets/Ctrl+Enter/paste/drop,
// Kanvas summary on Inicio and read-only Codex inspector.
// Strictly DOM-based (pure createElement/textContent, CSP safe, no native dialogs).
(() => {
 const SVG_NS='http://www.w3.org/2000/svg';
 const el=(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;};
 const q=s=>document.querySelector(s);

 // === 1. Theme System (Obsidian, Grafito, Claro) ===
 const THEMES=[
  {id:'obsidian',label:'Obsidian',meta:'#0b0e14'},
  {id:'graphite',label:'Grafito',meta:'#15161a'},
  {id:'light',label:'Claro',meta:'#f4f5f8'},
 ];
 const THEME_KEY='crew-theme';
 let activeTheme='obsidian';
 try{const saved=localStorage.getItem(THEME_KEY);if(THEMES.some(t=>t.id===saved))activeTheme=saved;}catch{}

 function applyTheme(id,persist=true){
  const theme=THEMES.find(t=>t.id===id)||THEMES[0];
  activeTheme=theme.id;
  document.documentElement.dataset.theme=theme.id;
  const meta=q('meta[name="theme-color"]');if(meta)meta.setAttribute('content',theme.meta);
  const btn=q('#theme-toggle');
  if(btn){btn.textContent=theme.label;btn.setAttribute('aria-label','Tema actual: '+theme.label+'. Pulsa para cambiar');}
  const mobileBtn=q('#nav-more-theme-btn');
  if(mobileBtn){const span=mobileBtn.querySelector('span');if(span)span.textContent='Actual: '+theme.label+' · Toca para cambiar';}
  if(persist)try{localStorage.setItem(THEME_KEY,theme.id);}catch{}
 }
 function cycleTheme(){
  const idx=THEMES.findIndex(t=>t.id===activeTheme);
  applyTheme(THEMES[(idx+1)%THEMES.length].id,true);
 }
 applyTheme(activeTheme,false);
 const themeBtn=q('#theme-toggle');
 if(themeBtn)themeBtn.onclick=cycleTheme;
 const quickSwitchBtn=q('#quick-switch-open');
 if(quickSwitchBtn)quickSwitchBtn.onclick=()=>{if(typeof openSessionSwitcher==='function')openSessionSwitcher(true);};

 // Add Theme switcher row into mobile "Más" sheet
 const moreList=q('#nav-more .home-list');
 if(moreList&&!q('#nav-more-theme-btn')){
  const card=el('button',undefined,'home-card');
  card.type='button';card.id='nav-more-theme-btn';
  card.append(el('strong','Tema visual'),el('span','Actual: '+(THEMES.find(t=>t.id===activeTheme)?.label||'Obsidian')+' · Toca para cambiar'));
  card.onclick=cycleTheme;
  moreList.append(card);
 }

 // === 2. SVG Agent Sigils & Distinct Colors ===
 const colorToken=id=>{
  if(!id||id==='room')return 'room';
  if(id==='specialist'||id==='analyst')return id;
  return state?.agents?.[id]?.platform||id;
 };
 const SIGIL_PATHS={
  openclaw:['M12 3l2.2 5.6L20 9.4l-4.5 3.7 1.4 5.9L12 15.8 7.1 19l1.4-5.9L4 9.4l5.8-.8Z'],
  specialist:['M12 4v16','M5 8h14','M7 8l-2 6h4l-2-6Z','M17 8l-2 6h4l-2-6Z','M9 20h6'],
  hermes:['M13 3L5.5 13h5.5L10 21l8.5-10h-5.5L13 3Z'],
  analyst:['M4 17l5-5 4 3 7-8','M15 7h5v5'],
  codex:['M8.5 7L4 12l4.5 5','M15.5 7L20 12l-4.5 5','M13.5 5.5l-3 13'],
  claude:['M12 3v4','M12 17v4','M3 12h4','M17 12h4','M5.6 5.6l2.8 2.8','M15.6 15.6l2.8 2.8','M18.4 5.6l-2.8 2.8','M8.4 15.6l-2.8 2.8'],
  gemini:['M12 3c.7 5.2 3.8 8.3 9 9-5.2.7-8.3 3.8-9 9-.7-5.2-3.8-8.3-9-9 5.2-.7 8.3-3.8 9-9Z'],
  room:['M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0','M12 4a8 8 0 1 0 8 8'],
 };
 function createSigil(agentId,size=''){
  const wrap=el('span',undefined,'agent-sigil'+(size?' '+size:''));
  wrap.setAttribute('aria-hidden','true');
  wrap.style.setProperty('--agent','var(--'+colorToken(agentId)+')');
  if(typeof document.createElementNS==='function'){
   const svg=document.createElementNS(SVG_NS,'svg');
   svg.setAttribute('viewBox','0 0 24 24');
   svg.setAttribute('fill','none');
   svg.setAttribute('stroke','currentColor');
   svg.setAttribute('stroke-width','2');
   svg.setAttribute('stroke-linecap','round');
   svg.setAttribute('stroke-linejoin','round');
   const paths=SIGIL_PATHS[agentId]||SIGIL_PATHS[state?.agents?.[agentId]?.platform]||SIGIL_PATHS.room;
   for(const d of paths){const path=document.createElementNS(SVG_NS,'path');path.setAttribute('d',d);svg.append(path);}
   wrap.append(svg);
  }
  return wrap;
 }

 // === 3. CSP-Safe Lightweight Syntax Highlighter & Long Code Folding ===
 const KEYWORDS=new Set([
  'const','let','var','function','return','if','else','for','while','do','switch','case','break','continue',
  'async','await','try','catch','finally','throw','new','class','extends','import','export','from','default',
  'typeof','instanceof','in','of','true','false','null','undefined','void','this','super','static','yield',
  'def','elif','lambda','with','as','pass','raise','None','True','False','and','or','not','is','global','nonlocal',
  'fn','pub','struct','enum','impl','trait','match','mut','use','mod','crate','where','type','interface','readonly',
  'SELECT','FROM','WHERE','INSERT','INTO','VALUES','UPDATE','SET','DELETE','JOIN','LEFT','RIGHT','ON','GROUP','ORDER','BY','LIMIT','CREATE','TABLE','AS',
  'echo','export','local','then','fi','done','esac','sudo','git','npm','node','python3','cd','ls','cat','grep','awk','sed'
 ]);
 const TOKEN_RE=/(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)|(`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g;

 function highlightCodeElement(codeEl,lang){
  if(!codeEl||codeEl.dataset.highlighted==='1')return;
  const raw=codeEl.textContent||'';
  if(!raw||raw.length>40000)return;
  const lower=String(lang||'').toLowerCase();
  const isHashComment=/^(py|python|sh|bash|zsh|shell|yaml|yml|toml|ruby|rb|r|dockerfile|makefile|ini|conf)$/.test(lower);
  const frag=document.createDocumentFragment();
  let last=0,match;
  TOKEN_RE.lastIndex=0;
  while((match=TOKEN_RE.exec(raw))){
   if(match.index>last)frag.append(document.createTextNode(raw.slice(last,match.index)));
   const full=match[0];
   let cls='';
   if(match[1]){
    if(full[0]==='#'&&!isHashComment&&lower!==''){
     frag.append(document.createTextNode(full));
     last=TOKEN_RE.lastIndex;continue;
    }
    cls='tok-com';
   }else if(match[2]){cls='tok-str';}
   else if(match[3]){cls='tok-num';}
   else if(match[4]){
    const word=match[4];
    if(KEYWORDS.has(word))cls='tok-kw';
    else if(/^[A-Z][A-Za-z0-9_]+$/.test(word))cls='tok-type';
    else if(raw[TOKEN_RE.lastIndex]==='(')cls='tok-fn';
   }
   if(cls)frag.append(el('span',full,cls));
   else frag.append(document.createTextNode(full));
   last=TOKEN_RE.lastIndex;
  }
  if(last<raw.length)frag.append(document.createTextNode(raw.slice(last)));
  codeEl.replaceChildren(frag);
  codeEl.dataset.highlighted='1';
 }

 function enhanceCodeBlocks(container){
  if(!container)return;
  const boxes=container.querySelectorAll?.('.md-code')||[];
  for(const box of boxes){
   const codeEl=box.querySelector('pre > code');
   const lang=box.querySelector('.md-lang')?.textContent||'';
   if(codeEl)highlightCodeElement(codeEl,lang);
   const pre=box.querySelector('pre');
   const head=box.querySelector('.md-code-head');
   if(!pre||!head||box.querySelector('.md-fold'))continue;
   const lines=(codeEl?.textContent||'').split('\n').length;
   if(lines>28){
    pre.classList.add('md-code-collapsed');
    const fold=el('button','Ver todo ('+lines+' líneas)','md-fold');
    fold.type='button';
    fold.setAttribute('aria-expanded','false');
    fold.onclick=()=>{
     const expanded=fold.getAttribute('aria-expanded')==='true';
     pre.classList.toggle('md-code-collapsed',expanded);
     fold.setAttribute('aria-expanded',String(!expanded));
     fold.textContent=expanded?'Ver todo ('+lines+' líneas)':'Plegar';
    };
    const copyBtn=head.querySelector('.md-copy');
    if(copyBtn)copyBtn.before(fold);else head.append(fold);
   }
  }
 }
 window.studioHighlightContainer=enhanceCodeBlocks;

 // === 4. Message Enhancement: Avatar, Tool Summary, Quote Action, Syntax Highlight ===
 const TOOL_LABELS={commandExecution:'Terminal',Bash:'Terminal',bash:'Terminal',terminal:'Terminal',webSearch:'Búsqueda web',WebFetch:'Consulta web',Read:'Lectura de archivo',Edit:'Edición',Write:'Escritura',fileChange:'Cambio de archivos',Grep:'Búsqueda en código',Glob:'Listado de archivos'};
 const STATUS_LABELS={completed:'completada',started:'en curso',failed:'falló',error:'incidencia',interrupted:'interrumpida'};

 window.studioEnhanceMessage=(box,message)=>{
  if(!box||!message)return;
  // Agent SVG avatar on assistant messages
  if(message.role==='assistant'){
   const authorEl=box.querySelector('.author');
   if(authorEl&&!authorEl.querySelector('.agent-sigil'))authorEl.prepend(createSigil(message.agent||'room'));
  }
  // Collapsible inline tool run summary if tools were used
  const tools=message.run?.tools;
  if(Array.isArray(tools)&&tools.length&&!box.querySelector('.msg-tools-summary')){
   const details=el('details',undefined,'msg-tools-summary');
   const secs=typeof message.run?.durationMs==='number'?Math.max(1,Math.round(message.run.durationMs/1000))+' s':'';
   const summaryText=tools.length+(tools.length===1?' herramienta usada':' herramientas usadas')+(secs?' · '+secs:'');
   details.append(el('summary',summaryText));
   const list=el('ul',undefined,'msg-tools-list');
   for(const t of tools.slice(0,24)){
    const name=TOOL_LABELS[t.name]||t.name||'Herramienta';
    const st=STATUS_LABELS[t.status]||t.status||'';
    list.append(el('li',st?name+' · '+st:name));
   }
   if(tools.length>24)list.append(el('li','+'+(tools.length-24)+' más en el historial de actividad'));
   details.append(list);
   const textEl=box.querySelector('.text');
   if(textEl)textEl.before(details);else box.append(details);
  }
  // Add "Citar" button into .message-actions
  const actions=box.querySelector('.message-actions');
  if(actions&&!actions.querySelector('.message-quote')&&message.text){
   const quoteBtn=el('button','Citar','message-quote');
   quoteBtn.type='button';
   quoteBtn.onclick=()=>{
    const draft=q('#draft');if(!draft)return;
    const who=message.role==='user'?'mi mensaje anterior':(message.agentName||state?.agents?.[message.agent]?.name||'el agente');
    const clean=String(message.text).replace(/\s+/g,' ').trim().slice(0,220);
    const prefix='Sobre lo que dijo '+who+' («'+clean+(message.text.length>220?'…':'')+'»):\n';
    const current=draft.value.trimEnd();
    draft.value=(current?current+'\n\n':'')+prefix;
    draft.dispatchEvent(new Event('input',{bubbles:true}));
    draft.focus();
    draft.setSelectionRange?.(draft.value.length,draft.value.length);
    if(typeof notice==='function')notice('Cita añadida al borrador.');
   };
   const copyBtn=actions.querySelector('.message-copy');
   if(copyBtn)copyBtn.after(quoteBtn);else actions.append(quoteBtn);
  }
  // Syntax highlight code blocks inside finalized assistant messages
  if(message.role==='assistant')enhanceCodeBlocks(box);
 };

 // === 5. Live Round & Relay Queue Pipeline ===
 window.studioRenderRound=room=>{
  const holder=q('#round-queue');
  if(!holder||!room)return;
  const active=typeof roomRound==='function'?roomRound(room.id):null;
  // Also ensure SVG sigil on #live-turn
  const liveAuthor=q('#live-turn .author');
  if(active?.live&&liveAuthor&&!liveAuthor.querySelector('.agent-sigil')){
   liveAuthor.prepend(createSigil(active.live.agent||'room'));
  }
  if(!active){holder.hidden=true;holder.dataset.key='';holder.replaceChildren();return;}
  const done=Array.isArray(active.done)?active.done:[];
  const queue=Array.isArray(active.queue)?active.queue:[];
  const relayedBy=active.relayedBy||{};
  const show=done.length>0||queue.length>0;
  if(!show){holder.hidden=true;holder.dataset.key='';holder.replaceChildren();return;}
  const key=JSON.stringify([active.roomId,done,active.agent,active.stopping,queue,relayedBy]);
  if(holder.dataset.key===key&&!holder.hidden)return;
  holder.dataset.key=key;
  holder.hidden=false;
  holder.replaceChildren();
  const agentName=id=>state?.agents?.[id]?.name||id;
  const addArrow=()=>{if(holder.childElementCount)holder.append(el('span','→','round-arrow'));};

  for(const id of done){
   addArrow();
   const pill=el('span',undefined,'round-step done');
   pill.append(el('span','✓ '),el('span',agentName(id)));
   holder.append(pill);
  }
  if(active.agent){
   addArrow();
   const pill=el('span',undefined,'round-step active');
   pill.style.setProperty('--agent','var(--'+colorToken(active.agent)+')');
   pill.append(el('span',agentName(active.agent)+(active.stopping?' · deteniendo…':' · respondiendo')));
   holder.append(pill);
  }
  for(const id of queue){
   addArrow();
   const pill=el('span',undefined,'round-step queued');
   pill.style.setProperty('--agent','var(--'+colorToken(id)+')');
   pill.append(createSigil(id,'sm'),el('span',agentName(id)));
   if(relayedBy[id])pill.append(el('span','· relevo de '+agentName(relayedBy[id]),'round-relay-tag'));
   const rm=el('button','✕','round-step-remove');
   rm.type='button';
   rm.title='Quitar a '+agentName(id)+' de esta ronda';
   rm.setAttribute('aria-label','Quitar a '+agentName(id)+' de la cola');
   rm.onclick=async()=>{
    rm.disabled=true;
    try{
     await post('/api/queue/remove',{roomId:room.id,agent:id});
     if(typeof notice==='function')notice(agentName(id)+' retirado de la cola de esta ronda.');
     await refresh();
    }catch(err){if(typeof notice==='function')notice(err.message);rm.disabled=false;}
   };
   pill.append(rm);
   holder.append(pill);
  }
 };

 // === 6. Media Lightbox Dialog ===
 const lightbox=el('dialog',undefined,'media-lightbox');
 lightbox.id='media-lightbox';
 lightbox.setAttribute('aria-label','Vista ampliada de archivo');
 const lbHeader=el('div',undefined,'heading');
 const lbTitle=el('h2','Archivo');
 const lbClose=el('button','Cerrar');lbClose.type='button';
 lbHeader.append(lbTitle,lbClose);
 const lbStage=el('div',undefined,'lightbox-stage');
 const lbActions=el('div',undefined,'lightbox-actions');
 lightbox.append(lbHeader,lbStage,lbActions);
 document.body?.append?.(lightbox);

 function closeLightbox(){
  for(const v of lbStage.querySelectorAll?.('video,audio')||[])try{v.pause();}catch{}
  lbStage.replaceChildren();
  if(lightbox.open)lightbox.close();
 }
 lbClose.onclick=closeLightbox;
 lightbox.addEventListener?.('click',event=>{if(event.target===lightbox)closeLightbox();});
 lightbox.addEventListener?.('close',()=>{for(const v of lbStage.querySelectorAll?.('video,audio')||[])try{v.pause();}catch{}});

 window.openMediaLightbox=(file,onOpenOrganizer)=>{
  if(!file)return;
  lbTitle.textContent=file.name||'Archivo';
  lbStage.replaceChildren();
  lbActions.replaceChildren();
  if(file.media==='video'&&file.url){
   const video=el('video');video.controls=true;video.preload='metadata';video.src=file.url;
   if(file.previewUrl)video.poster=file.previewUrl;
   lbStage.append(video);
  }else if(file.previewUrl){
   const img=el('img');img.src=file.previewUrl;img.alt=file.name||'Vista previa';
   lbStage.append(img);
  }
  if(file.downloadUrl){
   const dl=el('a','Descargar');dl.href=file.downloadUrl;dl.download=file.name||'archivo';
   lbActions.append(dl);
  }
  if(typeof onOpenOrganizer==='function'){
   const org=el('button','Ver en Organizar');org.type='button';
   org.onclick=()=>{closeLightbox();onOpenOrganizer();};
   lbActions.append(org);
  }
  if(!lightbox.open)lightbox.showModal();
 };

 // === 7. Composer UX: Active Recipients Strip, Ctrl+Enter, Paste & Drag-Drop, Sidebar Filter ===
 let targetsBar=null,targetsKey='';
 function renderComposerTargets(room){
  const dock=q('#chat-dock'),composer=q('#composer');
  if(!dock||!composer||!state?.agents)return;
  if(!targetsBar){
   targetsBar=el('div',undefined,'composer-targets');targetsBar.id='composer-targets';
   targetsBar.setAttribute('role','group');targetsBar.setAttribute('aria-label','Destinatarios del mensaje');
   composer.before(targetsBar);
  }
  const inRoom=currentSpace==='room'&&room&&!room.closedAt&&!room.agentId;
  targetsBar.hidden=!inRoom;
  if(!inRoom)return;
  const draftText=q('#draft')?.value||'';
  const mentioned=[...new Set([...draftText.matchAll(/(?:^|\s)@([a-z]+)/gi)].flatMap(m=>{
   const id=typeof mentionAliases==='object'?mentionAliases[m[1].toLowerCase()]:null;
   return id==='all'?Object.keys(state.agents).filter(a=>state.agents[a].available):id&&state.agents[id]?[id]:[];
  }))];
  const entries=Object.entries(state.agents).filter(([,a])=>a.available);
  const selList=typeof selected!=='undefined'?[...selected]:[];
  const key=JSON.stringify([entries.map(([id,a])=>[id,a.name]),selList,mentioned]);
  if(targetsKey===key)return;
  targetsKey=key;
  targetsBar.replaceChildren();
  targetsBar.append(el('span',mentioned.length?'Por mención:':'Responderán:'));
  const shortNames={openclaw:'Atlas',hermes:'Vega',claude:'Claude',codex:'Codex',gemini:'Gemini'};
  for(const [id,agent] of entries){
   const active=mentioned.length?mentioned.includes(id):selList.includes(id);
   const pill=el('button',shortNames[id]||agent.name.split(' ')[0],'target-pill');
   pill.type='button';
   pill.style.setProperty('--agent','var(--'+colorToken(id)+')');
   pill.setAttribute('aria-pressed',String(active));
   pill.title=mentioned.length?'Controlado por @mención en el texto':(active?'Quitar a '+agent.name:'Incluir a '+agent.name);
   pill.disabled=mentioned.length>0;
   pill.onclick=()=>{
    if(typeof selected==='undefined')return;
    if(selected.has(id))selected.delete(id);else selected.add(id);
    targetsKey='';
    if(typeof render==='function')render();
   };
   targetsBar.append(pill);
  }
  targetsBar.append(el('span','Ctrl+Enter enviar','target-hint'));
  if(typeof chatLayout==='function')requestAnimationFrame(()=>chatLayout());
 }

 const draftEl=q('#draft');
 if(draftEl){
  draftEl.addEventListener?.('keydown',event=>{
   if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){
    event.preventDefault();
    const sendBtn=q('#send');
    if(sendBtn&&!sendBtn.disabled){
     if(typeof q('#composer')?.requestSubmit==='function')q('#composer').requestSubmit();
     else q('#composer')?.onsubmit?.({preventDefault(){}});
    }
   }
  });
  draftEl.addEventListener?.('input',()=>{
   const room=state?.rooms?.find(r=>r.id===roomId);
   if(room)renderComposerTargets(room);
  });
  draftEl.addEventListener?.('paste',event=>{
   const items=event.clipboardData?.items;
   if(!items||!roomId||typeof window.attachmentsAddFiles!=='function')return;
   const files=[];
   for(const item of items){
    if(item.kind==='file'){
     const f=item.getAsFile();
     if(f)files.push(f);
    }
   }
   if(files.length){
    event.preventDefault();
    void window.attachmentsAddFiles(files,roomId);
   }
  });
 }

 // Drag & drop files onto conversation view
 const convView=q('#conversation-view');
 if(convView){
  let dragDepth=0;
  const setDrop=on=>q('#chat-dock')?.classList?.toggle('drop-active',on);
  convView.addEventListener?.('dragenter',event=>{
   if(event.dataTransfer?.types?.includes('Files')){event.preventDefault();dragDepth++;setDrop(true);}
  });
  convView.addEventListener?.('dragover',event=>{
   if(event.dataTransfer?.types?.includes('Files'))event.preventDefault();
  });
  convView.addEventListener?.('dragleave',()=>{dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)setDrop(false);});
  convView.addEventListener?.('drop',event=>{
   dragDepth=0;setDrop(false);
   const files=[...(event.dataTransfer?.files||[])];
   if(files.length&&roomId&&typeof window.attachmentsAddFiles==='function'){
    event.preventDefault();
    void window.attachmentsAddFiles(files,roomId);
   }
  });
 }

 // Sidebar filter input (desktop)
 const sidebarFilter=q('#sidebar-filter');
 if(sidebarFilter){
  sidebarFilter.addEventListener?.('input',()=>{if(state&&typeof render==='function')render();});
 }

 // === 8. In-Conversation Message Search ===
 let chatSearchTimer=null,chatSearchAbort=null,chatSearchRoom='';
 const searchToggle=q('#chat-search-toggle'),searchBar=q('#chat-search-bar'),searchInput=q('#chat-search-input'),searchClose=q('#chat-search-close'),searchStatus=q('#chat-search-status'),searchResults=q('#chat-search-results');

 function closeChatSearch(){
  if(!searchBar)return;
  searchBar.hidden=true;
  searchToggle?.setAttribute('aria-expanded','false');
  chatSearchAbort?.abort();chatSearchAbort=null;clearTimeout(chatSearchTimer);
 }
 function openChatSearch(){
  if(!searchBar)return;
  searchBar.hidden=false;
  searchToggle?.setAttribute('aria-expanded','true');
  searchInput?.focus();
  searchInput?.select?.();
 }
 async function runChatSearch(){
  if(!searchInput||!roomId)return;
  const query=searchInput.value.trim();
  clearTimeout(chatSearchTimer);chatSearchAbort?.abort();chatSearchAbort=null;
  if(query.length<2){
   if(searchStatus){searchStatus.hidden=true;searchStatus.textContent='';}
   if(searchResults){searchResults.hidden=true;searchResults.replaceChildren();}
   return;
  }
  if(searchStatus){searchStatus.hidden=false;searchStatus.textContent='Buscando en esta conversación…';}
  const targetRoom=roomId;
  chatSearchTimer=setTimeout(async()=>{
   const abort=chatSearchAbort=new AbortController();
   try{
    const res=await fetch('/api/rooms/messages/search?'+new URLSearchParams({roomId:targetRoom,q:query}),{cache:'no-store',signal:abort.signal});
    const data=await res.json();
    if(abort.signal.aborted||roomId!==targetRoom)return;
    if(!res.ok)throw Error(data.error||'No se pudo buscar.');
    const matches=data.matches||[];
    if(searchStatus)searchStatus.textContent=!matches.length?'Sin coincidencias en esta conversación.':(data.total===1?'1 coincidencia':data.total+' coincidencias'+(data.total>matches.length?' (se muestran '+matches.length+')':''));
    if(searchResults){
     searchResults.replaceChildren();
     searchResults.hidden=!matches.length;
     for(const hit of matches){
      const btn=el('button',undefined,'chat-search-hit');btn.type='button';
      if(hit.agent)btn.style.setProperty('--agent','var(--'+colorToken(hit.agent)+')');
      const who=hit.role==='user'?'Tú':(hit.agentName||state?.agents?.[hit.agent]?.name||'Agente');
      const when=hit.time?new Date(hit.time).toLocaleString('es',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
      btn.append(el('strong',who+(when?' · '+when:'')),el('span',hit.snippet));
      btn.onclick=()=>{window.chatJumpToMessage?.(hit.id);};
      searchResults.append(btn);
     }
    }
   }catch(err){
    if(abort.signal.aborted)return;
    if(searchStatus){searchStatus.hidden=false;searchStatus.textContent=err.message;}
   }
  },260);
 }
 if(searchToggle)searchToggle.onclick=()=>{if(searchBar?.hidden)openChatSearch();else closeChatSearch();};
 if(searchClose)searchClose.onclick=closeChatSearch;
 if(searchInput){
  searchInput.addEventListener?.('input',()=>void runChatSearch());
  searchInput.addEventListener?.('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closeChatSearch();searchToggle?.focus();}});
 }

 // === 9. Inicio Enhancements: Agent Avatars + Live Kanvas Board Summary ===
 let boardSummaryAt=0,boardSummaryData=null,boardSummaryFlight=false;
 async function refreshBoardSummary(){
  const host=q('#home-board-summary');
  if(!host||q('#home-view')?.hidden)return;
  const now=Date.now();
  if(!boardSummaryFlight&&now-boardSummaryAt>15000){
   boardSummaryFlight=true;boardSummaryAt=now;
   try{
    const res=await fetch('/api/boards/summary',{cache:'no-store',signal:AbortSignal.timeout(6000)});
    if(res.ok)boardSummaryData=await res.json();
   }catch{}
   finally{boardSummaryFlight=false;}
  }
  const d=boardSummaryData;
  if(!d||!d.available||(!d.reviewTasks?.length&&!d.doingCount&&!d.todoCount)){
   host.hidden=true;return;
  }
  const key=JSON.stringify([d.reviewTasks,d.doingCount,d.todoCount,d.boardsCount]);
  if(host.dataset.key===key&&!host.hidden)return;
  host.dataset.key=key;
  host.hidden=false;
  host.replaceChildren();
  const heading=el('h2','Tablero');
  if(d.reviewTasks.length)heading.append(el('span',String(d.reviewTasks.length)+' por revisar','home-count'));
  host.append(heading);
  const list=el('div',undefined,'home-list');
  for(const task of d.reviewTasks.slice(0,4)){
   const card=el('button',undefined,'home-card home-board-card');card.type='button';
   const who=task.assignee?(state?.agents?.[task.assignee]?.name||task.assignee):'';
   card.append(el('strong',task.title),el('span',[task.boardTitle,'Para revisar',who].filter(Boolean).join(' · ')));
   card.onclick=()=>{
    try{localStorage.setItem('crew-board',task.boardId);}catch{}
    if(typeof navigateSpace==='function')void navigateSpace('board');
   };
   list.append(card);
  }
  if(!d.reviewTasks.length&&(d.doingCount||d.todoCount)){
   const card=el('button',undefined,'home-card');card.type='button';
   const parts=[];if(d.doingCount)parts.push(d.doingCount+' en curso');if(d.todoCount)parts.push(d.todoCount+' pendientes');
   card.append(el('strong','Actividad en tableros ('+d.boardsCount+')'),el('span',parts.join(' · ')));
   card.onclick=()=>{if(typeof navigateSpace==='function')void navigateSpace('board');};
   list.append(card);
  }
  host.append(list);
 }

 window.studioRenderHome=()=>{
  // Enhance team cards with SVG avatars & busy marker (without altering textContent!)
  for(const selector of ['#home-team .home-team-card','#nav-agents-list .home-team-card']){
   for(const card of document.querySelectorAll?.(selector)||[]){
    const key=card.dataset?.homeKey||'';
    const id=key.replace(/^(team|agent):/,'');
    const strong=card.querySelector('strong');
    if(strong&&!strong.querySelector('.agent-sigil'))strong.prepend(createSigil(id,'sm'));
    const statusText=card.querySelector('span:last-child')?.textContent||'';
    card.dataset.busy=statusText==='Trabajando'?'true':'false';
   }
  }
  void refreshBoardSummary();
 };

 // === 10. Read-Only Codex Inspector (mirrors Claude & Gemini panels) ===
 const codexDialog=el('dialog',undefined,'gemini-dialog');
 codexDialog.id='codex-panel';
 codexDialog.setAttribute('aria-label','Configuración y herramientas de Codex');
 document.body?.append?.(codexDialog);
 let codexSection='skills',codexData=null,codexLoading=false;
 const cxHead=el('div',undefined,'heading'),cxClose=el('button','Volver al chat');cxClose.type='button';cxClose.onclick=()=>codexDialog.close();
 cxHead.append(el('h2','Codex · Skills, reglas y MCP'),cxClose);
 const cxNav=el('nav',undefined,'gemini-tabs');cxNav.setAttribute('aria-label','Secciones de Codex');
 const cxNotice=el('p',undefined,'muted');cxNotice.setAttribute('role','status');cxNotice.setAttribute('aria-live','polite');
 const cxBody=el('div',undefined,'gemini-body');
 codexDialog.append(cxHead,cxNav,cxNotice,cxBody);
 for(const [id,label] of [['skills','Skills'],['rules','Reglas y config'],['mcp','MCP']]){
  const tab=el('button',label);tab.type='button';tab.dataset.section=id;tab.onclick=()=>renderCodex(id);cxNav.append(tab);
 }
 const cxReload=el('button','Actualizar');cxReload.type='button';cxReload.onclick=()=>void loadCodex(true);cxNav.append(cxReload);

 function renderCodex(id){
  codexSection=id;
  for(const tab of cxNav.querySelectorAll('[data-section]'))tab.setAttribute('aria-pressed',String(tab.dataset.section===id));
  cxBody.replaceChildren();
  if(!codexData)return;
  if(!codexData.available){cxBody.append(el('p','No se encontró la carpeta de Codex (~/.codex) en el PC.','muted'));return;}
  if(id==='skills'){
   cxBody.append(el('h3','Skills · '+(codexData.skills?.length||0)));
   if(!codexData.skills?.length)cxBody.append(el('p','No hay skills instaladas en ~/.codex/skills ni ~/.agents/skills.','muted'));
   for(const s of codexData.skills||[]){const card=el('article',undefined,'gemini-card');card.append(el('h4',s.name+' · '+s.scope));if(s.description)card.append(el('p',s.description,'muted'));cxBody.append(card);}
  }else if(id==='rules'){
   cxBody.append(el('h3','Reglas · '+(codexData.rules?.length||0)));
   if(!codexData.rules?.length)cxBody.append(el('p','No hay archivos de instrucciones globales (~/.codex/AGENTS.md).','muted'));
   for(const r of codexData.rules||[]){const card=el('article',undefined,'gemini-card');card.append(el('h4',r.name+' · '+r.scope),el('p',r.bytes+' bytes','muted'));cxBody.append(card);}
   const cfg=codexData.config||{};
   const entries=[cfg.model&&['Modelo por defecto',cfg.model],cfg.approval_policy&&['Política de aprobaciones',cfg.approval_policy],cfg.sandbox_mode&&['Sandbox',cfg.sandbox_mode],cfg.model_reasoning_effort&&['Esfuerzo de razonamiento',cfg.model_reasoning_effort]].filter(Boolean);
   if(entries.length){
    cxBody.append(el('h3','Ajustes detectados'));
    for(const [k,v] of entries){const card=el('article',undefined,'gemini-card');card.append(el('h4',k),el('p',v,'muted'));cxBody.append(card);}
   }
  }else{
   cxBody.append(el('h3','Servidores MCP · '+(codexData.mcp?.length||0)));
   if(!codexData.mcp?.length)cxBody.append(el('p','No hay servidores MCP declarados en ~/.codex/config.toml.','muted'));
   for(const m of codexData.mcp||[]){const card=el('article',undefined,'gemini-card');card.append(el('h4',m.name),el('p','Transporte: '+m.transport,'muted'));cxBody.append(card);}
  }
  cxBody.append(el('p','Solo lectura. Nunca se muestran credenciales, argumentos ni variables de entorno.','muted'));
 }
 async function loadCodex(force){
  if(codexLoading)return;
  if(!force&&codexData){renderCodex(codexSection);return;}
  codexLoading=true;cxNotice.textContent='Leyendo configuración de Codex en el PC…';
  try{
   const res=await fetch('/api/codex/panel',{cache:'no-store',signal:AbortSignal.timeout(15000)});
   const json=await res.json().catch(()=>null);
   if(!res.ok||!json)throw Error(json?.error||'No se pudo leer la configuración de Codex.');
   codexData=json;cxNotice.textContent='Actualizado '+new Date().toLocaleTimeString('es');renderCodex(codexSection);
  }catch(err){cxNotice.textContent=err.message;}
  finally{codexLoading=false;}
 }

 // === 11. Main Render Hook ===
 window.studioOnRender=room=>{
  if(room&&chatSearchRoom!==room.id){
   chatSearchRoom=room.id;
   if(searchInput)searchInput.value='';
   if(searchResults)searchResults.replaceChildren();
   closeChatSearch();
  }
  renderComposerTargets(room);
  window.studioRenderRound?.(room);
  // Codex inspector trigger bar on Codex space
  let cxBar=q('#codex-tools-bar');
  if(!cxBar&&q('#space-intro')){
   cxBar=el('div',undefined,'gemini-bar');cxBar.id='codex-tools-bar';
   const btn=el('button','Skills, reglas y MCP de Codex');btn.type='button';btn.id='codex-panel-open';
   btn.onclick=()=>{codexDialog.showModal();void loadCodex(false);};
   cxBar.append(btn);q('#space-intro').after(cxBar);
  }
  if(cxBar)cxBar.hidden=room?.agentId!=='codex';
 };
})();
