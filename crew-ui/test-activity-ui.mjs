import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Exercise the real renderer with deferred reads, without network or native agents.
class Element {
 constructor(tag='div'){this.tag=tag;this.children=[];this.parentElement=null;this.hidden=false;this.open=false;this.value='';this.textContent='';this.attributes={};this.listeners=new Map();}
 append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}
 replaceChildren(...nodes){for(const node of this.children)node.parentElement=null;this.children=[];this.append(...nodes);}
 setAttribute(name,value){this.attributes[name]=String(value);}
 getAttribute(name){return this.attributes[name]??null;}
 addEventListener(name,listener){const list=this.listeners.get(name)||[];list.push(listener);this.listeners.set(name,list);}
 dispatch(name){for(const listener of this.listeners.get(name)||[])listener({target:this});}
 querySelectorAll(tag){return this.children.flatMap(node=>[...(node.tag===tag?[node]:[]),...node.querySelectorAll(tag)]);}
 closest(tag){for(let node=this;node;node=node.parentElement)if(node.tag===tag)return node;return null;}
 focus(){}
}
const source=readFileSync(new URL('public/native-sessions.js',import.meta.url),'utf8');
const event=(id,title,status='completed')=>({id,agent:'hermes',title,status,details:{result:'Fixture details for '+title}});
async function settle(){for(let i=0;i<10;i++)await Promise.resolve();}
function fixture(){
 const panels=new Map(),reads=[],prior=[];
 const panel=selector=>{if(!panels.has(selector))panels.set(selector,new Element());return panels.get(selector);};
 const disclosure=new Element('details');disclosure.append(new Element('summary'),panel('#tool-history'));
 const a={id:'a',title:'A',agentId:'hermes',activity:[],activityCount:1,activityVersion:'a1'},b={id:'b',title:'B',agentId:'hermes',activity:[],activityCount:1,activityVersion:'b1'};
 const state={rooms:[a,b],agents:{hermes:{platform:'hermes',name:'Hermes'}},pending:[{id:'question',roomId:'a',kind:'question',agent:'hermes',title:'Fixture question',details:{question:'Keep the pending request visible'}}]};
 const context=vm.createContext({document:{querySelector:panel,createElement:tag=>new Element(tag)},state,roomId:'a',window:{renderSessions:room=>prior.push(room.id)},
  activeRounds:()=>[],roomRound:()=>null,post:async()=>{throw Error('Unexpected write');},refresh:async()=>{},notice(){},navigateSpace(){},
  fetch:(url,options)=>new Promise(resolve=>reads.push({url,options,resolve,done:false})),
 });
 vm.runInContext(source,context,{filename:'public/native-sessions.js'});
 const render=(room=a)=>{context.roomId=room.id;context.window.renderSessions(room);};
 const toggle=open=>{disclosure.open=open;disclosure.dispatch('toggle');};
 const pending=()=>reads.filter(read=>!read.done);
 async function resolve(read,room,activity,version=room.activityVersion,status=200){assert(read,'Expected pending activity request');read.done=true;read.resolve({ok:status===200,json:async()=>status===200?{roomId:room.id,activity,activityVersion:version}:{error:'Fixture read failed'}});await settle();}
 const titles=()=>panel('#tool-history').querySelectorAll('summary').map(node=>node.textContent);
 const status=()=>panel('#tool-history').querySelectorAll('p').filter(node=>node.getAttribute('role')==='status').map(node=>node.textContent).join(' ');
 return {a,b,state,context,panel,disclosure,reads,prior,render,toggle,pending,resolve,titles,status};
}

// Polling a closed disclosure does not fetch logs or disturb pending approvals.
{
 const f=fixture();f.render();f.render();f.a.activityVersion='a2';f.render();
 assert.equal(f.reads.length,0);assert.equal(f.panel('#approvals').hidden,false);assert.equal(f.panel('#approvals').querySelectorAll('textarea').length,1);assert.deepEqual(f.prior,['a','a','a']);
 f.toggle(true);assert.equal(f.reads.length,1);assert.equal(f.reads[0].url,'/api/rooms/activity?roomId=a');assert.equal(f.reads[0].options.cache,'no-store');
 f.render();assert.equal(f.reads.length,1,'Deduplicate the in-flight read');
 await f.resolve(f.pending()[0],f.a,[event('step','First step')]);assert.deepEqual(f.titles(),['Hermes · First step · Completado']);
 f.render();f.toggle(false);f.toggle(true);assert.equal(f.reads.length,1,'Cached revision survives reopening');
 const first=f.panel('#tool-history').querySelectorAll('details')[0];first.open=true;
 f.a.activityVersion='a3';f.render();assert.equal(f.reads.length,2);assert.equal(f.panel('#tool-history').querySelectorAll('details')[0].open,true);
 await f.resolve(f.pending()[0],f.a,[event('step','First step updated'),event('next','Next step')]);
 assert.equal(f.panel('#tool-history').querySelectorAll('details')[0].open,true,'Expanded tool details survive revision updates');assert.equal(f.titles().length,2);
 f.toggle(false);f.a.activityVersion='a4';f.render();assert.equal(f.reads.length,2,'A revision while closed stays lazy');f.toggle(true);assert.equal(f.reads.length,3);
}

// A remembered open disclosure stays lazy while its management dialog is closed.
{
 const f=fixture(),dialog=new Element('dialog');dialog.append(f.disclosure);f.disclosure.open=true;
 f.render();f.toggle(true);f.a.activityVersion='a2';f.render();
 assert.equal(f.reads.length,0,'An open disclosure inside a closed dialog must not fetch activity');
 dialog.open=true;f.render();f.render();
 assert.equal(f.reads.length,1,'Opening management and rendering starts one activity read');
 assert.equal(f.reads[0].url,'/api/rooms/activity?roomId=a');
 await f.resolve(f.pending()[0],f.a,[event('visible','Visible management activity')]);
 assert.deepEqual(f.titles(),['Hermes · Visible management activity · Completado']);
 dialog.open=false;f.a.activityVersion='a3';f.render();
 assert.equal(f.reads.length,1,'New activity remains lazy after management is closed');
 dialog.open=true;f.render();assert.equal(f.reads.length,2);
 await f.resolve(f.pending()[0],f.a,[event('reopened','Activity after reopening')]);
 assert.deepEqual(f.titles(),['Hermes · Activity after reopening · Completado']);
}

// A delayed response from a different room or revision cannot overwrite the current logs.
{
 const f=fixture();f.render();f.toggle(true);const slowA=f.pending()[0];f.render(f.b);const fastB=f.pending().find(read=>read!==slowA);
 await f.resolve(fastB,f.b,[event('b-event','Only B')]);await f.resolve(slowA,f.a,[event('a-event','Stale A')]);assert.deepEqual(f.titles(),['Hermes · Only B · Completado']);
 f.b.activityVersion='b2';f.render(f.b);const oldRevision=f.pending()[0];f.b.activityVersion='b3';f.render(f.b);const newRevision=f.pending().find(read=>read!==oldRevision);
 await f.resolve(newRevision,f.b,[event('latest','Current revision')]);await f.resolve(oldRevision,f.b,[event('old','Outdated revision')],'b2');assert.deepEqual(f.titles(),['Hermes · Current revision · Completado']);
}

// A fetch may see a newer revision than the state poll; neither revision causes duplicate reads.
{
 const f=fixture();f.render();f.toggle(true);await f.resolve(f.pending()[0],f.a,[event('ahead','Newer than state')],'a2');
 f.render();assert.equal(f.reads.length,1);f.a.activityVersion='a2';f.render();assert.equal(f.reads.length,1);assert.deepEqual(f.titles(),['Hermes · Newer than state · Completado']);
}

// Read failures remain visible, never retry on every poll, and offer an explicit retry.
{
 const f=fixture();f.render();f.toggle(true);await f.resolve(f.pending()[0],f.a,[],undefined,503);
 assert.match(f.status(),/No se pudo cargar/);const retry=f.panel('#tool-history').querySelectorAll('button').find(button=>button.textContent==='Reintentar');assert(retry);
 f.render();f.render();assert.equal(f.reads.length,1);retry.onclick();assert.equal(f.reads.length,2);
 await f.resolve(f.pending()[0],f.a,[event('recovered','Recovered activity')]);assert.deepEqual(f.titles(),['Hermes · Recovered activity · Completado']);assert.equal(f.panel('#tool-history').querySelectorAll('button').length,0);
}

// The legacy full-state contract still renders inline without issuing a lazy read.
{
 const f=fixture();delete f.a.activityVersion;f.a.activity=[event('legacy','Legacy inline event')];f.render();f.toggle(true);
 assert.equal(f.reads.length,0);assert.deepEqual(f.titles(),['Hermes · Legacy inline event · Completado']);assert.equal(f.panel('#approvals').querySelectorAll('textarea').length,1);
}

console.log('PASS: activity fetched only for open disclosures in visible management dialogs, revision cache/in-flight deduplication, pending approval compatibility, preserved expanded events, stale room/revision responses, visible retry and legacy full-state rendering. No real agents invoked.');
