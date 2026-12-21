import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Classic scripts share the window namespace: a same-name declaration can
// replace the room render hook before the panel captures it.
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
const roomsRendered=[],requests=[];
const context=vm.createContext({state:{agents:{openclaw:{platform:'openclaw'},hermes:{platform:'hermes',officialUrl:'https://hermes.example/'}}},document,Date,console,
  settingsElement(tag,text,cls){const node=new Element(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;},
  renderSessions:room=>roomsRendered.push(room.id),
  fetch:async path=>{requests.push(path);return {ok:true,json:async()=>path.includes('/sessions')
    ?{stats:{total:1},sessions:[{id:'fixture',title:'Fixture session',messageCount:2}]}
    :{adminAvailable:true,version:'fixture',gatewayRunning:true,activeSessions:0,platforms:[]}};},
});
context.window=context;
vm.runInContext(readFileSync(new URL('public/hermes-admin.js',import.meta.url),'utf8'),context);
const room={id:'hermes-room',agentId:'hermes'};
context.renderSessions(room);
assert.deepEqual(roomsRendered,['hermes-room'],'Hermes must preserve the existing room/configuration render hook');
const open=document.querySelector('#hermes-admin-open'),official=document.querySelector('#hermes-official-open');
assert(open&&!open.hidden);assert(official&&!official.hidden);
assert.equal(new URL(official.href).protocol,'https:');
assert.equal(official.target,'_blank');assert(official.rel.split(' ').includes('noopener'));
await open.onclick();
const panel=document.querySelector('#hermes-admin');
const panelText=()=>descendants(panel).map(node=>node.textContent).join('\n');
assert(panel.open);assert(panelText().includes('Administración conectada'));
const healthText=panelText();
context.renderSessions(room);context.renderSessions(room);
assert.deepEqual(roomsRendered,['hermes-room','hermes-room','hermes-room']);
assert.equal(panelText(),healthText,'Room polling must not overwrite the selected Hermes section');
assert.equal(descendants(body).filter(node=>node.id==='hermes-official-open').length,1);
await descendants(panel).find(node=>node.dataset.section==='sessions').onclick();
assert(panelText().includes('Fixture session'));
assert(requests.includes('/api/hermes-admin/sessions?limit=50'));
for(const agentId of ['openclaw','specialist','analyst','codex',null]){
  context.renderSessions({id:'other',agentId});assert(open.hidden);assert(official.hidden);
}
context.renderSessions(room);assert(!open.hidden);assert(!official.hidden);
console.log('PASS: Hermes preserves room hooks, survives room polling, renders sessions, and scopes its official dashboard link.');
