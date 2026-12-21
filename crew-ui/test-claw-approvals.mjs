// Relevo de aprobaciones de OpenClaw a la sala: exec, plugin y «system-agent» (cambios de configuración, OpenClaw 2026.12+).
// Aislado: se sustituyen claw_rpc y approve del puente; no se contacta el gateway.
import {mkdtempSync,copyFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
const source=dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(join(tmpdir(),'crew-claw-approvals-test-'));
try{
 // 1) El canal deja pasar los métodos que usa el puente y nada más.
 const channel=readFileSync(join(source,'claw-channel.mjs'),'utf8');
 const allow=new RegExp(channel.match(/if\(!\/(.+?)\/\.test\(r\.method\)/)[1]);
 for(const m of ['exec.approval.list','exec.approval.resolve','plugin.approval.list','plugin.approval.resolve','openclaw.approval.list','approval.resolve'])assert.ok(allow.test(m),m+' debe pasar');
 for(const m of ['config.set','openclaw.approval.request','sessions.delete','exec.approval.request'])assert.ok(!allow.test(m),m+' no debe pasar');
 // 2) El puente pregunta por los tres tipos, filtra por su sesión y resuelve cada uno por su método.
 for(const file of ['native_bridge.py','codex_connection.py'])copyFileSync(join(source,file),join(root,file));
 const harness=String.raw`
import json,sys,threading
sys.path.insert(0,sys.argv[1])
import native_bridge as nb
key='agent:main:explicit:s1';calls=[];asked=[]
lists={'exec.approval.list':[{'id':'e1','request':{'sessionKey':key,'command':'ls'}}],
 'plugin.approval.list':[{'id':'p-other','request':{'sessionKey':'agent:main:explicit:otra','pluginId':'x'}}],
 'openclaw.approval.list':[{'id':'system-agent:1','request':{'sessionKey':key,'title':'OpenClaw change','command':'set config agents.defaults.models'}}]}
def rpc(method,params):
    calls.append([method,params]);return lists.get(method,{})
def approve(title,details):
    asked.append([title,details]);return 'cambiar su configuración' in title
nb.claw_rpc=rpc;nb.approve=approve
done=threading.Event();t=threading.Thread(target=nb.poll_claw_approvals,args=(key,done));t.start()
threading.Timer(2.6,done.set).start();t.join(5)
print(json.dumps({'calls':calls,'asked':asked}))`;
 const run=spawnSync('python3',['-I','-c',harness,root],{encoding:'utf8',timeout:20000});
 assert.equal(run.status,0,run.stderr);
 const {calls,asked}=JSON.parse(run.stdout.trim().split('\n').at(-1));
 const resolves=calls.filter(([m])=>/resolve$/.test(m));
 assert.deepEqual(calls.filter(([m])=>/list$/.test(m)).map(([m])=>m),['exec.approval.list','plugin.approval.list','openclaw.approval.list']);
 assert.equal(asked.length,2,'solo las dos aprobaciones de esta sesión');
 assert.match(asked[1][0],/cambiar su configuración/);assert.equal(asked[1][1].command,'set config agents.defaults.models');
 assert.deepEqual(resolves,[['exec.approval.resolve',{id:'e1',decision:'deny'}],['approval.resolve',{id:'system-agent:1',kind:'system-agent',decision:'allow-once'}]]);
 console.log('ok claw-approvals');
}finally{rmSync(root,{recursive:true,force:true});}
