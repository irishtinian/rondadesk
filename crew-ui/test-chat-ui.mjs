import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Run the actual chat controller against a small DOM and deferred HTTP responses.
// No browser, network listener, production data, native agent or model is used.
const source=readFileSync(new URL('public/chat.js',import.meta.url),'utf8');
class Element {
 constructor(tag='div'){
  this.tag=tag;this.children=[];this.parent=null;this.root=false;this.hidden=false;this.disabled=false;
  this.open=false;this.textContent='';this.className='';this.dataset={};this.attributes={};
  this.style={setProperty(){}};this.rect={top:100,left:0,width:800,height:50};
  this.classList={add:name=>this.toggleClass(name,true),toggle:(name,enabled)=>this.toggleClass(name,enabled)};
 }
 toggleClass(name,enabled){const values=new Set(this.className.split(/\s+/).filter(Boolean));if(enabled)values.add(name);else values.delete(name);this.className=[...values].join(' ');}
 get isConnected(){return this.root||!!this.parent?.isConnected;}
 get firstElementChild(){return this.children.find(child=>child.tag!=='#text')||null;}
 append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
 replaceChildren(...nodes){for(const child of this.children)child.parent=null;this.children=[];this.append(...nodes);}
 setAttribute(name,value){this.attributes[name]=String(value);}
 getBoundingClientRect(){return {...this.rect};}
 getClientRects(){return this.hidden?[]:[this.getBoundingClientRect()];}
 matches(selector){return selector.startsWith('.')?this.className.split(/\s+/).includes(selector.slice(1)):this.tag===selector;}
 querySelectorAll(selector){const selectors=selector.split(',');return this.children.flatMap(child=>[...(selectors.some(value=>child.matches(value))?[child]:[]),...child.querySelectorAll(selector)]);}
 querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
 contains(node){return node===this||this.children.some(child=>child.contains(node));}
 close(){this.open=false;}
 showModal(){this.open=true;}
 focus(){this.focused=true;}
 click(){return this.onclick?.();}
}
const message=(room,index,role='user')=>({id:room+'-'+index,role,text:room+' message '+index,agent:role==='assistant'?'hermes':undefined});
const makeRoom=(id,count)=>({id,title:'Fixture '+id,messages:[],messageCount:count,pins:[],pinsVersion:0});
async function settle(){for(let i=0;i<12;i++)await Promise.resolve();}
function fixture(countA=100,countB=5){
 const panels=new Map(),requests=[],scrolls=[],spoken=[],frames=[],listeners=new Map(),observers=[];
 const panel=selector=>{if(!panels.has(selector)){const node=new Element();node.root=true;panels.set(selector,node);}return panels.get(selector);};
 const document={querySelector:panel,createElement:tag=>new Element(tag),createTextNode:text=>Object.assign(new Element('#text'),{textContent:text}),documentElement:new Element('html'),activeElement:null,
  querySelectorAll:selector=>[...panels.values()].flatMap(node=>node.querySelectorAll(selector))};
 const a=makeRoom('a',countA),b=makeRoom('b',countB),histories=new Map([['a',Array.from({length:countA},(_,i)=>message('a',i))],['b',Array.from({length:countB},(_,i)=>message('b',i))]]);
 panel('#chat-dock').rect={top:600,left:0,width:800,height:200};panel('#chat-end').rect.top=580;
 const window={scrollY:0,innerHeight:800,matchMedia:()=>({matches:true}),scrollTo:options=>scrolls.push(options),
  addEventListener:(name,callback)=>listeners.set(name,callback),renderSessions(){},visualViewport:null};
 const context=vm.createContext({document,window,localStorage:{getItem:()=>null,setItem(){},removeItem(){}},URLSearchParams,Map,Set,console,roomId:'a',currentSpace:'room',mentionAliases:{todos:'all',atlas:'openclaw',hermes:'hermes',claude:'claude',codex:'codex'},mode:false,seen:new Set(),
  state:{rooms:[a,b],agents:{hermes:{name:'Hermes',platform:'hermes'}}},$:panel,roomRound:()=>null,
  modelLabel:()=>'',notice(){},post:async()=>{throw Error('Unexpected mutation in chat read fixture');},refresh:async()=>{},
  speak:(text,agent)=>spoken.push({text,agent}),requestAnimationFrame:callback=>{frames.push(callback);return frames.length;},
  ResizeObserver:class{constructor(callback){this.callback=callback;observers.push(this);}observe(){}},
  fetch:url=>new Promise(resolve=>requests.push({url:String(url),resolve,done:false})),
 });
 vm.runInContext(source,context,{filename:'public/chat.js'});
 const pending=predicate=>requests.filter(request=>!request.done&&(!predicate||predicate(new URL(request.url,'http://fixture.invalid'))));
 const pageRequest=room=>pending(url=>url.searchParams.get('roomId')===room&&url.searchParams.get('limit')==='40')[0];
 const audioRequest=room=>pending(url=>url.searchParams.get('roomId')===room&&url.searchParams.get('limit')==='80')[0];
 function payload(request){
  const url=new URL(request.url,'http://fixture.invalid'),id=url.searchParams.get('roomId'),messages=histories.get(id),limit=Number(url.searchParams.get('limit')||40);
  const offset=url.searchParams.has('offset')?Number(url.searchParams.get('offset')):Math.max(0,messages.length-limit);
  return {roomId:id,messages:messages.slice(offset,offset+limit),offset,total:messages.length};
 }
 async function resolve(request,data){assert(request,'Expected a pending request');request.done=true;request.resolve({ok:true,json:async()=>data??payload(request)});await settle();}
 function render(id=context.roomId){context.roomId=id;window.renderSessions(context.state.rooms.find(room=>room.id===id));}
 function append(id,role='assistant'){const history=histories.get(id),next=message(id,history.length,role);history.push(next);context.state.rooms.find(room=>room.id===id).messageCount=history.length;return next;}
 function flushFrames(){const batch=frames.splice(0);for(const callback of batch)callback();}
 const articleIds=()=>panel('#messages').children.filter(node=>node.tag==='article').map(node=>node.dataset.messageId);
 return {a,b,context,panel,requests,pending,pageRequest,audioRequest,payload,resolve,render,append,flushFrames,articleIds,scrolls,spoken,frames,observers,histories};
}

// A response for the room we left must never overwrite the selected room.
{
 const f=fixture(125,6);f.render('a');const slowA=f.pageRequest('a');f.render('b');
 await f.resolve(f.pageRequest('b'));f.flushFrames();const shown=f.articleIds(),scrollCount=f.scrolls.length;
 await f.resolve(slowA);f.flushFrames();assert.deepEqual(f.articleIds(),shown);assert.equal(shown.length,6);assert(shown.every(id=>id.startsWith('b-')));assert.equal(f.scrolls.length,scrollCount);
}

// Keep the visible page bounded and stable while the reader browses older text.
{
 const f=fixture(125);f.render();await f.resolve(f.pageRequest('a'));f.flushFrames();assert.equal(f.articleIds().length,40);assert.equal(f.articleIds()[0],'a-85');
 f.panel('#chat-start').click();await f.resolve(f.pageRequest('a'));f.flushFrames();assert.equal(f.articleIds().length,40);assert.equal(f.articleIds()[0],'a-0');
 const shown=f.articleIds(),scrollCount=f.scrolls.length;f.append('a');f.render();await settle();f.flushFrames();
 assert.deepEqual(f.articleIds(),shown);assert.equal(f.scrolls.length,scrollCount);assert.equal(f.pending(url=>url.searchParams.get('limit')==='40').length,0,'New messages must not replace a historical page');
 assert.match(f.panel('#chat-latest').textContent,/86 más/);
}

// Hidden conversations, stale animation frames and detached messages cannot scroll another surface.
{
 const f=fixture();f.render();await f.resolve(f.pageRequest('a'));f.flushFrames();f.scrolls.length=0;
 f.panel('#conversation-view').hidden=true;f.context.chatPosition(f.panel('#chat-end'),true);f.flushFrames();assert.equal(f.scrolls.length,0);
 f.panel('#conversation-view').hidden=false;f.context.chatPosition(f.panel('#chat-end'),true);f.panel('#conversation-view').hidden=true;f.flushFrames();assert.equal(f.scrolls.length,0);
 f.panel('#conversation-view').hidden=false;f.context.chatPosition(f.panel('#chat-end'),true);f.context.roomId='b';f.flushFrames();assert.equal(f.scrolls.length,0);
 f.context.roomId='a';const detached=f.panel('#messages').firstElementChild;f.context.chatPosition(detached);f.panel('#messages').replaceChildren();f.flushFrames();assert.equal(f.scrolls.length,0);
 f.panel('#conversation-view').hidden=true;f.observers.at(-1).callback();f.flushFrames();assert.equal(f.scrolls.length,0,'Streaming changes in hidden chat must not scroll reports/terminal');
}

// A fast reply can be rendered by the send navigation before the state poll sees it.
// It still must be spoken exactly once, independently of which page rendered it first.
{
 const f=fixture(100);f.context.mode=true;f.render();await f.resolve(f.pageRequest('a'));f.flushFrames();assert.deepEqual(f.spoken,[]);
 const reply=f.append('a');f.context.window.chatMessageSent('a');await f.resolve(f.pageRequest('a'));f.flushFrames();
 assert(f.articleIds().includes(reply.id));assert.deepEqual(f.spoken,[],'Rendering must not be the audio trigger');
 f.render();await settle();await f.resolve(f.audioRequest('a'));assert.deepEqual(f.spoken,[{text:reply.text,agent:'hermes'}]);
 f.render();await settle();assert.equal(f.audioRequest('a'),undefined);assert.equal(f.spoken.length,1);
}

// Reading older pages never silences new answers or moves the current page.
{
 const f=fixture(100);f.context.mode=true;f.render();await f.resolve(f.pageRequest('a'));f.flushFrames();
 f.panel('#chat-start').click();await f.resolve(f.pageRequest('a'));f.flushFrames();const shown=f.articleIds(),scrollCount=f.scrolls.length;
 const reply=f.append('a');f.render();await settle();await f.resolve(f.audioRequest('a'));f.flushFrames();
 assert.deepEqual(f.articleIds(),shown);assert.equal(f.scrolls.length,scrollCount);assert.deepEqual(f.spoken,[{text:reply.text,agent:'hermes'}]);
 assert.equal(f.pending(url=>url.searchParams.get('limit')==='40').length,0);
}

// Leaving the room (or disabling voice) while audio data is in flight cancels that response.
for(const cancel of ['room','mode']){
 const f=fixture(100);f.context.mode=true;f.render();await f.resolve(f.pageRequest('a'));f.flushFrames();
 f.panel('#chat-start').click();await f.resolve(f.pageRequest('a'));f.flushFrames();f.append('a');f.render();await settle();const slowAudio=f.audioRequest('a');assert(slowAudio);
 if(cancel==='room'){f.render('b');await f.resolve(f.pageRequest('b'));}else f.context.mode=false;
 await f.resolve(slowAudio);assert.deepEqual(f.spoken,[],cancel+' change must discard late audio');
}

console.log('PASS: stale page responses, bounded pagination, stable history browsing, hidden/stale animation-frame scroll guards, independent fast-reply audio, historical-page audio and late-audio cancellation. No real agents invoked.');
