import assert from 'node:assert/strict';
import {mkdtempSync,copyFileSync,cpSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import vm from 'node:vm';
import {createKanvas} from './kanvas.mjs';
import {createWorkflows} from './workflows.mjs';

const source=dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(join(tmpdir(),'crew-workflows-'));
copyFileSync(join(source,'kanvas-store.py'),join(root,'kanvas-store.py'));cpSync(join(source,'vendor','kanvas'),join(root,'vendor','kanvas'),{recursive:true});mkdirSync(join(root,'data'));
const agents={hermes:{name:'Author',available:true},codex:{name:'Reviewer',available:true},claude:{name:'Other',available:true}},rooms=[],calls=[],events=[];let flows,capacity=false;
const boards=createKanvas({root,agents,getRooms:()=>rooms,saveRooms:()=>{},isBusy:id=>flows?.isBusy(id),isTaskBusy:(b,t)=>flows?.isTaskBusy(b,t),projectCatalog:()=>[{id:'project',name:'Project'}]});
const hooks={root,agents,getRooms:()=>rooms,persist:()=>{},boards:async()=>boards,admission:()=>capacity?'Capacity reached':null,onChange:w=>events.push(w),startRound:input=>new Promise(resolve=>calls.push({...input,resolve})),stopRound:id=>{const call=calls.findLast(item=>item.roomId===id&&!item.done);if(call){call.done=true;call.resolve({status:'cancelled'});}}};
flows=createWorkflows(hooks);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<180;i++){if(fn())return;await pause(15);}throw Error('Timed out: '+fn);}
const getBoard=async id=>boards.get('/api/boards/detail',new URL('http://fixture/?boardId='+id));
async function makeTask({reviewer='codex',deps=[]}={}){const current=await getBoard(boardId);const next=await boards.post('/api/boards/task',{boardId,revision:current.revision,action:'create',title:'Fixture '+randomUUID().slice(0,8),desc:'Only authorized fixture work.',assignee:'hermes',reviewer,deps});return {board:next,task:next.board.tasks.at(-1)};}
async function startTask(options){const {board,task}=await makeTask(options);const input={boardId,taskId:task.id,revision:board.revision,requestId:randomUUID()};const result=await flows.post('start',input);return {w:result.workflow,input,task};}
const current=id=>flows.snapshot().find(w=>w.id===id);
function cli(task,command='finish'){const result=spawnSync('python3',[join(root,'vendor','kanvas','kanvas.py'),'--board',join(root,'data','boards',boardId,'kanvas.json'),'--as','hermes',command,task.id,'-m','Verified fixture evidence'],{encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});assert.equal(result.status,0,result.stderr+result.stdout);}
function complete(call,status='completed',{backgroundTexts=[],...flags}={}){const target=rooms.find(r=>r.id===call.roomId),id=randomUUID(),text='Evidence from the isolated fixture; nothing real executed.';target.messages.push({id,role:'assistant',agent:call.agent,text,error:status!=='completed'});const evidenceMessageIds=[id];for(const text of backgroundTexts){const message={id:randomUUID(),role:'assistant',agent:call.agent,text,backgroundJobId:randomUUID()};target.messages.push(message);evidenceMessageIds.push(message.id);}call.done=true;call.resolve({status,messageId:id,text,evidenceMessageIds,...flags});}
async function settleAuthor(entry,status='completed',{submit=true,...flags}={}){await until(()=>calls.some(c=>c.workflowId===entry.w.id&&c.stage==='author'));const call=calls.find(c=>c.workflowId===entry.w.id&&c.stage==='author');if(submit)cli(entry.task);complete(call,status,flags);}
let boardId;
try{
 // The real server wrapper waits for asynchronous background publication and keeps
 // the foreground result even when background summaries are appended afterwards.
 const server=readFileSync(join(source,'server.mjs'),'utf8'),wrapper=server.slice(server.indexOf('async function startWorkflowRound('),server.indexOf('function activeRoomIds()'));
 for(const deliveryError of [false,true]){
  const fixtureRoom={id:randomUUID(),messages:[],backgroundRuns:[]};let release,settled=false;
  const context=vm.createContext({db:{rooms:[fixtureRoom]},agents,roundAdmission:()=>null,randomUUID,persist:()=>{},pendingStatus:status=>status==='running',round:async(room,targets,started)=>{
   const worker={id:'foreground',runtime:{finished:Promise.resolve({ok:true})},backgroundError:deliveryError};
   room.messages.push({id:worker.id,role:'assistant',agent:'hermes',text:'Foreground evidence'});room.backgroundRuns.push({id:worker.id,tasks:[{id:'job-1',status:'completed'},{id:'job-2',status:'completed'}]});
   worker.backgroundDelivery=new Promise(resolve=>{release=()=>{for(const id of ['job-1','job-2'])room.messages.push({id,role:'assistant',agent:'hermes',text:'Background '+id,backgroundJobId:id});resolve();};});started.push(worker);
  }});vm.runInContext(wrapper,context);
  const running=context.startWorkflowRound({roomId:fixtureRoom.id,agent:'hermes',prompt:'Fixture',workflowId:'fixture',stage:'author'}).then(result=>{settled=true;return result;});
  await pause(0);assert.equal(settled,false,'workflow must wait for background file publication');release();const result=await running;
  assert.equal(result.messageId,'foreground');assert.equal(result.text,'Foreground evidence');assert.deepEqual(Array.from(result.evidenceMessageIds),['foreground','job-1','job-2']);assert.equal(result.status,deliveryError?'failed':'completed');
 }
 boardId=(await boards.post('/api/boards/create',{title:'Workflow fixtures',projectId:'project'})).board.id;
 // Assignment is inert; starting is explicit, revision checked and request idempotent.
 const prepared=await makeTask();assert.equal(calls.length,0);
 const input={boardId,taskId:prepared.task.id,revision:prepared.board.revision,requestId:randomUUID()};
 const results=await Promise.all([flows.post('start',input),flows.post('start',input)]);assert.equal(results[0].workflow.id,results[1].workflow.id);const first={w:results[0].workflow,task:prepared.task};
 await until(()=>calls.length===1);assert(flows.isBusy(first.w.authorRoomId));assert(flows.isTaskBusy(boardId,first.task.id));
 await assert.rejects(()=>flows.post('start',{...input,taskId:'other'}),/solicitud/);
 const liveBoard=await getBoard(boardId);await assert.rejects(()=>boards.post('/api/boards/task',{boardId,revision:liveBoard.revision,action:'state',taskId:first.task.id,state:'done'}),/encargo/);
 assert.equal(rooms.find(r=>r.id===first.w.reviewerRoomId).projects.codex,'project');assert.equal(rooms.find(r=>r.id===first.w.authorRoomId).native,undefined);
 cli(first.task);complete(calls[0],'completed',{backgroundTexts:['First background evidence','Second background evidence']});await until(()=>calls.length===2);assert.equal(calls[1].stage,'reviewer');assert(calls[1].prompt.includes('exclusivamente de lectura'));assert(calls[1].prompt.includes('Evidence from the isolated fixture'));assert(calls[1].prompt.includes('First background evidence'));assert(calls[1].prompt.includes('Second background evidence'));assert(flows.context(first.w.reviewerRoomId,'codex').includes('no start/note/finish'));
 complete(calls[1]);await until(()=>current(first.w.id).status==='human_review');assert.equal(flows.isBusy(first.w.authorRoomId),false);assert.equal((await getBoard(boardId)).board.tasks.find(t=>t.id===first.task.id).state,'review');
 let w=current(first.w.id),board=await getBoard(boardId);await assert.rejects(()=>flows.post('approve',{id:w.id,version:w.version,revision:board.revision,confirm:false}),/Confirma/);
 await flows.post('approve',{id:w.id,version:w.version,revision:board.revision,confirm:true});assert.equal(current(w.id).status,'approved');assert.equal((await getBoard(boardId)).board.tasks.find(t=>t.id===first.task.id).state,'done');assert.equal(flows.isTaskBusy(boardId,first.task.id),false);
 // Dependencies and stale revisions do not create a room or start a model.
 const dependency=await makeTask(),dependent=await makeTask({deps:[dependency.task.id]});let before=calls.length;const roomsBefore=rooms.length;
 await assert.rejects(()=>flows.post('start',{boardId,taskId:dependent.task.id,revision:dependent.board.revision,requestId:randomUUID()}),/dependencias/);assert.equal(rooms.length,roomsBefore);assert.equal(calls.length,before);
 await assert.rejects(()=>flows.post('start',{boardId,taskId:dependency.task.id,revision:dependency.board.revision,requestId:randomUUID()}),/cambió/);
 // Failure, cancellation, pending approvals and unsettled background never launch a reviewer.
 for(const [status,flags] of [['failed',{}],['unknown',{}],['completed',{pending:true}],['completed',{background:true}],['completed',{submit:false}]]){
  const entry=await startTask();before=calls.length;await settleAuthor(entry,status,flags);await until(()=>['failed','interrupted'].includes(current(entry.w.id).status));assert.equal(calls.filter(c=>c.workflowId===entry.w.id).length,1);
 }
 const stopped=await startTask();await until(()=>calls.some(c=>c.workflowId===stopped.w.id));await flows.cancelRoom(stopped.w.authorRoomId);await until(()=>current(stopped.w.id).status==='stopped');assert.equal(calls.filter(c=>c.workflowId===stopped.w.id).length,1);
 // A failed reviewer never turns a submitted result into a completed task.
 const badReview=await startTask();await settleAuthor(badReview);await until(()=>calls.some(c=>c.workflowId===badReview.w.id&&c.stage==='reviewer'));complete(calls.find(c=>c.workflowId===badReview.w.id&&c.stage==='reviewer'),'failed');await until(()=>current(badReview.w.id).status==='failed');assert.equal((await getBoard(boardId)).board.tasks.find(t=>t.id===badReview.task.id).state,'review');
 // Pause finishes the current step; explicit resume starts only the reviewer once.
 const paused=await startTask();await until(()=>calls.some(c=>c.workflowId===paused.w.id));w=current(paused.w.id);await flows.post('pause',{id:w.id,version:w.version});await settleAuthor(paused);await until(()=>current(w.id).status==='paused');assert.equal(calls.filter(c=>c.workflowId===w.id).length,1);assert(flows.isBusy(w.authorRoomId));
 w=current(w.id);await flows.post('resume',{id:w.id,version:w.version});await until(()=>calls.filter(c=>c.workflowId===w.id).length===2);complete(calls.find(c=>c.workflowId===w.id&&c.stage==='reviewer'));await until(()=>current(w.id).status==='human_review');
 w=current(w.id);board=await getBoard(boardId);await flows.post('changes',{id:w.id,version:w.version,revision:board.revision,text:'Add missing evidence.'});assert.equal(current(w.id).status,'changes_requested');assert.equal((await getBoard(boardId)).board.tasks.find(t=>t.id===paused.task.id).state,'todo');assert.equal(calls.filter(c=>c.workflowId===w.id).length,2,'requesting changes does not replay the author');
 // Capacity is checked before claiming a task or creating conversations.
 const limited=await makeTask();capacity=true;before=rooms.length;await assert.rejects(()=>flows.post('start',{boardId,taskId:limited.task.id,revision:limited.board.revision,requestId:randomUUID()}),/Capacity/);assert.equal(rooms.length,before);capacity=false;
 const padded=199-rooms.length;for(let i=0;i<padded;i++)rooms.push({id:randomUUID(),messages:[]});await assert.rejects(()=>flows.post('start',{boardId,taskId:limited.task.id,revision:limited.board.revision,requestId:randomUUID()}),/200 sesiones/);rooms.splice(rooms.length-padded,padded);
 // No reviewer still requires a submitted result and explicit human approval.
 const solo=await startTask({reviewer:''});await settleAuthor(solo);await until(()=>current(solo.w.id).status==='human_review');assert.equal(calls.filter(c=>c.workflowId===solo.w.id).length,1);
 // A restart persists interruption and never invokes any agent or resumes a queue.
 const interrupted=await startTask();await until(()=>calls.some(c=>c.workflowId===interrupted.w.id));before=calls.length;const recovered=createWorkflows(hooks);assert.equal(recovered.snapshot().find(w=>w.id===interrupted.w.id).status,'interrupted');await pause(50);assert.equal(calls.length,before);assert.equal(recovered.isBusy(interrupted.w.authorRoomId),false);assert(readFileSync(join(root,'data','workflows.json'),'utf8').includes('interrupted'));
 assert(!JSON.stringify(recovered.snapshot()).includes('Only authorized fixture work.'),'public snapshots omit prompts and private result text');
 console.log('PASS: workflow request/revision idempotence, native-room contract, strict author evidence, failure/pending/background/cancel gates, pause/resume, human approval/changes, dependencies/capacity, persistence and no replay after restart. Fake agents only.');
}finally{rmSync(root,{recursive:true,force:true});}
