import assert from 'node:assert/strict';
import {chmodSync,mkdtempSync,mkdirSync,writeFileSync,copyFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createGeminiPanel} from './gemini-panel.mjs';

const dir=mkdtempSync(join(tmpdir(),'crew-gemini-panel-'));
try{
 const fakeHome=join(dir,'home');
 mkdirSync(join(fakeHome,'.agents','skills','demo-skill'),{recursive:true});
 writeFileSync(join(fakeHome,'.agents','skills','demo-skill','SKILL.md'),'---\nname: demo-skill\ndescription: Skill de prueba\n---\n# Demo');
 // YAML multiline description (>-) + global config skills + plugin skills (enabled vs disabled) + global config rules.
 mkdirSync(join(fakeHome,'.gemini','config','skills','multiline-skill'),{recursive:true});
 writeFileSync(join(fakeHome,'.gemini','config','skills','multiline-skill','SKILL.md'),'---\nname: multiline-skill\ndescription: >-\n  Primera línea de descripción\n  y segunda línea completa.\n---\n# Multi');
 mkdirSync(join(fakeHome,'.gemini','config','plugins','obsidian','skills','obsidian-notes'),{recursive:true});
 writeFileSync(join(fakeHome,'.gemini','config','plugins','obsidian','skills','obsidian-notes','SKILL.md'),'---\nname: obsidian-notes\ndescription: Notas de Obsidian\n---\n# Obsidian');
 mkdirSync(join(fakeHome,'.gemini','config','plugins','paused-plug','skills','hidden-skill'),{recursive:true});
 writeFileSync(join(fakeHome,'.gemini','config','plugins','paused-plug','skills','hidden-skill','SKILL.md'),'---\nname: hidden-skill\ndescription: No debería listarse\n---\n# Hidden');
 mkdirSync(join(fakeHome,'.gemini','config','rules'),{recursive:true});
 mkdirSync(join(fakeHome,'.gemini','antigravity-cli','rules'),{recursive:true});
 writeFileSync(join(fakeHome,'.gemini','GEMINI.md'),'# Reglas globales');
 writeFileSync(join(fakeHome,'.gemini','config','rules','global-config.md'),'# Config rule');
 writeFileSync(join(fakeHome,'.gemini','antigravity-cli','rules','estilo.md'),'# Estilo');

 // Fake agy CLI supporting `plugin list --json`, `mcp list` and counting invocations to test cache refresh.
 const counterFile=join(dir,'agy-calls.txt');
 const fakeAgy=join(dir,'fake-agy');
 writeFileSync(fakeAgy,`#!/usr/bin/env node
import {appendFileSync} from 'node:fs';
appendFileSync(${JSON.stringify(counterFile)},process.argv.slice(2).join(' ')+'\\n');
if(process.argv[2]==='plugin'&&process.argv[3]==='list'&&process.argv[4]==='--json'){
 console.log(JSON.stringify([
  {name:'obsidian',enabled:true,version:'1.2.3',source:'antigravity',skills:['obsidian-notes']},
  {name:'paused-plug',enabled:false,version:'0.1.0',source:'local',skills:['hidden-skill']}
 ]));
}else if(process.argv[2]==='mcp'&&process.argv[3]==='list'){
 console.log('No MCP servers configured.');
}
`);
 chmodSync(fakeAgy,0o755);

 const panel=createGeminiPanel({root:dir,home:fakeHome,agyBin:fakeAgy});
 const data=await panel.getPanel();
 assert.ok(data.skills.some(s=>s.name==='demo-skill'&&s.scope==='compartida'));
 const multi=data.skills.find(s=>s.name==='multiline-skill'&&s.scope==='usuario');
 assert.equal(multi?.description,'Primera línea de descripción y segunda línea completa.');
 assert.ok(data.skills.some(s=>s.name==='obsidian-notes'&&s.scope==='plugin:obsidian'));
 assert.ok(!data.skills.some(s=>s.name==='hidden-skill'));
 assert.equal(data.rules.length,3);
 assert.equal(data.plugins.items.length,2);
 assert.equal(data.plugins.items[0].name,'obsidian');
 assert.equal(data.plugins.items[0].skillsCount,1);
 assert.equal(data.plugins.items[1].enabled,false);
 assert.ok(data.gems.length>=4);
 assert.ok(data.shortcuts.length>=4);

 // Cache holds on regular call and refreshes when refresh=true.
 const {readFileSync}=await import('node:fs');
 const callsBefore=readFileSync(counterFile,'utf8').trim().split('\n').length;
 await panel.getPanel();
 assert.equal(readFileSync(counterFile,'utf8').trim().split('\n').length,callsBefore);
 await panel.getPanel({refresh:true});
 assert.ok(readFileSync(counterFile,'utf8').trim().split('\n').length>callsBefore);

 const created=panel.saveGem({name:'Mi Gem',description:'Desc',instructions:'Responde breve.'});
 assert.equal(created.ok,true);
 assert.equal(panel.getGem(created.gem.id)?.name,'Mi Gem');
 const updated=panel.saveGem({id:created.gem.id,name:'Mi Gem 2',description:'Desc 2',instructions:'Responde claro.'});
 assert.equal(updated.gem.id,created.gem.id);
 assert.equal(panel.getGem(created.gem.id)?.name,'Mi Gem 2');
 assert.throws(()=>panel.saveGem({name:'',instructions:'x'}),/nombre/i);
 assert.throws(()=>panel.saveGem({name:'Sin inst',instructions:''}),/instrucciones/i);
 panel.deleteGem(created.gem.id);
 assert.equal(panel.getGem(created.gem.id),null);

 // HTTP API integration test (auth, CSRF, Gems CRUD, room.gemId + gemName resolution, ?refresh=1)
 mkdirSync(join(dir,'adapters'),{recursive:true});for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(new URL(file,import.meta.url),join(dir,file));
 mkdirSync(join(dir,'data'),{recursive:true});
 writeFileSync(join(dir,'data','rooms.json'),JSON.stringify({requests:[],rooms:[{id:'gem-room',messages:[],agentId:'gemini'},{id:'claude-room',messages:[],agentId:'claude'}]}));
 const base='http://127.0.0.1:4293',headers={'Tailscale-User-Login':'owner@rondadesk.local',Origin:base};
 const child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4293',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0'},stdio:'ignore'});
 try{
  let state;for(let i=0;i<50;i++){try{state=await(await fetch(base+'/api/state',{headers})).json();break;}catch{await new Promise(r=>setTimeout(r,100));}}
  assert(state?.csrf);
  assert.equal((await fetch(base+'/api/gemini/panel')).status,401);
  const panelRes=await fetch(base+'/api/gemini/panel?refresh=1',{headers});
  assert.equal(panelRes.status,200);
  const panelJson=await panelRes.json();
  assert.ok(Array.isArray(panelJson.gems)&&panelJson.gems.length>=4);

  const post=(path,body,withCsrf=true)=>fetch(base+path,{method:'POST',headers:{...headers,...(withCsrf?{'X-Crew-CSRF':state.csrf}:{}),'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('/api/gemini/gems',{name:'Test',instructions:'Be helpful'},false)).status,403);
  const saveRes=await post('/api/gemini/gems',{name:'Test Gem',description:'D',instructions:'Sé directo.'});
  assert.equal(saveRes.status,200);
  const {gem}=await saveRes.json();
  assert.equal((await post('/api/rooms/gem',{roomId:'gem-room',gemId:gem.id})).status,200);
  assert.equal((await post('/api/rooms/gem',{roomId:'claude-room',gemId:gem.id})).status,400);
  assert.equal((await post('/api/rooms/gem',{roomId:'gem-room',gemId:'missing-gem'})).status,404);
  const withGem=await(await fetch(base+'/api/state?view=compact',{headers})).json();
  const gemRoom=withGem.rooms.find(r=>r.id==='gem-room');
  assert.equal(gemRoom?.gemId,gem.id);
  assert.equal(gemRoom?.gemName,'Test Gem');
  const delRes=await post('/api/gemini/gems/delete',{id:gem.id});
  assert.equal(delRes.status,200);
  const after=await(await fetch(base+'/api/state',{headers})).json();
  assert.equal(after.rooms.find(r=>r.id==='gem-room')?.gemId,undefined);
  assert.equal(after.rooms.find(r=>r.id==='gem-room')?.gemName,undefined);
  console.log('PASS: Gemini panel inventory, multiline YAML, plugin JSON, cache refresh, Gems CRUD, gemName binding, auth and CSRF checks.');
 }finally{child.kill();}
}finally{rmSync(dir,{recursive:true,force:true});}
