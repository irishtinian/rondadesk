// Panel de Claude: inventario de solo lectura de skills, comandos, subagentes, plugins, MCP, hooks y reglas de Claude Code en el PC.
// Solo DOM (sin innerHTML ni estilos en línea) por la CSP del panel. Reutiliza las clases del panel de Gemini.
(() => {
 const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
 const dialog=el('dialog',undefined,'gemini-dialog');dialog.id='claude-panel';dialog.setAttribute('aria-label','Skills y herramientas de Claude');document.body.append(dialog);
 let section='skills',data=null,loading=false,health=null,checking=false;
 const header=el('div',undefined,'heading'),close=el('button','Volver al chat');close.type='button';close.onclick=()=>dialog.close();
 header.append(el('h2','Claude · Skills y herramientas'),close);
 const nav=el('nav',undefined,'gemini-tabs');nav.setAttribute('aria-label','Secciones de Claude');
 const notice=el('p',undefined,'muted');notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
 const body=el('div',undefined,'gemini-body');dialog.append(header,nav,notice,body);
 const SECTIONS=[['skills','Skills'],['commands','Comandos'],['agents','Subagentes'],['mcp','MCP y plugins'],['config','Reglas y hooks']];
 for(const [id,label] of SECTIONS){const tab=el('button',label);tab.type='button';tab.dataset.section=id;tab.onclick=()=>render(id);nav.append(tab);}
 const reload=el('button','Actualizar');reload.type='button';reload.onclick=()=>{void load(true);void loadHealth(true);};nav.append(reload);

 function list(title,items,empty,describe){
  body.append(el('h3',title+' · '+items.length));
  if(!items.length){body.append(el('p',empty,'muted'));return;}
  for(const item of items){const [name,detail]=describe(item),card=el('article',undefined,'gemini-card');card.append(el('h4',name));if(detail)card.append(el('p',detail,'muted'));body.append(card);}
 }
 function render(id){
  section=id;for(const tab of nav.querySelectorAll('[data-section]'))tab.setAttribute('aria-pressed',String(tab.dataset.section===id));
  body.replaceChildren();if(!data)return;
  if(!data.available){body.append(el('p','No se encontró la carpeta de Claude Code (~/.claude) en el PC.','muted'));return;}
  if(id==='skills')list('Skills',data.skills,'No hay skills instaladas.',skill=>[skill.name+' · '+skill.scope,skill.description]);
  else if(id==='commands')list('Comandos',data.commands,'No hay comandos propios (~/.claude/commands).',command=>[command.name,command.description]);
  else if(id==='agents')list('Subagentes',data.agents,'No hay subagentes definidos (~/.claude/agents).',agent=>[agent.name+(agent.model?' · '+agent.model:''),agent.description]);
  else if(id==='mcp'){
   // Estado según `claude mcp list`; mientras llega se muestra «Comprobando…».
   const state=(kind,name)=>{
    if(checking&&!health)return 'Comprobando…';
    if(!health)return '';if(!health.ok)return 'Estado no disponible';
    return health.servers.find(server=>server.kind===kind&&server.name===name)?.label||'Sin datos de estado';
   };
   const extra=health?.ok?health.servers.filter(server=>server.kind==='connector'&&!data.connectors.some(item=>item.name===server.name)).map(server=>({name:server.name})):[];
   if(health&&!health.ok)body.append(el('p',health.error==='timeout'?'La comprobación de estado tardó demasiado. Pulsa Actualizar para reintentar.':'No se pudo comprobar el estado con la CLI de Claude.','muted'));
   list('Conectores de claude.ai',[...data.connectors,...extra],'No hay conectores de claude.ai usados por la CLI.',connector=>[connector.name,state('connector',connector.name)]);
   list('Servidores MCP',data.mcp,'No hay servidores MCP configurados para el usuario.',server=>[server.name,[server.transport+(server.program?' · '+server.program:''),state('mcp',server.name)].filter(Boolean).join(' · ')]);
   list('Plugins',data.plugins,'No hay plugins instalados.',plugin=>[plugin.name+(plugin.enabled?'':' · desactivado'),[plugin.marketplace,plugin.version].filter(Boolean).join(' · ')]);
  }else{
   list('Reglas',data.rules,'No hay archivo de reglas global (~/.claude/CLAUDE.md).',rule=>[rule.name+' · '+rule.scope,rule.bytes+' bytes']);
   list('Hooks',data.hooks,'No hay hooks configurados.',hook=>[hook.event,hook.count===1?'1 acción':hook.count+' acciones']);
   const settings=[data.settings?.model&&['Modelo por defecto de la CLI',data.settings.model],data.settings?.permissionMode&&['Modo de permisos por defecto',data.settings.permissionMode]].filter(Boolean);
   if(settings.length)list('Ajustes',settings,'',setting=>setting);
  }
  body.append(el('p','Solo lectura. Para añadir, quitar o cambiar algo, pídeselo a Claude en el chat o edita ~/.claude en el PC.','muted'));
 }
 async function load(force){
  if(loading)return;if(!force&&data){render(section);return;}
  loading=true;notice.textContent='Leyendo la configuración de Claude en el PC…';
  try{
   const response=await fetch('/api/claude/panel',{cache:'no-store',signal:AbortSignal.timeout(15000)}),json=await response.json().catch(()=>null);
   if(!response.ok||!json)throw Error(json?.error||'No se pudo leer la configuración de Claude ('+response.status+').');
   data=json;notice.textContent='Actualizado '+new Date().toLocaleTimeString('es');render(section);
  }catch(error){notice.textContent=error.name==='TimeoutError'||error instanceof TypeError?'El PC no respondió. Comprueba la conexión y pulsa Actualizar.':error.message;}
  finally{loading=false;}
 }
 async function loadHealth(force){
  if(checking||(!force&&health))return;
  checking=true;if(force)health=null;if(section==='mcp')render(section);
  try{
   const response=await fetch('/api/claude/mcp-health'+(force?'?refresh=1':''),{cache:'no-store',signal:AbortSignal.timeout(60000)}),json=await response.json().catch(()=>null);
   health=response.ok&&json?json:{ok:false,servers:[],error:'unavailable'};
  }catch(error){health={ok:false,servers:[],error:error.name==='TimeoutError'?'timeout':'unavailable'};}
  finally{checking=false;if(section==='mcp')render(section);}
 }
 // Botón en la pestaña de Claude, bajo la presentación del espacio.
 const before=window.renderSessions;
 window.renderSessions=room=>{
  before?.(room);
  let bar=document.querySelector('#claude-tools-bar');
  if(!bar){
   bar=el('div',undefined,'gemini-bar');bar.id='claude-tools-bar';
   const open=el('button','Skills, MCP y herramientas');open.type='button';open.id='claude-panel-open';open.onclick=()=>{dialog.showModal();void load(false);void loadHealth(false);};
   bar.append(open);document.querySelector('#space-intro')?.after(bar);
  }
  bar.hidden=room?.agentId!=='claude';
 };
})();
