// Studio UI + new APIs: themes, CSP safety, syntax highlighting, long code folding,
// quote action, inline tool summary, round/relay queue & selective removal,
// in-conversation message search, Codex read-only inspector (zero secrets),
// Kanvas Inicio summary, and Gemini MCP/plugins render bugfix.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,copyFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import vm from 'node:vm';

const readPub=name=>readFileSync(new URL('public/'+name,import.meta.url),'utf8');

// 1) Static CSP & security checks on studio.js, gemini-panel.js, and index.html
const studioSrc=readPub('studio.js'),geminiSrc=readPub('gemini-panel.js'),htmlSrc=readPub('index.html');
assert.doesNotMatch(studioSrc,/innerHTML|outerHTML|insertAdjacentHTML|\b(prompt|alert|confirm)\(/,'studio.js must stay pure DOM and CSP safe');
assert.doesNotMatch(geminiSrc,/\.append\([^)]*\)\.append\(/,'gemini-panel.js must not chain .append().append()');
assert(htmlSrc.includes('src="/studio.js"'),'index.html loads studio.js');
assert(htmlSrc.includes('id="theme-toggle"')&&htmlSrc.includes('id="chat-search-bar"')&&htmlSrc.includes('id="round-queue"'));

// 2) Unit test studio.js against minimal fake DOM
class FakeEl{
 constructor(tag='div'){
  this.tag=tag;this.children=[];this.parent=null;this.hidden=false;this.disabled=false;this.open=false;
  this.value='';this.own='';this.className='';this.id='';this.dataset={};this.attributes={};this.listeners={};
  this.style={setProperty(){}};
  const cls=new Set();
  this.classList={add:n=>{cls.add(n);this._sync(cls);},remove:n=>{cls.delete(n);this._sync(cls);},toggle:(n,on)=>{const b=on===undefined?!cls.has(n):!!on;b?cls.add(n):cls.delete(n);this._sync(cls);return b;},contains:n=>cls.has(n)};
  this._cls=cls;
 }
 _sync(cls){this.className=[...cls].join(' ');}
 get textContent(){return this.tag==='#text'||!this.children.length?this.own:this.children.map(c=>c.textContent).join('');}
 set textContent(v){for(const c of this.children)c.parent=null;this.children=[];this.own=String(v);}
 get childElementCount(){return this.children.filter(c=>c.tag!=='#text').length;}
 append(...nodes){for(const n of nodes){if(n.tag==='#frag'){this.append(...n.children);continue;}n.parent=this;this.children.push(n);}}
 prepend(...nodes){for(const n of [...nodes].reverse()){n.parent=this;this.children.unshift(n);}}
 before(...nodes){if(!this.parent)return;const idx=this.parent.children.indexOf(this);for(const n of nodes)n.parent=this.parent;this.parent.children.splice(idx,0,...nodes);}
 after(...nodes){if(!this.parent)return;const idx=this.parent.children.indexOf(this);for(const n of nodes)n.parent=this.parent;this.parent.children.splice(idx+1,0,...nodes);}
 replaceChildren(...nodes){for(const c of this.children)c.parent=null;this.children=[];this.own='';this.append(...nodes);}
 setAttribute(k,v){this.attributes[k]=String(v);} getAttribute(k){return this.attributes[k]??null;}
 addEventListener(t,fn){(this.listeners[t]||=[]).push(fn);}
 dispatchEvent(e){for(const fn of this.listeners[e.type]||[])fn(e);}
 matches(sel){
  if(sel.startsWith('.'))return this.className.split(/\s+/).includes(sel.slice(1));
  if(sel.startsWith('#'))return this.id===sel.slice(1);
  if(sel.startsWith('['))return this.dataset.section!==undefined;
  return this.tag===sel;
 }
 querySelectorAll(sel){
  if(sel.includes(' > ')){
   const [p,c]=sel.split(' > ');
   return this.querySelectorAll(p).flatMap(node=>node.children.filter(ch=>ch.matches(c)));
  }
  return this.children.flatMap(ch=>[...(ch.matches(sel)?[ch]:[]),...ch.querySelectorAll(sel)]);
 }
 querySelector(sel){return this.querySelectorAll(sel)[0]||null;}
 focus(){} select(){} setSelectionRange(){} showModal(){this.open=true;} close(){this.open=false;}
}
{
 const map=new Map(),storage=new Map(),posts=[],notices=[];
 const $=sel=>{if(!map.has(sel)){const n=new FakeEl();if(sel.startsWith('#'))n.id=sel.slice(1);map.set(sel,n);}return map.get(sel);};
 const dock=$('#chat-dock'),composer=$('#composer');dock.append(composer);
 const doc={
  documentElement:new FakeEl('html'),body:new FakeEl('body'),
  querySelector:$,querySelectorAll:()=>[],
  createElement:t=>new FakeEl(t),createElementNS:(_ns,t)=>new FakeEl(t),
  createTextNode:t=>Object.assign(new FakeEl('#text'),{own:String(t)}),
  createDocumentFragment:()=>new FakeEl('#frag'),
 };
 const win={};
 const room={id:'r1',title:'Sala',agentId:null,closedAt:null};
 const round={roomId:'r1',agent:'claude',done:['openclaw'],queue:['codex'],relayedBy:{codex:'claude'},stopping:false,live:{agent:'claude'}};
 const ctx=vm.createContext({
  document:doc,window:win,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))},
  Event:class{constructor(t){this.type=t;}},URLSearchParams,AbortController,AbortSignal,setTimeout,clearTimeout,requestAnimationFrame:fn=>fn(),
  state:{rooms:[room],agents:{openclaw:{name:'Atlas',platform:'openclaw',available:true},claude:{name:'Claude Code',platform:'claude',available:true},codex:{name:'OpenAI / Codex',platform:'codex',available:true}}},
  roomId:'r1',currentSpace:'room',selected:new Set(['openclaw','claude']),mentionAliases:{atlas:'openclaw',claude:'claude',codex:'codex',todos:'all'},
  roomRound:id=>id==='r1'?round:null,post:async(p,b)=>{posts.push([p,b]);return {ok:true};},refresh:async()=>{},render(){},notice:t=>notices.push(t),fetch:async()=>({ok:false,json:async()=>({})}),
 });
 vm.runInContext(studioSrc,ctx,{filename:'public/studio.js'});
 // Theme cycle
 assert.equal(doc.documentElement.dataset.theme,'obsidian');
 $('#theme-toggle').onclick();assert.equal(doc.documentElement.dataset.theme,'graphite');assert.equal(storage.get('crew-theme'),'graphite');
 $('#theme-toggle').onclick();assert.equal(doc.documentElement.dataset.theme,'light');
 $('#theme-toggle').onclick();assert.equal(doc.documentElement.dataset.theme,'obsidian');
 // Message enhancement: sigil + tools summary + quote button + syntax highlight + long code fold
 const msgBox=new FakeEl('article');
 const author=new FakeEl('div');author.className='author';author.textContent='Claude Code';
 const text=new FakeEl('div');text.className='text md';
 const codeBox=new FakeEl('div');codeBox.className='md-code';
 const codeHead=new FakeEl('div');codeHead.className='md-code-head';
 const lang=new FakeEl('span');lang.className='md-lang';lang.textContent='js';
 const copyBtn=new FakeEl('button');copyBtn.className='md-copy';copyBtn.textContent='Copiar';
 codeHead.append(lang,copyBtn);
 const pre=new FakeEl('pre'),code=new FakeEl('code');
 const sampleCode=Array.from({length:32},(_,i)=>i===0?'const answer = "ok"; // hi':'const v'+i+' = '+i+';').join('\n');
 code.textContent=sampleCode;pre.append(code);codeBox.append(codeHead,pre);text.append(codeBox);
 const actions=new FakeEl('div');actions.className='message-actions';
 const msgCopy=new FakeEl('button');msgCopy.className='message-copy';msgCopy.textContent='Copiar';actions.append(msgCopy);
 msgBox.append(author,text,actions);
 win.studioEnhanceMessage(msgBox,{id:'m1',role:'assistant',agent:'claude',agentName:'Claude Code',text:'Resultado verificado',run:{durationMs:8400,tools:[{name:'Read',status:'completed'},{name:'Bash',status:'completed'}]}},room);
 assert(author.querySelector('.agent-sigil'),'Agent SVG sigil inserted');
 assert(msgBox.querySelector('.msg-tools-summary'),'Inline tool run summary inserted');
 assert.match(msgBox.querySelector('.msg-tools-summary').textContent,/2 herramientas usadas · 8 s/);
 assert.equal(code.textContent,sampleCode,'Syntax highlighting preserves exact code text');
 assert(code.querySelectorAll('.tok-kw').length>=1,'Keywords highlighted');
 assert(code.querySelectorAll('.tok-str').length>=1,'Strings highlighted');
 assert(code.querySelectorAll('.tok-com').length>=1,'Comments highlighted');
 assert(pre.classList.contains('md-code-collapsed'),'Long code (>28 lines) collapsed by default');
 const foldBtn=codeHead.querySelector('.md-fold');assert(foldBtn);foldBtn.onclick();assert(!pre.classList.contains('md-code-collapsed'));
 // Quote action populates draft
 const quoteBtn=actions.querySelector('.message-quote');assert(quoteBtn);
 quoteBtn.onclick();assert.match($('#draft').value,/Sobre lo que dijo Claude Code/);
 // Round & relay queue visualizer + selective removal
 win.studioRenderRound(room);
 const qEl=$('#round-queue');assert.equal(qEl.hidden,false);
 assert.match(qEl.textContent,/Atlas/);assert.match(qEl.textContent,/Claude Code/);assert.match(qEl.textContent,/relevo de Claude Code/);
 const rmBtn=qEl.querySelector('.round-step-remove');assert(rmBtn);
 await rmBtn.onclick();
 assert.equal(JSON.stringify(posts[0]),JSON.stringify(['/api/queue/remove',{roomId:'r1',agent:'codex'}]));
}

// 3) Server API integration tests: in-room message search, Codex panel (no secrets), Kanvas summary, dynamic unavailable error
const dir=mkdtempSync(join(tmpdir(),'crew-studio-test-'));
try{
 const fakeHome=join(dir,'home');
 mkdirSync(join(fakeHome,'.codex','skills','review-code'),{recursive:true});
 writeFileSync(join(fakeHome,'.codex','skills','review-code','SKILL.md'),'---\nname: review-code\ndescription: Revision segura\n---\n');
 writeFileSync(join(fakeHome,'.codex','AGENTS.md'),'# Reglas Codex');
 writeFileSync(join(fakeHome,'.codex','config.toml'),[
  'model = "gpt-6.1-sol"',
  'approval_policy = "never"',
  'sandbox_mode = "danger-full-access"',
  '[mcp_servers.docs]',
  'command = "/usr/bin/mcp-docs"',
  'args = ["--token", "SUPER-SECRET-TOKEN"]',
  '[mcp_servers.remote]',
  'url = "https://example.test/mcp?secret=NO-LEAK"',
 ].join('\n'));
 mkdirSync(join(dir,'adapters'),{recursive:true});for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(new URL(file,import.meta.url),join(dir,file));
 mkdirSync(join(dir,'public'),{recursive:true});
 copyFileSync(new URL('public/studio.js',import.meta.url),join(dir,'public','studio.js'));
 const boardId='11111111-1111-4111-8111-111111111111';
 mkdirSync(join(dir,'data','boards',boardId),{recursive:true});
 writeFileSync(join(dir,'data','boards',boardId,'kanvas.json'),JSON.stringify({
  title:'Proyecto Alpha',
  tasks:[
   {id:'t1',title:'Revisar diseño nuevo',state:'review',assignee:'claude'},
   {id:'t2',title:'Implementar tema claro',state:'doing',assignee:'codex'},
   {id:'t3',title:'Pendiente menor',state:'todo',assignee:''},
  ],
 }));
 writeFileSync(join(dir,'data','rooms.json'),JSON.stringify({requests:[],rooms:[
  {id:'r-search',title:'Sala búsqueda',createdAt:1000,closedAt:null,agentId:null,messages:[
   {id:'m1',role:'user',text:'Hablemos del diseño Obsidian Observatory',time:1001},
   {id:'m2',role:'assistant',agent:'claude',agentName:'Claude Code',text:'Me parece genial usar elevación tonal y tema claro.',time:1002},
   {id:'m3',role:'assistant',agent:'gemini',agentName:'Gemini',text:'También añadimos Obsidian en la cabecera.',time:1003},
  ]},
 ]}));
 const base='http://127.0.0.1:4377',headers={'Tailscale-User-Login':'fixture-owner',Origin:base};
 const child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,HOME:fakeHome,PORT:'4377',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',LAB_OWNER:'fixture-owner'},stdio:'ignore'});
 try{
  let st;for(let i=0;i<60;i++){try{st=await(await fetch(base+'/api/state',{headers})).json();break;}catch{await new Promise(r=>setTimeout(r,100));}}
  assert(st?.csrf,'Server booted');
  // studio.js served
  assert.equal((await fetch(base+'/studio.js',{headers})).status,200);
  // In-conversation message search
  assert.equal((await fetch(base+'/api/rooms/messages/search?roomId=r-search&q=obsidian')).status,401);
  const sRes=await fetch(base+'/api/rooms/messages/search?roomId=r-search&q=obsidian',{headers});
  assert.equal(sRes.status,200);
  const sJson=await sRes.json();
  assert.equal(sJson.total,2);assert.deepEqual(sJson.matches.map(m=>m.id),['m3','m1']);
  assert.match(sJson.matches[0].snippet,/Obsidian/);
  // Codex read-only inspector — zero secret leakage
  const cxRes=await fetch(base+'/api/codex/panel',{headers});
  assert.equal(cxRes.status,200);
  const cxJson=await cxRes.json();
  assert.equal(cxJson.available,true);assert.equal(cxJson.config.model,'gpt-6.1-sol');
  assert.equal(cxJson.skills[0].name,'review-code');assert.equal(cxJson.rules[0].name,'AGENTS.md');
  assert.deepEqual(cxJson.mcp,[{name:'docs',transport:'stdio'},{name:'remote',transport:'http'}]);
  assert(!JSON.stringify(cxJson).includes('SUPER-SECRET-TOKEN'));assert(!JSON.stringify(cxJson).includes('NO-LEAK'));
  // Boards summary for Inicio
  const bRes=await fetch(base+'/api/boards/summary',{headers});
  assert.equal(bRes.status,200);
  const bJson=await bRes.json();
  assert.equal(bJson.available,true);assert.equal(bJson.boardsCount,1);
  assert.equal(bJson.doingCount,1);assert.equal(bJson.todoCount,1);
  assert.equal(bJson.reviewTasks.length,1);assert.equal(bJson.reviewTasks[0].title,'Revisar diseño nuevo');
  // Selective queue remove auth/CSRF + validation
  assert.equal((await fetch(base+'/api/queue/remove',{method:'POST',headers,body:JSON.stringify({roomId:'r-search',agent:'codex'})})).status,403);
  const qRes=await fetch(base+'/api/queue/remove',{method:'POST',headers:{...headers,'X-Crew-CSRF':st.csrf,'Content-Type':'application/json'},body:JSON.stringify({roomId:'r-search',agent:'codex'})});
  assert.equal(qRes.status,200);
 }finally{child.kill();}
}finally{rmSync(dir,{recursive:true,force:true});}

console.log('PASS: studio themes, CSP safety, sigils, tool summary, syntax highlight/fold, quote, round/relay queue remove, in-chat message search, Codex read-only panel (zero secrets) and Kanvas Inicio summary.');
