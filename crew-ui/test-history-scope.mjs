import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const rooms=[
 {id:'direct',title:'Directa',agentId:'hermes',closedAt:null,messages:[]},
 {id:'future',title:'Promovida nueva',agentId:null,historyAgentId:'hermes',promotedFromAgent:'hermes',closedAt:null,messages:[]},
 {id:'legacy',title:'Promovida anterior',agentId:null,promotedFromAgent:'hermes',closedAt:null,messages:[]},
 {id:'shared',title:'Sala original',agentId:null,closedAt:null,messages:[]},
];
const elements={
 '#record':{disabled:false},
 '#session-history':{close(){this.closed=true;}},
 '#draft':{value:''},
 '#title':{scrollIntoView(){}},
};
const context=vm.createContext({state:{rooms},document:{querySelector:selector=>elements[selector]},localStorage:{getItem(){return '';}}});
const appPrefix=readFileSync(new URL('public/app.js',import.meta.url),'utf8').split('let state=')[0];
vm.runInContext(appPrefix,context);
assert.deepEqual(vm.runInContext("currentSpace='hermes';visibleRooms().map(r=>r.id)",context),['direct','future']);
assert.equal(vm.runInContext("roomScopeSuffix(state.rooms.find(r=>r.id==='future'))",context),' · en sala');
assert.deepEqual(vm.runInContext("currentSpace='room';visibleRooms().map(r=>r.id)",context),['future','legacy','shared']);

const navigation=[];
Object.assign(context,{
 roomId:'direct',renderKey:'old',recorder:null,localStorage:{getItem(){return '';}},
 window:{speechSynthesis:{cancel(){}}},render(){},notice(){},
 navigateSpace:async(...args)=>navigation.push(args),
});
const sessionsPrefix=readFileSync(new URL('public/sessions.js',import.meta.url),'utf8').split('let historyRenderKey=')[0];
vm.runInContext(sessionsPrefix,context);
vm.runInContext("currentSpace='hermes'",context);
vm.runInContext("selectSession('future')",context);
assert.deepEqual(navigation,[['room',null,'future']]);
assert.equal(elements['#session-history'].closed,true);

// Origin-history links must not offer deleting the shared room; Sala and direct entries keep Borrar.
const node=tag=>({tag,children:[],textContent:'',append(...c){this.children.push(...c);},replaceChildren(){this.children=[];},setAttribute(){}});
const list=node('div');
Object.assign(elements,{'#history-search':{value:''},'#history-scope':{},'#history-list':list});
Object.assign(context.document,{createElement:node});
Object.assign(context,{state:{rooms,agents:{hermes:{name:'Hermes'}}},activeRounds:()=>[],roomRound:()=>null});
const historySource=readFileSync(new URL('public/sessions.js',import.meta.url),'utf8');
vm.runInContext(historySource.slice(historySource.indexOf('let historyRenderKey='),historySource.indexOf('function historyNotice')),context);
const buttonsFor=space=>{vm.runInContext(`currentSpace='${space}';historyRenderKey='';renderHistory()`,context);return Object.fromEntries(list.children.map(card=>[card.children[0].children[0].textContent,card.children[1].children.map(b=>b.textContent)]));};
assert.deepEqual(buttonsFor('hermes'),{'Directa':['Cambiar nombre','Borrar'],'Promovida nueva':['Cambiar nombre']});
assert.deepEqual(buttonsFor('room')['Promovida nueva'],['Cambiar nombre','Borrar']);
console.log('PASS: future promotions stay in the origin history, legacy promotions stay unchanged, origin links open the shared room, and origin links cannot delete the shared room.');
