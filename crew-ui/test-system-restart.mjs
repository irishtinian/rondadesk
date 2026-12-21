// Reinicio del panel (/api/system/restart): identidad, CSRF, rechazo fuera de systemd y reinicio real en una unidad transitoria de usuario.
// Servidores aislados en un directorio temporal. Sin agentes reales; nunca toca mycrewai-ui.service.
import {mkdtempSync,copyFileSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn,spawnSync} from 'node:child_process';import assert from 'node:assert/strict';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-restart-test-'));
mkdirSync(join(dir,'adapters'),{recursive:true});for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,file),join(dir,file));
mkdirSync(join(dir,'data'));writeFileSync(join(dir,'data','rooms.json'),JSON.stringify({requests:[],rooms:[{id:'a',title:'A',messages:[]}]}));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const client=base=>{const headers={'Tailscale-User-Login':'fixture-owner',Origin:base};let csrf='';return {
 async state(){const response=await fetch(base+'/api/state',{headers,signal:AbortSignal.timeout(2000)});const json=await response.json();csrf=json.csrf;return json;},
 async wait(){for(let i=0;i<80;i++){try{return await this.state();}catch{await pause(150);}}throw Error('El servidor de pruebas no arrancó en '+base);},
 restart:(body={},extra={})=>fetch(base+'/api/system/restart',{method:'POST',headers:{...headers,'X-Crew-CSRF':csrf,'Content-Type':'application/json',...extra},body:JSON.stringify(body)})};};
const unit='crew-restart-test-'+process.pid+'.service';let child,done=[];
try{
 // 1) Lanzado a mano (sin INVOCATION_ID): exige identidad y CSRF, y no intenta reiniciar nada.
 const base='http://127.0.0.1:4361',env={...process.env,PORT:'4361',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',LAB_OWNER:'fixture-owner'};delete env.INVOCATION_ID;
 child=spawn(process.execPath,[join(dir,'server.mjs')],{env,stdio:'ignore'});const plain=client(base);await plain.wait();
 assert.equal((await fetch(base+'/api/system/restart',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:'{}'})).status,401);
 assert.equal((await plain.restart({}, {'X-Crew-CSRF':'malo'})).status,403);
 const refused=await plain.restart();assert.equal(refused.status,501);assert.match((await refused.json()).error,/systemd/);
 await pause(600);await plain.state();done.push('identity, CSRF and refusal outside systemd');
 child.kill();child=null;
 // 2) Bajo systemd de usuario: el reinicio cambia el proceso principal y el panel vuelve con los datos intactos.
 const probe=spawnSync('systemd-run',['--user','--version'],{stdio:'ignore'});
 if(probe.status!==0||!process.env.XDG_RUNTIME_DIR){done.push('SKIPPED real restart (no systemd user session)');}
 else{
  const live='http://127.0.0.1:4362';
  const started=spawnSync('systemd-run',['--user','--quiet','--collect','--unit',unit,'-p','WorkingDirectory='+dir,'-p','KillMode=control-group','-E','PORT=4362','-E','LAB_ORIGIN='+live,'-E','LAB_OWNER=fixture-owner',process.execPath,join(dir,'server.mjs')],{encoding:'utf8'});
  assert.equal(started.status,0,started.stderr);
  const pid=()=>spawnSync('systemctl',['--user','show',unit,'-p','MainPID','--value'],{encoding:'utf8'}).stdout.trim();
  const managed=client(live);await managed.wait();const before=pid();assert.match(before,/^[1-9]\d*$/);
  const accepted=await managed.restart();assert.equal(accepted.status,202);assert.equal((await accepted.json()).unit,unit);
  let after=before;for(let i=0;i<80&&(after===before||after==='0'||!after);i++){await pause(150);after=pid();}
  assert.notEqual(after,before,'El proceso principal debe cambiar tras el reinicio');
  const state=await managed.wait();assert(state.rooms.some(room=>room.id==='a'),'Los datos siguen ahí tras reiniciar');
  done.push('real restart of a transient user unit (new main PID, data kept)');
 }
 console.log('PASS: system restart — '+done.join('; ')+'. No real agents invoked.');
}finally{child?.kill();spawnSync('systemctl',['--user','stop',unit],{stdio:'ignore'});rmSync(dir,{recursive:true,force:true});}
