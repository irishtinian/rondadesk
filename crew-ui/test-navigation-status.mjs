import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

// Sin navegador, puertos, datos reales ni agentes: app.js + spaces.js + sessions.js sobre un DOM falso.
// Cubre: menciones desconocidas, límite de 4.000 con conversión a .txt, aviso de conexión,
// errores de pintado separados de los de red, historial (Atrás) sin entradas duplicadas,
// y arranque: sin ?room= se abre Inicio; con ?room= se abre esa sesión; con ?view=board, el Tablero.
// Atajos del icono (?action=new, ?space=) y contenido compartido (?shared=1) con limpieza de parámetros.
// Navegación móvil: tarjeta «Continuar», contador de pendientes, sesiones fijadas (crew-pinned-rooms) y buscador global de Inicio.
class Element{
 constructor(tag='div'){this.tag=tag;this.children=[];this.hidden=false;this.disabled=false;this.open=false;this.value='';this.textContent='';this.attributes={};this.dataset={};this.listeners={};this.style={setProperty(){}};const classes=new Set();this.classList={toggle:(name,on)=>on?classes.add(name):classes.delete(name),contains:name=>classes.has(name)};}
 append(...nodes){this.children.push(...nodes);} prepend(...nodes){this.children.unshift(...nodes);} before(){} after(){}
 replaceChildren(...nodes){this.children=nodes;}
 setAttribute(name,value){this.attributes[name]=String(value);} getAttribute(name){return this.attributes[name]??null;} removeAttribute(name){delete this.attributes[name];} hasAttribute(name){return name in this.attributes;}
 addEventListener(name,listener){(this.listeners[name]||=[]).push(listener);} dispatchEvent(event){for(const listener of this.listeners[event.type]||[])listener(event);}
 querySelector(){return new Element();} querySelectorAll(){return [];} contains(){return false;} closest(){return null;}
 focus(){} close(){this.open=false;this.dispatchEvent({type:'close'});} showModal(){this.open=true;} scrollIntoView(){} getBoundingClientRect(){return {top:0,height:0};}
}
const elements=new Map(),storage=new Map(),windowListeners={};
const $=selector=>{if(!elements.has(selector))elements.set(selector,new Element());return elements.get(selector);};
$('#draft').attributes.maxlength='4000';
const document={body:new Element('body'),documentElement:new Element('html'),hidden:false,activeElement:null,createElement:tag=>new Element(tag),querySelector:$,querySelectorAll:()=>[],addEventListener(){}};
const localStorage={getItem:key=>storage.has(key)?storage.get(key):null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)};
// Historial falso con la misma semántica que el navegador: push corta el futuro; back dispara popstate.
const entries=[{state:null,url:'/'}];let index=0;
const location={get href(){return 'http://crew.test'+entries[index].url;}};
const history={get state(){return entries[index].state;},get length(){return entries.length;},
 pushState(state,_,url){entries.splice(index+1);entries.push({state,url});index++;},
 replaceState(state,_,url){entries[index]={state,url};}};
const back=async()=>{index--;for(const listener of windowListeners.popstate||[])listener({state:history.state});await settle();};
const settle=async()=>{for(let i=0;i<20;i++)await new Promise(resolve=>setImmediate(resolve));};

const agents={hermes:{name:'Hermes',platform:'hermes',available:true,detail:'chat'},claude:{name:'Claude',platform:'claude',available:true,detail:'chat'}};
const created=[],createdBodies=[],shareUploads=[];
const rooms=()=>[{id:'sala',title:'Tu primera sala',agentId:null,closedAt:null},{id:'sala2',title:'Otra sala',agentId:null,closedAt:null},{id:'h1',title:'Con Hermes',agentId:'hermes',closedAt:null},...created.map(room=>({...room}))];
// Cache API falsa: el almacén donde sw.js deja lo compartido.
const cacheStore=new Map(),caches={has:async name=>cacheStore.has(name),delete:async name=>cacheStore.delete(name),open:async name=>{if(!cacheStore.has(name))cacheStore.set(name,new Map());const items=cacheStore.get(name);return {match:async key=>items.get(key),put:async(key,value)=>{items.set(key,value);}};}};
let network='ok',pending=[];const posts=[],uploads=[],draftFiles=[],searches=[];
const fetch=async(url,options={})=>{
 if(network==='down')throw new TypeError('Failed to fetch');
 const reply=(status,body)=>({ok:status<400,status,json:async()=>{if(body===undefined)throw SyntaxError('no json');return body;}});
 if(network==='gateway')return reply(502);
 if(url.startsWith('/api/state'))return reply(200,{csrf:'token',rooms:rooms(),agents,pending,rounds:[],inventoryCheckedAt:'hoy'});
 if(url.startsWith('/api/rooms/search')){const query=new URL(url,'http://crew.test').searchParams.get('q');searches.push(query);if(query==='lento')await new Promise(resolve=>setTimeout(resolve,150));if(query==='roto')return reply(500,{error:'Fallo de búsqueda.'});return reply(200,{roomIds:query==='nada'?[]:['h1']});}
 if(url.startsWith('/api/attachments/upload')){uploads.push({url,headers:options.headers,text:await options.body.text()});return reply(201,{id:'file-1',name:'x.txt',draft:true});}
 if(url==='/api/rooms'){const body=JSON.parse(options.body),room={id:'nueva'+(created.length+1),title:body.title,agentId:body.agentId,closedAt:null,...(body.model?{models:{[body.agentId]:body.model}}:{})};createdBodies.push(body);created.push(room);return reply(201,{id:room.id});}
 if(url==='/api/messages'){posts.push(JSON.parse(options.body));return reply(202,{ok:true});}
 return reply(404,{error:'No encontrado.'});
};
const window={caches,attachmentsAddFiles:async(files,id)=>{shareUploads.push({id,names:Array.from(files,file=>file.name),types:Array.from(files,file=>file.type)});},renderSessions(){},scrollTo(){},addEventListener:(name,listener)=>(windowListeners[name]||=[]).push(listener),
 attachmentsPending:()=>false,attachmentsDraftIds:()=>draftFiles.slice(),attachmentsReload:async()=>{draftFiles.push('file-1');},attachmentsOnSent:()=>{draftFiles.length=0;}};
// Cada llamada simula una carga de página nueva sobre la URL actual del historial falso.
const load=()=>{
 const context=vm.createContext({document,window,caches,File,localStorage,location,history,fetch,URL,URLSearchParams,Blob,AbortSignal,AbortController,Event,console:{error(){}},crypto:{randomUUID:()=>'00000000-0000-4000-8000-000000000000'},
  navigator:{onLine:true},setInterval(){},setTimeout,clearTimeout,requestAnimationFrame(){},addEventListener:window.addEventListener});
 for(const file of ['concurrency.js','app.js','spaces.js','sessions.js'])vm.runInContext(readFileSync(new URL('public/'+file,import.meta.url),'utf8'),context,{filename:'public/'+file});
 return code=>vm.runInContext(code,context);
};
let run=load();
const texts=node=>[node.textContent,...node.children.flatMap(texts)].filter(Boolean);
// Filas de sesión de un bloque de Inicio: [título, detalle, estrella] por fila; y la estrella de una sesión concreta.
const sessionRows=id=>($(id).children[1]?.children||[]).map(row=>texts(row));
const star=(id,title)=>$(id).children[1].children.find(row=>row.children[0].children[0].textContent===title).children[1];
const pinnedIds=()=>JSON.parse(storage.get('crew-pinned-rooms')||'[]');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const submit=async text=>{$('#draft').value=text;await run("$('#composer').onsubmit({preventDefault(){}})");};

// --- Arranque y ubicación recordada ---
await run('refreshFlight');await settle();
assert.equal($('#draft').hasAttribute('maxlength'),false,'El textarea no debe truncar en silencio');
// --- Arranque sin ?room=: Inicio, sin sesión en la URL ---
assert.equal(run('currentView'),'home');assert.equal($('#home-view').hidden,false);assert.equal($('#conversation-view').hidden,true,'Inicio oculta la conversación con su dock y sus flotantes');
assert.equal(run('roomId'),'sala');assert.equal(history.length,1,'El arranque no añade entradas: Atrás sigue saliendo de la app');
assert.equal(history.state.view,'home');assert.equal(entries[0].url,'/','Inicio no lleva ?room=');
assert.match($('#home-greeting').textContent,/^Buen(os días|as tardes|as noches)$/);assert.equal($('#home-status').textContent,'Conectado al PC · privado');
assert.deepEqual(texts($('#home-attention')),['Necesita tu atención','Nada pendiente']);assert.equal($('#home-working').hidden,true);
assert.deepEqual(texts($('#home-team')),['Tu equipo','Sala','Todos juntos','Hermes','Disponible','Claude','Disponible']);
// «Continuar»: sin ubicación recordada es la sesión abierta más reciente, y no se repite en «Sesiones recientes».
assert.equal($('#home-continue').hidden,false);assert.deepEqual(texts($('#home-continue')),['Continuar donde lo dejaste','Tu primera sala','Sala']);
assert.deepEqual(sessionRows('#home-recent'),[['Otra sala','Sala','☆'],['Con Hermes','Hermes','☆']]);assert.equal($('#home-pinned').hidden,true);
// Contador de pendientes: nada sobre Inicio mientras no haya nada que atender.
for(const selector of ['#bottom-nav [data-space=home]','.spaces-nav [data-space=home]']){assert.equal($(selector).dataset.count,undefined);assert.equal($(selector).getAttribute('aria-label'),null);}
// Repintar sin cambios no reconstruye las tarjetas; una solicitud pendiente aparece y abre su sesión.
const teamGrid=$('#home-team').children[1];await run('refresh()');assert.equal($('#home-team').children[1],teamGrid,'Inicio no parpadea en cada sondeo');
pending=[{id:'p1',kind:'question',agent:'hermes',title:'¿Sigo?',roomId:'h1'}];await run('refresh()');
assert.deepEqual(texts($('#home-attention')),['Necesita tu atención','1','Hermes te pregunta','¿Sigo? · Con Hermes']);
for(const selector of ['#bottom-nav [data-space=home]','.spaces-nav [data-space=home]']){assert.equal($(selector).dataset.count,'1','El contador usa la misma cuenta que Inicio');assert.equal($(selector).getAttribute('aria-label'),'Inicio, 1 pendiente');}
$('#home-attention').children[1].children[0].onclick();await settle();
assert.equal(run('currentView'),'hermes');assert.equal(run('roomId'),'h1');assert.equal($('#home-view').hidden,true);assert.equal($('#conversation-view').hidden,false);
assert.equal(history.length,2);assert.equal(entries[1].url,'/?room=h1');
await back();assert.equal(run('currentView'),'home','Atrás desde una sesión vuelve a Inicio');assert.equal($('#home-view').hidden,false);assert.equal($('#conversation-view').hidden,true);assert.equal(entries[index].url,'/');
assert.equal(history.length,2,'Atrás no crea entradas');
// El contador sigue al día fuera de Inicio y desaparece al quedar en cero.
pending.push({id:'p2',kind:'approval',agent:'claude',title:'Permiso',roomId:'sala'});await run('refresh()');
assert.equal($('#bottom-nav [data-space=home]').dataset.count,'2');assert.equal($('.spaces-nav [data-space=home]').getAttribute('aria-label'),'Inicio, 2 pendientes');
pending=[];await run('refresh()');
for(const selector of ['#bottom-nav [data-space=home]','.spaces-nav [data-space=home]']){assert.equal($(selector).dataset.count,undefined,'Sin contador si es 0');assert.equal($(selector).getAttribute('aria-label'),null);}
// «Continuar» pasa a ser la última sesión visitada (h1) y sale de «Sesiones recientes».
assert.deepEqual(texts($('#home-continue')),['Continuar donde lo dejaste','Con Hermes','Hermes']);
assert.deepEqual(sessionRows('#home-recent'),[['Tu primera sala','Sala','☆'],['Otra sala','Sala','☆']]);
assert.equal(JSON.parse(storage.get('crew-lab-location')).lastRoomId,'h1');
$('#home-continue').children[1].onclick();await settle();assert.equal(run('roomId'),'h1');assert.equal(run('currentView'),'hermes');assert.equal(entries[index].url,'/?room=h1');
await back();assert.equal(run('currentView'),'home');assert.equal(history.length,2);

// --- Sesiones fijadas: la estrella guarda el id en crew-pinned-rooms y mueve la fila al bloque «Fijadas» ---
star('#home-recent','Otra sala').onclick();
assert.deepEqual(pinnedIds(),['sala2']);assert.equal($('#home-pinned').hidden,false);
assert.deepEqual(texts($('#home-pinned')),['Fijadas','Otra sala','Sala','★']);assert.equal(star('#home-pinned','Otra sala').getAttribute('aria-pressed'),'true');
assert.deepEqual(sessionRows('#home-recent'),[['Tu primera sala','Sala','☆']],'Una fijada no se repite en recientes');
// La de «Continuar» también se puede fijar desde otra vista; ids desconocidos o de salas cerradas se ignoran.
storage.set('crew-pinned-rooms',JSON.stringify(['borrada','sala2','h1',7]));await run("navigateSpace('board')");await run("navigateSpace('home','','','none')");
assert.deepEqual(sessionRows('#home-pinned'),[['Otra sala','Sala','★'],['Con Hermes','Hermes','★']]);
star('#home-pinned','Con Hermes').onclick();assert.deepEqual(pinnedIds(),['sala2'],'Al guardar se descartan los ids de salas borradas');
star('#home-pinned','Otra sala').onclick();assert.deepEqual(pinnedIds(),[]);assert.equal($('#home-pinned').hidden,true);
assert.deepEqual(sessionRows('#home-recent'),[['Tu primera sala','Sala','☆'],['Otra sala','Sala','☆']]);
star('#home-recent','Tu primera sala').onclick();assert.deepEqual(pinnedIds(),['sala']);
await back();assert.equal(run('currentView'),'home');assert.equal(index,0);

// --- Buscador global: espera, respuesta obsoleta descartada, sin resultados y error ---
const search=text=>{$('#home-search-input').value=text;$('#home-search-input').oninput();};
search('h');assert.equal($('#home-search-status').hidden,true,'Con menos de dos caracteres no se busca');
search('lento');assert.equal($('#home-search-status').textContent,'Buscando…');assert.equal(searches.length,0,'La búsqueda espera a que se deje de escribir');
await wait(330);search('nada');await wait(500);
assert.deepEqual(searches,['lento','nada']);assert.equal($('#home-search-status').textContent,'Sin resultados','La respuesta anterior, más lenta, no pisa a la última');assert.equal($('#home-search-results').hidden,true);
search('herm');await wait(360);assert.equal($('#home-search-status').textContent,'1 sesión encontrada');assert.deepEqual(texts($('#home-search-results')),['Con Hermes','Hermes']);
search('roto');await wait(360);assert.equal($('#home-search-status').textContent,'Fallo de búsqueda.');assert.deepEqual(texts($('#home-search-results')),['Reintentar búsqueda']);
search('herm');await wait(360);$('#home-search-results').children[0].onclick();await settle();assert.equal(run('roomId'),'h1');assert.equal(run('currentView'),'hermes');
await back();search('');assert.equal($('#home-search-status').hidden,true);assert.equal($('#home-search-results').hidden,true);

// --- Historial: una entrada por cambio del usuario, ninguna por repintado ---
await run("navigateSpace('hermes')");
assert.equal(run('currentSpace'),'hermes');assert.equal(history.length,2);assert.equal(entries[1].url,'/?room=h1');
for(let i=0;i<5;i++)await run('refresh()');
assert.equal(history.length,2,'Los repintados no duplican entradas');
await run("navigateSpace('room')");run("selectSession('sala2')");run("selectSession('sala2')");
assert.equal(history.length,4);assert.equal(JSON.parse(storage.get('crew-lab-location')).roomId,'sala2');
await back();assert.equal(run('roomId'),'sala');assert.equal(run('currentSpace'),'room');
await back();assert.equal(run('roomId'),'h1');assert.equal(run('currentSpace'),'hermes');assert.equal($('#send').textContent,'Enviar a Hermes');
await back();assert.equal(run('currentView'),'home');assert.equal($('#home-view').hidden,false);assert.equal($('#conversation-view').hidden,true);assert.equal(entries[0].url,'/');
assert.equal(history.length,4,'Atrás no crea entradas');assert.equal(index,0);
// Pulsar Inicio estando en Inicio no duplica la entrada; una herramienta y Atrás vuelven a Inicio.
await run("navigateSpace('home')");assert.equal(history.length,4);assert.equal(index,0);
await run("navigateSpace('board')");assert.equal(run('currentView'),'board');assert.equal($('#home-view').hidden,true);
assert.equal(entries[index].url,'/?view=board','Las herramientas llevan ?view= para sobrevivir a una recarga');
await run("navigateSpace('reports')");assert.equal(entries[index].url,'/?view=reports');assert.equal($('#nav-more-open').getAttribute('aria-current'),'page');
await back();assert.equal(run('currentView'),'board');assert.equal(entries[index].url,'/?view=board');
await back();assert.equal(run('currentView'),'home');assert.equal($('#board-view').hidden,true);assert.equal(entries[index].url,'/','Inicio no lleva ?view=');
await run("navigateSpace('room',null,'sala')");assert.equal(run('roomId'),'sala');assert.equal(run('currentSpace'),'room');assert.equal(entries[index].url,'/?room=sala');

// --- Menciones ---
run("selected=new Set(['claude'])");
await submit('mira el perfil @rocknhopz y este @media');
assert.equal(posts.length,1,'Una @palabra desconocida no bloquea el envío');assert.deepEqual(posts[0].agents,['claude']);assert.equal(posts[0].text,'mira el perfil @rocknhopz y este @media');
await submit('@hermes revisa @rocknhopz');assert.deepEqual(posts[1].agents,['hermes'],'Solo cuentan las menciones de agentes reales');
await submit('@todos opinad');assert.deepEqual(posts[2].agents,['hermes','claude']);
await submit('@specialist ¿estás?');assert.deepEqual(posts[3].agents,['claude'],'Un alias sin agente configurado se trata como texto');
await run("navigateSpace('hermes')");
await submit('pregunta a @claude por @foo');assert.deepEqual(posts[4].agents,[],'La mención a otro agente no invoca al dueño del chat individual');assert.deepEqual(posts[4].invitationTargets,['claude'],'La mención prepara una invitación confirmable');
assert.equal($('#draft').value,'','El borrador se vacía solo tras un envío correcto');

// --- Límite de 4.000: contador, bloqueo y conversión a adjunto ---
const long='ñ'.repeat(4500);
$('#draft').value='x'.repeat(3700);run('updateDraftLimit()');assert.equal(run('draftLimit.hidden'),false);assert.equal(run('draftToFile.hidden'),true);
await submit(long);
assert.equal(posts.length,5,'Un texto de más de 4.000 caracteres no se envía');assert.equal($('#draft').value,long,'ni se recorta');
assert.match($('#notice').textContent,/Adjuntar como \.txt/);assert.equal(run('draftToFile.hidden'),false);assert.match(run('draftCount.textContent'),/sobran 500/);
network='down';await run('draftToFile.onclick()');
assert.equal($('#draft').value,long,'Un fallo de subida conserva el borrador');assert.match($('#notice').textContent,/Tu texto sigue en el cuadro/);
network='ok';await run('refresh()');await run('draftToFile.onclick()');
assert.equal(uploads.length,1);assert.match(uploads[0].url,/^\/api\/attachments\/upload\?roomId=h1&name=mensaje-\d{8}-\d{6}\.txt$/);
assert.equal(uploads[0].headers['X-Crew-CSRF'],'token');assert.equal(uploads[0].headers['Content-Type'],'application/octet-stream');assert.equal(uploads[0].text,long);
assert.equal($('#draft').value,'');assert.equal(run('draftLimit.hidden'),true);
await submit('');assert.deepEqual(posts[5].attachments,['file-1']);assert.equal(posts[5].text,'Consulta los archivos adjuntos.');

// --- Conexión: aviso visible, mensajes en español, y errores de pintado aparte ---
network='down';await run('refresh()');
assert.equal(run('offlineBanner.hidden'),true,'Un único sondeo fallido no alarma');
await run('refresh()');
assert.equal(run('offlineBanner.hidden'),false);assert.match(run('offlineText.textContent'),/^Sin conexión con el PC/);assert.equal($('#send').disabled,true);
assert.doesNotMatch($('#connection').textContent,/fetch/i);
await submit('sin red');assert.match($('#notice').textContent,/^No hay conexión con el PC.*Tu mensaje sigue en el cuadro\.$/);assert.equal($('#draft').value,'sin red');
network='gateway';await run('refresh()');assert.match(run('offlineText.textContent'),/502/);
network='ok';await run('refresh()');
assert.equal(run('offlineBanner.hidden'),true);assert.equal($('#send').disabled,false);assert.match($('#connection').textContent,/^Conectado al PC · privado/);
const renderSessions=window.renderSessions;window.renderSessions=()=>{throw Error('fallo de pintado');};
await run('refresh()');
assert.equal(run('offlineBanner.hidden'),true,'Un error de pintado no es un corte de conexión');assert.match($('#connection').textContent,/falló la pantalla: fallo de pintado/);
window.renderSessions=renderSessions;await run('refresh()');assert.match($('#connection').textContent,/^Conectado al PC · privado/);

// --- Arranque con ?room=: se abre esa sesión (aviso, recarga o pestaña restaurada), no Inicio ---
elements.clear();for(const name of Object.keys(windowListeners))delete windowListeners[name];
entries.splice(0,entries.length,{state:null,url:'/?room=h1'});index=0;run=load();
assert.equal($('#home-view').hidden,true,'Con ?room= no se enseña Inicio ni antes de cargar el estado');assert.equal($('#conversation-view').hidden,false);
await run('refreshFlight');await settle();
assert.equal(run('currentView'),'hermes');assert.equal(run('roomId'),'h1');assert.equal(run('currentSpace'),'hermes');
assert.equal($('#home-view').hidden,true);assert.equal($('#conversation-view').hidden,false);
assert.equal(history.length,1);assert.equal(entries[0].url,'/?room=h1');assert.equal(history.state.roomId,'h1');
await run("navigateSpace('home')");assert.equal(history.length,2);assert.equal(entries[1].url,'/');assert.equal($('#conversation-view').hidden,true);
await back();assert.equal(run('roomId'),'h1');assert.equal(run('currentView'),'hermes');assert.equal($('#conversation-view').hidden,false);
assert.equal($('#nav-agents-open').getAttribute('aria-current'),'page','Un espacio de agente marca «Agentes» en la barra inferior');

// --- Arranque con ?view=board: se abre el Tablero, no Inicio; lo fijado y «Continuar» persisten entre cargas ---
elements.clear();for(const name of Object.keys(windowListeners))delete windowListeners[name];
entries.splice(0,entries.length,{state:null,url:'/?view=board'});index=0;run=load();
assert.equal($('#board-view').hidden,false,'Con ?view=board se enseña el Tablero ya antes de cargar el estado');assert.equal($('#home-view').hidden,true);
await run('refreshFlight');await settle();
assert.equal(run('currentView'),'board');assert.equal($('#board-view').hidden,false);assert.equal($('#home-view').hidden,true);assert.equal($('#conversation-view').hidden,true);
assert.equal(history.length,1);assert.equal(entries[0].url,'/?view=board');assert.equal(history.state.view,'board');
await run("navigateSpace('home')");assert.equal(history.length,2);assert.equal(entries[1].url,'/','Al salir de la herramienta se quita ?view=');
assert.deepEqual(texts($('#home-continue')),['Continuar donde lo dejaste','Con Hermes','Hermes'],'«Continuar» recuerda la última sesión entre cargas');
assert.deepEqual(sessionRows('#home-pinned'),[['Tu primera sala','Sala','★']],'Lo fijado persiste entre cargas');
assert.deepEqual(sessionRows('#home-recent'),[['Otra sala','Sala','☆']]);
await back();assert.equal(run('currentView'),'board');assert.equal(entries[index].url,'/?view=board');
// Un ?view= desconocido no cuenta: Inicio.
elements.clear();for(const name of Object.keys(windowListeners))delete windowListeners[name];
entries.splice(0,entries.length,{state:null,url:'/?view=otra'});index=0;run=load();await run('refreshFlight');await settle();
assert.equal(run('currentView'),'home');assert.equal($('#home-view').hidden,false);assert.equal(entries[0].url,'/');

// --- Atajos del icono de la app: el parámetro se cumple una vez y desaparece de la URL ---
const boot=async url=>{elements.clear();for(const name of Object.keys(windowListeners))delete windowListeners[name];entries.splice(0,entries.length,{state:null,url});index=0;run=load();await run('refreshFlight');await settle();await settle();};
agents.openclaw={name:'Atlas',platform:'openclaw',available:true,detail:'chat'};
// ?action=new: crea una sesión de Sala con nombre por defecto, sin diálogo (el contexto no tiene prompt()).
await boot('/?action=new');
assert.equal(created.length,1);assert.match(created[0].title,/^Sesión \d/);assert.equal(created[0].agentId,null);
assert.equal(run('currentView'),'room');assert.equal(run('roomId'),'nueva1');assert.equal($('#conversation-view').hidden,false);
assert.equal(history.length,1,'El atajo no añade entradas de historial');assert.equal(entries[0].url,'/?room=nueva1','?action= desaparece de la URL');
await boot(entries[0].url);assert.equal(created.length,1,'Recargar no vuelve a crear la sesión');assert.equal(run('roomId'),'nueva1');
// ?space=openclaw: el espacio de Atlas (crea su primera conversación si no existe, sin bloquear el arranque).
await boot('/?space=openclaw');
assert.equal(run('currentView'),'openclaw');assert.equal(run('currentSpace'),'openclaw');assert.equal(created.length,2);assert.equal(created[1].agentId,'openclaw');
assert.equal(run('roomId'),'nueva2');assert.equal(entries[0].url,'/?room=nueva2');assert.equal(history.length,1);assert.equal($('#send').textContent,'Enviar a Atlas');
await boot('/?space=room');assert.equal(run('currentView'),'room');assert.equal(run('currentSpace'),'room');assert.equal(entries[0].url,'/?room='+run('roomId'));assert.equal(created.length,2);
// Un espacio desconocido, heredado de Object o de un agente no disponible: Inicio, sin error y sin el parámetro.
for(const value of ['nadie','constructor','__proto__','']){await boot('/?space='+value);assert.equal(run('currentView'),'home',value);assert.equal($('#home-view').hidden,false);assert.equal(entries[0].url,'/');assert.equal($('#connection').textContent,'Conectado al PC · privado · usa las cuotas de tus cuentas');}
agents.claude.available=false;await boot('/?space=claude');assert.equal(run('currentView'),'home');assert.equal(entries[0].url,'/');agents.claude.available=true;
// ?room= manda sobre un atajo; ?view= convive con la limpieza.
await boot('/?room=h1&action=new');assert.equal(run('roomId'),'h1');assert.equal(entries[0].url,'/?room=h1');assert.equal(created.length,2);
await boot('/?view=board&space=nadie');assert.equal(run('currentView'),'board');assert.equal(entries[0].url,'/?view=board');

// --- Compartir hacia RondaDesk: ?shared=1 recoge lo que guardó sw.js, lo borra y abre la hoja «Compartir en…» ---
const putShare=async(meta,files=[])=>{const cache=await caches.open('crew-share-v1');await cache.put('/__share__/meta',new Response(JSON.stringify({title:'',text:'',url:'',files:[],rejected:[],extra:0,...meta})));for(const [position,file] of files.entries())await cache.put('/__share__/file-'+position,new Response(file));};
const switcherRow=title=>$('#session-switcher-list').children.find(row=>row.children[0]?.children[0]?.textContent===title);
await putShare({at:Date.now(),title:'Ejemplo',text:'mira https://ejemplo.test',url:'https://ejemplo.test',files:[{name:'foto.png',type:'image/png',lastModified:1}],rejected:[{name:'manual.pdf',size:30*1024*1024}],extra:2},[new Blob(['png'])]);
await boot('/?shared=1');
assert.equal(entries[0].url,'/','?shared= desaparece de la URL');assert.equal(cacheStore.size,0,'Lo compartido se borra del almacén al recogerlo');
assert.equal($('#session-switcher').open,true);assert.equal($('#session-switcher-title').textContent,'Compartir en…');assert.equal($('#session-switcher').classList.contains('share-empty'),false);
assert.equal($('#session-switcher-share').hidden,false);assert.match($('#session-switcher-share').textContent,/^Vas a compartir «foto\.png» y un texto\./);
assert.match($('#session-switcher-share').textContent,/«manual\.pdf» pesa 30\.0 MB y es demasiado grande/);assert.match($('#session-switcher-share').textContent,/Solo caben 4 archivos por mensaje: 2 se quedan fuera\./);
// Un toque fuera no cierra la hoja mientras hay algo compartido.
for(const listener of $('#session-switcher').listeners.click)listener({target:$('#session-switcher')});assert.equal($('#session-switcher').open,true);
storage.set('crew-draft-h1','ya escrito');switcherRow('Con Hermes').children[0].onclick();await settle();
assert.equal($('#session-switcher').open,false);assert.equal($('#session-switcher-title').textContent,'Cambiar de sesión');assert.equal($('#session-switcher-share').hidden,true);
assert.equal(run('roomId'),'h1');assert.equal(run('currentView'),'hermes');assert.equal(entries[index].url,'/?room=h1');assert.equal(history.length,2,'Atrás vuelve a Inicio');
assert.equal($('#draft').value,'ya escrito\nEjemplo\nmira https://ejemplo.test','El texto se añade al borrador sin repetir el enlace');assert.equal(storage.get('crew-draft-h1'),$('#draft').value);
assert.deepEqual(shareUploads,[{id:'h1',names:['foto.png'],types:['image/png']}],'Los archivos entran por el camino de «＋ Archivo»');assert.equal(posts.length,6,'Compartir no envía ningún mensaje');
// «＋ Nueva sesión» en modo compartir: sesión con nombre por defecto y el texto en su borrador.
await putShare({at:Date.now(),text:'solo texto'});await boot('/?shared=1');
$('#session-switcher-new').onclick();await settle();await settle();
assert.equal(created.length,3);assert.match(created[2].title,/^Sesión \d/);assert.equal(run('roomId'),'nueva3');assert.equal($('#draft').value,'solo texto');assert.equal(shareUploads.length,1);
assert.equal($('#notice').textContent,'Texto compartido en el cuadro. Revísalo y pulsa Enviar.');
// Cerrar la hoja sin elegir descarta lo compartido; después la hoja vuelve a abrir sesiones.
await putShare({at:Date.now(),text:'descartado'});await boot('/?shared=1');$('#session-switcher').close();
assert.equal($('#notice').textContent,'Lo compartido se descartó sin adjuntarlo.');assert.equal(run('sharePending'),null);
run('openSessionSwitcher()');switcherRow('Con Hermes').children[0].onclick();await settle();assert.equal(run('roomId'),'h1');assert.equal($('#draft').value,'ya escrito\nEjemplo\nmira https://ejemplo.test');assert.equal(shareUploads.length,1);
// Más de 10 minutos esperando: se descarta al arrancar, en silencio sin ?shared= y con explicación con ?shared=1.
await putShare({at:Date.now()-11*60*1000,text:'viejo'});await boot('/');
assert.equal(cacheStore.size,0);assert.equal($('#session-switcher').open,false);assert.equal(run('currentView'),'home');
await putShare({at:Date.now()-11*60*1000,text:'viejo'});await boot('/?shared=1');
assert.equal(cacheStore.size,0);assert.equal($('#session-switcher').open,true);assert.equal($('#session-switcher').classList.contains('share-empty'),true);assert.match($('#session-switcher-share').textContent,/más de 10 minutos.*Vuelve a compartirlo/);assert.equal(run('sharePending'),null);
// Sin nada guardado, o si sw.js falló al recibirlo, se explica; lo reciente que quedó sin recoger se ofrece en el siguiente arranque.
await boot('/?shared=1');assert.match($('#session-switcher-share').textContent,/^No hay nada compartido pendiente/);
await boot('/?shared=error');assert.match($('#session-switcher-share').textContent,/^No se pudo recibir lo compartido/);assert.equal(entries[0].url,'/');
await putShare({at:Date.now(),text:'pendiente'});await boot('/');assert.equal($('#session-switcher').open,true);assert.match($('#session-switcher-share').textContent,/^Vas a compartir un texto\./);
// --- Nueva sesión con la hoja (sin prompt() nativo) ---
// La hoja vive en native-sessions.js; aquí se sustituye por un doble para comprobar qué preguntan y qué envían app.js y spaces.js.
$('#session-switcher').close();await boot('/');assert.equal($('#session-switcher').open,false);assert.equal(run('currentView'),'home');
run("var askCalls=[],askAnswer=null;function askNewSession(options){askCalls.push(options);return Promise.resolve(askAnswer);}");
const asked=()=>run('askCalls'),bodiesBefore=createdBodies.length;
// Inicio: pregunta solo el nombre (Sala, sin agente); cancelar no crea nada.
await run('homeNewSession()');await settle();assert.equal(JSON.stringify(asked()),JSON.stringify([{title:'Nueva sala',agent:null}]));assert.equal(createdBodies.length,bodiesBefore,'Cancelar no crea la sesión');
run("askAnswer={title:'Sala con nombre',model:''}");await run('homeNewSession()');await settle();
assert.deepEqual(createdBodies.at(-1),{title:'Sala con nombre',agentId:null});assert.equal(run('currentView'),'room');assert.equal(run('roomId'),created.at(-1).id);
// Con título prefijado (atajo ?action=new, compartir) no pregunta.
await run("navigateSpace('home')");await run("homeNewSession('Sin preguntar')");await settle();assert.equal(asked().length,2);assert.deepEqual(createdBodies.at(-1),{title:'Sin preguntar',agentId:null});
// Conversación privada: la hoja recibe el agente y el modelo elegido viaja en el mismo POST /api/rooms.
await run("navigateSpace('claude')");assert.equal(run('currentSpace'),'claude');
run("askAnswer={title:'Con Fable',model:'fable[1m]'}");await $('#new-room').onclick();await settle();
assert.equal(JSON.stringify(asked().at(-1)),JSON.stringify({title:'Nueva conversación con Claude',agent:'claude'}));
assert.deepEqual(createdBodies.at(-1),{title:'Con Fable',agentId:'claude',model:'fable[1m]'});assert.equal(run('roomId'),created.at(-1).id);
assert.deepEqual(run('state').rooms.find(room=>room.id===run('roomId')).models,{claude:'fable[1m]'});
// «Predeterminado» no envía `model`; cancelar deja la sesión actual.
run("askAnswer={title:'Sin modelo',model:''}");await $('#new-room').onclick();await settle();assert.deepEqual(createdBodies.at(-1),{title:'Sin modelo',agentId:'claude'});
const kept=run('roomId'),count=createdBodies.length;run('askAnswer=null');await $('#new-room').onclick();await settle();assert.equal(createdBodies.length,count);assert.equal(run('roomId'),kept);
// La guarda del dictado sigue delante de la hoja.
const questions=asked().length;$('#record').disabled=true;await $('#new-room').onclick();assert.equal($('#notice').textContent,'Termina el dictado antes de empezar otra sesión.');assert.equal(asked().length,questions);$('#record').disabled=false;
assert.doesNotMatch(readFileSync(new URL('public/app.js',import.meta.url),'utf8')+readFileSync(new URL('public/spaces.js',import.meta.url),'utf8'),/[^.\w]prompt\(/,'app.js y spaces.js ya no usan prompt()');
console.log('PASS: start on Inicio without ?room=, start on Tablero with ?view=board, pending counter, pinned sessions persist, Continuar card, global search states, start on the linked session with ?room=, Back returns to Inicio, back/forward history without duplicate entries, remembered location, unknown mentions sent as text, 4000-character guard with .txt conversion, visible offline banner, Spanish network errors and separate render errors, icon shortcuts (?action=new, ?space=) with parameter cleanup and shared content (?shared=1) delivered to the chosen session draft, and the Nueva sesión sheet replacing prompt() with the model sent on creation.');
