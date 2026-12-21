import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

class Element {
  constructor(tag='div'){this.tag=tag;this.children=[];this.hidden=false;this.value='';this.textContent='';}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}
  focus(){}
  querySelectorAll(tag){return this.children.flatMap(n=>[...(n.tag===tag?[n]:[]),...n.querySelectorAll(tag)]);}
}
const panels=new Map();
const document={createElement:tag=>new Element(tag),querySelector:id=>{
  if(!panels.has(id))panels.set(id,new Element());return panels.get(id);
}};
const a={id:'a',agentId:'hermes'},b={id:'b',agentId:null};
const state={active:null,rooms:[a,b],agents:{hermes:{platform:'hermes',name:'Hermes'}},pending:[
  {id:'q',kind:'question',agent:'hermes',roomId:'a',title:'Continue?',details:{question:'Continue?'}},
]};
const calls=[],navigation=[];
const context=vm.createContext({document,state,window:{},post:async(...args)=>calls.push(args),refresh:async()=>{},notice(){},navigateSpace:async(...args)=>navigation.push(args)});
vm.runInContext(readFileSync(new URL('public/concurrency.js',import.meta.url),'utf8'),context);
vm.runInContext(readFileSync(new URL('public/native-sessions.js',import.meta.url),'utf8'),context);
const render=room=>context.renderNativeSession(room);
const panel=()=>document.querySelector('#approvals');
render(a);
assert.equal(panel().hidden,false,'Background question must be visible without an active turn');
const input=panel().querySelectorAll('textarea')[0];assert(input);input.value='Draft retained';input.oninput();
state.pending.push({id:'p',roomId:'a',kind:'approval',agent:'hermes',title:'Approve fixture'});
render(a);assert.equal(panel().querySelectorAll('textarea')[0].value,'Draft retained');
await panel().querySelectorAll('button').find(b=>b.textContent==='Enviar respuesta').onclick();
assert.equal(calls[0][0],'/api/questions');assert.equal(calls[0][1].roomId,'a');assert.equal(calls[0][1].answer,'Draft retained');
await panel().querySelectorAll('button').find(b=>b.textContent==='Aprobar una vez').onclick();
assert.equal(calls[1][0],'/api/approvals');assert.equal(calls[1][1].id,'p');
render(b);assert.equal(panel().querySelectorAll('textarea').length,0);
await panel().querySelectorAll('button')[0].onclick();
assert.deepEqual(navigation,[['hermes','hermes','a']]);
state.active={roomId:'a',approvals:[state.pending[0]]};render(a);
assert.equal(panel().querySelectorAll('textarea').length,1,'Do not duplicate foreground requests');
state.pending=[];state.active=null;render(a);assert.equal(panel().hidden,true);
console.log('PASS: background questions/approvals, exact room navigation, draft retention, deduplication and resolution.');
