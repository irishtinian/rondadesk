import {readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

const dir=mkdtempSync(join(tmpdir(),'crew-claw-contract-'));
let source=readFileSync(new URL('./settings-claw.mjs',import.meta.url),'utf8');
source=source.replace(/const GatewayClient=await openclawExport\('client-','GatewayClient'\);/,`class GatewayClient{
 constructor(opts){this.opts=opts;this.disabled=true;this.devicePending=true;this.pluginEnabled=true;this.approvedDevice=false;this.cronRuns=0;}
 start(){setTimeout(()=>this.opts.onHelloOk(),0);}stop(){}
 async request(method,p){
	  if(process.env.CLAW_TEST_FAIL===method)throw Error('Bearer SECRET_BEARER /tmp/private admin@example.com 192.0.2.4');
  if(method==='health')return {ok:true,channels:{telegram:{running:true,connected:true}}};
	  if(method==='status')return {runtimeVersion:'fixture',eventLoop:{degraded:false,delayP99Ms:2,delayMaxMs:4,utilization:.1,cpuCoreRatio:.2},processMemory:{rssBytes:10,heapUsedBytes:5,heapTotalBytes:8},sqliteWal:{state:'ok',walBytes:2,databaseBytes:20,warning:false},sessions:{byAgent:[{agentId:'main',count:2}]}};
	  if(method==='gateway.restart.preflight')return {safe:true,counts:{queueSize:0,totalActive:0},blockers:[],summary:'safe'};
	  if(method==='gateway.restart.request'){if(p.safe!==true||p.skipDeferral!==undefined)throw Error('bad_restart');return {ok:true,status:'scheduled'};}
	  if(method==='system.info')return {processInstanceId:'process-1'};
  if(method==='backup.status')return {targets:[{kind:'archive',target:'local',latest:{createdAt:1,status:'failed',kind:'archive',archivePath:'/home/node/private',error:'/home/node/private token=REAL_TOKEN'},latestOk:{createdAt:0,status:'ok',kind:'archive'}}],schedules:[],locations:[{name:'PRIVATE_LOCATION'}]};
  if(method==='cron.list')return {total:2,jobs:[{id:'job-1',name:'Legal',agentId:'main',enabled:true,schedule:{kind:'every',everyMs:60000},state:{lastRunStatus:'failed',consecutiveErrors:2}},{id:'job-old',name:'Histórica pausada',agentId:'main',enabled:false,schedule:{kind:'every',everyMs:60000},state:{lastRunStatus:'failed',consecutiveErrors:9}}]};
	  if(method==='cron.run'){if(p.id!=='job-1'||p.mode!=='force'||p.expectedProcessInstanceId!=='process-1')throw Error('bad_cron');this.cronRuns++;return process.env.CLAW_TEST_CRON_REJECT?{ok:true,ran:false,reason:'already-running'}:{enqueued:true,runId:'run-1',finished:false};}
	  if(method==='cron.runs')return {entries:[{runId:'run-1',status:'running'}]};
  if(method==='models.authStatus')return {providers:[{provider:'xai',displayName:'xAI',status:'expired',expiry:{expiresAt:1},profiles:[{profileId:'PROFILE_ID',email:'EMAIL_SECRET',status:'expired'}]}]};
  if(method==='node.list')return {nodes:[{nodeId:'NODE_ID',displayName:'PC',platform:'linux',version:'1',connected:true,approvalState:'pending-reapproval',caps:['shell'],publicKey:'PUBLIC_KEY'}]};
  if(method==='agents.list')return {agents:[{id:'main',name:'Atlas',model:{primary:'openai/sol'},agentRuntime:{id:'native'},workspace:'/home/node/private'}]};
  if(method==='sessions.list')return {count:1,totalCount:1,sessions:[{key:'SESSION_KEY',label:'Chat',agentId:'main',status:'active',model:'openai/sol',modelProvider:'openai',inputTokens:2,outputTokens:3,totalTokens:5,contextTokens:100,participants:[{email:'EMAIL_SECRET'}],transcript:'TRANSCRIPT_SECRET'}]};
	  if(method==='device.pair.list')return {pending:this.devicePending?[{requestId:'REQUEST_ID',deviceId:'TABLET_ID',displayName:'Tablet',platform:'android',roles:['operator'],role:'operator',scopes:process.env.CLAW_TEST_MANY_SCOPES?Array.from({length:101},(_,i)=>'scope.'+i):process.env.CLAW_TEST_REDACTED_SCOPE?['token=REAL_TOKEN']:['operator.read']}]:[],paired:[{deviceId:'DEVICE_ID',publicKey:'PUBLIC_KEY',displayName:'Phone',platform:'android',connected:false,remoteIp:'192.0.2.1',tokens:[{token:'REAL_TOKEN'}],nodeSurface:{version:'2',caps:['camera']}},...this.approvedDevice?[{deviceId:'TABLET_ID',displayName:'Tablet',platform:'android'}]:[]]};
	  if(method==='device.pair.approve'||method==='device.pair.reject'){if(p.requestId!=='REQUEST_ID')throw Error('bad_pairing');if(!process.env.CLAW_TEST_MISMATCH){this.devicePending=false;if(method==='device.pair.approve')this.approvedDevice=true;}return method==='device.pair.approve'?{requestId:'REQUEST_ID',device:{deviceId:'TABLET_ID'}}:{requestId:'REQUEST_ID',deviceId:'TABLET_ID'};}
	  if(method==='plugins.list')return {plugins:[{id:'plugin',name:'Plugin',enabled:this.pluginEnabled,status:this.pluginEnabled?'loaded':'disabled',description:'Bearer SECRET_BEARER /opt/private admin@example.com 192.0.2.4',rootDir:'/home/node/private',runtime:{state:this.pluginEnabled?'service-failed':'disabled',error:this.pluginEnabled?'/home/node/private password=REAL_TOKEN':''}}],diagnostics:[{message:'plugin warning token=REAL_TOKEN'}]};
	  if(method==='plugins.setEnabled'){if(p.pluginId!=='plugin'||p.enabled!==false||p.allowlistPolicy!=='preserve')throw Error('bad_plugin');if(!process.env.CLAW_TEST_MISMATCH)this.pluginEnabled=false;return {ok:true,restartRequired:Boolean(process.env.CLAW_TEST_PLUGIN_RESTART)};}
	  if(method==='memory.status')return {version:2,agentId:p.agentId,providerId:'memory',status:'ready',message:'',content:'TRANSCRIPT_SECRET'};
	  if(method==='doctor.memory.status')return {agentId:p.agentId,provider:'memory',embedding:{ok:false,checked:false,error:'not checked; run --deep /root/private'},dreaming:{enabled:true,storageMode:'hybrid',shortTermCount:2,totalSignalCount:3,promotedTotal:4,promotedToday:1,lastPromotedAt:'2026-10-22T12:00:00Z',shortTermEntries:[{path:'/root/private',snippet:'TRANSCRIPT_SECRET'}]}};
	  if(method==='skills.status')return {skills:[{skillKey:'fixture',name:'Fixture',description:'token=REAL_TOKEN secret=JSON_SECRET /tmp/private',disabled:this.disabled,eligible:true,source:'/home/node/private'},...Array.from({length:1200},(_,i)=>({skillKey:'large-'+i,name:'Large '+i,description:'x'.repeat(100),disabled:false,eligible:true}))]};
  if(method==='skills.update'){if(p.skillKey!=='fixture'||typeof p.enabled!=='boolean'||Object.keys(p).length!==2)throw Error('bad_write');this.disabled=!p.enabled;return {ok:true};}
  throw Error('unexpected_rpc '+method);
 }}
`);
source=source.replace(/const loadIdentity=await openclawExport\('device-identity-async-','loadDeviceIdentityIfPresentAsync'\);/,'const loadIdentity=async()=>({});');
source=source.replace(/const cfg=JSON.parse\(readFileSync\(homedir\(\)\+'\/\.openclaw\/openclaw.json','utf8'\)\);/,"const cfg={gateway:{port:1,auth:{token:'fixture'}},agents:{defaults:{model:{primary:'anthropic/default',fallbacks:['xai/fallback']},workspace:'/home/node/private'},entries:[{id:'main',model:'openai/sol',workspace:'/home/node/private'}]}};");
writeFileSync(join(dir,'helper.mjs'),source);writeFileSync(join(dir,'runtime-paths.mjs'),readFileSync(new URL('./runtime-paths.mjs',import.meta.url)));

function run(request,env={}){const result=spawnSync(process.execPath,[join(dir,'helper.mjs')],{input:JSON.stringify(request)+'\n',encoding:'utf8',timeout:10000,env:{...process.env,...env}});assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);}

assert.deepEqual(run({op:'skill-toggle',key:'fixture',enabled:true,expectedDisabled:true}),{ok:true});
assert.equal(run({op:'skill-toggle',key:'fixture',enabled:true,expectedDisabled:false}).error,'conflict');
assert.ok(run({op:'skill-toggle',key:'arbitrary',enabled:true,expectedDisabled:true}).error);
assert.ok(run({op:'skill-toggle',key:'fixture',enabled:'true',expectedDisabled:true}).error);
assert.ok(run({op:'console',section:'config.get'}).error);

const outputs={};
for(const section of ['status','agents','automations','sessions','models','devices','extensions','memory','diagnostics'])outputs[section]=run({op:'console',section});
assert.equal(outputs.status.alerts.length,6);
assert.equal(outputs.status.automations.failed,1);
assert.equal(outputs.status.devices.pendingReapproval,1);
assert(outputs.status.alerts.some(alert=>alert.title==='Nodo pendiente de reaprobación'));
assert(!outputs.status.alerts.some(alert=>alert.title==='Histórica pausada'));
assert.equal(outputs.agents.agents[0].effectiveDefault,'openai/sol');
assert.equal(outputs.agents.agents[0].sessions,2);
assert.equal(outputs.automations.jobs[0].consecutiveErrors,2);
assert.equal(outputs.automations.failed,1);
assert.equal(outputs.sessions.sessions[0].contextPercent,5);
assert.equal(outputs.models.providers[0].status,'expired');
assert.equal(outputs.devices.paired[0].name,'Phone');
assert.equal(outputs.devices.pending[0].name,'Tablet');
assert.equal(outputs.devices.nodes[0].approvalState,'pending-reapproval');
assert.equal(outputs.extensions.skills[0].key,'fixture');
assert.equal(outputs.memory.agents[0].status,'ready');
assert.equal(outputs.memory.agents[0].dreaming.signalCount,3);
assert.equal(outputs.memory.agents[0].issues,0);
assert.equal(outputs.memory.agents[0].embedding.error,'');
assert.equal(outputs.diagnostics.checks.length,5);
assert.equal(outputs.diagnostics.restart.safe,true);
const cronAction=run({op:'action',action:'automation-rerun',id:'job-1',fingerprint:outputs.automations.jobs[0].fingerprint});
assert.deepEqual(cronAction,{ok:true,status:'accepted',observed:true,finished:false});
assert(!JSON.stringify(cronAction).includes('run-1'));
assert.deepEqual(run({op:'action',action:'device-approve',ref:outputs.devices.pending[0].ref,fingerprint:outputs.devices.pending[0].fingerprint}),{ok:true,status:'approved'});
assert.deepEqual(run({op:'action',action:'device-reject',ref:outputs.devices.pending[0].ref,fingerprint:outputs.devices.pending[0].fingerprint}),{ok:true,status:'rejected'});
assert.deepEqual(run({op:'action',action:'plugin-disable',id:'plugin',fingerprint:outputs.extensions.plugins[0].fingerprint}),{ok:true,status:'disabled',restartRequired:false});
assert.deepEqual(run({op:'action',action:'plugin-disable',id:'plugin',fingerprint:outputs.extensions.plugins[0].fingerprint},{CLAW_TEST_PLUGIN_RESTART:'1'}),{ok:true,status:'disabled',restartRequired:true});
assert.deepEqual(run({op:'action',action:'gateway-restart',fingerprint:outputs.diagnostics.restart.fingerprint}),{ok:true,status:'scheduled',recovered:false});
assert.equal(run({op:'action',action:'automation-rerun',id:'job-1',fingerprint:'0'.repeat(64)}).error,'conflict');
assert.equal(run({op:'action',action:'automation-rerun',id:'job-old',fingerprint:outputs.automations.jobs[1].fingerprint}).error,'conflict');
assert.equal(run({op:'action',action:'automation-rerun',id:'job-1',fingerprint:outputs.automations.jobs[0].fingerprint},{CLAW_TEST_CRON_REJECT:'1'}).error,'native_error');
assert.equal(run({op:'action',action:'device-approve',ref:outputs.devices.pending[0].ref,fingerprint:outputs.devices.pending[0].fingerprint},{CLAW_TEST_MISMATCH:'1'}).error,'native_error');
assert.equal(run({op:'action',action:'plugin-disable',id:'plugin',fingerprint:outputs.extensions.plugins[0].fingerprint},{CLAW_TEST_MISMATCH:'1'}).error,'native_error');
const oversizedPairing=run({op:'console',section:'devices'},{CLAW_TEST_MANY_SCOPES:'1'}).pending[0];
assert.equal(oversizedPairing.permissionsComplete,false);
assert.equal(run({op:'action',action:'device-approve',ref:oversizedPairing.ref,fingerprint:oversizedPairing.fingerprint},{CLAW_TEST_MANY_SCOPES:'1'}).error,'conflict');
const redactedPairing=run({op:'console',section:'devices'},{CLAW_TEST_REDACTED_SCOPE:'1'}).pending[0];
assert.equal(redactedPairing.permissionsComplete,false);
assert.equal(redactedPairing.scopes[0],'token=[redactado]');
assert.equal(run({op:'action',action:'device-approve',ref:redactedPairing.ref,fingerprint:redactedPairing.fingerprint},{CLAW_TEST_REDACTED_SCOPE:'1'}).error,'conflict');
assert.ok(run({op:'action',action:'gateway-update',fingerprint:outputs.diagnostics.restart.fingerprint}).error);
const partial=run({op:'console',section:'status'},{CLAW_TEST_FAIL:'backup.status'});
assert.equal(partial.backupsAvailable,false);
assert(partial.alerts.some(alert=>alert.title==='Backup no comprobado'));
assert.equal(run({op:'console',section:'agents'},{CLAW_TEST_FAIL:'status'}).agents.length,1);
assert.equal(run({op:'console',section:'devices'},{CLAW_TEST_FAIL:'device.pair.list'}).nodes.length,1);
assert.equal(run({op:'console',section:'extensions'},{CLAW_TEST_FAIL:'plugins.list'}).skillsAvailable,true);
const partialMemory=run({op:'console',section:'memory'},{CLAW_TEST_FAIL:'doctor.memory.status'}).agents[0];
assert.equal(partialMemory.doctorAvailable,false);
assert(partialMemory.issues>0);

const serialized=JSON.stringify(outputs);
for(const forbidden of ['REAL_TOKEN','JSON_SECRET','SECRET_BEARER','PUBLIC_KEY','PROFILE_ID','EMAIL_SECRET','SESSION_KEY','TRANSCRIPT_SECRET','DEVICE_ID','REQUEST_ID','PRIVATE_LOCATION','192.0.2.1','192.0.2.4','admin@example.com','/home/node/private','/tmp/private','/opt/private','/root/private'])assert(!serialized.includes(forbidden),'leaked '+forbidden);
assert(serialized.includes('token=[redactado]'));
assert.match(source,/scopes:\[adminRead\|\|adminWrite\?'operator.admin':'operator.read'\]/);
assert.match(source,/adminWrite=req\.op==='skill-toggle'\|\|req\.op==='write'\|\|req\.op==='action'/);
const adapterSource=readFileSync(new URL('./settings-claw.mjs',import.meta.url),'utf8');
assert(!adapterSource.includes('client-Bq6un0BN.mjs'));
assert(!adapterSource.includes('device-identity-async-DJeq5qUk.mjs'));
assert(adapterSource.includes("openclawExport('client-','GatewayClient')"));
const panelSource=readFileSync(new URL('./public/openclaw-panel.js',import.meta.url),'utf8');
assert(panelSource.includes('Alertas accionables'));
assert(panelSource.includes('Revisar backup'));
assert(panelSource.includes('solo ofrece backup.status'));
assert(panelSource.includes('Completa y verifica el inicio de sesión en el panel oficial'));
for(const action of ['automation-rerun','device-approve','device-reject','plugin-disable','gateway-restart'])assert(panelSource.includes(action),'panel action missing '+action);
const serverSource=readFileSync(new URL('./server.mjs',import.meta.url),'utf8');
for(const section of Object.keys(outputs))assert(serverSource.includes("'"+section+"'"),'server allowlist missing '+section);
for(const retired of ["'gateway'","'skills'","'tasks'"])assert(!serverSource.match(new RegExp("clawConsoleSections[^;]+"+retired)),'retired section still allowlisted: '+retired);
for(const action of ['automation-rerun','device-approve','device-reject','plugin-disable','gateway-restart'])assert(serverSource.includes("'"+action+"'"),'server action allowlist missing '+action);
assert.match(serverSource,/roundAdmission\(room,targets\)\{\s*if\(clawActionSaving\|\|clawSkillSaving\)/);
assert.match(serverSource,/clawSkillSaving\|\|clawActionSaving\|\|settings\.isSaving\('openclaw'\)/);
assert(serverSource.includes("data.confirmGateway!=='REINICIAR_GATEWAY'"));
console.log('PASS: fixed RPC scope, redacted DTOs, exact skill/action contracts, invalid/stale writes rejected, readback confirmed.');
