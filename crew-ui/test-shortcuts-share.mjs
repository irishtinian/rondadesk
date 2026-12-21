import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Sin navegador, puertos, datos reales ni agentes. Cubre:
// 1) manifest.webmanifest: JSON válido, identidad intacta, atajos del icono y share_target;
// 2) sw.js sobre una Cache API falsa: solo intercepta el POST de compartir, guarda lo recibido con sus límites y redirige;
// 3) frases rápidas de chat.js sobre un DOM falso: insertar en el cursor, añadir, editar, reordenar, borrar, persistir y restaurar.
const read=name=>readFileSync(new URL('public/'+name,import.meta.url),'utf8');

// --- 1) Manifest ---
const manifest=JSON.parse(read('manifest.webmanifest'));
assert.equal(manifest.start_url,'/');assert.equal(manifest.scope,'/');assert.equal('id' in manifest,false,'Cambiar id, start_url o scope duplicaría la app instalada');
assert.deepEqual(manifest.shortcuts.map(item=>[item.name,item.url]),[['Nueva sesión','/?action=new'],['Sala','/?space=room'],['Atlas','/?space=openclaw'],['Tablero','/?view=board']]);
const iconSources=new Set(manifest.icons.map(icon=>icon.src));
for(const item of manifest.shortcuts){assert(item.url.startsWith(manifest.scope));assert(item.icons.length);for(const icon of item.icons)assert(iconSources.has(icon.src),'Los atajos reutilizan los iconos del manifest');}
const target=manifest.share_target;
assert.equal(target.method,'POST');assert.equal(target.enctype,'multipart/form-data');assert(target.action.startsWith(manifest.scope));
assert.deepEqual({title:target.params.title,text:target.params.text,url:target.params.url},{title:'title',text:'text',url:'url'});
assert.equal(target.params.files.length,1);assert.equal(target.params.files[0].name,'files');
for(const kind of ['image/*','application/pdf','text/plain'])assert(target.params.files[0].accept.includes(kind),kind);
// La página registra sw.js y lee la misma acción y caché que el service worker.
const swSource=read('sw.js'),spacesSource=read('spaces.js');
assert(swSource.includes("SHARE_PATH='"+target.action+"'"),'sw.js atiende la acción declarada en el manifest');
assert(swSource.includes("SHARE_CACHE='crew-share-v1'")&&spacesSource.includes("SHARE_CACHE='crew-share-v1'"));
assert.match(spacesSource,/serviceWorker\.register\('\/sw\.js'/);assert.doesNotMatch(spacesSource,/\.unregister\(\)/,'La página ya no retira el service worker');
assert.doesNotMatch(swSource,/unregister|cache\.add|caches\.match/,'sw.js ni se retira ni sirve nada desde caché');

// --- 2) Service worker ---
const cacheStore=new Map([['mycrewai-offline-v1',new Map()]]);
const caches={keys:async()=>[...cacheStore.keys()],delete:async name=>cacheStore.delete(name),open:async name=>{if(!cacheStore.has(name))cacheStore.set(name,new Map());const items=cacheStore.get(name);return {put:async(key,value)=>{items.set(key,value);}};}};
const handlers={},worker={location:{origin:'https://crew.test'},clients:{claimed:0,claim:async function(){this.claimed++;}},skipped:0,skipWaiting(){this.skipped++;},addEventListener:(name,handler)=>{handlers[name]=handler;}};
class FakeResponse extends Response{static redirect(url,status){return {redirect:url,status};}}
vm.runInContext(swSource,vm.createContext({self:worker,caches,URL,Response:FakeResponse,Date,JSON}),{filename:'public/sw.js'});
handlers.install();assert.equal(worker.skipped,1,'La versión nueva no espera a que se cierre la app');
let waited;handlers.activate({waitUntil:promise=>{waited=promise;}});await waited;
assert.equal(cacheStore.size,0,'Se borran las cachés de la app sin conexión retirada');assert.equal(worker.clients.claimed,1);
const dispatch=request=>{let reply=null;handlers.fetch({request,respondWith:value=>{reply=value;}});return reply;};
// Todo lo que no sea el POST de compartir sigue a la red sin tocar.
for(const request of [{method:'GET',url:'https://crew.test/'},{method:'GET',url:'https://crew.test/share-target'},{method:'POST',url:'https://crew.test/api/messages'},{method:'GET',url:'https://crew.test/api/state'},{method:'POST',url:'https://otro.test/share-target'}])assert.equal(dispatch(request),null,request.method+' '+request.url);
const blob=(size,type,name)=>new File([new Uint8Array(size)],name,{type,lastModified:5});
const share=async fields=>{const form=new FormData();for(const [name,value] of fields)form.append(name,value);return dispatch({method:'POST',url:'https://crew.test/share-target',formData:async()=>form});};
const MB=1024*1024;
let reply=await share([['title','  Título '],['text','mira esto'],['url','https://ejemplo.test'],['files',blob(10,'image/png','a.png')],['files',blob(21*MB,'application/pdf','grande.pdf')],['files',blob(21*MB,'image/jpeg','foto-grande.jpg')],['files',blob(5,'text/plain','b.txt')],['files',blob(5,'application/pdf','c.pdf')],['files',blob(5,'image/png','d.png')]]);
assert.deepEqual(reply,{redirect:'/?shared=1',status:303});
let stored=cacheStore.get('crew-share-v1'),meta=await stored.get('/__share__/meta').json();
assert.equal(meta.title,'Título');assert.equal(meta.text,'mira esto');assert.equal(meta.url,'https://ejemplo.test');assert(Math.abs(Date.now()-meta.at)<5000);
assert.deepEqual(meta.files.map(file=>[file.name,file.type]),[['a.png','image/png'],['foto-grande.jpg','image/jpeg'],['b.txt','text/plain'],['c.pdf','application/pdf']],'Como mucho 4 archivos; una foto grande se guarda para reducirla en la página');
assert.deepEqual(meta.rejected,[{name:'grande.pdf',size:21*MB}]);assert.equal(meta.extra,1);
assert.equal(stored.size,5);assert.equal((await stored.get('/__share__/file-0').blob()).size,10);assert.equal(stored.get('/__share__/file-3').headers.get('Content-Type'),'application/pdf');
// Un segundo envío sustituye al anterior; solo texto también vale.
reply=await share([['text','otro']]);stored=cacheStore.get('crew-share-v1');meta=await stored.get('/__share__/meta').json();
assert.equal(stored.size,1);assert.deepEqual([meta.text,meta.title,meta.url,meta.files.length,meta.extra],['otro','','',0,0]);
// Si no se puede leer o guardar, la página lo explica.
assert.deepEqual(await dispatch({method:'POST',url:'https://crew.test/share-target',formData:async()=>{throw Error('roto');}}),{redirect:'/?shared=error',status:303});

// --- 3) Frases rápidas ---
class Element{
 constructor(tag='div'){this.tag=tag;this.children=[];this.parent=null;this.hidden=false;this.disabled=false;this.open=false;this.value='';this.textContent='';this.className='';this.id='';this.dataset={};this.attributes={};this.listeners={};this.style={setProperty(){}};this.focusCount=0;this.rect={top:0,left:0,width:390,height:40};
  const classes=new Set();this.classList={add:name=>classes.add(name),remove:name=>classes.delete(name),toggle:(name,on)=>on?classes.add(name):classes.delete(name),contains:name=>classes.has(name)};}
 append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}} prepend(...nodes){for(const node of nodes)node.parent=this;this.children.unshift(...nodes);} before(){} after(){}
 replaceChildren(...nodes){this.children=[];this.append(...nodes);}
 setAttribute(name,value){this.attributes[name]=String(value);} getAttribute(name){return this.attributes[name]??null;} removeAttribute(name){delete this.attributes[name];}
 addEventListener(name,listener){(this.listeners[name]||=[]).push(listener);} dispatchEvent(event){for(const listener of this.listeners[event.type]||[])listener(event);}
 // Solo los selectores que usa la hoja de frases: [data-control=nombre].
 querySelector(selector){const name=/^\[data-control=(\w+)\]$/.exec(selector)?.[1];return name?this.children.find(child=>child.dataset.control===name)||null:null;}
 querySelectorAll(){return [];} contains(node){return node===this||this.children.some(child=>child.contains(node));}
 closest(tag){return this.tag===tag?this:this.parent?.closest(tag)||null;}
 focus(){this.focusCount++;documentRef.activeElement=this;} blur(){if(documentRef.activeElement===this)documentRef.activeElement=null;this.dispatchEvent({type:'change'});}
 setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}
 close(){this.open=false;this.dispatchEvent({type:'close'});} showModal(){this.open=true;}
 getBoundingClientRect(){return {...this.rect};} getClientRects(){return [this.rect];} scrollIntoView(){}
}
let documentRef;
function chat(storage){
 const elements=new Map(),composer=new Element('form');elements.set('#composer',composer);
 // La fila de menciones no existe hasta que chat.js la crea dentro del compositor.
 const $=selector=>{if(selector==='#mention-bar')return composer.children.find(child=>child.id==='mention-bar')||null;if(!elements.has(selector))elements.set(selector,new Element());return elements.get(selector);};
 const document=documentRef={querySelector:$,querySelectorAll:()=>[],createElement:tag=>new Element(tag),createTextNode:text=>Object.assign(new Element('#text'),{textContent:text}),documentElement:new Element('html'),body:new Element('body'),activeElement:null,addEventListener(){}};
 const localStorage={getItem:key=>storage.has(key)?storage.get(key):null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)};
 const window={scrollY:0,innerHeight:844,matchMedia:()=>({matches:true}),scrollTo(){},addEventListener(){},renderSessions(){},visualViewport:null};
 const context=vm.createContext({document,window,localStorage,URLSearchParams,Map,Set,console,Event:class{constructor(type){this.type=type;}},setTimeout,clearTimeout,roomId:'a',currentSpace:'room',mentionAliases:{todos:'all',atlas:'openclaw',hermes:'hermes',claude:'claude',codex:'codex'},mode:false,seen:new Set(),
  state:{rooms:[{id:'a',title:'Sala',messages:[],messageCount:0,pins:[],pinsVersion:0}],agents:{openclaw:{name:'Atlas',platform:'openclaw',available:true},hermes:{name:'Hermes',platform:'hermes',available:true}}},$,roomRound:()=>null,modelLabel:()=>'',notice(){},post:async()=>{throw Error('Sin mutaciones en esta prueba');},refresh:async()=>{},speak(){},requestAnimationFrame(){return 0;},ResizeObserver:class{observe(){}},MutationObserver:class{observe(){}},fetch:()=>new Promise(()=>{})});
 vm.runInContext(read('chat.js'),context,{filename:'public/chat.js'});
 vm.runInContext('chatMentionBar()',context);
 const bar=$('#mention-bar'),draft=$('#draft');
 const tap=text=>{const chip=bar.children.find(child=>child.textContent===text);assert(chip,'No hay botón «'+text+'»');bar.dispatchEvent({type:'click',target:chip});};
 return {$,bar,draft,tap,labels:()=>bar.children.map(child=>child.className==='mention-separator'?'|':child.textContent),rows:()=>$('#quick-phrases-list').children.filter(row=>row.className==='quick-phrase-row'),
  fire:(selector,type,event={})=>$(selector).dispatchEvent({type,preventDefault(){},...event}),status:()=>$('#quick-phrases-status').textContent};
}
const storage=new Map();
let ui=chat(storage);
assert.deepEqual(ui.labels(),['@','@todos','@atlas','@hermes','|','continúa','resume lo hecho','hazlo','✎'],'Menciones, separador, frases por defecto y edición en una sola fila');
assert.equal(ui.bar.hidden,false);assert.equal(storage.has('crew-quick-phrases'),false,'Las frases por defecto no se guardan hasta que el usuario las cambia');
// La fila no roba el foco al texto: el teclado de Android sigue abierto.
let prevented=0;for(const type of ['pointerdown','mousedown'])ui.bar.dispatchEvent({type,preventDefault(){prevented++;}});assert.equal(prevented,2);
// Insertar en el cursor, con los espacios justos, y el cursor queda tras la frase.
ui.draft.value='hola';ui.draft.selectionStart=ui.draft.selectionEnd=4;let inputs=0;ui.draft.addEventListener('input',()=>inputs++);
ui.tap('continúa');assert.equal(ui.draft.value,'hola continúa ');assert.equal(ui.draft.selectionStart,14);assert.equal(ui.draft.focusCount,1);assert.equal(inputs,1,'El borrador se guarda como si se hubiera tecleado');
ui.draft.value='uno dos';ui.draft.selectionStart=ui.draft.selectionEnd=3;ui.tap('hazlo');assert.equal(ui.draft.value,'uno hazlo dos');assert.equal(ui.draft.selectionStart,9);
ui.draft.value='';ui.draft.selectionStart=ui.draft.selectionEnd=0;ui.tap('resume lo hecho');assert.equal(ui.draft.value,'resume lo hecho ');
ui.tap('@atlas');assert.equal(ui.draft.value,'resume lo hecho @atlas ','Las menciones siguen insertándose igual');
// El botón «@» despliega y recoge los nombres; elegir uno los recoge, y un «@» recién tecleado se sustituye por la mención.
const toggle=ui.bar.children[0];assert.equal(toggle.id,'mention-toggle');assert.equal(toggle.getAttribute('aria-expanded'),'false');
ui.tap('@');assert.equal(toggle.getAttribute('aria-expanded'),'true');assert(ui.bar.classList.contains('mentions-expanded'));
ui.tap('@hermes');assert.equal(toggle.getAttribute('aria-expanded'),'false');assert(!ui.bar.classList.contains('mentions-expanded'));assert.equal(ui.draft.value,'resume lo hecho @atlas @hermes ');
ui.draft.value='oye @';ui.draft.selectionStart=ui.draft.selectionEnd=5;ui.draft.dispatchEvent({type:'input'});assert.equal(toggle.getAttribute('aria-expanded'),'true','Teclear @ despliega los nombres');
ui.tap('@atlas');assert.equal(ui.draft.value,'oye @atlas ');assert.equal(toggle.getAttribute('aria-expanded'),'false');ui.draft.value='resume lo hecho @atlas ';
// Hoja de edición: añadir.
ui.tap('✎');assert.equal(ui.$('#quick-phrases').open,true);assert.deepEqual(ui.rows().map(row=>row.children[0].value),['continúa','resume lo hecho','hazlo']);
const add=text=>{ui.$('#quick-phrases-new').value=text;ui.fire('#quick-phrases-form','submit');};
add('  revisa   y\nprueba ');assert.deepEqual(JSON.parse(storage.get('crew-quick-phrases')),['continúa','resume lo hecho','hazlo','revisa y prueba']);assert.equal(ui.status(),'Frase añadida.');assert.equal(ui.$('#quick-phrases-new').value,'');
assert.deepEqual(ui.labels().slice(5),['continúa','resume lo hecho','hazlo','revisa y prueba','✎'],'La fila se actualiza al momento');
add('hazlo');assert.equal(ui.status(),'Esa frase ya está en la lista.');add('   ');assert.equal(ui.status(),'Escribe la frase que quieres añadir.');assert.equal(ui.rows().length,4);
// Editar: se guarda al salir del campo; vacía o repetida vuelve al texto anterior.
const edit=(index,text)=>{const input=ui.rows()[index].children[0];input.value=text;input.dispatchEvent({type:'change'});return input;};
edit(0,'sigue adelante');assert.deepEqual(JSON.parse(storage.get('crew-quick-phrases')),['sigue adelante','resume lo hecho','hazlo','revisa y prueba']);assert.equal(ui.status(),'Frase guardada.');
assert.equal(edit(1,'').value,'resume lo hecho');assert.match(ui.status(),/no puede quedar vacía/);assert.equal(edit(1,'hazlo').value,'resume lo hecho');assert.equal(ui.status(),'Esa frase ya está en la lista.');
assert.equal(edit(2,'x'.repeat(250)).value,'x'.repeat(250));assert.equal(JSON.parse(storage.get('crew-quick-phrases'))[2],'x'.repeat(200),'Máximo 200 caracteres por frase');edit(2,'hazlo');
// Reordenar: subir y bajar; los extremos no se pueden mover más allá y el foco sigue a la frase movida.
const control=(index,name)=>ui.rows()[index].children.find(child=>child.dataset.control===name);
assert.equal(control(0,'up').disabled,true);assert.equal(control(3,'down').disabled,true);
control(0,'down').dispatchEvent({type:'click'});assert.deepEqual(JSON.parse(storage.get('crew-quick-phrases')),['resume lo hecho','sigue adelante','hazlo','revisa y prueba']);assert.equal(documentRef.activeElement,control(1,'down'));
control(3,'up').dispatchEvent({type:'click'});control(2,'up').dispatchEvent({type:'click'});control(1,'up').dispatchEvent({type:'click'});
assert.deepEqual(JSON.parse(storage.get('crew-quick-phrases')),['revisa y prueba','resume lo hecho','sigue adelante','hazlo']);assert.equal(documentRef.activeElement,control(0,'down'),'En el extremo el foco pasa al botón contrario');
// Borrar.
control(1,'remove').dispatchEvent({type:'click'});assert.deepEqual(JSON.parse(storage.get('crew-quick-phrases')),['revisa y prueba','sigue adelante','hazlo']);assert.equal(ui.status(),'Frase borrada.');
assert.deepEqual(ui.labels().slice(5),['revisa y prueba','sigue adelante','hazlo','✎']);
// Máximo 12 frases.
for(let i=4;i<=12;i++)add('frase '+i);assert.equal(JSON.parse(storage.get('crew-quick-phrases')).length,12);assert.equal(ui.$('#quick-phrases-new').disabled,true);assert.equal(ui.$('#quick-phrases-add').disabled,true);
add('la trece');assert.equal(JSON.parse(storage.get('crew-quick-phrases')).length,12);assert.match(ui.status(),/Ya hay 12 frases/);
// Persisten entre cargas; lo guardado que no sea válido se limpia al leer.
ui=chat(storage);assert.deepEqual(ui.labels().slice(5,8),['revisa y prueba','sigue adelante','hazlo']);assert.equal(ui.labels().length,5+12+1);
ui.tap('sigue adelante');assert.equal(ui.draft.value,'sigue adelante ');
storage.set('crew-quick-phrases',JSON.stringify(['a',7,'  a ','','b'.repeat(300),...Array.from({length:20},(_,i)=>'n'+i)]));ui=chat(storage);
assert.equal(ui.labels().length,5+12+1);assert.deepEqual(ui.labels().slice(5,8),['a','b'.repeat(200),'n0']);
storage.set('crew-quick-phrases','{roto');ui=chat(storage);assert.deepEqual(ui.labels().slice(5),['continúa','resume lo hecho','hazlo','✎'],'Un valor ilegible vuelve a las frases por defecto');
// Se pueden borrar todas: queda solo el botón de edición. Restaurar pide un segundo toque (sin confirm()).
storage.set('crew-quick-phrases','["única"]');ui=chat(storage);ui.tap('✎');control(0,'remove').dispatchEvent({type:'click'});
assert.equal(storage.get('crew-quick-phrases'),'[]');assert.deepEqual(ui.labels(),['@','@todos','@atlas','@hermes','|','✎']);assert.equal(ui.rows().length,0);
ui.fire('#quick-phrases-reset','click');assert.equal(storage.get('crew-quick-phrases'),'[]','El primer toque solo avisa');assert.equal(ui.$('#quick-phrases-reset').textContent,'Toca otra vez para restaurar');
ui.fire('#quick-phrases-reset','click');assert.equal(storage.has('crew-quick-phrases'),false);assert.equal(ui.status(),'Frases por defecto restauradas.');assert.equal(ui.$('#quick-phrases-reset').textContent,'Restaurar por defecto');
assert.deepEqual(ui.rows().map(row=>row.children[0].value),['continúa','resume lo hecho','hazlo']);assert.deepEqual(ui.labels().slice(5),['continúa','resume lo hecho','hazlo','✎']);
// Cerrar la hoja desarma la restauración a medias.
ui.fire('#quick-phrases-reset','click');ui.$('#quick-phrases').close();assert.equal(ui.$('#quick-phrases-reset').dataset.armed,'');
// Sin diálogos nativos en el código de frases ni de compartir.
const chatSource=read('chat.js'),phrasesCode=chatSource.slice(chatSource.indexOf('// --- Frases rápidas'),chatSource.indexOf('function chatCompactMount'));
assert(phrasesCode.length>1000);assert.doesNotMatch(phrasesCode,/\b(prompt|alert|confirm)\(/);
assert.doesNotMatch(spacesSource.slice(spacesSource.indexOf('// === atajos-compartir ===')),/\b(prompt|alert|confirm)\(|innerHTML/);
console.log('PASS: manifest shortcuts and share_target, share service worker (POST interception, limits, redirect, old caches removed), quick phrases insert/add/edit/reorder/delete/limits/persist/restore. No real agents invoked.');
process.exit(0);
