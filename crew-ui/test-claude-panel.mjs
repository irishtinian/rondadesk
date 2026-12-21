// Panel de Claude: inventario de solo lectura sobre un HOME falso (sin CLI ni agentes reales) y acceso por HTTP solo con identidad.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,copyFileSync,rmSync,chmodSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {spawn} from 'node:child_process';
import {createClaudePanel,parseMcpList} from './claude-panel.mjs';
const dir=mkdtempSync(join(tmpdir(),'crew-claude-panel-')),home=join(dir,'home'),claude=join(home,'.claude');
const write=(path,text)=>{mkdirSync(join(path,'..'),{recursive:true});writeFileSync(path,text);};
try{
 assert.equal(createClaudePanel({home}).getPanel().available,false,'Sin ~/.claude se indica y no falla');
 write(join(claude,'skills','demo','SKILL.md'),'---\nname: demo\ndescription: "Skill de prueba"\n---\n# Demo');
 mkdirSync(join(claude,'skills','sin-skill'),{recursive:true});
 write(join(claude,'commands','suelto.md'),'---\ndescription: Comando suelto\n---');write(join(claude,'commands','gsd','plan.md'),'---\ndescription: Planificar\n---');
 write(join(claude,'agents','contable.md'),'---\nname: accountant\ndescription: Contabilidad\nmodel: sonnet\n---');
 write(join(claude,'CLAUDE.md'),'# Reglas');
 const pluginPath=join(dir,'plugin-x');write(join(pluginPath,'skills','extra','SKILL.md'),'---\nname: extra\ndescription: De plugin\n---');
 write(join(claude,'plugins','installed_plugins.json'),JSON.stringify({plugins:{'x@tienda':[{version:'1.2.0',installPath:pluginPath}],'apagado@tienda':[{version:'0.1',installPath:pluginPath}]}}));
 write(join(claude,'settings.json'),JSON.stringify({model:'fable',permissions:{defaultMode:'plan'},enabledPlugins:{'apagado@tienda':false},env:{CLAVE:'SECRETO-ENV'},
  hooks:{PreToolUse:[{matcher:'Bash',hooks:[{type:'command',command:'guard --token SECRETO-HOOK'},{type:'command',command:'otro'}]}],Stop:[{hooks:[{type:'command',command:'fin'}]}]}}));
 write(join(home,'.claude.json'),JSON.stringify({oauthAccount:{token:'SECRETO-CUENTA'},claudeAiMcpEverConnected:['claude.ai Gmail','claude.ai Canva',7],mcpServers:{local:{type:'stdio',command:'/opt/bin/servidor',args:['--key','SECRETO-ARG'],env:{API_KEY:'SECRETO-MCP'}},remoto:{url:'https://ejemplo.test/mcp?key=SECRETO-URL',headers:{Authorization:'Bearer SECRETO-CABECERA'}}}}));
 const data=createClaudePanel({home}).getPanel();
 assert.equal(data.available,true);
 assert.deepEqual(data.skills,[{name:'demo',description:'Skill de prueba',scope:'usuario'},{name:'extra',description:'De plugin',scope:'plugin x'}],'Skills del usuario y de plugins activos; carpetas sin SKILL.md no cuentan');
 assert.deepEqual(data.commands,[{name:'/gsd:plan',description:'Planificar'},{name:'/suelto',description:'Comando suelto'}]);
 assert.deepEqual(data.agents,[{name:'accountant',description:'Contabilidad',model:'sonnet'}]);
 assert.deepEqual(data.plugins,[{name:'apagado',marketplace:'tienda',version:'0.1',enabled:false},{name:'x',marketplace:'tienda',version:'1.2.0',enabled:true}]);
 assert.deepEqual(data.mcp,[{name:'local',transport:'stdio',program:'servidor'},{name:'remoto',transport:'http',program:''}]);
 assert.deepEqual(data.connectors,[{name:'Canva'},{name:'Gmail'}],'Conectores de claude.ai ya usados, sin el prefijo y sin valores raros');
 assert.deepEqual(data.hooks,[{event:'PreToolUse',count:2},{event:'Stop',count:1}]);
 assert.deepEqual(data.rules,[{name:'CLAUDE.md',scope:'global',bytes:8}]);assert.deepEqual(data.settings,{model:'fable',permissionMode:'plan'});
 assert(!JSON.stringify(data).includes('SECRETO'),'Ningún argumento, cabecera, URL, variable ni orden de hook sale del servidor');
 // Estado de MCP y conectores: CLI falsa con claves en la parte central de cada línea, que nunca deben salir.
 const fakeOutput=['Checking MCP server health…','','claude.ai Gmail: https://g.test/mcp?key=SECRETO-URL - ✔ Connected','claude.ai Higgsfield: https://h.test/mcp - ! Needs authentication',
  'local: /opt/bin/servidor --key SECRETO-ARG - ✗ Failed to connect','remoto: https://ejemplo.test/mcp (HTTP) - ✔ Connected','proyecto: npx x - ⏸ Pending approval','raro: algo - ? Desconocido'].join('\n');
 assert.deepEqual(parseMcpList(fakeOutput),[{name:'Gmail',kind:'connector',status:'connected',label:'Conectado'},{name:'Higgsfield',kind:'connector',status:'needs-auth',label:'Necesita autenticación'},
  {name:'local',kind:'mcp',status:'failed',label:'Error al conectar'},{name:'remoto',kind:'mcp',status:'connected',label:'Conectado'},{name:'proyecto',kind:'mcp',status:'pending',label:'Pendiente de aprobación'}]);
 const counter=join(dir,'calls'),fakeBin=join(home,'.local','bin','claude');writeFileSync(counter,'');
 write(fakeBin,'#!/bin/sh\necho x >> '+JSON.stringify(counter)+'\n[ "$1 $2" = "mcp list" ] || exit 3\n[ "$PWD" = '+JSON.stringify(home)+' ] || exit 4\ncat <<\'FIN\'\n'+fakeOutput+'\nFIN\n');chmodSync(fakeBin,0o755);
 const calls=()=>readFileSync(counter,'utf8').split('\n').filter(Boolean).length;
 const panel=createClaudePanel({home});
 const [first,second]=await Promise.all([panel.getMcpHealth(),panel.getMcpHealth()]);
 assert.equal(first.ok,true);assert.equal(first.servers.length,5,'Se ejecuta desde HOME y devuelve solo nombre y estado');assert.equal(second,first);assert.equal(calls(),1,'Dos peticiones simultáneas comparten una sola ejecución');
 await panel.getMcpHealth();assert.equal(calls(),1,'Caché de 60 s');
 await panel.getMcpHealth({refresh:true});assert.equal(calls(),2,'Actualizar fuerza una comprobación nueva');
 assert(!JSON.stringify(first).includes('SECRETO')&&!JSON.stringify(first).includes('http'),'Ni URL ni orden salen del servidor');
 const missing=await createClaudePanel({home,claudeBin:join(dir,'no-existe')}).getMcpHealth();assert.deepEqual([missing.ok,missing.error,missing.servers],[false,'unavailable',[]]);
 write(join(dir,'lento'),'#!/bin/sh\nsleep 5\n');chmodSync(join(dir,'lento'),0o755);
 const slow=await createClaudePanel({home,claudeBin:join(dir,'lento'),healthTimeout:200}).getMcpHealth();assert.deepEqual([slow.ok,slow.error],[false,'timeout']);
 // HTTP: solo con identidad; el servidor real responde con la misma forma.
 mkdirSync(join(dir,'adapters'),{recursive:true});for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','native-runtime.mjs','adapters/example-adapter.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(new URL(file,import.meta.url),join(dir,file));
 const base='http://127.0.0.1:4363',headers={'Tailscale-User-Login':'fixture-owner',Origin:base};
 const child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,HOME:home,PORT:'4363',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',LAB_OWNER:'fixture-owner'},stdio:'ignore'});
 try{
  let ready=false;for(let i=0;i<60&&!ready;i++){try{ready=(await fetch(base+'/api/state',{headers})).ok;}catch{await new Promise(resolve=>setTimeout(resolve,100));}}
  assert(ready,'El servidor de pruebas no arrancó');
  assert.equal((await fetch(base+'/api/claude/panel')).status,401);
  const response=await fetch(base+'/api/claude/panel',{headers});assert.equal(response.status,200);
  const json=await response.json();assert.deepEqual(json.mcp.map(server=>server.name),['local','remoto']);assert(!JSON.stringify(json).includes('SECRETO'));
  assert.equal((await fetch(base+'/api/claude/mcp-health')).status,401);
  const healthResponse=await fetch(base+'/api/claude/mcp-health?refresh=1',{headers});assert.equal(healthResponse.status,200);
  const healthJson=await healthResponse.json();assert.deepEqual(healthJson.servers.map(server=>server.name+':'+server.status),['Gmail:connected','Higgsfield:needs-auth','local:failed','remoto:connected','proyecto:pending']);
  assert(!JSON.stringify(healthJson).includes('SECRETO'));
 }finally{child.kill();}
 console.log('PASS: Claude panel — read-only inventory (skills, plugin skills, commands, subagents, plugins, MCP, claude.ai connectors, hooks, rules, settings), MCP/connector health from a fake `claude mcp list` (status only, shared run, 60 s cache, forced refresh, missing CLI, timeout), no secrets leave the server, identity required. No real CLI.');
}finally{rmSync(dir,{recursive:true,force:true});}
