import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('public/sessions.js',import.meta.url),'utf8');
const historySource=source.slice(source.indexOf('let historyRenderKey='),source.indexOf('function historyNotice'));
function node(tag){return {tag,children:[],text:'',get textContent(){return this.text+this.children.map(child=>child.textContent).join('');},set textContent(value){this.text=value;this.children=[];},append(...children){this.children.push(...children);},replaceChildren(...children){this.text='';this.children=children;},setAttribute(){}};}
const list=node('div'),elements={'#history-search':{value:''},'#history-scope':node('p'),'#history-list':list,'#record':{disabled:false}};
const rooms=[
 {id:'a',title:'Proyecto Nébula',agentId:null,messages:[],messageCount:260,lastMessageId:'m259',lastMessageAt:1700000000000},
 {id:'b',title:'Proyecto Cometa',agentId:null,messages:[],messageCount:8,lastMessageAt:1700000000001},
 {id:'direct',title:'Personal',agentId:'hermes',messages:[{id:'one',time:1700000000002,text:'Legacy message'}]},
 {id:'promoted',title:'Trasladada',agentId:null,historyAgentId:'hermes',messages:[],messageCount:41,lastMessageAt:1700000000003},
];
const timers=new Map(),requests=[];let nextTimer=0,confirmation='';
const context=vm.createContext({
 state:{rooms,agents:{hermes:{name:'Hermes'}}},currentSpace:'room',roomId:'elsewhere',recorder:null,
 $:selector=>elements[selector],document:{createElement:node},activeRounds:()=>[],roomRound:()=>null,
 selectSession(){},renameSession(){},confirm(text){confirmation=text;return false;},
 setTimeout(callback,delay){assert.equal(delay,250);const id=++nextTimer;timers.set(id,callback);return id;},clearTimeout(id){timers.delete(id);},
 fetch(url){return new Promise((resolve,reject)=>requests.push({url,resolve,reject}));},
});
vm.runInContext("function visibleRooms(){return state.rooms.filter(r=>currentSpace==='room'?!r.agentId:r.agentId===currentSpace||r.historyAgentId===currentSpace&&!r.agentId);}",context);
vm.runInContext(historySource,context);
const render=()=>vm.runInContext('renderHistory()',context);
const query=value=>{elements['#history-search'].value=value;render();};
const flush=()=>{const pending=[...timers.values()];timers.clear();return pending.map(callback=>callback());};
const respond=(request,roomIds)=>request.resolve({ok:true,json:async()=>({roomIds})});
const titles=()=>list.children.filter(child=>child.tag==='article').map(card=>card.children[0].children[0].textContent);

render();assert.deepEqual(titles(),['Proyecto Nébula','Proyecto Cometa','Trasladada']);assert.match(list.children[0].children[0].children[1].textContent,/260 mensajes/);assert(!list.children[0].children[0].children[1].textContent.includes('Sin mensajes'));
query('ar');query('ARCHIVE_NEEDLE');assert.equal(timers.size,1,'typing is debounced');assert.equal(requests.length,0);assert.match(list.textContent,/Buscando/);
let [first]=flush();assert.equal(requests.length,1);assert.equal(requests[0].url,'/api/rooms/search?q=archive_needle');respond(requests[0],['a']);await first;assert.deepEqual(titles(),['Proyecto Nébula'],'remote history result appears despite compact messages being empty');
// A later query finishes first. The earlier answer must never overwrite it.
query('nebula');const [older]=flush();query('cometa');const [newer]=flush();respond(requests[2],['b']);await newer;assert.deepEqual(titles(),['Proyecto Cometa']);respond(requests[1],['a']);await older;assert.deepEqual(titles(),['Proyecto Cometa']);
// The result IDs come from the whole database, but the local space filter still applies.
query('shared-match');const [scoped]=flush();context.currentSpace='hermes';respond(requests[3],['a','direct','promoted']);await scoped;assert.deepEqual(titles(),['Personal','Trasladada']);assert.match(list.children[0].children[0].children[1].textContent,/1 mensajes/,'legacy full snapshots retain count fallback');assert.match(list.children[1].children[0].children[1].textContent,/41 mensajes/);
// Server and connection errors remain visible and offer an actual retry.
query('server-error');const [failed]=flush();requests[4].resolve({ok:false,json:async()=>({error:'No se puede consultar el historial ahora.'})});await failed;assert.match(list.textContent,/No se puede consultar/);assert(!list.textContent.includes('No hay sesiones'));assert.equal(list.children[1].textContent,'Reintentar búsqueda');
list.children[1].onclick();const [retry]=flush();assert.equal(requests.length,6);respond(requests[5],['direct']);await retry;assert.deepEqual(titles(),['Personal']);
query('offline');const [offline]=flush();requests[6].reject(Error('Failed to fetch'));await offline;assert.match(list.textContent,/No se pudo conectar/);assert(!list.textContent.includes('No hay sesiones'));
// Clearing search invalidates in-flight results and restores the entire current space.
query('late');const [late]=flush();query('');assert.deepEqual(titles(),['Personal','Trasladada']);respond(requests[7],[]);await late;assert.deepEqual(titles(),['Personal','Trasladada']);
query('no-match');const [empty]=flush();respond(requests[8],[]);await empty;assert.equal(list.textContent,'No hay sesiones que coincidan.');
// New messages invalidate cached search results, even when no history is downloaded.
context.currentSpace='room';query('new-word');const [before]=flush();respond(requests[9],[]);await before;rooms[0].messageCount=261;rooms[0].lastMessageId='m260';render();assert.match(list.textContent,/Buscando/);const [after]=flush();respond(requests[10],['a']);await after;assert.deepEqual(titles(),['Proyecto Nébula']);assert.match(list.textContent,/261 mensajes/);
const deleteSource=source.slice(source.indexOf('async function deleteSession'),source.indexOf('window.renderSessions='));vm.runInContext(deleteSource,context);await vm.runInContext('deleteSession(state.rooms[0])',context);assert.match(confirmation,/261 mensajes/,'delete confirmation uses total rather than the empty compact page');
console.log('PASS: debounced full-history search with compact state, latest-query wins, scope filtering, legacy metadata fallback, visible errors/retry, clear invalidates pending response, new messages refresh results and delete confirms total count.');
