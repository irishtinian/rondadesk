import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
class Element{
 constructor(tag='div',text=''){this.tagName=tag;this.textContent=text;this.children=[];this.disabled=false;this.hidden=false;this.value='';this.listeners={};this.dataset={};this.isConnected=true;}
 append(...nodes){for(const node of nodes)node.parentElement=this;this.children.push(...nodes);}
 prepend(...nodes){for(const node of nodes)node.parentElement=this;this.children.unshift(...nodes);}
 replaceChildren(...nodes){for(const node of this.children)node.isConnected=false;this.children=[];this.append(...nodes);}
 setAttribute(){}addEventListener(name,callback){this.listeners[name]=callback;}focus(){document.activeElement=this;}
 contains(node){return node===this||this.children.some(child=>child.contains(node));}
 showModal(){this.open=true;}close(){this.open=false;this.listeners.close?.();}remove(){this.isConnected=false;if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);}
 querySelectorAll(selector){return this.children.flatMap(child=>[...(selector.split(',').includes(child.tagName)||selector==='input:checked'&&child.tagName==='input'&&child.checked?[child]:[]),...child.querySelectorAll(selector)]);}
}
const nodes=new Map(),get=id=>{if(!nodes.has(id)){if(id==='#task-workflow')return null;nodes.set(id,new Element());}return nodes.get(id);};
const node=(tag,text)=>{const item=new Element(tag,text);let id;Object.defineProperty(item,'id',{get(){return id;},set(value){id=value;nodes.set('#'+value,item);}});return item;};
const document={hidden:false,activeElement:null,body:new Element('body')};
const task={id:'T-01',title:'Fixture task',desc:'Verified goal',assignee:'hermes',reviewer:'codex',roomId:'',deps:[],state:'todo'},boardId=randomUUID();
const saved=new Map(),requests=[];let handler=async path=>({workflows:[]});
get('#board-view').hidden=false;get('#board-task-conflict').hidden=true;get('#board-task-form').append(new Element('input'),new Element('button'));get('#board-task-state-actions').append(Object.assign(new Element('button'),{dataset:{transition:'doing'}}));
const context=vm.createContext({console,URLSearchParams,crypto:{randomUUID},JSON,Set,Array,Object,Promise,Error,document,setInterval:()=>0,confirm:()=>{throw Error('Native confirmation forbidden');},prompt:()=>{throw Error('Native prompt forbidden');},boardBusy:false,boardRevision:'revision-1',boardSelectedId:boardId,boardData:{id:boardId,tasks:[task]},boardEditor:{boardId},state:{agents:{hermes:{name:'Author'},codex:{name:'Reviewer'}}},
 $:get,boardNode:node,boardButton:(text,onclick)=>Object.assign(node('button',text),{onclick}),boardVisible:()=>!get('#board-view').hidden,boardCurrentTask:()=>task,boardAgentName:id=>id,boardEditorValues:()=>({title:task.title,desc:task.desc,assignee:task.assignee,reviewer:task.reviewer,roomId:'',deps:[]}),boardSelectOptions:()=>{},boardOpenRoom:()=>{},boardMessage:()=>{},boardLoadDetail:async()=>{},boardFillEditor:()=>{},refresh:async()=>{},localStorage:{getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value),removeItem:key=>saved.delete(key)},boardRequest:async(path,data)=>{requests.push({path,data});return handler(path,data);}});
context.window=context;context.boardSetBusy=value=>{context.boardBusy=value;};
vm.runInContext(readFileSync(new URL('./public/workflows.js',import.meta.url),'utf8'),context);
const run=code=>vm.runInContext(code,context),text=node=>[node.textContent,...node.children.map(text)].join(' ');
const flow={id:randomUUID(),boardId,taskId:task.id,createdAt:1,version:1,status:'authoring',authorRoomId:randomUUID(),reviewerRoomId:randomUUID()};
handler=async()=>({workflows:[flow]});await run('workflowRefresh()');assert(requests.every(item=>item.data===undefined),'refresh only reads');
// Query the panel attached to work section, because the minimal DOM has no selector engine.
const panel=get('#board-task-work').children[0];nodes.set('#task-workflow',panel);run('renderTaskWorkflow(boardCurrentTask())');assert(text(panel).includes('Responsable trabajando'));assert(get('#board-task-form').children.every(item=>item.disabled));
const focused=panel.querySelectorAll('button').find(button=>button.textContent==='Detener encargo');focused.focus();await run('workflowRefresh()');assert.equal(document.activeElement,focused);assert(panel.contains(focused),'unchanged polls preserve actual button identity');flow.version++;await run('workflowRefresh()');assert.notEqual(document.activeElement,focused);assert.equal(document.activeElement.textContent,'Detener encargo','changed progress restores equivalent control focus');
flow.status='human_review';await run('workflowRefresh()');assert(text(panel).includes('Aceptar resultado'));assert(text(panel).includes('Pedir cambios'));assert(!text(panel).includes('Ejecutar encargo'));
flow.status='stopped';await run('workflowRefresh()');assert(get('#board-task-form').children.every(item=>!item.disabled),'completed/stopped flows release editing');assert(text(panel).includes('Ejecutar encargo'));
// A late board A poll cannot replace board B's records.
let release;handler=()=>new Promise(resolve=>release=resolve);const slow=run('workflowRefresh()');context.boardSelectedId=randomUUID();run('workflowItems=[]');release({workflows:[flow]});await slow;assert.equal(run('workflowItems.length'),0);
context.boardSelectedId=boardId;
// Lost start responses preserve the idempotency key; a retry is the same logical request.
handler=async(path,data)=>{if(data)throw Error('Simulated lost response');return {workflows:[]};};
let starting=run('workflowStart(boardCurrentTask())');assert.equal(document.activeElement,get('#workflow-confirm-cancel'));assert.equal(document.body.querySelectorAll('dialog').length,1);get('#workflow-confirm-accept').onclick();await starting;
starting=run('workflowStart(boardCurrentTask())');get('#workflow-confirm-accept').onclick();await starting;
const starts=requests.filter(item=>item.path.endsWith('/start'));assert.equal(starts.length,2);assert.equal(starts[0].data.requestId,starts[1].data.requestId);assert.equal(starts[0].data.taskId,task.id);
// Unsaved assignment/reviewer changes never silently start an older saved task.
context.boardEditorValues=()=>({title:task.title,desc:task.desc,assignee:'codex',reviewer:'hermes',roomId:'',deps:[]});await run('workflowStart(boardCurrentTask())');assert.equal(requests.filter(item=>item.path.endsWith('/start')).length,2);
// HTML dialogs deduplicate the same decision, never share approval with a different action.
const one=run('workflowConfirm("Confirm fixture")'),two=run('workflowConfirm("Confirm fixture")');assert.equal(document.body.querySelectorAll('dialog').length,1);assert.equal(await run('workflowConfirm("Different action")'),false);get('#workflow-confirm-dialog').listeners.cancel({preventDefault(){}});assert.equal(await one,false);assert.equal(await two,false);assert.equal(document.body.querySelectorAll('dialog').length,0);
const feedback=run('workflowDialog("Requested changes",true)');assert.equal(get('#workflow-confirm-accept').disabled,true);get('#workflow-feedback').value='  Verify the result  ';get('#workflow-feedback').listeners.input();assert.equal(get('#workflow-confirm-accept').disabled,false);get('#workflow-confirm-accept').onclick();assert.equal(await feedback,'Verify the result');
// A workflow changes the board externally: clean editors follow the new state,
// while actual user edits keep their original revision and show a conflict.
const boardNodes=new Map(),boardGet=id=>{if(!boardNodes.has(id))boardNodes.set(id,new Element());return boardNodes.get(id);};
const boardContext=vm.createContext({console,JSON,Array,Object,Set,Date,Error,document:{createElement:tag=>new Element(tag),querySelectorAll:()=>[],activeElement:null},setInterval:()=>0,localStorage:{getItem:()=>'',setItem:()=>{}},state:{agents:{hermes:{name:'Author'},codex:{name:'Reviewer'}},rooms:[]},roomId:'', $:boardGet});boardContext.window=boardContext;
vm.runInContext(readFileSync(new URL('./public/board.js',import.meta.url),'utf8'),boardContext);
const boardRun=code=>vm.runInContext(code,boardContext);
boardRun(`boardDraw=()=>{};boardSelectedId=${JSON.stringify(boardId)};boardData={id:boardSelectedId,tasks:[${JSON.stringify({...task,state:'doing'})}]};boardRevision='one';boardEditor={boardId:boardSelectedId,taskId:'T-01',revision:'one',base:JSON.parse(JSON.stringify(boardData.tasks[0]))};boardFillEditor(boardData.tasks[0]);`);
boardGet('#board-task-reviewer').value='codex';boardGet('#board-task-dialog').open=true;boardGet('#board-note-text').value='An unsent note to preserve';
const updated={board:{id:boardId,tasks:[{...task,state:'review',roomId:'new-author-room',notes:[]}]},revision:'two'};
boardContext.next=updated;boardRun('boardAccept(next)');assert.equal(boardRun('boardEditor.revision'),'two');assert.equal(boardGet('#board-task-state-label').textContent,'Para revisar');assert.equal(boardGet('#board-task-conflict').hidden,true);assert.equal(boardGet('#board-task-room').value,'new-author-room');assert.equal(boardGet('#board-note-text').value,'An unsent note to preserve');
boardGet('#board-task-name').value='Unsaved human draft';boardContext.next={board:{id:boardId,tasks:[{...updated.board.tasks[0],title:'Changed externally',state:'done'}]},revision:'three'};boardRun('boardAccept(next)');assert.equal(boardGet('#board-task-name').value,'Unsaved human draft');assert.equal(boardRun('boardEditor.revision'),'two');assert.equal(boardGet('#board-task-conflict').hidden,false);assert.equal(boardGet('#board-task-state-label').textContent,'Terminadas');assert.equal(boardGet('#board-note-text').value,'An unsent note to preserve');
console.log('PASS: workflow UI inert polling, stable/restored focus, stale board responses, idempotent retries, unsaved assignment guard, HTML confirmation/feedback, clean editor refresh and real draft conflicts.');
