// Chat navigation and pins never change a native agent's conversation context.
const chatPageSize=40;
let chatPage=null,chatLoading=false,chatRequest=0,chatPinnedRequest=0,chatPinKey='',chatSeenRoom=null;
let chatFollowLatest=true,chatMutation=false,chatDockHeight=null;
let chatAudioGeneration=0,chatAudioQueue=Promise.resolve();
const chatAudioCounts=new Map();
const chatText=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
const chatCount=room=>room?.messageCount??room?.messages?.length??0;
const chatCurrent=()=>state?.rooms.find(room=>room.id===roomId);
const chatPinned=room=>new Set((room.pins||[]).map(pin=>pin.messageId));
const chatAuthor=message=>message.role==='user'?'Tú':message.agentName||({openclaw:'OpenClaw · anterior',hermes:'Hermes · anterior'}[message.agent])||state.agents[message.agent]?.name||'Agente';
const chatMotion=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth';

// One scoped organizer owns the existing pins and file surfaces.
const chatOrganizer={roomId:null,taskId:'',tab:'pins',returnFocus:null,tabs:{},panels:{}};
function chatOrganizerTitle(){
 const room=state?.rooms.find(item=>item.id===chatOrganizer.roomId);
 chatOrganizer.roomLabel.textContent=(room?.title||'Conversación')+(chatOrganizer.taskId&&chatOrganizer.tab!=='pins'?' · Tarea '+chatOrganizer.taskId:'');
}
function chatOrganizerSelect(tab,{focus=false,force=false,fileId}={}){
 if(!['pins','files','results'].includes(tab))tab='pins';chatOrganizer.tab=tab;
 for(const [name,button] of Object.entries(chatOrganizer.tabs)){button.setAttribute('aria-selected',String(name===tab));button.tabIndex=name===tab?0:-1;chatOrganizer.panels[name].hidden=name!==tab;}
 chatOrganizer.filesHost.hidden=tab==='pins';chatOrganizerTitle();
 if(focus)chatOrganizer.tabs[tab].focus();
 if(tab==='pins')void chatLoadPins();
 else window.attachmentsOrganizerShow?.({roomId:chatOrganizer.roomId,taskId:chatOrganizer.taskId,tab,force,fileId});
}
function chatMountOrganizer(){
 const dialog=$('#chat-pins');dialog.classList.add('chat-organizer');
 $('#chat-pins-title').textContent='Organizar';$('#chat-pins-close').setAttribute('aria-label','Cerrar panel Organizar');
 const roomLabel=chatText('p',undefined,'organizer-room');roomLabel.id='organizer-room';chatOrganizer.roomLabel=roomLabel;
 const tabs=chatText('div',undefined,'organizer-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Contenido de la conversación');
 const content=chatText('div',undefined,'organizer-content');content.id='organizer-content';
 const filesHost=chatText('section',undefined,'attachments-content');filesHost.id='attachments-dialog';filesHost.hidden=true;chatOrganizer.filesHost=filesHost;
 for(const [name,label] of [['pins','Fijados'],['files','Archivos'],['results','Resultados']]){
  const button=chatText('button',label);button.type='button';button.id='organizer-tab-'+name;button.setAttribute('role','tab');button.setAttribute('aria-controls','organizer-'+name+'-panel');button.setAttribute('aria-selected',String(name==='pins'));button.tabIndex=name==='pins'?0:-1;
  button.onclick=()=>chatOrganizerSelect(name);
  button.onkeydown=event=>{const names=['pins','files','results'],index=names.indexOf(name),next=event.key==='ArrowRight'?names[(index+1)%3]:event.key==='ArrowLeft'?names[(index+2)%3]:event.key==='Home'?names[0]:event.key==='End'?names[2]:null;if(next){event.preventDefault();chatOrganizerSelect(next,{focus:true});}};
  const panel=chatText('section',undefined,'organizer-panel');panel.id='organizer-'+name+'-panel';panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);panel.tabIndex=0;panel.hidden=name!=='pins';chatOrganizer.tabs[name]=button;chatOrganizer.panels[name]=panel;tabs.append(button);
  if(name==='pins'){panel.append($('#chat-pins-notice'),$('#chat-pins-list'));content.append(panel);}else filesHost.append(panel);
 }
 content.append(filesHost);dialog.append(roomLabel,tabs,content);
 dialog.onclose=()=>{++chatPinnedRequest;window.attachmentsOrganizerClosed?.();if(chatOrganizer.returnFocus?.isConnected)chatOrganizer.returnFocus.focus();else if(!$('#conversation-view').hidden)$('#chat-pins-open').focus();};
}
window.chatOrganizerState=()=>({roomId:chatOrganizer.roomId,taskId:chatOrganizer.taskId,tab:chatOrganizer.tab,open:$('#chat-pins').open});
window.chatOrganizerTask=taskId=>{chatOrganizer.taskId=taskId||'';chatOrganizerTitle();};
window.openChatOrganizer=(tab='pins',{roomId:targetId=roomId,taskId='',fileId}={})=>{
 if(!state?.rooms.some(room=>room.id===targetId))return notice('La conversación ya no está disponible.');
 const dialog=$('#chat-pins'),changed=chatOrganizer.roomId!==targetId||chatOrganizer.taskId!==taskId;
 if(!dialog.open)chatOrganizer.returnFocus=document.activeElement;
 if(changed){++chatPinnedRequest;$('#chat-pins-list').replaceChildren();$('#chat-pins-notice').textContent='';chatOrganizer.tabs.files.textContent='Archivos';chatOrganizer.tabs.results.textContent='Resultados';window.attachmentsOrganizerReset?.();}
 chatOrganizer.roomId=targetId;chatOrganizer.taskId=taskId;
 if(!dialog.open)dialog.showModal();chatOrganizerSelect(tab,{force:true,fileId});
};
chatMountOrganizer();

async function chatGet(path){
 const response=await fetch(path,{cache:'no-store'}),data=await response.json();
 if(!response.ok)throw Error(data.error||'No se pudo cargar la conversación.');
 return data;
}
function chatPosition(node,end=false,focus=false){
 const targetRoom=roomId;
 if($('#conversation-view').hidden)return;
 requestAnimationFrame(()=>{
  if(roomId!==targetRoom||$('#conversation-view').hidden||!node.isConnected)return;
  const dockTop=$('#chat-dock').getBoundingClientRect().top,bar=$('#chat-toolbar').getBoundingClientRect().height;
  const top=window.scrollY+node.getBoundingClientRect().top-(end?dockTop-24:bar+16+(window.visualViewport?.offsetTop||0));
  window.scrollTo({top:Math.max(0,top),behavior:chatMotion()});
  if(focus){node.tabIndex=-1;node.focus({preventScroll:true});}
 });
}
function chatNearEnd(){return $('#chat-end').getBoundingClientRect().top<=$('#chat-dock').getBoundingClientRect().top+100;}
function chatPageControls(){
 const total=chatCount(chatCurrent()),page=chatPage?.roomId===roomId?chatPage:null;
 $('#chat-previous').disabled=chatLoading||!page||page.offset===0;
 $('#chat-next').disabled=chatLoading||!page||page.offset+page.messages.length>=total;
 $('#chat-start').disabled=chatLoading||!total;
 $('#chat-latest').disabled=chatLoading||(!total&&!roomRound(roomId));
 $('#chat-page-status').textContent=chatLoading?'Cargando mensajes…':!total?'Sin mensajes':page?`${page.offset+1}–${page.offset+page.messages.length} de ${total} mensajes`:'';
 const newer=page?Math.max(0,total-page.offset-page.messages.length):0;
 $('#chat-latest').textContent='↓ Último mensaje'+(newer?' · '+newer+' más':'');
}
function chatLinks(node,text){
 const pattern=/https?:\/\/[^\s<>]+/g;let from=0;
 for(const match of text.matchAll(pattern)){
  let url=match[0].replace(/[.,;!?)\]]+$/,'');
  node.append(document.createTextNode(text.slice(from,match.index)));
  const link=chatText('a',url);link.href=url;link.target='_blank';link.rel='noopener noreferrer';node.append(link);
  from=match.index+url.length;
 }
 node.append(document.createTextNode(text.slice(from)));
}
// Rutas de archivos del host local en los mensajes: se abren en el visor (vídeo, imagen) o se descargan. El servidor decide si
// la ruta está en una carpeta autorizada; aquí solo se reconoce su forma.
const chatPcPathWhole=/^\/(?:home|Users)\/[^/\n]+\/[^\n]*\.[A-Za-z0-9]{1,5}$/;
const chatPcPathInText=/\/(?:home|Users)\/[^/\s<>"'`]+\/[^\s<>"'`]+\.[A-Za-z0-9]{1,5}(?=[\s.,;:!?)\]]|$)/g;
function chatPcLink(path,code){
 const link=document.createElement('a');link.className='chat-pc-path';link.href='/api/pcfiles/raw?'+new URLSearchParams({abs:path,download:'1'});link.title='Abrir desde el host local';
 if(code)link.append(chatText('code',path));else link.textContent=path;
 link.onclick=event=>{if(typeof window.openPcPath!=='function')return;event.preventDefault();window.openPcPath(path);};
 return link;
}
function chatPcText(node,text){
 let from=0;for(const match of text.matchAll(chatPcPathInText)){node.append(document.createTextNode(text.slice(from,match.index)));node.append(chatPcLink(match[0],false));from=match.index+match[0].length;}
 node.append(document.createTextNode(text.slice(from)));
}
// === markdown ===
// Renderizador Markdown mínimo y seguro para las respuestas de los agentes.
// Solo crea nodos con createElement/textContent: nunca innerHTML ni estilos en línea (CSP),
// así que cualquier HTML del texto se muestra literal. Ante la duda o un fallo, texto plano.
const chatMdMaxDepth=4,chatMdInlineLimit=20000;
// Grupos: 1 escape · 2-3 código · 4-6 enlace/imagen · 7 <url> · 8 url suelta · 9 negrita · 10 cursiva * · 11 cursiva _ · 12 tachado
const chatMdInlineSource=/\\([\\`*_{}\[\]()#+\-.!|>~])|(`+)(?!`)([\s\S]*?[^`])\2(?!`)|(!?)\[([^\]\n]+)\]\(\s*<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+"[^"\n]*")?\s*\)|<(https?:\/\/[^\s<>]+)>|(https?:\/\/[^\s<>]+)|\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*(?!\*)|\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?!\*)|(?<![A-Za-z0-9_])_(?=[^\s_])([^_\n]+?)(?<=\S)_(?![A-Za-z0-9_])|~~(?=\S)([^\n]+?)(?<=\S)~~/.source;
const chatMdFence=/^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const chatMdHeading=/^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const chatMdRule=/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const chatMdItem=/^( *)([-*+]|\d{1,9}[.)])(?: +|\t|$)(.*)$/;
const chatMdQuote=/^ {0,3}>/;
const chatMdTableRule=/^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const chatMdIndent=line=>{let width=0;for(const char of line){if(char===' ')width++;else if(char==='\t')width+=4;else break;}return width;};
const chatMdCells=line=>{let row=line.trim();if(row.startsWith('|'))row=row.slice(1);if(/(^|[^\\])\|$/.test(row))row=row.slice(0,-1);return row.split(/(?<!\\)\|/).map(cell=>cell.trim().replace(/\\\|/g,'|'));};
const chatMdIsTable=(lines,index)=>index+1<lines.length&&lines[index].includes('|')&&lines[index+1].includes('-')&&chatMdTableRule.test(lines[index+1])&&(lines[index+1].includes('|')||lines[index].trim().startsWith('|'))&&chatMdCells(lines[index]).length===chatMdCells(lines[index+1]).length;
const chatMdStarts=line=>chatMdFence.test(line)||chatMdHeading.test(line)||chatMdRule.test(line)||chatMdQuote.test(line);
function chatMdInline(node,text,depth=0,links=true){
 if(depth>3||text.length>chatMdInlineLimit){if(links)chatLinks(node,text);else node.append(document.createTextNode(text));return;}
 const pattern=new RegExp(chatMdInlineSource,'g');let from=0,match;
 const plain=value=>{if(!value)return;if(links&&value.includes('/'))chatPcText(node,value);else node.append(document.createTextNode(value));};
 const wrap=(tag,value)=>{const child=document.createElement(tag);chatMdInline(child,value,depth+1,links);node.append(child);};
 const link=(url,label)=>{const anchor=document.createElement('a');anchor.href=url;anchor.target='_blank';anchor.rel='noopener noreferrer';if(label===undefined)anchor.textContent=url;else chatMdInline(anchor,label,depth+1,false);node.append(anchor);};
 while((match=pattern.exec(text))){
  plain(text.slice(from,match.index));from=pattern.lastIndex;
  if(match[1]!==undefined)plain(match[1]);
  else if(match[2]!==undefined){const code=/^ [\s\S]*[^ ][\s\S]* $/.test(match[3])?match[3].slice(1,-1):match[3];node.append(links&&chatPcPathWhole.test(code)?chatPcLink(code,true):chatText('code',code));}
  else if(match[5]!==undefined){if(links&&/^https?:\/\//i.test(match[6]))link(match[6],match[5]);else plain(match[0]);}
  else if(match[7]!==undefined){if(links)link(match[7]);else plain(match[0]);}
  else if(match[8]!==undefined){
   // Mismo recorte de puntuación final que chatLinks.
   const url=match[8].replace(/[.,;!?)\]]+$/,'');
   if(links)link(url);else plain(url);
   from=match.index+url.length;pattern.lastIndex=from;
  }
  else if(match[9]!==undefined)wrap('strong',match[9]);
  else if(match[10]!==undefined)wrap('em',match[10]);
  else if(match[11]!==undefined)wrap('em',match[11]);
  else if(match[12]!==undefined)wrap('del',match[12]);
  if(pattern.lastIndex===match.index)pattern.lastIndex++;
 }
 plain(text.slice(from));
}
async function chatCopy(button,text){
 const label=button._copyLabel||(button._copyLabel=button.textContent);let copied=false;
 try{await navigator.clipboard.writeText(String(text??''));copied=true;}catch{}
 button.textContent=copied?'Copiado':'No se pudo copiar';button.classList.toggle('copied',copied);
 if(!copied)notice('No se pudo copiar al portapapeles. Mantén pulsado el texto para seleccionarlo.');
 clearTimeout(button._copyTimer);button._copyTimer=setTimeout(()=>{button.textContent=label;button.classList.toggle('copied',false);},1600);
}
function chatMdCode(language,code){
 const box=chatText('div',undefined,'md-code'),head=chatText('div',undefined,'md-code-head'),pre=document.createElement('pre'),body=chatText('code',code);
 const copy=chatText('button','Copiar','md-copy');copy.type='button';copy.onclick=()=>chatCopy(copy,body.textContent);
 pre.tabIndex=0;pre.append(body);head.append(chatText('span',language||'código','md-lang'),copy);box.append(head,pre);box._mdCode=body;
 return box;
}
function chatMdTable(header,rule,rows){
 const holder=chatText('div',undefined,'md-table'),table=document.createElement('table'),head=document.createElement('thead'),body=document.createElement('tbody');
 const align=chatMdCells(rule).map(cell=>cell.startsWith(':')&&cell.endsWith(':')?'md-center':cell.endsWith(':')?'md-right':'');
 const row=(cells,tag)=>{const line=document.createElement('tr');for(let column=0;column<align.length;column++){const cell=chatText(tag,undefined,align[column]);chatMdInline(cell,cells[column]||'');line.append(cell);}return line;};
 head.append(row(chatMdCells(header),'th'));table.append(head);
 for(const cells of rows)body.append(row(chatMdCells(cells),'td'));
 if(rows.length)table.append(body);
 holder.tabIndex=0;holder.append(table);return holder;
}
function chatMdList(ordered,start,items,depth){
 const list=document.createElement(ordered?'ol':'ul');if(ordered&&start!==1)list.setAttribute('start',String(start));
 for(const content of items){
  const item=document.createElement('li'),task=/^\[([ xX])\][ \t]+/.exec(content[0]);
  if(task){content[0]=(task[1]===' '?'☐ ':'☑ ')+content[0].slice(task[0].length);item.className='md-task';}
  const blocks=chatMdBlocks(content,depth+1);
  // El primer párrafo va directo en el <li>; el resto (sublistas, código…) como bloques.
  blocks.forEach((block,position)=>{if(position===0&&block.type==='paragraph')chatMdInline(item,block.text);else item.append(block.make());});
  list.append(item);
 }
 return list;
}
// Devuelve descriptores {key,type,make}: `key` es el texto fuente del bloque y permite reutilizar nodos ya pintados.
function chatMdBlocks(lines,depth){
 const blocks=[],blank=line=>!line.trim();let index=0;
 const paragraph=text=>({type:'paragraph',text,make:()=>{const node=document.createElement('p');chatMdInline(node,text);return node;}});
 while(index<lines.length){
  const line=lines[index],first=index;let match,block;
  if(blank(line)){index++;continue;}
  if(depth>chatMdMaxDepth){block=paragraph(lines.slice(index).join('\n'));index=lines.length;}
  else if((match=chatMdFence.exec(line))){
   // Una valla sin cerrar (respuesta a medias) llega hasta el final del texto.
   const close=new RegExp('^ {0,3}'+match[1][0]+'{'+match[1].length+',}[ \\t]*$'),indent=chatMdIndent(line),body=[],language=match[2];index++;
   while(index<lines.length){if(close.test(lines[index])){index++;break;}const row=lines[index++];body.push(row.slice(Math.min(indent,row.length-row.trimStart().length)));}
   const code=body.join('\n');
   block={type:'code',language,make:()=>chatMdCode(language,code),update:previous=>{if(previous.type!=='code'||previous.language!==language||!previous.el._mdCode)return false;previous.el._mdCode.textContent=code;return true;}};
  }
  else if((match=chatMdHeading.exec(line))){const level=match[1].length,text=match[2];index++;block={type:'heading',make:()=>{const node=chatText('h'+Math.min(6,level+2),undefined,'md-h'+Math.min(4,level));chatMdInline(node,text);return node;}};}
  else if(chatMdRule.test(line)){index++;block={type:'rule',make:()=>document.createElement('hr')};}
  else if(chatMdQuote.test(line)){
   const inner=[];
   while(index<lines.length&&!blank(lines[index])){const row=lines[index];if(chatMdQuote.test(row))inner.push(row.replace(/^ {0,3}> ?/,''));else if(chatMdStarts(row)||chatMdItem.test(row))break;else inner.push(row);index++;}
   block={type:'quote',make:()=>{const node=document.createElement('blockquote');for(const child of chatMdBlocks(inner,depth+1))node.append(child.make());return node;}};
  }
  else if(chatMdIsTable(lines,index)){
   const header=line,rule=lines[index+1],rows=[];index+=2;
   while(index<lines.length&&!blank(lines[index])&&lines[index].includes('|')&&!chatMdStarts(lines[index]))rows.push(lines[index++]);
   block={type:'table',make:()=>chatMdTable(header,rule,rows)};
  }
  else if((match=chatMdItem.exec(line))){
   const ordered=/\d/.test(match[2]),base=match[1].length,start=ordered?Number.parseInt(match[2],10):1,items=[];
   const sibling=row=>{const item=chatMdItem.exec(row);return item&&item[1].length<=base+1&&/\d/.test(item[2])===ordered&&!chatMdRule.test(row)?item:null;};
   while(index<lines.length){
    const item=sibling(lines[index]);if(!item)break;
    const own=item[1].length,offset=own+item[2].length+1,content=[item[3]];index++;
    while(index<lines.length){
     const row=lines[index];
     if(blank(row)){
      // Una línea en blanco solo continúa el elemento si lo siguiente sigue sangrado.
      let ahead=index+1;while(ahead<lines.length&&blank(lines[ahead]))ahead++;
      if(ahead<lines.length&&chatMdIndent(lines[ahead])>=own+2){while(index<ahead){content.push('');index++;}continue;}
      break;
     }
     const width=chatMdIndent(row);
     if(width>=own+2){content.push(row.replace(/\t/g,'    ').slice(Math.min(width,offset)));index++;continue;}
     if(chatMdItem.test(row)||chatMdStarts(row)||chatMdIsTable(lines,index))break;
     content.push(row.trimStart());index++;
    }
    items.push(content);
    let ahead=index;while(ahead<lines.length&&blank(lines[ahead]))ahead++;
    if(ahead>index){if(ahead<lines.length&&sibling(lines[ahead]))index=ahead;else break;}
   }
   block={type:'list',make:()=>chatMdList(ordered,start,items.map(content=>content.slice()),depth)};
  }
  else{
   const rows=[line.trim()];index++;
   while(index<lines.length){
    const row=lines[index],item=chatMdItem.exec(row);
    if(blank(row)||chatMdStarts(row)||chatMdIsTable(lines,index)||(item&&item[3]&&(!/\d/.test(item[2])||Number.parseInt(item[2],10)===1)))break;
    rows.push(row.trim());index++;
   }
   block=paragraph(rows.join('\n'));
  }
  block.key=block.type+'\n'+lines.slice(first,index).join('\n');blocks.push(block);
 }
 return blocks;
}
// Pinta `text` en `node`. Reutiliza los bloques iniciales que no cambiaron (clave para el turno en directo:
// solo se reconstruye el final) y no hace nada si el texto es el mismo. Nunca lanza.
function chatMarkdown(node,text){
 text=String(text??'');if(node._mdSource===text)return;
 try{
  if(node._mdPlain){node.replaceChildren();node._mdPlain=false;node._mdBlocks=[];node.classList.toggle('md-plain',false);}
  const blocks=chatMdBlocks(text.replace(/\r\n?/g,'\n').split('\n'),0),old=node._mdBlocks||[];let keep=0;
  while(keep<old.length&&keep<blocks.length&&old[keep].key===blocks[keep].key)keep++;
  const built=old.slice(0,keep);
  // Un bloque de código que sigue creciendo se actualiza en sitio (conserva su scroll horizontal y su botón).
  if(keep<old.length&&keep<blocks.length&&blocks[keep].update?.(old[keep])){old[keep].key=blocks[keep].key;built.push(old[keep]);keep++;}
  for(const stale of old.slice(keep))stale.el.remove();
  for(const block of blocks.slice(keep)){const el=block.make();node.append(el);built.push({key:block.key,type:block.type,language:block.language,el});}
  node._mdBlocks=built;node._mdSource=text;
 }catch{
  try{node.replaceChildren();node._mdBlocks=[];node._mdPlain=true;node._mdSource=text;node.classList.toggle('md-plain',true);chatLinks(node,text);}catch{}
 }
}
function chatMessageText(node,message){
 if(message.role==='user'){chatLinks(node,message.text||'');return;}
 node.className+=' md';chatMarkdown(node,message.text||'');
}
// Turno en directo: el SSE trae el texto completo varias veces por segundo; se repinta como mucho cada ~150 ms.
const chatLiveMd={node:null,text:'',timer:0,at:0};
function chatLiveMarkdown(node,text){
 const live=chatLiveMd;
 if(live.node!==node){clearTimeout(live.timer);live.timer=0;live.node=node;live.at=0;node.classList.add('md');}
 live.text=String(text??'');
 if(live.timer||node._mdSource===live.text)return;
 const draw=()=>{live.timer=0;if(live.node!==node)return;live.at=Date.now();chatMarkdown(node,live.text);};
 const wait=150-(Date.now()-live.at);
 if(wait<=0)draw();else live.timer=setTimeout(draw,wait);
}
function chatTime(value){
 const date=new Date(value);if(!value||Number.isNaN(date.getTime()))return null;
 const pad=number=>String(number).padStart(2,'0'),now=new Date(),clock=pad(date.getHours())+':'+pad(date.getMinutes());
 const months=['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
 const label=date.toDateString()===now.toDateString()?clock:date.getDate()+' '+months[date.getMonth()]+(date.getFullYear()!==now.getFullYear()?' '+date.getFullYear():'')+', '+clock;
 const node=chatText('time',label,'msg-time');node.dateTime=date.toISOString();node.title=date.toLocaleString('es');return node;
}
// === fin markdown ===
function chatDrawPage(){
 const room=chatCurrent();if(!room||chatPage?.roomId!==room.id)return;
 const list=$('#messages');list.replaceChildren();
 if(!chatPage.messages.length)list.append(chatText('p','Empieza con una pregunta real. Los participantes verán esta conversación y las respuestas de los turnos anteriores.','empty'));
 const pins=chatPinned(room);
 for(const message of chatPage.messages){
  const box=chatText('article',undefined,'msg'+(message.role==='user'?' user':'')+(message.error?' error':''));
  box.dataset.messageId=message.id;box.id='chat-message-'+message.id;
  box.style.setProperty('--agent','var(--'+(message.agent==='specialist'||message.agent==='analyst'?message.agent:state.agents[message.agent]?.platform||message.agent||'room')+')');
  const author=chatText('div',chatAuthor(message)+(message.error?' · turno no completado':''),'author');
  const stamp=chatTime(message.time);if(stamp)author.append(stamp);
  const text=chatText('div',undefined,'text');chatMessageText(text,message);box.append(author);
  if(message.run?.thought){const thought=chatText('details',undefined,'msg-thought'),summary=chatText('summary','Ver razonamiento'),body=chatText('div',message.run.thought,'thought-text');thought.append(summary,body);box.append(thought);}
  box.append(text);const files=window.attachmentsMessageNode?.(message,room.id);if(files)box.append(files);
  if(message.run)box.append(chatText('p',modelLabel(message.run.model),'muted run-model'));
  const actions=chatText('div',undefined,'message-actions');
  const pin=chatText('button',pins.has(message.id)?'Quitar de fijados':'Fijar','message-pin');pin.type='button';pin.disabled=chatMutation;pin.setAttribute('aria-pressed',String(pins.has(message.id)));
  pin.onclick=()=>chatTogglePin(room.id,message.id,!chatPinned(chatCurrent()||room).has(message.id));actions.append(pin);
  const copy=chatText('button','Copiar','message-copy');copy.type='button';copy.onclick=()=>chatCopy(copy,message.text||'');actions.append(copy);
  if(message.role==='assistant'&&!message.error){
   const canvasBtn=chatText('button','Canvas');canvasBtn.type='button';canvasBtn.onclick=()=>window.openCanvas?.(chatAuthor(message),message.text||'');actions.append(canvasBtn);
   const listen=chatText('button','Escuchar');listen.type='button';listen.onclick=()=>speak(message.text,message.agent);actions.append(listen);
  }
  seen.add(message.id);box.append(actions);box.classList.toggle('pinned-message',pins.has(message.id));window.studioEnhanceMessage?.(box,message,room);list.append(box);
 }
 chatPageControls();
}
window.chatJumpToMessage=messageId=>{chatFollowLatest=false;void chatLoadPage({around:messageId},messageId);};
async function chatLoadPage(options={},jump=null){
 const targetId=roomId,request=++chatRequest;chatLoading=true;chatPageControls();
 const query=new URLSearchParams({roomId:targetId,limit:String(chatPageSize),...options});
 try{
  const page=await chatGet('/api/rooms/messages?'+query);
  if(request!==chatRequest||roomId!==targetId)return;
  chatPage=page;chatLoading=false;chatDrawPage();
  if(jump==='start')chatPosition($('#chat-page-nav'),false,true);
  else if(jump==='end'){chatFollowLatest=true;chatPosition($('#chat-end'),true);}
  else if(jump){const target=Array.from($('#messages').children).find(node=>node.dataset.messageId===jump);if(target){target.classList.add('chat-message-target');chatPosition(target,false,true);}}
 }catch(error){
  if(request!==chatRequest||roomId!==targetId)return;
  chatLoading=false;
  if(!chatPage||chatPage.roomId!==targetId){$('#messages').replaceChildren(chatText('p','No se pudieron cargar los mensajes. '+error.message,'empty'));}
  notice(error.message+' Pulsa Inicio o Último mensaje para reintentar.');
 }finally{if(request===chatRequest){chatLoading=false;chatPageControls();}}
}
async function chatTogglePin(targetRoom,messageId,pinned){
 if(chatMutation)return;chatMutation=true;
 const returnPinFocus=$('#chat-pins').open&&$('#chat-pins-list').contains(document.activeElement);
 for(const button of document.querySelectorAll('.message-pin,.pin-remove'))button.disabled=true;
 try{
  const result=await post('/api/rooms/pin',{roomId:targetRoom,messageId,pinned});
  const room=state.rooms.find(item=>item.id===targetRoom);
  if(room){room.pins=(room.pins||[]).filter(pin=>pin.messageId!==messageId);if(pinned)room.pins.push({messageId,pinnedAt:Date.now()});room.pinsVersion=result.pinsVersion;room.pinCount=result.pinCount;}
  if(roomId===targetRoom){chatUpdatePins();notice(pinned?'Mensaje guardado en Fijados.':'Mensaje retirado de Fijados.');}if($('#chat-pins').open&&chatOrganizer.roomId===targetRoom){await chatLoadPins();if(returnPinFocus&&chatOrganizer.roomId===targetRoom&&$('#chat-pins').open)($('#chat-pins-list .pin-remove')||$('#chat-pins-close')).focus();}
  await refresh();
 }catch(error){if(roomId===targetRoom)notice(error.message);if(chatOrganizer.roomId===targetRoom)$('#chat-pins-notice').textContent=error.message;}
 finally{chatMutation=false;for(const button of document.querySelectorAll('.message-pin,.pin-remove'))button.disabled=false;}
}
function chatUpdatePins(){
 const room=chatCurrent();if(!room)return;const pins=chatPinned(room);
 $('#chat-pins-open').textContent='Organizar';$('#chat-pins-open').setAttribute('aria-label','Organizar conversación'+(pins.size?' · '+pins.size+' fijados':''));
 for(const box of $('#messages').children){const button=box.querySelector('.message-pin');if(!button)continue;const pinned=pins.has(box.dataset.messageId);button.textContent=pinned?'Quitar de fijados':'Fijar';button.setAttribute('aria-pressed',String(pinned));box.classList.toggle('pinned-message',pinned);}
}
async function chatLoadPins(){
 const targetId=chatOrganizer.roomId||roomId,request=++chatPinnedRequest;$('#chat-pins-notice').textContent='Cargando fijados…';
 try{
  const data=await chatGet('/api/rooms/pins?roomId='+encodeURIComponent(targetId));
  if(request!==chatPinnedRequest||chatOrganizer.roomId!==targetId||!$('#chat-pins').open)return;
  const list=$('#chat-pins-list'),restoreFocus=list.contains(document.activeElement);list.replaceChildren();$('#chat-pins-notice').textContent=data.pins.length?data.pins.length+(data.pins.length===1?' mensaje fijado en esta conversación.':' mensajes fijados en esta conversación.'):'Todavía no hay fijados. Usa Fijar junto a un mensaje.';
  for(const pin of data.pins){
   const card=chatText('article',undefined,'pin-card');card.append(chatText('h3',chatAuthor(pin.message)));
   const preview=chatText('div',undefined,'pin-preview');preview.tabIndex=0;preview.setAttribute('aria-label','Contenido fijado');chatLinks(preview,(pin.message.text||'').slice(0,800)+(pin.message.text?.length>800?'…':''));card.append(preview);
   const actions=chatText('div',undefined,'message-actions'),jump=chatText('button','Ver mensaje'),remove=chatText('button','Quitar de fijados','pin-remove');
   jump.type=remove.type='button';remove.disabled=chatMutation;jump.onclick=async()=>{$('#chat-pins').close();if(roomId!==targetId||$('#conversation-view').hidden){if(typeof boardOpenRoom==='function')await boardOpenRoom(targetId);else{const target=state.rooms.find(room=>room.id===targetId);if(target)await navigateSpace(target.agentId?state.agents[target.agentId]?.platform:'room',target.agentId,targetId);}}if(roomId!==targetId||$('#conversation-view').hidden)return;chatFollowLatest=false;void chatLoadPage({around:pin.messageId},pin.messageId);};
   remove.onclick=()=>chatTogglePin(targetId,pin.messageId,false);actions.append(jump,remove);card.append(actions);list.append(card);
  }
  if(restoreFocus)(list.querySelector('.pin-remove')||$('#chat-pins-close')).focus();
 }catch(error){if(request===chatPinnedRequest&&chatOrganizer.roomId===targetId&&$('#chat-pins').open)$('#chat-pins-notice').textContent=error.message;}
}
function chatLayout(){
 const visual=window.visualViewport;
 // Con zoom de pellizco (scale≠1) el viewport visual ya no describe el teclado: el dock no se desplaza.
 const zoomed=!!visual&&Math.abs((visual.scale||1)-1)>0.01;
 const keyboard=visual&&!zoomed?Math.max(0,window.innerHeight-visual.height-visual.offsetTop):0;
 document.documentElement.style.setProperty('--chat-keyboard-offset',keyboard+'px');
 // Modo teclado: style.css oculta lo accesorio del dock (bloque compact-view) y la barra inferior (bloque navegacion-movil).
 // Se calcula también fuera de la conversación para que la barra inferior no se quede oculta ni tape el teclado en otras vistas.
 document.documentElement.classList.toggle('chat-keyboard',keyboard>120);
 const main=$('#conversation-view > main'),dock=$('#chat-dock');if(!main||!main.getClientRects().length)return;
 const rect=main.getBoundingClientRect();document.documentElement.style.setProperty('--chat-dock-left',Math.max(0,rect.left)+'px');
 document.documentElement.style.setProperty('--chat-dock-width',rect.width+'px');
 const dockHeight=Math.round(dock.getBoundingClientRect().height);document.documentElement.style.setProperty('--chat-dock-height',dockHeight+'px');
 // El dock compacto cambia de alto (adjuntos, texto, teclado): si se seguía el final, el último mensaje sigue a la vista.
 if(chatDockHeight!==null&&chatDockHeight!==dockHeight&&chatFollowLatest&&!chatLoading&&chatPage?.roomId===roomId)chatPosition($('#chat-end'),true);
 chatDockHeight=dockHeight;
 chatScrollChrome();
}
// Speech follows new messages, independently of the page the user is reading.
function chatReadNew(room){
 const total=chatCount(room),from=chatAudioCounts.get(room.id)??total;
 chatAudioCounts.set(room.id,total);
 if(!mode||total<=from)return;
 const targetId=room.id,generation=chatAudioGeneration;
 chatAudioQueue=chatAudioQueue.then(async()=>{
  let offset=from;
  while(offset<total&&mode&&roomId===targetId&&generation===chatAudioGeneration){
   const page=await chatGet('/api/rooms/messages?'+new URLSearchParams({roomId:targetId,offset:String(offset),limit:'80'}));
   if(!mode||roomId!==targetId||generation!==chatAudioGeneration)return;
   const messages=page.messages.slice(0,total-offset);if(!messages.length)return;
   for(const message of messages)if(message.role==='assistant'&&!message.error)speak(message.text,message.agent);
   offset+=messages.length;
  }
 }).catch(()=>{if(mode&&roomId===targetId)notice('No se pudo cargar la lectura automática. Puedes usar Escuchar en la respuesta.');});
}
function chatRender(room){
 $('#chat-title').textContent=room.title;$('#chat-title').title=room.title+' · Cambiar de sesión';$('#chat-title').setAttribute('aria-label',room.title+'. Cambiar de sesión');
 $('#chat-new').disabled=$('#new-room').disabled;
 $('#chat-close').disabled=$('#close-session').disabled;
 $('#chat-close').textContent=$('#close-session').textContent;
 if(chatSeenRoom!==room.id){
  chatSeenRoom=room.id;chatPage=null;chatFollowLatest=true;chatPinKey='';++chatAudioGeneration;chatAudioCounts.set(room.id,chatCount(room));
  ++chatRequest;++chatPinnedRequest;$('#chat-pins').close();$('#messages').replaceChildren(chatText('p','Cargando mensajes…','empty'));
  void chatLoadPage({},'end');
 }else if(chatPage&&!chatLoading&&chatPage.total!==chatCount(room)){
  const wasTail=chatPage.offset+chatPage.messages.length>=chatPage.total;
  if(wasTail&&chatFollowLatest){void chatLoadPage({},'end');}
  else chatPageControls();
 }
 const pinKey=room.id+':'+(room.pinsVersion||0);
 if(chatPinKey!==pinKey){chatPinKey=pinKey;chatUpdatePins();if($('#chat-pins').open&&chatOrganizer.tab==='pins')void chatLoadPins();}
 chatReadNew(room);chatPageControls();chatSendLabel();chatMentionBar();chatComposerState();chatLatestFloat();chatLayout();
}
window.chatMessageSent=targetId=>{if(roomId===targetId){chatFollowLatest=true;void chatLoadPage({},'end');}};
$('#chat-start').onclick=()=>{chatFollowLatest=false;void chatLoadPage({offset:'0'},'start');};
$('#chat-latest').onclick=()=>{chatFollowLatest=true;void chatLoadPage({},'end');};
$('#chat-previous').onclick=()=>{chatFollowLatest=false;void chatLoadPage({offset:String(Math.max(0,(chatPage?.offset||0)-chatPageSize))},'start');};
$('#chat-next').onclick=()=>{chatFollowLatest=false;void chatLoadPage({offset:String((chatPage?.offset||0)+(chatPage?.messages.length||0))},'start');};
$('#chat-history').onclick=()=>$('#history-open').click();
$('#chat-pins-open').onclick=()=>window.openChatOrganizer('pins');
$('#chat-pins-close').onclick=()=>$('#chat-pins').close();
$('#chat-new').onclick=()=>{$('#chat-more').open=false;$('#new-room').click();};
$('#chat-close').onclick=()=>{$('#chat-more').open=false;$('#close-session').click();};
$('#chat-options').onclick=()=>{$('#chat-more').open=false;window.openConversationOptions?.();};
window.addEventListener('scroll',()=>{if(chatPage?.roomId===roomId)chatFollowLatest=chatPage.offset+chatPage.messages.length>=chatCount(chatCurrent())&&chatNearEnd();chatScrollChrome();},{passive:true});
window.addEventListener('resize',chatLayout);
window.visualViewport?.addEventListener('resize',chatLayout);
window.visualViewport?.addEventListener('scroll',chatLayout);
const chatObserver=new ResizeObserver(chatLayout);chatObserver.observe($('#chat-dock'));chatObserver.observe($('#conversation-view > main'));
const chatBeforeRender=window.renderSessions;
window.renderSessions=room=>{chatBeforeRender?.(room);chatRender(room);};
const chatLiveObserver=new ResizeObserver(()=>{if(chatFollowLatest&&!chatLoading&&chatPage?.roomId===roomId)chatPosition($('#chat-end'),true);});chatLiveObserver.observe($('#live-turn'));

// === Vista compacta: compositor en una fila, cabecera que se pliega y botón flotante «Último mensaje» ===
// Solo presentación: los botones conservan sus ids y manejadores; aquí se recolocan y se reflejan estados para el CSS.
let chatCompactReady=false,chatScrollLast=0,chatScrollHeight=0,chatScrollUp=0,chatDraftKey='',chatDraftFocus=false,chatNoticeTimer=null;
const chatRecordIdle='Hablar: dictar el mensaje por voz';
// app.js escribe el texto completo («Enviar a la sala»); visible queda «Enviar» y el completo pasa al nombre accesible.
function chatSendLabel(){const send=$('#send'),full=send.textContent;if(!full||full==='Enviar')return;send.setAttribute('aria-label',full);send.title=full;send.textContent='Enviar';}
// El área de texto ocupa una línea y crece con el contenido hasta el max-height del CSS (~5 líneas).
function chatDraftGrow(){
 const draft=$('#draft');if(!draft.scrollHeight)return;
 const key=draft.value+'\n'+draft.clientWidth;if(key===chatDraftKey)return;chatDraftKey=key;
 // Vacío: una línea fija (en Chrome el placeholder plegado también cuenta en scrollHeight).
 if(!draft.value){draft.style.height='';draft.style.overflowY='';return;}
 draft.style.height='auto';
 const max=parseFloat(getComputedStyle(draft).maxHeight)||132,full=draft.scrollHeight+2;
 draft.style.height=Math.min(full,max)+'px';draft.style.overflowY=full>max?'auto':'hidden';
}
// «composing»: hay texto, foco en el área de texto o un dictado en curso. En pantallas estrechas el texto pasa a su propia fila.
function chatComposerState(){
 const draft=$('#draft'),record=$('#record');
 $('#composer').classList.toggle('composing',!!draft.value||chatDraftFocus||(!!record.dataset.state&&record.dataset.state!=='idle'));
 $('#composer').classList.toggle('mention-open',chatDraftFocus);
 // Con el texto enfocado la barra inferior del móvil se retira (style.css, bloque navegacion-movil) y el dock baja a su sitio.
 document.documentElement.classList.toggle('chat-typing',chatDraftFocus);
 chatDraftGrow();
}
// app.js sigue cambiando el texto de Hablar; aquí solo se traduce a data-state y al nombre accesible del botón de icono.
function chatRecordState(){
 const record=$('#record'),text=record.textContent.trim(),value=!text||text==='Hablar'?'idle':text.startsWith('Transcrib')?'busy':'recording';
 record.dataset.state=value;record.setAttribute('aria-label',value==='idle'?chatRecordIdle:text);
 record.title=value==='idle'?chatRecordIdle+'. El audio se transcribe localmente; revisa el texto antes de enviarlo.':text;
 chatComposerState();
}
// «Último mensaje» flota sobre el dock y solo aparece cuando no se está al final de la conversación.
function chatLatestFloat(){
 if(!chatCompactReady)return;
 const page=chatPage?.roomId===roomId?chatPage:null,tail=!!page&&page.offset+page.messages.length>=chatCount(chatCurrent());
 $('#chat-latest').hidden=!page||(tail&&chatNearEnd());
 // «Arriba» sale en cuanto la página se ha desplazado más de media pantalla.
 $('#chat-top').hidden=window.scrollY<window.innerHeight/2;
}
// Al bajar, la barra fija queda en una línea; vuelve completa al subir o al llegar arriba.
// El alto que se ahorra se reserva como margen (--chat-toolbar-saved) para que la conversación no salte.
function chatScrollChrome(){
 if(!chatCompactReady)return;
 // Si cambió el alto del documento (el dock encoge, llegan mensajes) el salto no es un gesto del usuario y no cuenta.
 const bar=$('#chat-toolbar'),root=document.documentElement,y=window.scrollY,delta=root.scrollHeight===chatScrollHeight?y-chatScrollLast:0;chatScrollLast=y;chatScrollHeight=root.scrollHeight;
 chatScrollUp=delta<0?chatScrollUp-delta:0;
 const compact=bar.classList.contains('chat-toolbar-compact'),stuck=bar.getBoundingClientRect().top<=(parseFloat(getComputedStyle(bar).top)||0)+1;
 // Con el teclado abierto la cabecera queda siempre en una línea.
 const next=!stuck||$('#chat-more').open?false:root.classList.contains('chat-keyboard')||delta>4?true:chatScrollUp>32?false:compact;
 if(next!==compact){
  const before=bar.getBoundingClientRect().height;bar.classList.toggle('chat-toolbar-compact',next);
  if(next)document.documentElement.style.setProperty('--chat-toolbar-saved',Math.max(0,before-bar.getBoundingClientRect().height)+'px');
 }
 chatLatestFloat();
}
// === menciones ===
// Fila que aparece al enfocar el texto: un botón «@» despliega los agentes y un toque inserta la mención en el cursor sin cerrar el teclado.
let chatMentionKey='',chatMentionsOpen=false;
// Despliega o recoge los nombres; desplegados ocupan la fila en lugar de las frases rápidas.
function chatMentionsToggle(open){
 chatMentionsOpen=open;const bar=$('#mention-bar'),toggle=bar&&[...bar.children].find(child=>child.id==='mention-toggle');if(!bar)return;
 bar.classList.toggle('mentions-expanded',open);toggle?.setAttribute('aria-expanded',String(open));if(open)bar.scrollLeft=0;
}
// Mención corta de cada agente: su id, salvo OpenClaw, al que se llama por su nombre.
function chatMentionHandle(id){
 const handle={openclaw:'atlas'}[id]||id;
 return mentionAliases[handle]===id?handle:Object.keys(mentionAliases).find(alias=>mentionAliases[alias]===id);
}
// Inserta un texto en el cursor del borrador, separado por espacios de lo que lo rodea, y deja el foco (y el teclado) donde estaba.
function chatDraftInsert(insert){
 const draft=$('#draft');let start=draft.selectionStart??draft.value.length;const end=draft.selectionEnd??start,after=draft.value.slice(end);let before=draft.value.slice(0,start);
 // Si se acaba de teclear «@» para abrir los nombres, la mención lo sustituye en vez de duplicarlo.
 if(insert[0]==='@'&&/(^|\s)@$/.test(before)){start--;before=before.slice(0,-1);}
 const text=(before&&!/\s$/.test(before)?' ':'')+insert+(/^\s/.test(after)?'':' ');
 draft.value=before+text+after;draft.focus();draft.setSelectionRange(before.length+text.length,before.length+text.length);
 draft.dispatchEvent(new Event('input',{bubbles:true}));
}
// --- Frases rápidas: botones junto a las menciones con las frases habituales del usuario (recuerdo de este navegador) ---
const QUICK_PHRASES_KEY='crew-quick-phrases',QUICK_PHRASES_DEFAULT=['continúa','resume lo hecho','hazlo'],QUICK_PHRASES_MAX=12,QUICK_PHRASE_LENGTH=200;
// Una frase es una sola línea de hasta 200 caracteres; la lista no repite frases ni pasa de 12.
const quickPhraseClean=text=>String(text).replace(/\s+/g,' ').trim().slice(0,QUICK_PHRASE_LENGTH).trim();
function quickPhrases(){
 try{const saved=JSON.parse(localStorage.getItem(QUICK_PHRASES_KEY));if(Array.isArray(saved))return [...new Set(saved.filter(item=>typeof item==='string').map(quickPhraseClean).filter(Boolean))].slice(0,QUICK_PHRASES_MAX);}catch{}
 return QUICK_PHRASES_DEFAULT.slice();
}
function quickPhrasesSave(list){
 try{if(list)localStorage.setItem(QUICK_PHRASES_KEY,JSON.stringify(list));else localStorage.removeItem(QUICK_PHRASES_KEY);}catch{}
 chatMentionBar();
}
let quickPhrasesReady=false,quickPhrasesResetTimer=null;
const quickPhrasesStatus=text=>{$('#quick-phrases-status').textContent=text;};
function quickPhrasesResetArm(armed){
 clearTimeout(quickPhrasesResetTimer);const reset=$('#quick-phrases-reset');
 reset.dataset.armed=armed?'1':'';reset.textContent=armed?'Toca otra vez para restaurar':'Restaurar por defecto';
 if(armed)quickPhrasesResetTimer=setTimeout(()=>quickPhrasesResetArm(false),5000);
}
// Pinta la hoja de edición: una fila por frase con su texto editable, subir, bajar y borrar. `focus` = [índice, control] a enfocar tras repintar.
function quickPhrasesRender(focus){
 const list=$('#quick-phrases-list'),phrases=quickPhrases();
 list.replaceChildren(...phrases.map((phrase,index)=>{
  const row=chatText('div',undefined,'quick-phrase-row'),input=chatText('input'),up=chatText('button','↑'),down=chatText('button','↓'),remove=chatText('button','✕');
  input.value=phrase;input.maxLength=QUICK_PHRASE_LENGTH;input.autocomplete='off';input.enterKeyHint='done';input.setAttribute('aria-label','Frase '+(index+1));input.dataset.control='text';
  // Se guarda al salir del campo o con Enter. Vacía o repetida no se acepta: vuelve el texto anterior.
  input.addEventListener('change',()=>{
   const value=quickPhraseClean(input.value),current=quickPhrases();
   if(!value||current.some((item,position)=>item===value&&position!==index)){input.value=phrase;quickPhrasesStatus(value?'Esa frase ya está en la lista.':'Una frase no puede quedar vacía. Para quitarla, usa ✕.');return;}
   if(value===phrase){input.value=phrase;return;}
   current[index]=value;quickPhrasesSave(current);quickPhrasesStatus('Frase guardada.');quickPhrasesRender();
  });
  input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();input.blur();}});
  const move=(button,step,label)=>{
   button.type='button';button.dataset.control=step<0?'up':'down';button.setAttribute('aria-label',label+': '+phrase);button.title=label;button.disabled=index+step<0||index+step>=phrases.length;
   button.addEventListener('click',()=>{const current=quickPhrases();[current[index],current[index+step]]=[current[index+step],current[index]];quickPhrasesSave(current);quickPhrasesStatus('');const target=index+step;quickPhrasesRender([target,target+step<0||target+step>=current.length?(step<0?'down':'up'):button.dataset.control]);});
  };
  move(up,-1,'Subir');move(down,1,'Bajar');
  remove.type='button';remove.dataset.control='remove';remove.setAttribute('aria-label','Borrar: '+phrase);remove.title='Borrar';
  remove.addEventListener('click',()=>{const current=quickPhrases();current.splice(index,1);quickPhrasesSave(current);quickPhrasesStatus('Frase borrada.');quickPhrasesRender(current.length?[Math.min(index,current.length-1),'remove']:null);if(!current.length)$('#quick-phrases-new').focus();});
  row.append(input,up,down,remove);return row;
 }));
 if(!phrases.length)list.append(chatText('p','No hay frases. Añade una o restaura las de por defecto.','home-empty'));
 const full=phrases.length>=QUICK_PHRASES_MAX;$('#quick-phrases-new').disabled=full;$('#quick-phrases-add').disabled=full;
 if(full)$('#quick-phrases-new').placeholder='Máximo de '+QUICK_PHRASES_MAX+' frases';else $('#quick-phrases-new').placeholder='Nueva frase';
 if(focus)list.children[focus[0]]?.querySelector('[data-control='+focus[1]+']')?.focus();
}
function quickPhrasesOpen(){
 const sheet=$('#quick-phrases');
 if(!quickPhrasesReady){
  quickPhrasesReady=true;
  $('#quick-phrases-close').addEventListener('click',()=>sheet.close());
  sheet.addEventListener('click',event=>{if(event.target===sheet)sheet.close();});
  sheet.addEventListener('close',()=>quickPhrasesResetArm(false));
  $('#quick-phrases-form').addEventListener('submit',event=>{
   event.preventDefault();
   const field=$('#quick-phrases-new'),value=quickPhraseClean(field.value),current=quickPhrases();
   if(!value){quickPhrasesStatus('Escribe la frase que quieres añadir.');return;}
   if(current.includes(value)){quickPhrasesStatus('Esa frase ya está en la lista.');return;}
   if(current.length>=QUICK_PHRASES_MAX){quickPhrasesStatus('Ya hay '+QUICK_PHRASES_MAX+' frases. Borra alguna para añadir otra.');return;}
   current.push(value);quickPhrasesSave(current);field.value='';quickPhrasesStatus('Frase añadida.');quickPhrasesRender();field.focus();
  });
  // Sin diálogo nativo de confirmación: el primer toque avisa y el segundo, antes de 5 s, restaura.
  $('#quick-phrases-reset').addEventListener('click',()=>{
   if(!$('#quick-phrases-reset').dataset.armed){quickPhrasesResetArm(true);quickPhrasesStatus('Se sustituirán tus frases por las de por defecto.');return;}
   quickPhrasesResetArm(false);quickPhrasesSave(null);quickPhrasesStatus('Frases por defecto restauradas.');quickPhrasesRender();
  });
 }
 $('#quick-phrases-new').value='';quickPhrasesStatus('');quickPhrasesResetArm(false);quickPhrasesRender();sheet.showModal();
}
function chatMentionBar(){
 if(!state?.agents)return;
 let bar=$('#mention-bar');
 if(!bar){
  bar=chatText('div');bar.id='mention-bar';bar.setAttribute('role','group');bar.setAttribute('aria-label','Menciones y frases rápidas');$('#composer').prepend(bar);
  // Sin esto el toque se lleva el foco del texto y Android cierra el teclado.
  bar.addEventListener('pointerdown',event=>event.preventDefault());bar.addEventListener('mousedown',event=>event.preventDefault());
  bar.addEventListener('click',event=>{
   const chip=event.target.closest('button');if(!chip)return;
   if(chip.id==='mention-toggle')chatMentionsToggle(!chatMentionsOpen);
   else if(chip.dataset.handle){chatDraftInsert('@'+chip.dataset.handle);chatMentionsToggle(false);}
   else if(chip.dataset.phrase)chatDraftInsert(chip.dataset.phrase);
   else if(chip.id==='quick-phrases-edit')quickPhrasesOpen();
  });
  // Teclear «@» suelto despliega los nombres; seguir escribiendo los recoge.
  $('#draft').addEventListener('input',()=>{const draft=$('#draft'),typed=/(^|\s)@$/.test(draft.value.slice(0,draft.selectionStart??draft.value.length));if(typed!==chatMentionsOpen)chatMentionsToggle(typed);});
 }
 const room=currentSpace==='room',items=Object.entries(state.agents).filter(([id,agent])=>agent.available&&id!==currentSpace).map(([id,agent])=>[chatMentionHandle(id),agent.platform||id,room?'Dirigir el mensaje a '+agent.name:'Escribir @'+agent.name+' en el mensaje']).filter(item=>item[0]);
 if(room&&items.length>1)items.unshift(['todos','room','Dirigir el mensaje a todos los agentes']);
 const phrases=quickPhrases(),key=JSON.stringify([items,phrases]);if(key===chatMentionKey)return;chatMentionKey=key;
 const mentions=items.map(([handle,color,title])=>{const chip=chatText('button','@'+handle);chip.type='button';chip.className='mention-chip';chip.dataset.handle=handle;chip.title=title;chip.style.setProperty('--agent','var(--'+color+')');return chip;});
 // Tras las menciones y una separación: las frases rápidas y, al final, el botón que abre su edición.
 const separator=chatText('span',undefined,'mention-separator');separator.setAttribute('aria-hidden','true');
 const quick=phrases.map(phrase=>{const chip=chatText('button',phrase,'quick-phrase');chip.type='button';chip.dataset.phrase=phrase;chip.title='Escribir «'+phrase+'» en el mensaje';return chip;});
 const edit=chatText('button','✎','quick-phrase');edit.type='button';edit.id='quick-phrases-edit';edit.title='Editar frases rápidas';edit.setAttribute('aria-label',edit.title);edit.setAttribute('aria-haspopup','dialog');
 const toggle=chatText('button','@');toggle.type='button';toggle.id='mention-toggle';toggle.title=room?'Elegir a quién va el mensaje':'Mencionar a un agente';toggle.setAttribute('aria-label',toggle.title);toggle.setAttribute('aria-expanded',String(chatMentionsOpen));
 bar.replaceChildren(...(mentions.length?[toggle,...mentions,separator]:[]),...quick,edit);
 if(!mentions.length)chatMentionsOpen=false;bar.classList.toggle('mentions-expanded',chatMentionsOpen);
 bar.hidden=false;
}
function chatCompactMount(){
 const draft=$('#draft'),composer=$('#composer'),options=$('#conversation-options'),noticeLine=$('#notice'),record=$('#record');
 draft.rows=1;composer.querySelector('label[for=draft]')?.classList.add('organizer-visually-hidden');
 // La ayuda permanente del pie pasa al título de Hablar; el pie queda para avisos reales.
 if(noticeLine.textContent.startsWith('El audio se transcribe'))noticeLine.textContent='';
 // Un aviso se muestra 12 s tras cambiar (y mientras dure un dictado); después deja de ocupar sitio. El texto sigue en el DOM.
 const noticeExpire=()=>{if(record.dataset.state&&record.dataset.state!=='idle')chatNoticeTimer=setTimeout(noticeExpire,2000);else noticeLine.classList.remove('notice-fresh');};
 new MutationObserver(()=>{clearTimeout(chatNoticeTimer);const fresh=!!noticeLine.textContent;noticeLine.classList.toggle('notice-fresh',fresh);if(fresh)chatNoticeTimer=setTimeout(noticeExpire,12000);}).observe(noticeLine,{childList:true,characterData:true,subtree:true});
 new MutationObserver(chatRecordState).observe(record,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['disabled']});
 draft.addEventListener('input',chatComposerState);
 draft.addEventListener('focus',()=>{chatDraftFocus=true;chatComposerState();});
 // El foco puede pasar a un botón del compositor sin recolocar la fila bajo el dedo.
 composer.addEventListener('focusout',event=>{if(!composer.contains(event.relatedTarget)){chatDraftFocus=false;chatComposerState();}});
 // «Último mensaje» sale del dock y flota; «Inicio», «Avisos» y «Audio» pasan al diálogo Gestionar.
 const latest=$('#chat-latest'),floats=chatText('div'),top=chatText('button','↑');floats.id='chat-float';latest.classList.add('chat-latest-float');latest.hidden=true;
 // «Arriba» lleva al principio de la página (cabecera incluida), no al primer mensaje de la conversación.
 top.type='button';top.id='chat-top';top.hidden=true;top.title='Ir arriba del todo de la página';top.setAttribute('aria-label',top.title);top.addEventListener('click',()=>window.scrollTo({top:0,behavior:chatMotion()}));
 floats.append(latest,top);$('#conversation-view > main').append(floats);
 const start=$('#chat-start'),bell=document.getElementById('notifications-open'),group=chatText('div',undefined,'session-actions conversation-nav-actions');
 start.textContent='↑ Ir al inicio';start.addEventListener('click',()=>options.close());
 group.append(start);if(bell)group.append(bell);
 options.querySelector('.conversation-session-actions').append(group,$('#chat-audio-menu'));
 const navigation=document.querySelector('#chat-dock .chat-navigation');if(navigation)navigation.hidden=true;
 $('#chat-options').textContent='Opciones: proyecto, modelos, audio y avisos';
 new ResizeObserver(chatLatestFloat).observe($('#messages'));
 chatCompactReady=true;chatRecordState();chatSendLabel();chatLatestFloat();chatLayout();
}
// notifications.js monta «Avisos» después de este script: se recoloca cuando todos los scripts diferidos han terminado.
document.addEventListener?.('DOMContentLoaded',chatCompactMount);
