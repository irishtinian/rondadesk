// Modelos en la interfaz: chip de la cabecera, hoja «Modelo de <agente>» y hoja «Nueva sesión».
// concurrency.js + native-sessions.js sobre un DOM falso. Sin navegador, puertos, datos reales ni agentes.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

let focused=null;
class Element{
 constructor(tag='div'){this.tag=tag;this.children=[];this.hidden=false;this.disabled=false;this.open=false;this.value='';this.textContent='';this.className='';this.attributes={};}
 append(...nodes){this.children.push(...nodes);} replaceChildren(...nodes){this.children=nodes;}
 setAttribute(name,value){this.attributes[name]=String(value);} getAttribute(name){return this.attributes[name]??null;}
 addEventListener(){} closest(){return null;} querySelectorAll(tag){return this.children.flatMap(node=>[...(node.tag===tag?[node]:[]),...node.querySelectorAll(tag)]);}
 focus(){focused=this;} select(){}
 showModal(){this.open=true;} close(){if(!this.open)return;this.open=false;this.onclose?.({type:'close'});}
}
const elements=new Map(),$=selector=>{if(!elements.has(selector))elements.set(selector,new Element());return elements.get(selector);};
const document={createElement:tag=>new Element(tag),querySelector:$};
const agents={claude:{name:'Claude Code',platform:'claude'},hermes:{name:'Vega',platform:'hermes'},mudo:{name:'Sin opciones',platform:'otro'}};
const modelOptions={checkedAt:'fixture',defaults:{},claude:[{value:'fable[1m]',label:'Fable 5.2'},{value:'opus',label:'Opus 5.5'},{value:'sonnet',label:'Sonnet 5.5'}],hermes:[{value:'grok',label:'Grok 4.6',provider:'xai'}]};
const privateRoom={id:'p',title:'Privada',agentId:'claude',closedAt:null},sala={id:'s',title:'Sala',agentId:null,closedAt:null},mute={id:'m',title:'Sin opciones',agentId:'mudo',closedAt:null};
const state={rooms:[privateRoom,sala,mute],agents,modelOptions,modelDefaults:{},rounds:[],pending:[]};
const posts=[],notices=[];let failNext=null,refreshes=0;
// Servidor falso: aplica el cambio al estado como haría /api/state tras el POST.
const post=async(path,data)=>{
 posts.push([path,data]);if(failNext){const message=failNext;failNext=null;throw Error(message);}
 if(path==='/api/rooms/model'){const room=state.rooms.find(item=>item.id===data.roomId);room.models={...room.models,[data.agent]:data.model};}
 if(path==='/api/models/default'){const next={...state.modelDefaults};if(data.model)next[data.agent]=data.model;else delete next[data.agent];state.modelDefaults=next;}
 return {ok:true};
};
const context=vm.createContext({document,state,window:{},post,roomId:'p',refresh:async()=>{refreshes++;context.renderNativeSession(state.rooms.find(room=>room.id===context.roomId));},notice:text=>notices.push(text),navigateSpace:async()=>{}});
for(const file of ['concurrency.js','native-sessions.js'])vm.runInContext(readFileSync(new URL('public/'+file,import.meta.url),'utf8'),context,{filename:'public/'+file});
const run=code=>vm.runInContext(code,context),show=id=>{context.roomId=id;context.renderNativeSession(state.rooms.find(room=>room.id===id));};
// Los objetos creados dentro del contexto VM tienen otro prototipo: se comparan por su JSON.
const same=(actual,expected)=>assert.equal(JSON.stringify(actual),JSON.stringify(expected));
const settle=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));};
const chip=$('#model-chip'),sheet=$('#model-sheet'),list=$('#model-sheet-list');
const texts=node=>[node.textContent,...node.children.flatMap(texts)].filter(Boolean);
// El chip se pinta en dos tramos (prefijo «Predeterminado» y nombre del modelo).
const chipText=()=>chip.children.map(node=>node.textContent).join('');
const groups=()=>list.children,rows=(group=0)=>groups()[group].children.filter(node=>node.className==='model-row');
const option=(label,group=0)=>rows(group).find(row=>texts(row.children[0])[0]===label)?.children[0],action=(label,group=0)=>rows(group).find(row=>texts(row.children[0])[0]===label)?.children[1];
const checked=(group=0)=>rows(group).filter(row=>row.children[0].attributes['aria-checked']==='true').map(row=>texts(row.children[0])[0]);
const selectOf=name=>$('#session-models').querySelectorAll('select').find(select=>select.attributes['aria-label']==='Modelo de '+name);

// --- Chip ---
show('p');
assert.equal(chip.hidden,false);assert.equal(chipText(),'Predeterminado','Sin modelo ni defecto: solo «Predeterminado»');assert.equal(chip.className,'model-chip-plain','Sin nombre de modelo: la cabecera compacta lo retira');
assert.equal(chip.attributes['aria-label'],'Modelo elegido para Claude Code: Predeterminado. Cambiar modelo');
state.modelDefaults={claude:'opus'};show('p');assert.equal(chipText(),'Predeterminado · Opus 5.5','Muestra el defecto efectivo del usuario');assert.equal(chip.className,'');assert.deepEqual(chip.children.map(node=>node.className),['model-chip-prefix','model-chip-name']);
state.modelDefaults={};modelOptions.defaults={claude:'sonnet'};show('p');assert.equal(chipText(),'Predeterminado · Sonnet 5.5','Sin defecto del usuario, el del fichero de opciones');
state.modelDefaults={claude:'retirado'};show('p');assert.equal(chipText(),'Predeterminado · Sonnet 5.5','Un defecto fuera de las opciones no se muestra');
modelOptions.defaults={};state.modelDefaults={};privateRoom.models={claude:'fable[1m]'};show('p');assert.equal(chipText(),'Fable 5.2');assert.deepEqual(chip.children.map(node=>node.className),['model-chip-name']);
assert.doesNotMatch(chipText()+chip.title+chip.attributes['aria-label'],/Modelo real/,'El chip es el modelo elegido, no el usado');
show('s');assert.equal(chipText(),'Modelos');assert.equal(chip.hidden,false);
show('m');assert.equal(chip.hidden,true,'Sin opciones verificadas no hay chip');
privateRoom.models=undefined;

// --- Hoja en una conversación privada ---
show('p');chip.onclick();
assert.equal(sheet.open,true);assert.equal($('#model-sheet-title').textContent,'Modelo de Claude Code');assert.equal(groups().length,1);
assert.equal(groups()[0].attributes.role,'radiogroup');assert.deepEqual(rows().map(row=>texts(row.children[0])[0]),['Predeterminado del agente','Fable 5.2','Opus 5.5','Sonnet 5.5']);
assert.deepEqual(checked(),['Predeterminado del agente']);assert.equal(focused,option('Predeterminado del agente'),'El foco entra en la opción marcada');
assert.deepEqual(texts(option('Predeterminado del agente')),['Predeterminado del agente','Lo decide el propio agente']);
assert.equal(rows()[0].children.length,1,'«Predeterminado del agente» no tiene acción secundaria');assert.equal(action('Opus 5.5').textContent,'Usar siempre');
assert.equal($('#model-sheet-lock').hidden,true);
// Elegir: mismo POST y mismo aviso que el <select>, que refleja el cambio.
await option('Opus 5.5').onclick();await settle();
same(posts.at(-1),['/api/rooms/model',{roomId:'p',agent:'claude',model:'opus'}]);assert.equal(notices.at(-1),'Modelo guardado para el próximo turno de esta sesión.');
assert.equal($('#model-sheet-status').textContent,'Modelo guardado para el próximo turno de esta sesión.');
assert.deepEqual(checked(),['Opus 5.5']);assert.equal(chipText(),'Opus 5.5');assert.equal(selectOf('Claude Code').value,'opus');assert.equal(focused,option('Opus 5.5'));
// Flechas entre opciones del grupo.
let prevented=0;groups()[0].onkeydown({key:'ArrowDown',target:option('Opus 5.5'),preventDefault(){prevented++;}});assert.equal(focused,option('Sonnet 5.5'));
groups()[0].onkeydown({key:'ArrowDown',target:option('Sonnet 5.5'),preventDefault(){prevented++;}});assert.equal(focused,option('Predeterminado del agente'));
groups()[0].onkeydown({key:'ArrowUp',target:option('Predeterminado del agente'),preventDefault(){prevented++;}});assert.equal(focused,option('Sonnet 5.5'));
groups()[0].onkeydown({key:'a',target:option('Sonnet 5.5'),preventDefault(){prevented++;}});assert.equal(prevented,3);
// El <select> de Opciones sigue funcionando y la hoja lo refleja.
const select=selectOf('Claude Code');select.value='sonnet';await select.onchange();await settle();
assert.deepEqual(checked(),['Sonnet 5.5']);assert.equal(chipText(),'Sonnet 5.5');
// «Usar siempre»: POST del defecto, marca «Predeterminado» y acción inversa; la sesión con modelo propio no cambia.
await action('Fable 5.2').onclick();await settle();
same(posts.at(-1),['/api/models/default',{agent:'claude',model:'fable[1m]'}]);assert.deepEqual(privateRoom.models,{claude:'sonnet'});assert.deepEqual(checked(),['Sonnet 5.5']);
assert.deepEqual(texts(option('Fable 5.2')),['Fable 5.2','Predeterminado']);assert.equal(action('Fable 5.2').textContent,'Quitar como predeterminado');assert.equal(action('Opus 5.5').textContent,'Usar siempre');
assert.deepEqual(texts(option('Predeterminado del agente')),['Predeterminado del agente','Ahora: Fable 5.2']);assert.equal(focused,action('Fable 5.2'));
assert.match(notices.at(-1),/^Fable 5\.2 queda como predeterminado de Claude Code\./);assert.equal(chipText(),'Sonnet 5.5');
assert.deepEqual(selectOf('Claude Code').children.map(item=>item.textContent)[0],'Predeterminado del agente · Fable 5.2');
// Volver a «Predeterminado»: el chip enseña el defecto efectivo.
await option('Predeterminado del agente').onclick();await settle();assert.equal(chipText(),'Predeterminado · Fable 5.2');assert.equal(selectOf('Claude Code').value,'');
// «Quitar como predeterminado».
await action('Fable 5.2').onclick();await settle();
same(posts.at(-1),['/api/models/default',{agent:'claude',model:''}]);assert.deepEqual(state.modelDefaults,{});assert.equal(action('Fable 5.2').textContent,'Usar siempre');assert.deepEqual(texts(option('Fable 5.2')),['Fable 5.2']);
assert.equal(focused,action('Fable 5.2'));assert.equal(notices.at(-1),'Fable 5.2 ya no es el predeterminado de Claude Code.');assert.equal(chipText(),'Predeterminado');
// Un error del servidor se muestra y no cambia nada.
failNext='Retoma la sesión o espera a que termine el turno.';await option('Opus 5.5').onclick();await settle();
assert.equal($('#model-sheet-status').textContent,'Retoma la sesión o espera a que termine el turno.');assert.deepEqual(checked(),['Predeterminado del agente']);assert.equal(option('Opus 5.5').disabled,false);
// Deshabilitado con el mismo criterio que el <select>, explicando por qué; «Usar siempre» sigue disponible.
state.rounds=[{roomId:'p',agent:'claude',queue:[]}];show('p');
assert.equal($('#model-sheet-lock').hidden,false);assert.match($('#model-sheet-lock').textContent,/^Hay un turno en curso/);
assert(rows().every(row=>row.children[0].disabled));assert.equal(action('Opus 5.5').disabled,false);assert.equal(selectOf('Claude Code').disabled,true);
const blocked=posts.length;sheet.close();chip.onclick();assert.equal(focused,$('#model-sheet-close'),'Con las opciones deshabilitadas el foco va a Cerrar');assert.equal(posts.length,blocked);
state.rounds=[];privateRoom.closedAt=5;show('p');assert.match($('#model-sheet-lock').textContent,/^Esta sesión está cerrada/);assert(rows().every(row=>row.children[0].disabled));assert.equal(selectOf('Claude Code').disabled,true);
privateRoom.closedAt=null;show('p');assert.equal($('#model-sheet-lock').hidden,true);assert(rows().every(row=>!row.children[0].disabled));
$('#model-sheet-close').onclick();assert.equal(sheet.open,false);

// --- Hoja en Sala: un bloque por agente con opciones ---
show('s');chip.onclick();
assert.equal($('#model-sheet-title').textContent,'Modelos de esta sesión');assert.equal(groups().length,2);
assert.deepEqual(groups().map(group=>group.children[0].textContent),['Claude Code','Vega']);assert.deepEqual(groups().map(group=>group.attributes['aria-label']),['Modelo de Claude Code','Modelo de Vega']);
const hermesRows=groups()[1].children.filter(node=>node.className==='model-row');
await hermesRows[1].children[0].onclick();await settle();
same(posts.at(-1),['/api/rooms/model',{roomId:'s',agent:'hermes',model:'grok'}]);assert.deepEqual(sala.models,{hermes:'grok'});assert.equal(chipText(),'Modelos');
assert.equal(selectOf('Vega').value,'grok');assert.equal(selectOf('Claude Code').value,'');
sheet.close();

// --- Hoja «Nueva sesión» ---
const dialog=$('#new-session-dialog'),name=$('#new-session-name'),model=$('#new-session-model'),field=$('#new-session-model-field'),submit=()=>$('#new-session-form').onsubmit({preventDefault(){}});
// Sala: solo el nombre.
let answer=context.askNewSession({title:'Nueva sala',agent:null});
assert.equal(dialog.open,true);assert.equal(name.value,'Nueva sala');assert.equal(field.hidden,true);assert.equal(focused,name);
name.value='  Mi sala  ';submit();same(await answer,{title:'Mi sala',model:''});assert.equal(dialog.open,false);
// Privada sin defecto del usuario: empieza en «Predeterminado».
answer=context.askNewSession({title:'Nueva conversación con Claude Code',agent:'claude'});
assert.equal(field.hidden,false);assert.equal($('#new-session-model-label').textContent,'Modelo de Claude Code');
assert.deepEqual(model.children.map(item=>[item.value,item.textContent]),[['','Predeterminado'],['fable[1m]','Fable 5.2'],['opus','Opus 5.5'],['sonnet','Sonnet 5.5']]);assert.equal(model.value,'');
// Nombre vacío: no crea y lo explica; Esc/cerrar cancela.
name.value='   ';submit();assert.equal(dialog.open,true);assert.equal($('#new-session-status').textContent,'Escribe un nombre para la sesión.');
dialog.close();assert.equal(await answer,null);
// Con defecto del usuario: prellenado con él, y se puede cambiar.
state.modelDefaults={claude:'fable[1m]'};
answer=context.askNewSession({title:'Nueva conversación con Claude Code',agent:'claude'});
assert.equal($('#new-session-status').textContent,'');assert.equal(model.value,'fable[1m]');assert.equal(model.children[0].textContent,'Predeterminado · Fable 5.2');
assert.equal(await context.askNewSession({title:'Otra',agent:null}),null,'No se abren dos hojas a la vez');assert.equal(name.value,'Nueva conversación con Claude Code');
submit();same(await answer,{title:'Nueva conversación con Claude Code',model:'fable[1m]'});
answer=context.askNewSession({title:'Con Opus',agent:'claude'});model.value='opus';submit();same(await answer,{title:'Con Opus',model:'opus'});
answer=context.askNewSession({title:'Cancelada',agent:'claude'});$('#new-session-cancel').onclick();assert.equal(await answer,null);assert.equal(dialog.open,false);
// Agente sin opciones: sin selector y sin modelo, aunque el selector tuviera un valor de la vez anterior.
model.value='opus';answer=context.askNewSession({title:'Sin opciones',agent:'mudo'});assert.equal(field.hidden,true);submit();same(await answer,{title:'Sin opciones',model:''});
// CSP y normas de la interfaz.
const source=readFileSync(new URL('public/native-sessions.js',import.meta.url),'utf8'),html=readFileSync(new URL('public/index.html',import.meta.url),'utf8');
assert.doesNotMatch(source,/innerHTML|[^.\w](prompt|alert|confirm)\(/);
for(const id of ['model-chip','model-sheet','model-sheet-list','model-sheet-lock','model-sheet-status','new-session-dialog','new-session-form','new-session-name','new-session-model','session-models'])assert(html.includes('id="'+id+'"'),id);
assert.doesNotMatch(html.slice(html.indexOf('<dialog id="model-sheet"'),html.indexOf('<dialog id="nav-agents"')),/ style=| on[a-z]+=/);
// model-options.json: etiquetas y orden de Claude acordados; los alias no cambian.
const real=JSON.parse(readFileSync(new URL('model-options.json',import.meta.url),'utf8'));
assert.deepEqual(real.claude,[{value:'fable[1m]',label:'Fable 5.2'},{value:'opus',label:'Opus 5.5'},{value:'sonnet',label:'Sonnet 5.5'},{value:'haiku',label:'Haiku 5.5'},{value:'claude-opus-4-8',label:'Opus 4.8'}]);assert.match(real.checkedAt,/^\d{4}-\d{2}-\d{2}$/);
console.log('PASS: model chip (chosen vs effective default, Sala, no options), model sheet (radio list, same POST/notice as the select, Usar siempre / Quitar, lock reasons, focus, per-agent blocks in Sala) and Nueva sesión sheet (name, model prefilled with the user default, cancel, empty name).');
