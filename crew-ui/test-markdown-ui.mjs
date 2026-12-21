import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Ejecuta el chat.js real contra un DOM mínimo: renderizador Markdown, copiar, hora y turno en directo.
// Sin navegador, red, datos de producción ni agentes reales.
const source=readFileSync(new URL('public/chat.js',import.meta.url),'utf8');
const liveSource=readFileSync(new URL('public/live.js',import.meta.url),'utf8');
let created=0;
class Element {
 constructor(tag='div'){
  created++;this.tag=tag;this.children=[];this.parent=null;this.root=false;this.hidden=false;this.disabled=false;this.open=false;
  this.own='';this.className='';this.dataset={};this.attributes={};this.style={setProperty(){}};this.rect={top:100,left:0,width:800,height:50};
  this.classList={add:name=>this.toggleClass(name,true),toggle:(name,enabled)=>this.toggleClass(name,enabled),contains:name=>this.className.split(/\s+/).includes(name)};
 }
 // Como en el DOM: asignar textContent sustituye a los hijos; leerlo concatena el texto descendiente.
 get textContent(){return this.tag==='#text'||!this.children.length?this.own:this.children.map(child=>child.textContent).join('');}
 set textContent(value){for(const child of this.children)child.parent=null;this.children=[];this.own=String(value);}
 toggleClass(name,enabled){const values=new Set(this.className.split(/\s+/).filter(Boolean));if(enabled)values.add(name);else values.delete(name);this.className=[...values].join(' ');}
 get isConnected(){return this.root||!!this.parent?.isConnected;}
 get firstElementChild(){return this.children.find(child=>child.tag!=='#text')||null;}
 append(...nodes){
  // El texto asignado con textContent pasa a ser un nodo de texto hijo, como en el DOM real.
  if(this.own&&this.tag!=='#text'){const text=new Element('#text');text.own=this.own;text.parent=this;this.own='';this.children.push(text);}
  for(const node of nodes){assert(node instanceof Element,'append solo recibe nodos');node.remove();node.parent=this;this.children.push(node);}
 }
 remove(){if(!this.parent)return;this.parent.children=this.parent.children.filter(child=>child!==this);this.parent=null;}
 replaceChildren(...nodes){for(const child of this.children)child.parent=null;this.children=[];this.own='';this.append(...nodes);}
 before(){}
 setAttribute(name,value){this.attributes[name]=String(value);}
 getBoundingClientRect(){return {...this.rect};}
 getClientRects(){return this.hidden?[]:[this.getBoundingClientRect()];}
 matches(selector){return selector.startsWith('.')?this.className.split(/\s+/).includes(selector.slice(1)):this.tag===selector;}
 querySelectorAll(selector){const selectors=selector.split(',');return this.children.flatMap(child=>[...(selectors.some(value=>child.matches(value))?[child]:[]),...child.querySelectorAll(selector)]);}
 querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
 contains(node){return node===this||this.children.some(child=>child.contains(node));}
 close(){this.open=false;}
 showModal(){this.open=true;}
 focus(){}
 click(){return this.onclick?.();}
 set innerHTML(value){throw Error('innerHTML está prohibido');}
 set outerHTML(value){throw Error('outerHTML está prohibido');}
 insertAdjacentHTML(){throw Error('insertAdjacentHTML está prohibido');}
}
// Serializa el árbol a pseudo-HTML para comparar estructuras; el texto se escapa para detectar HTML literal.
const escape=value=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;');
function html(node){
 if(node.tag==='#text')return escape(node.own);
 const attrs=(node.className?' class="'+node.className+'"':'')+(node.href?' href="'+node.href+'"':'')+(node.attributes.start?' start="'+node.attributes.start+'"':'');
 if(['hr','br'].includes(node.tag))return '<'+node.tag+'>';
 return '<'+node.tag+attrs+'>'+(node.children.length?node.children.map(html).join(''):escape(node.own))+'</'+node.tag+'>';
}
async function settle(){for(let i=0;i<12;i++)await Promise.resolve();}
function fixture({clipboard='ok',live=false}={}){
 const panels=new Map(),requests=[],notices=[],copied=[],spoken=[],timers=[],pinned=[];let clock=1000;
 const panel=selector=>{if(!panels.has(selector)){const node=new Element();node.root=true;panels.set(selector,node);}return panels.get(selector);};
 const document={querySelector:panel,createElement:tag=>new Element(tag),createTextNode:text=>{const node=new Element('#text');node.own=String(text);return node;},documentElement:new Element('html'),activeElement:null,
  querySelectorAll:selector=>[...panels.values()].flatMap(node=>node.querySelectorAll(selector))};
 const room={id:'a',title:'Fixture',messages:[],messageCount:0,pins:[],pinsVersion:0},history=[];
 const window={scrollY:0,innerHeight:800,matchMedia:()=>({matches:true}),scrollTo(){},addEventListener(){},renderSessions(){},visualViewport:null};
 const FakeDate=class extends Date{constructor(...args){if(args.length)super(...args);else super(clock);}static now(){return clock;}};
 const navigator=clipboard==='missing'?{}:{clipboard:{writeText:async text=>{if(clipboard==='denied')throw Error('denied');copied.push(text);}}};
 const context=vm.createContext({document,window,localStorage:{getItem:()=>null,setItem(){},removeItem(){}},URLSearchParams,Map,Set,console,Date:FakeDate,navigator,roomId:'a',currentSpace:'room',mentionAliases:{todos:'all',atlas:'openclaw',hermes:'hermes',claude:'claude',codex:'codex'},mode:false,seen:new Set(),
  state:{rooms:[room],agents:{hermes:{name:'Hermes',platform:'hermes'}},rounds:[]},$:panel,roomRound:id=>context.state.rounds.find(round=>round.roomId===id)||null,activeRounds:()=>context.state.rounds,
  modelLabel:()=>'',notice:text=>notices.push(text),post:async(path,body)=>{pinned.push({path,body});return {pinsVersion:1,pinCount:1};},refresh:async()=>{},
  speak:(text,agent)=>spoken.push({text,agent}),requestAnimationFrame:()=>0,ResizeObserver:class{observe(){}},
  setTimeout:(callback,delay)=>{const timer={callback,at:clock+delay};timers.push(timer);return timer;},clearTimeout:timer=>{const index=timers.indexOf(timer);if(index>=0)timers.splice(index,1);},
  EventSource:class{},fetch:url=>new Promise(resolve=>requests.push({url:String(url),resolve})),
 });
 if(live)vm.runInContext(liveSource,context,{filename:'public/live.js'});
 vm.runInContext(source,context,{filename:'public/chat.js'});
 // Avanza el reloj falso y dispara los temporizadores vencidos.
 function advance(ms){clock+=ms;for(const timer of timers.filter(item=>item.at<=clock)){timers.splice(timers.indexOf(timer),1);timer.callback();}}
 function render(text){const node=new Element('div');node.root=true;context.chatMarkdown(node,text);return node;}
 async function page(messages){
  history.splice(0,history.length,...messages);room.messageCount=history.length;window.renderSessions(room);
  const request=requests.pop();request.resolve({ok:true,json:async()=>({roomId:'a',messages:history,offset:0,total:history.length})});await settle();
  return panel('#messages').children.filter(node=>node.tag==='article');
 }
 return {context,panel,render,page,advance,notices,copied,spoken,timers,pinned,room,now:()=>clock,setClock:value=>{clock=value;}};
}
const f=fixture();
const md=text=>f.render(text).children.map(html).join('');

// Bloques básicos.
assert.equal(md('Hola\nmundo\n\nOtro párrafo'),'<p>Hola\nmundo</p><p>Otro párrafo</p>');
assert.equal(md('# Uno\n## Dos\n### Tres\n#### Cuatro ##'),'<h3 class="md-h1">Uno</h3><h4 class="md-h2">Dos</h4><h5 class="md-h3">Tres</h5><h6 class="md-h4">Cuatro</h6>');
assert.equal(md('#sin espacio'),'<p>#sin espacio</p>');
assert.equal(md('antes\n\n---\n***\ndespués'),'<p>antes</p><hr><hr><p>después</p>');
assert.equal(md('> cita **fuerte**\n> segunda\n\nfuera'),'<blockquote><p>cita <strong>fuerte</strong>\nsegunda</p></blockquote><p>fuera</p>');

// Formato en línea, enlaces y escapes.
assert.equal(md('**negrita** *cursiva* _otra_ ~~no~~ `a*b*` ***ambas***'),'<p><strong>negrita</strong> <em>cursiva</em> <em>otra</em> <del>no</del> <code>a*b*</code> <strong><em>ambas</em></strong></p>');
assert.equal(md('snake_case_name y __init__.py y 2 * 3 * 4 y \\*literal\\*'),'<p>snake_case_name y __init__.py y 2 * 3 * 4 y *literal*</p>');
assert.equal(md('Mira [la **doc**](https://example.com/a_(b)) y https://example.com/x_y.'),'<p>Mira <a href="https://example.com/a_(b)">la <strong>doc</strong></a> y <a href="https://example.com/x_y">https://example.com/x_y</a>.</p>');
assert.equal(md('[https://example.com](https://example.com) <https://example.org>'),'<p><a href="https://example.com">https://example.com</a> <a href="https://example.org">https://example.org</a></p>');
{
 const link=f.render('[x](https://example.com)').querySelector('a');assert.equal(link.target,'_blank');assert.equal(link.rel,'noopener noreferrer');
}
// Solo http/https: cualquier otro esquema queda como texto literal, sin enlace.
for(const bad of ['[x](javascript:alert(1))','[x](data:text/html,hola)','[x](/ruta/local)','[x](mailto:a@example.com)']){
 const node=f.render(bad);assert.equal(node.querySelectorAll('a').length,0,bad);assert.equal(node.textContent,bad);
}
// El HTML se muestra literal: nunca se crean elementos a partir del texto.
{
 const text='<script>alert(1)</script> <img src=x onerror=alert(1)> <b>hola</b>',node=f.render(text);
 assert.equal(node.textContent,text);assert.deepEqual(node.querySelectorAll('script,img,b'),[]);
 assert.equal(html(node.children[0]),'<p>&lt;script>alert(1)&lt;/script> &lt;img src=x onerror=alert(1)> &lt;b>hola&lt;/b></p>');
}

// Bloques de código: lenguaje visible, contenido literal, vallas ``` y ~~~, y valla sin cerrar.
assert.equal(md('```js\nconst a = "<b>";\n  **no**\n```\nfin'),'<div class="md-code"><div class="md-code-head"><span class="md-lang">js</span><button class="md-copy">Copiar</button></div><pre><code>const a = "&lt;b>";\n  **no**</code></pre></div><p>fin</p>');
assert.equal(md('~~~\n```\ndentro\n~~~'),'<div class="md-code"><div class="md-code-head"><span class="md-lang">código</span><button class="md-copy">Copiar</button></div><pre><code>```\ndentro</code></pre></div>');
assert.equal(md('texto\n```python\nprint(1)'),'<p>texto</p><div class="md-code"><div class="md-code-head"><span class="md-lang">python</span><button class="md-copy">Copiar</button></div><pre><code>print(1)</code></pre></div>');
assert.equal(md('```'),'<div class="md-code"><div class="md-code-head"><span class="md-lang">código</span><button class="md-copy">Copiar</button></div><pre><code></code></pre></div>');

// Listas: viñetas, numeradas con inicio, anidado, tareas, código dentro de un elemento.
assert.equal(md('- uno\n- dos\n  - hijo **a**\n  - hijo b\n- tres'),'<ul><li>uno</li><li>dos<ul><li>hijo <strong>a</strong></li><li>hijo b</li></ul></li><li>tres</li></ul>');
assert.equal(md('3. tres\n4. cuatro\n\n5. cinco\n\nfuera'),'<ol start="3"><li>tres</li><li>cuatro</li><li>cinco</li></ol><p>fuera</p>');
assert.equal(md('1. paso\n   ```sh\n   npm i\n   ```\n2. otro\n   sigue'),'<ol><li>paso<div class="md-code"><div class="md-code-head"><span class="md-lang">sh</span><button class="md-copy">Copiar</button></div><pre><code>npm i</code></pre></div></li><li>otro\nsigue</li></ol>');
assert.equal(md('- [ ] pendiente\n- [x] hecho'),'<ul><li class="md-task">☐ pendiente</li><li class="md-task">☑ hecho</li></ul>');
assert.equal(md('* a\n\n1. b'),'<ul><li>a</li></ul><ol><li>b</li></ol>');
assert.equal(md('El año fue\n2026. Bien'),'<p>El año fue\n2026. Bien</p>');
assert.equal(md('Archivo disponible: informe_final_v2.pdf\nArchivo disponible: datos_*.csv'),'<p>Archivo disponible: informe_final_v2.pdf\nArchivo disponible: datos_*.csv</p>');

// Tablas: alineación, celdas de más o de menos, tubería escapada; sin fila delimitadora sigue siendo texto.
assert.equal(md('| A | B | C |\n|:--|:-:|--:|\n| 1 | `x` | 3 | 4 |\n| solo |\ndespués'),
 '<div class="md-table"><table><thead><tr><th>A</th><th class="md-center">B</th><th class="md-right">C</th></tr></thead><tbody><tr><td>1</td><td class="md-center"><code>x</code></td><td class="md-right">3</td></tr><tr><td>solo</td><td class="md-center"></td><td class="md-right"></td></tr></tbody></table></div><p>después</p>');
assert.equal(md('a | b\n--|--\n1 \\| 2 | 3'),'<div class="md-table"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1 | 2</td><td>3</td></tr></tbody></table></div>');
assert.equal(md('| A | B |'),'<p>| A | B |</p>');
assert.equal(md('| A | B |\n|---'),'<p>| A | B |\n|---</p>');
assert.equal(md('a | b\n---'),'<p>a | b</p><hr>');

// Robustez: cualquier prefijo de un documento (streaming a medias) se pinta sin excepciones y sin perder texto visible.
const sample='# Título\n\nPárrafo con **negrita**, *cursiva*, `código` y [enlace](https://example.com).\n\n- uno\n  - dos\n1. tres\n\n> cita\n\n| a | b |\n|---|:-:|\n| 1 | 2 |\n\n```js\nconst x = 1;\n```\n\n~~~\nsin cerrar';
{
 const node=new Element('div');node.root=true;
 for(let end=0;end<=sample.length;end++){f.context.chatMarkdown(node,sample.slice(0,end));assert.notEqual(node._mdPlain,true,'El prefijo '+end+' no debe caer al modo de texto plano');}
 assert.equal(node.children.map(html).join(''),md(sample),'El pintado incremental debe coincidir con el pintado completo');
}
for(const odd of ['','\n\n\n','**','*','`','[', '[x](', '|', '|-|', '-', '1.', '>', '> > > > > > > > hondo', '#', '~~~~', '\r\n- a\r\n- b\r\n', '- '.repeat(40)+'x', '*'.repeat(500), '`'.repeat(301), '[a]('.repeat(200), '\t- tab\n\t\t- más', null, undefined, 42]){
 const node=f.render(odd);assert.notEqual(node._mdPlain,true,'Entrada rara: '+JSON.stringify(odd));
}
assert.equal(md('\r\n- a\r\n- b\r\n'),'<ul><li>a</li><li>b</li></ul>');
// Un fallo interno degrada a texto plano con enlaces, sin lanzar; el siguiente pintado se recupera.
{
 const node=new Element('div');node.root=true;const original=f.context.chatText;
 vm.runInContext('chatMdBroken=chatMdBlocks;chatMdBlocks=()=>{throw Error("boom");}',f.context);
 assert.doesNotThrow(()=>f.context.chatMarkdown(node,'**hola** https://example.com'));
 assert.equal(node.textContent,'**hola** https://example.com');assert.equal(node.querySelectorAll('a').length,1);assert(node.classList.contains('md-plain'));
 vm.runInContext('chatMdBlocks=chatMdBroken',f.context);f.context.chatMarkdown(node,'**hola**');
 assert.equal(node.children.map(html).join(''),'<p><strong>hola</strong></p>');assert(!node.classList.contains('md-plain'));assert.equal(original,f.context.chatText);
}

// Pintado incremental: mismo texto no toca el DOM; solo se rehace el final; el código en curso se actualiza en sitio.
{
 const node=new Element('div');node.root=true;f.context.chatMarkdown(node,'# T\n\nuno\n\n```js\na');
 const [heading,paragraph,code]=node.children;let before=created;
 f.context.chatMarkdown(node,'# T\n\nuno\n\n```js\na');assert.equal(created,before,'Sin cambios no se crean nodos');
 f.context.chatMarkdown(node,'# T\n\nuno\n\n```js\na\nb');assert.equal(created,before,'El código en curso se actualiza sin crear nodos');
 assert.deepEqual(node.children,[heading,paragraph,code]);assert.equal(code.querySelector('code').textContent,'a\nb');
 f.context.chatMarkdown(node,'# T\n\nuno\n\n```js\na\nb\n```\n\ndos');
 assert.equal(node.children[0],heading);assert.equal(node.children[1],paragraph);assert.equal(node.children[2],code);assert.equal(html(node.children[3]),'<p>dos</p>');
 f.context.chatMarkdown(node,'# T\n\notro');assert.equal(node.children[0],heading);assert.equal(node.children.length,2);assert.equal(html(node.children[1]),'<p>otro</p>');
 f.context.chatMarkdown(node,'');assert.equal(node.children.length,0);
}

// Copiar un bloque de código: confirmación breve y vuelta a la etiqueta original.
{
 const node=f.render('```js\nconst a = 1;\nconst b = 2;\n```'),button=node.querySelector('.md-copy');
 await button.click();assert.deepEqual(f.copied,['const a = 1;\nconst b = 2;']);assert.equal(button.textContent,'Copiado');
 f.advance(1700);assert.equal(button.textContent,'Copiar');
}
for(const clipboard of ['denied','missing']){
 const g=fixture({clipboard}),button=g.render('```\nx\n```').querySelector('.md-copy');
 await button.click();assert.equal(button.textContent,'No se pudo copiar');assert.equal(g.notices.length,1);assert.match(g.notices[0],/No se pudo copiar/);
 g.advance(1700);assert.equal(button.textContent,'Copiar');
}

// Mensajes: los agentes van en Markdown, el usuario en texto plano con enlaces; hora, copiar, fijar y escuchar.
{
 const g=fixture(),now=new Date(2026,10,21,18,30).getTime();g.setClock(now);
 const raw='## Plan\n\n- **uno**\n- dos https://example.com';
 const boxes=await g.page([
  {id:'m1',role:'user',text:'**no** es markdown https://example.com/u',time:new Date(2026,10,21,9,5).getTime()},
  {id:'m2',role:'assistant',agent:'hermes',text:raw,time:new Date(2026,10,20,23,59).getTime()},
  {id:'m3',role:'assistant',agent:'hermes',text:'viejo',time:new Date(2025,0,2,7,8).getTime()},
  {id:'m4',role:'assistant',agent:'hermes',text:'sin hora'},
  {id:'m5',role:'assistant',agent:'hermes',error:true,text:'El turno **falló**',time:now},
 ]);
 assert.equal(boxes.length,5);
 const [user,agent,old,untimed,failed]=boxes,text=box=>box.querySelector('.text');
 assert.equal(text(user).className,'text');assert.equal(html(text(user)),'<div class="text">**no** es markdown <a href="https://example.com/u">https://example.com/u</a></div>');
 assert.equal(text(agent).className,'text md');
 assert.equal(text(agent).children.map(html).join(''),'<h4 class="md-h2">Plan</h4><ul><li><strong>uno</strong></li><li>dos <a href="https://example.com">https://example.com</a></li></ul>');
 assert.equal(user.querySelector('.msg-time').textContent,'09:05');assert.equal(agent.querySelector('.msg-time').textContent,'20 nov, 23:59');
 assert.equal(old.querySelector('.msg-time').textContent,'2 ene 2025, 07:08');assert.equal(untimed.querySelector('.msg-time'),null);
 assert.equal(agent.querySelector('.author').textContent,'Hermes · anterior20 nov, 23:59');
 assert.deepEqual(agent.querySelector('.message-actions').children.map(button=>button.textContent),['Fijar','Copiar','Canvas','Escuchar']);
 assert.deepEqual(user.querySelector('.message-actions').children.map(button=>button.textContent),['Fijar','Copiar']);
 assert.deepEqual(failed.querySelector('.message-actions').children.map(button=>button.textContent),['Fijar','Copiar']);
 // «Copiar» entrega el Markdown original; «Escuchar» y «Fijar» siguen recibiendo lo mismo que antes.
 const copy=agent.querySelector('.message-copy');await copy.click();assert.deepEqual(g.copied,[raw]);assert.equal(copy.textContent,'Copiado');g.advance(1700);assert.equal(copy.textContent,'Copiar');
 agent.querySelector('.message-actions').children[3].click();assert.deepEqual(g.spoken,[{text:raw,agent:'hermes'}]);
 await agent.querySelector('.message-pin').click();await settle();assert.equal(JSON.stringify(g.pinned),JSON.stringify([{path:'/api/rooms/pin',body:{roomId:'a',messageId:'m2',pinned:true}}]));
 assert.equal(agent.dataset.messageId,'m2');assert.equal(agent.id,'chat-message-m2');
}

// Turno en directo: primer pintado inmediato, después como mucho uno cada ~150 ms y siempre con el último texto.
{
 const g=fixture({live:true}),holder=g.panel('#live-turn'),round={roomId:'a',live:{id:'r1',agent:'hermes',model:'m',status:'Escribiendo',tools:[],text:'# Hola'}};
 g.context.state.rounds=[round];const draw=()=>g.context.renderLive(g.room);
 draw();const text=holder.querySelector('.text');assert.equal(text.className,'text md');assert.equal(text.children.map(html).join(''),'<h3 class="md-h1">Hola</h3>');
 let before=created;draw();draw();assert.equal(created,before,'Mismo texto: el DOM del turno no se reconstruye');assert.equal(g.timers.length,0);
 round.live.text='# Hola\n\nuno';g.advance(40);draw();assert.equal(text.children.length,1,'Dentro de la ventana de 150 ms se aplaza');assert.equal(g.timers.length,1);
 round.live.text='# Hola\n\nuno dos';g.advance(40);draw();round.live.text='# Hola\n\nuno dos tres';g.advance(40);draw();assert.equal(g.timers.length,1,'Un único temporizador pendiente');assert.equal(text.children.length,1);
 const heading=text.children[0];g.advance(40);assert.equal(text.children.map(html).join(''),'<h3 class="md-h1">Hola</h3><p>uno dos tres</p>');assert.equal(text.children[0],heading);assert.equal(g.timers.length,0);
 round.live.text='# Hola\n\nuno dos tres cuatro';g.advance(200);draw();assert.equal(html(text.children[1]),'<p>uno dos tres cuatro</p>','Pasada la ventana se pinta al momento');
 // Al terminar el turno se vacía; un temporizador viejo no pinta en el nodo del turno siguiente.
 round.live.text+=' cinco';g.advance(10);draw();assert.equal(g.timers.length,1);g.context.state.rounds=[];draw();assert.equal(holder.hidden,true);assert.equal(holder.children.length,0);
 g.context.state.rounds=[{roomId:'a',live:{id:'r2',agent:'hermes',model:'m',status:'Escribiendo',tools:[],text:'nuevo'}}];draw();
 const next=holder.querySelector('.text');assert.notEqual(next,text);assert.equal(next.children.map(html).join(''),'<p>nuevo</p>');g.advance(500);assert.equal(next.children.map(html).join(''),'<p>nuevo</p>');
}

console.log('PASS: Markdown blocks/inline/tables/code, literal HTML, http(s)-only links, incomplete streaming prefixes, plain-text fallback, incremental reuse, copy feedback, message time/actions and throttled live turn. No real agents invoked.');
