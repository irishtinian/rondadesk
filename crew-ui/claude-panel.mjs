// Panel de Claude para RondaDesk: inventario de solo lectura de lo que Claude Code tiene instalado en este PC
// (skills, comandos, subagentes, plugins, servidores MCP, hooks y reglas). Solo lee disco: no lanza la CLI.
// De los servidores MCP y los hooks se devuelve nombre y tipo, nunca argumentos, cabeceras ni variables de entorno.
// El estado de MCP y conectores es aparte (getMcpHealth): lanza `claude mcp list`, que tarda unos segundos, y solo devuelve nombre y estado.
import {findBin} from './runtime-paths.mjs';
import {existsSync,readFileSync,readdirSync,statSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {homedir} from 'node:os';
import {join,basename} from 'node:path';

const MAX_ITEMS=200;

function cleanText(value,max=240){
 if(typeof value!=='string')return '';
 return value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
}
function readJson(file){try{return JSON.parse(readFileSync(file,'utf8'));}catch{return null;}}
function entries(dir){try{return readdirSync(dir,{withFileTypes:true}).filter(entry=>!entry.name.startsWith('.'));}catch{return [];}}
// statSync sigue enlaces: una skill enlazada desde otra carpeta cuenta igual que una copiada.
function isDir(path){try{return statSync(path).isDirectory();}catch{return false;}}
function isFile(path){try{return statSync(path).isFile();}catch{return false;}}

// Nombre y descripción del frontmatter de un Markdown (SKILL.md, comando o subagente).
function frontmatter(file,fallbackName){
 let name=fallbackName,description='',model='';
 try{
  const head=readFileSync(file,'utf8').slice(0,8192).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if(head){
   const field=key=>{const match=head[1].match(new RegExp('^'+key+':\\s*(.+)$','m'));return match?cleanText(match[1].replace(/^['"]|['"]$/g,'')):'';};
   name=cleanText(field('name'),100)||fallbackName;description=field('description');model=cleanText(field('model'),60);
  }
 }catch{}
 return {name,description,model};
}

function scanSkills(dir,scope){
 const found=[];
 for(const entry of entries(dir)){
  const file=join(dir,entry.name,'SKILL.md');
  if(!isDir(join(dir,entry.name))||!isFile(file))continue;
  const {name,description}=frontmatter(file,entry.name);found.push({name,description,scope});
 }
 return found;
}
// Comandos: un .md por comando; una subcarpeta hace de prefijo (gsd/plan-phase.md → /gsd:plan-phase).
function scanCommands(dir,prefix='',depth=0){
 const found=[];
 for(const entry of entries(dir)){
  const path=join(dir,entry.name);
  if(isDir(path)){if(depth<2)found.push(...scanCommands(path,prefix+entry.name+':',depth+1));continue;}
  if(!entry.name.endsWith('.md')||!isFile(path))continue;
  const fallback=basename(entry.name,'.md');found.push({name:'/'+prefix+fallback,description:frontmatter(path,fallback).description});
 }
 return found;
}
function scanAgents(dir){
 const found=[];
 for(const entry of entries(dir)){
  const path=join(dir,entry.name);if(!entry.name.endsWith('.md')||!isFile(path))continue;
  const {name,description,model}=frontmatter(path,basename(entry.name,'.md'));found.push({name,description,model});
 }
 return found;
}
function scanPlugins(claudeDir,settings){
 const installed=readJson(join(claudeDir,'plugins','installed_plugins.json'))?.plugins,enabled=settings?.enabledPlugins||{},found=[],skills=[];
 if(!installed||typeof installed!=='object')return {plugins:found,skills};
 for(const [id,installs] of Object.entries(installed)){
  const install=Array.isArray(installs)?installs[0]:null,[name,marketplace='']=id.split('@');
  found.push({name:cleanText(name,100),marketplace:cleanText(marketplace,100),version:cleanText(String(install?.version||''),40),enabled:enabled[id]!==false});
  if(typeof install?.installPath==='string'&&enabled[id]!==false)skills.push(...scanSkills(join(install.installPath,'skills'),'plugin '+cleanText(name,60)));
 }
 return {plugins:found,skills};
}
// Solo el nombre, el transporte y el programa (sin ruta ni argumentos): ahí es donde suelen ir las claves.
function scanMcp(home){
 const servers=readJson(join(home,'.claude.json'))?.mcpServers;
 if(!servers||typeof servers!=='object')return [];
 return Object.entries(servers).map(([name,config])=>({name:cleanText(name,100),transport:cleanText(String(config?.type||(config?.url?'http':'stdio')),20),
  program:typeof config?.command==='string'?cleanText(basename(config.command),60):''}));
}
// Conectores de claude.ai que la CLI ya ha usado (guardados en ~/.claude.json). La lista completa llega con getMcpHealth.
function scanConnectors(home){
 const names=readJson(join(home,'.claude.json'))?.claudeAiMcpEverConnected;
 if(!Array.isArray(names))return [];
 return [...new Set(names.filter(name=>typeof name==='string').map(name=>cleanText(name.replace(/^claude\.ai\s+/,''),100)).filter(Boolean))].map(name=>({name}));
}
// Línea de `claude mcp list`: «nombre: orden o URL - ✔ Connected». La parte central puede llevar claves: se descarta.
const HEALTH=[['✔','connected','Conectado'],['!','needs-auth','Necesita autenticación'],['✗','failed','Error al conectar'],['⏸','pending','Pendiente de aprobación'],['-','not-checked','Sin comprobar']];
export function parseMcpList(output){
 const found=[];
 for(const line of String(output||'').split(/\r?\n/)){
  const match=line.match(/^(.+?): .* - (\S+)\s+(.+?)\s*$/);if(!match)continue;
  const known=HEALTH.find(([symbol])=>symbol===match[2]);if(!known)continue;
  const connector=/^claude\.ai\s+/.test(match[1]);
  found.push({name:cleanText(match[1].replace(/^claude\.ai\s+/,''),100),kind:connector?'connector':'mcp',status:known[1],label:known[2]});
 }
 return found;
}
function scanHooks(settings){
 const hooks=settings?.hooks;
 if(!hooks||typeof hooks!=='object')return [];
 return Object.entries(hooks).map(([event,groups])=>({event:cleanText(event,60),count:Array.isArray(groups)?groups.reduce((sum,group)=>sum+(Array.isArray(group?.hooks)?group.hooks.length:1),0):0}));
}
function scanRules(claudeDir){
 const found=[],file=join(claudeDir,'CLAUDE.md');
 try{const info=statSync(file);if(info.isFile())found.push({name:'CLAUDE.md',scope:'global',bytes:info.size});}catch{}
 return found;
}

export function createClaudePanel({home=homedir(),claudeBin=findBin('claude',{home})||join(home,'.local','bin','claude'),healthTtl=60000,healthTimeout=45000}={}){
 const claudeDir=join(home,'.claude');
 let healthCache=null,healthRun=null;
 // Se ejecuta desde HOME (carpeta de confianza) para que la CLI arranque también los MCP stdio y no los deje «sin comprobar».
 function runHealth(){
  return new Promise(resolve=>execFile(claudeBin,['mcp','list'],{cwd:home,encoding:'utf8',timeout:healthTimeout,maxBuffer:1<<20,env:{...process.env,NO_COLOR:'1'}},(error,stdout)=>{
   const servers=parseMcpList(stdout);
   resolve(servers.length||!error?{ok:true,checkedAt:new Date().toISOString(),servers}:{ok:false,checkedAt:new Date().toISOString(),servers:[],error:error.killed?'timeout':'unavailable'});
  }));
 }
 return {
  async getMcpHealth({refresh=false}={}){
   if(!refresh&&healthCache&&Date.now()-healthCache.at<healthTtl)return healthCache.data;
   healthRun??=runHealth().then(data=>{healthCache={at:Date.now(),data};return data;}).finally(()=>{healthRun=null;});
   return healthRun;
  },
  getPanel(){
   const settings=readJson(join(claudeDir,'settings.json'))||{},{plugins,skills:pluginSkills}=scanPlugins(claudeDir,settings);
   const byName=(a,b)=>a.name.localeCompare(b.name,'es');
   return {
    available:existsSync(claudeDir),
    skills:[...scanSkills(join(claudeDir,'skills'),'usuario').sort(byName),...pluginSkills.sort(byName)].slice(0,MAX_ITEMS),
    commands:scanCommands(join(claudeDir,'commands')).sort(byName).slice(0,MAX_ITEMS),
    agents:scanAgents(join(claudeDir,'agents')).sort(byName).slice(0,MAX_ITEMS),
    plugins:plugins.sort(byName).slice(0,MAX_ITEMS),
    mcp:scanMcp(home).sort(byName).slice(0,MAX_ITEMS),
    connectors:scanConnectors(home).sort(byName).slice(0,MAX_ITEMS),
    hooks:scanHooks(settings),
    rules:scanRules(claudeDir),
    settings:{model:cleanText(typeof settings.model==='string'?settings.model:'',80),permissionMode:cleanText(typeof settings.permissions?.defaultMode==='string'?settings.permissions.defaultMode:'',40)}
   };
  }
 };
}
