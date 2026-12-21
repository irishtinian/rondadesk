import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

class Element {
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.attributes={};this.hidden=false;this.textContent='';}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
  after(node){node.parent=this.parent;this.parent.children.splice(this.parent.children.indexOf(this)+1,0,node);}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  setAttribute(name,value){this.attributes[name]=value;}
  querySelectorAll(selector){return this.children.flatMap(node=>[...(selector==='[data-section]'&&node.dataset.section?[node]:[]),...node.querySelectorAll(selector)]);}
  showModal(){this.open=true;}
  close(){this.open=false;}
}
const body=new Element('body'),intro=new Element('section');intro.id='space-intro';body.append(intro);
const descendants=node=>[node,...node.children.flatMap(descendants)];
const document={body,createElement:tag=>new Element(tag),querySelector:selector=>descendants(body).find(node=>node.id===selector.slice(1))||null};
const roomsRendered=[];
const context=vm.createContext({state:{agents:{openclaw:{platform:'openclaw'},specialist:{platform:'openclaw'},hermes:{platform:'hermes',officialUrl:'https://hermes.example/'}}},document,Date,console,confirm:()=>false,
  settingsElement(tag,text,cls){const node=new Element(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;},
  renderSessions:room=>roomsRendered.push(room.id),
  post:async()=>({}),
});
context.window=context;
vm.runInContext(readFileSync(new URL('public/openclaw-panel.js',import.meta.url),'utf8'),context);

const room={id:'openclaw-room',agentId:'openclaw'};
context.renderSessions(room);
const control=document.querySelector('#claw-open'),official=document.querySelector('#openclaw-official-open');
assert(control&&!control.hidden);assert(official&&!official.hidden);
assert.equal(official.href,'http://127.0.0.1:18789/');
assert.equal(official.target,'_blank');assert(official.rel.split(' ').includes('noopener'));
assert.equal(official.textContent,'Abrir dashboard oficial de OpenClaw');
context.renderSessions(room);context.renderSessions(room);
assert.deepEqual(roomsRendered,['openclaw-room','openclaw-room','openclaw-room']);
assert.equal(descendants(body).filter(node=>node.id==='openclaw-official-open').length,1);
for(const agentId of ['hermes','analyst','codex',null]){
  context.renderSessions({id:'other',agentId});assert(official.hidden);
}
context.renderSessions({id:'specialist-room',agentId:'specialist'});assert(!control.hidden);assert(!official.hidden);
context.renderSessions(room);assert(!official.hidden);
console.log('PASS: OpenClaw preserves room hooks and scopes its official dashboard link.');
