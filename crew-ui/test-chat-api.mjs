import {mkdtempSync,copyFileSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

// All data and native calls below are isolated fixtures. No production agents run.
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-chat-api-'));
for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,file),join(dir,file));
mkdirSync(join(dir,'data'));mkdirSync(join(dir,'public'));
writeFileSync(join(dir,'public','chat.js'),'/* isolated chat asset */');
writeFileSync(join(dir,'native-runtime.mjs'),`import {appendFileSync} from 'node:fs';import {join} from 'node:path';
export function launchNative({root,agent,request,onEvent}){
 appendFileSync(join(root,'calls.jsonl'),JSON.stringify({agent,...request})+'\\n');
 let ended=false,complete,timer;const pending=new Map();const promise=new Promise(resolve=>{complete=resolve;timer=setTimeout(()=>{
  onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});
  if(request.prompt.includes('WAIT_APPROVAL_FIXTURE')){const approval={id:'fixture-approval',kind:'approval',agent,title:'Isolated approval',details:{command:'FAKE_APPROVAL_DETAILS'},expiresAt:Date.now()+60000};pending.set(approval.id,approval);onEvent({type:'approval',...approval});}
  else resolve('Isolated fixture reply');
 },80);});
 const finished=promise.then(()=>{ended=true;return {ok:true};});return {promise,finished,pending,cancel(){clearTimeout(timer);pending.clear();complete('Cancelled fixture');},get ended(){return ended;},decide(id,decision){if(!pending.has(id))return false;pending.delete(id);onEvent({type:'approvalResolved',id,status:decision==='allow'?'approved':'denied'});complete('Isolated approval resolved');return true;}};
}`);
const messages=(prefix,count)=>Array.from({length:count},(_,index)=>({id:prefix+'-'+index,role:'user',text:prefix+' message '+index,time:1700000000000+index}));
const oldRun={id:'old-run',agent:'codex',startedAt:1,endedAt:2,status:'completed',text:'Do not duplicate this text',parts:{answer:'Nor parts'},management:{cwd:'/isolated/project',contextTokens:123},model:{effective:'fixture-model'},tools:[]};
const seed={rooms:[
 {id:'long',title:'Conversación larga',messages:messages('long',260),native:{openclaw:{sessionId:'native-fixture-session',resume:true,cursor:258}}},
 {id:'invitation',title:'Sala de invitación',messages:messages('invite',250),invitations:[{id:'proposal',author:'openclaw',target:'claude',status:'pending',reason:'Fixture only',createdAt:1,messageId:'invite-249'}]},
 {id:'closed',title:'Conversación cerrada',closedAt:100,messages:messages('closed',2)},
 {id:'empty',title:'Vacía',messages:[]},
 {id:'full-pins',title:'Límite de fijados',messages:messages('cap',101),pins:messages('cap',100).map((m,i)=>({messageId:m.id,pinnedAt:100+i})),pinsVersion:100},
],requests:[]};
seed.rooms[0].messages[0].text='ARCHIVE_NEEDLE decisión importante https://example.test/plan';
seed.rooms[0].messages[2]={...seed.rooms[0].messages[2],role:'assistant',agent:'codex',run:{...oldRun,id:'older-run'}};
seed.rooms[0].messages[4]={...seed.rooms[0].messages[4],role:'assistant',agent:'codex',run:oldRun};
seed.rooms[0].activity=[{id:'old-tool',type:'tool',agent:'codex',status:'completed',details:{output:'ACTIVITY_DETAILS_ONLY_'.repeat(6000)},time:100},{id:'old-approval',type:'approval',agent:'codex',status:'approved',details:{command:'fixture-only'},resolvedAt:150,time:120}];
writeFileSync(join(dir,'data','rooms.json'),JSON.stringify(seed));
const base='http://127.0.0.1:4312',pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));let child,csrf,errors='';
async function request(path,data,{owner=true,token=csrf,origin=base}={}){
 const response=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{...(owner?{'Tailscale-User-Login':'owner@rondadesk.local'}:{}),Origin:origin,'X-Crew-CSRF':token||'','Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
 return {status:response.status,data:await response.json()};
}
const state=async(compact=false)=>(await request('/api/state'+(compact?'?view=compact':''))).data;
const page=(extra='')=>request('/api/rooms/messages?roomId=long'+extra);
const pin=(roomId,messageId,pinned=true,options)=>request('/api/rooms/pin',{roomId,messageId,pinned},options);
const pins=async(roomId)=>(await request('/api/rooms/pins?roomId='+roomId)).data.pins;
async function start(){
 errors='';child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4312',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:['ignore','ignore','pipe']});child.stderr.setEncoding('utf8');child.stderr.on('data',value=>errors+=value);
 for(let i=0;i<50;i++){try{csrf=(await state()).csrf;if(csrf)return;}catch{}if(child.exitCode!==null)break;await pause(60);}throw Error('Fixture server did not start: '+errors);
}
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');await exited;}child=null;}
async function idle(){for(let i=0;i<60;i++){const value=await state();if(!value.rounds.length&&!value.backgroundWorkers.length)return value;await pause(30);}throw Error('Fixture turn did not complete');}
try{
 await start();
 const complete=await state(),compact=await state(true),long=compact.rooms.find(r=>r.id==='long'),empty=compact.rooms.find(r=>r.id==='empty');
 assert.deepEqual(complete.rooms,seed.rooms,'default snapshot retains complete original histories');
 assert.deepEqual(long.messages,[]);assert.equal(long.messageCount,260);assert.equal(long.lastMessageId,'long-259');assert.equal(long.lastMessageAt,seed.rooms[0].messages[259].time);assert.equal(long.pinsVersion,0);assert.equal(long.pinCount,0);
 assert.deepEqual(empty.messages,[]);assert.equal(empty.messageCount,0);assert.equal(empty.lastMessageId,null);assert.equal(empty.lastMessageAt,null);
 assert.deepEqual(long.activity,[]);assert.equal(long.activityCount,2);assert.match(long.activityVersion,/^[a-f0-9]{12}-\d+$/);assert.match(compact.build,/^[a-f0-9]{12}$/);assert.deepEqual(empty.activity,[]);assert.equal(empty.activityCount,0);assert(!JSON.stringify(compact).includes('ACTIVITY_DETAILS_ONLY_'),'compact polling omits large historical activity details');
 const activity=(await request('/api/rooms/activity?roomId=long')).data;assert.deepEqual(activity,{roomId:'long',activity:seed.rooms[0].activity,activityVersion:long.activityVersion});assert.equal((await request('/api/rooms/activity?roomId=long')).data.activityVersion,long.activityVersion,'activity version stays stable without changes');
 assert.deepEqual((await request('/api/rooms/activity?roomId=empty')).data,{roomId:'empty',activity:[],activityVersion:empty.activityVersion});assert.equal((await request('/api/rooms/activity?roomId=missing')).status,404);
 assert.equal(long.recentRuns.codex.id,'old-run');assert.deepEqual(long.recentRuns.codex.management,oldRun.management);assert.deepEqual(long.recentRuns.codex.model,oldRun.model);assert(!Object.hasOwn(long.recentRuns.codex,'text'));assert(!Object.hasOwn(long.recentRuns.codex,'parts'));
 for(const key of Object.keys(complete).filter(key=>key!=='rooms'))assert.deepEqual(compact[key],complete[key]);
 assert.deepEqual((await page()).data,{roomId:'long',messages:seed.rooms[0].messages.slice(220),offset:220,total:260});
 assert.deepEqual((await page('&offset=0')).data.messages,seed.rooms[0].messages.slice(0,40));
 assert.equal((await page('&offset=9999')).data.offset,260);assert.deepEqual((await page('&offset=260')).data.messages,[]);
 assert.equal((await page('&limit=999')).data.messages.length,80);
 assert.deepEqual((await request('/api/rooms/messages?roomId=empty')).data,{roomId:'empty',messages:[],offset:0,total:0});
 for(const extra of ['&limit=0','&limit=-1','&limit=1.5','&limit=nope','&limit=','&offset=-1','&offset=1.5','&offset=nope','&offset=','&offset=9007199254740992','&around=long-4&offset=0'])assert.equal((await page(extra)).status,400,extra);
 assert.equal((await request('/api/rooms/messages?roomId=missing')).status,404);assert.equal((await page('&around=closed-0')).status,404);
 for(const [id,offset] of [['long-0',0],['long-125',105],['long-259',220]]){const result=(await page('&around='+id)).data;assert.equal(result.offset,offset);assert(result.messages.some(m=>m.id===id));assert.equal(result.messages.length,40);}
 const every=[];for(let offset=0;offset<260;offset+=73)every.push(...(await page('&limit=73&offset='+offset)).data.messages);assert.deepEqual(every,seed.rooms[0].messages,'pagination loses no messages');
 for(const path of ['/api/state?view=compact','/api/rooms/messages?roomId=long','/api/rooms/pins?roomId=long','/api/rooms/activity?roomId=long','/api/rooms/search?q=ARCHIVE_NEEDLE'])assert.equal((await request(path,undefined,{owner:false})).status,401);
 assert.equal((await pin('long','long-0',true,{owner:false})).status,401);assert.equal((await pin('long','long-0',true,{token:'wrong'})).status,403);assert.equal((await pin('long','long-0',true,{origin:'https://other.test'})).status,403);
 assert.equal((await pin('long','closed-0')).status,404);assert.equal((await pin('missing','long-0')).status,404);assert.equal((await pin('long','not-a-message')).status,404);assert.equal((await pin('long','long-0','yes')).status,400);
 assert.deepEqual(await pins('long'),[]);assert.equal((await pin('long','long-0')).status,200);const first=(await pins('long'))[0];assert.equal(first.messageId,'long-0');assert.deepEqual(first.message,seed.rooms[0].messages[0]);assert(Number.isInteger(first.pinnedAt));
 assert.equal((await pin('long','long-0')).data.pinsVersion,1);assert.deepEqual((await pins('long'))[0],first,'repeated pin preserves original timestamp');
 assert.equal((await pin('long','long-259')).data.pinsVersion,2);assert.deepEqual((await pins('long')).map(p=>p.messageId),['long-0','long-259']);
 assert.equal((await pin('closed','closed-0')).status,200,'closed room may pin');assert.equal((await pin('closed','closed-0',false)).status,200,'closed room may unpin');
 assert.equal((await pin('full-pins','cap-0')).status,200,'existing pin is idempotent at capacity');const cap=await pin('full-pins','cap-100');assert.equal(cap.status,409);assert.match(cap.data.error,/100/);assert.equal((await pins('full-pins')).length,100);
 assert.equal((await pin('full-pins','cap-0',false)).status,200);assert.equal((await pin('full-pins','cap-100')).status,200);assert.equal((await pins('full-pins')).length,100);
 const pinnedCompact=(await state(true)).rooms.find(r=>r.id==='long');assert.equal(pinnedCompact.pinCount,2);assert.equal(pinnedCompact.pinsVersion,2);assert.deepEqual(pinnedCompact.pins.map(p=>p.messageId),['long-0','long-259']);
 await stop();await start();assert.deepEqual((await pins('long'))[0],first,'pin content and timestamp survive restart');assert.equal((await state(true)).rooms.find(r=>r.id==='long').pinsVersion,2);
 assert.equal((await pin('long','long-0',false)).data.pinsVersion,3);assert.equal((await pin('long','long-0',false)).data.pinsVersion,3);assert.deepEqual((await pins('long')).map(p=>p.messageId),['long-259']);assert.deepEqual(await pins('closed'),[]);
 assert.equal((await request('/api/rooms/pins?roomId=missing')).status,404);
 assert.deepEqual((await request('/api/rooms/search?q=archive_needle')).data.roomIds,['long'],'search includes old text absent from latest page');
 assert.deepEqual((await request('/api/rooms/search?q='+encodeURIComponent('CONVERSACIÓN CERRADA'))).data.roomIds,['closed']);
 assert.deepEqual((await request('/api/rooms/search?q='+encodeURIComponent('https://example.test/plan'))).data.roomIds,['long']);assert.deepEqual((await request('/api/rooms/search?q=no-match')).data.roomIds,[]);
 assert.equal((await request('/api/rooms/search?q=')).data.roomIds.length,seed.rooms.length);assert.equal((await request('/api/rooms/search?q='+'x'.repeat(201))).status,400);
 const requestId=randomUUID();assert.equal((await request('/api/messages',{roomId:'long',requestId,text:'Continue this long conversation',agents:['openclaw']})).status,202);
 assert.equal((await request('/api/invitations',{roomId:'invitation',id:'proposal',decision:'accept'})).status,202,'invitation permitted beyond 180 messages');
 const finished=await idle(),finishedLong=finished.rooms.find(r=>r.id==='long'),finishedInvite=finished.rooms.find(r=>r.id==='invitation');
 assert.equal(finishedLong.messages.length,262);assert.deepEqual(finishedLong.messages.slice(0,260),seed.rooms[0].messages);assert.equal(finishedLong.native.openclaw.sessionId,'native-fixture-session');assert.equal(finishedLong.native.openclaw.cursor,262);
 assert.equal(finishedInvite.messages.length,252);assert.deepEqual(finishedInvite.messages.slice(0,250),seed.rooms[1].messages);assert.equal(finishedInvite.invitations[0].status,'accepted');
 const calls=readFileSync(join(dir,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse),resumed=calls.find(c=>c.agent==='openclaw'),invited=calls.find(c=>c.agent==='claude');assert.equal(calls.length,2);
 assert.equal(resumed.sessionId,'native-fixture-session');assert.equal(resumed.resume,true);assert(resumed.prompt.includes('long message 258'));assert(resumed.prompt.includes('Continue this long conversation'));assert(!resumed.prompt.includes('ARCHIVE_NEEDLE'),'native cursor is preserved');
 assert(invited.prompt.includes('invite message 0'));assert(invited.prompt.includes('invite message 249'));assert(invited.prompt.includes('Confirmo invitar'));assert(invited.prompt.includes('Respeta tu política nativa de permisos'));
 assert.equal((await request('/api/messages',{roomId:'long',requestId,text:'Duplicate ignored',agents:['openclaw']})).data.duplicate,true);assert.equal((await state()).rooms.find(r=>r.id==='long').messages.length,262);
 assert.equal((await request('/api/messages',{roomId:'empty',requestId:randomUUID(),text:'x'.repeat(4001),agents:[]})).status,400,'text limit stays enforced');
 assert.equal((await request('/api/messages',{roomId:'empty',requestId:randomUUID(),text:'WAIT_APPROVAL_FIXTURE',agents:['openclaw']})).status,202);
 let approval;for(let attempt=0;attempt<60;attempt++){approval=(await state()).pending.find(item=>item.id==='fixture-approval');if(approval)break;await pause(30);}assert(approval,'simulated runtime exposes its pending approval');
 const pendingActivity=(await request('/api/rooms/activity?roomId=empty')).data;assert.equal(pendingActivity.activity.length,1);assert.equal(pendingActivity.activity[0].status,'pending');assert.deepEqual(pendingActivity.activity[0].details,{command:'FAKE_APPROVAL_DETAILS'});assert.notEqual(pendingActivity.activityVersion,empty.activityVersion);
 assert.equal((await request('/api/approvals',{roomId:'empty',id:approval.id,decision:'allow'})).status,200);const resolvedState=await idle(),resolvedActivity=(await request('/api/rooms/activity?roomId=empty')).data;
 assert.equal(resolvedActivity.activity.length,1);assert.equal(resolvedActivity.activity[0].status,'approved');assert(Number.isInteger(resolvedActivity.activity[0].resolvedAt));assert.notEqual(resolvedActivity.activityVersion,pendingActivity.activityVersion,'resolving an existing event changes its version without adding an event');assert.deepEqual(resolvedState.rooms.find(r=>r.id==='empty').activity,resolvedActivity.activity);
 const resolvedCompact=(await state(true)).rooms.find(r=>r.id==='empty');assert.equal(resolvedCompact.activityVersion,resolvedActivity.activityVersion);assert.equal(resolvedCompact.activityCount,1);assert.deepEqual(resolvedCompact.activity,[]);
 const asset=await fetch(base+'/chat.js',{headers:{'Tailscale-User-Login':'owner@rondadesk.local'}});assert.equal(asset.status,200);assert.match(asset.headers.get('content-type'),/^text\/javascript/);assert.equal(await asset.text(),'/* isolated chat asset */');
 const saved=JSON.parse(readFileSync(join(dir,'data','rooms.json'),'utf8'));assert.equal(saved.rooms.find(r=>r.id==='long').messages.length,262);assert.deepEqual(saved.rooms.find(r=>r.id==='long').pins.map(p=>p.messageId),['long-259']);assert.deepEqual(saved.rooms.find(r=>r.id==='long').activity,seed.rooms[0].activity);assert(!Object.hasOwn(saved.rooms.find(r=>r.id==='long'),'activityVersion'),'activity metadata is computed without modifying persisted data');
 console.log('PASS: compact state and latest native metadata, full history compatibility, 260-message pagination and around, auth/CSRF, persistent scoped pins/idempotency/closed rooms/capacity, full-history search, long native continuation and invitation without truncation, scoped activity with full details and version changes on approval resolution. No real agents invoked.');
}finally{await stop();rmSync(dir,{recursive:true,force:true});}
