// Gemini / Antigravity panel backend for RondaDesk:
// - Read-only inventory of local Antigravity skills, rules, plugins, and MCP servers (redacted, no secrets).
// - Persistent user-defined Gems (custom instruction presets) stored in data/gemini-gems.json.
import {findBin} from './runtime-paths.mjs';
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,statSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';

const MAX_GEMS=30,MAX_NAME=80,MAX_DESC=200,MAX_INSTRUCTIONS=4000;

const DEFAULT_GEMS=[
 {
  id:'gem-deep-research',
  name:'Deep Research',
  description:'Investigación exhaustiva con fuentes verificadas y resumen ejecutivo.',
  instructions:'Actúa como investigador analítico profundo. Divide la consulta en subtemas, contrasta múltiples fuentes fiables con búsqueda web y entrega un informe estructurado con: 1) Resumen ejecutivo, 2) Hallazgos clave con fuentes, 3) Riesgos o incógnitas y 4) Recomendaciones accionables.'
 },
 {
  id:'gem-creative-studio',
  name:'Estudio Creativo',
  description:'Generación de imágenes, dirección artística, copy y guiones.',
  instructions:'Actúa como director creativo multimedia. Cuando pida una imagen, usa tu herramienta nativa de generación de imágenes y entrégala como archivo en el outbox. Cuida la composición, el estilo visual y ofrece variantes concisas si aporta valor.'
 },
 {
  id:'gem-architect',
  name:'Arquitecto Técnico',
  description:'Diseño de sistemas, trade-offs y planes de implementación paso a paso.',
  instructions:'Actúa como arquitecto de software senior. Antes de proponer código, identifica supuestos, riesgos, alternativas y trade-offs. Prioriza soluciones simples, verificables y fáciles de mantener.'
 },
 {
  id:'gem-editor',
  name:'Corrector y Redactor',
  description:'Claridad, estructura y tono directo en español o inglés.',
  instructions:'Actúa como editor profesional. Mejora claridad, precisión y ritmo sin cambiar mi intención ni inventar datos. Cuando revises un texto, entrega primero la versión mejorada y luego un breve resumen de cambios.'
 }
];

const GOOGLE_SHORTCUTS=[
 {name:'Gemini (app web)',url:'https://gemini.google.com',detail:'App oficial de Gemini · Live, Canvas y extensiones consumer'},
 {name:'Google Flow (Veo)',url:'https://labs.google/fx/tools/flow',detail:'Estudio creativo con tus créditos Ultra y generación de vídeo Veo'},
 {name:'NotebookLM',url:'https://notebooklm.google.com',detail:'Cuadernos de fuentes y Audio Overviews con límites Ultra'},
 {name:'Google AI Studio',url:'https://aistudio.google.com',detail:'Pruebas rápidas de modelos, API keys y Gemini Live API'},
 {name:'Antigravity Docs',url:'https://antigravity.google/docs',detail:'Documentación de CLI, Skills, Rules, Plugins y MCP'}
];

function cleanText(value,max=200){
 if(typeof value!=='string')return '';
 return value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
}

function parseFrontmatterField(fm,field,max){
 const lines=fm.split(/\r?\n/);
 const re=new RegExp('^'+field+':\\s*(.*)$');
 for(let i=0;i<lines.length;i++){
  const match=lines[i].match(re);
  if(!match)continue;
  const first=match[1].trim();
  const isBlock=!first||/^[>|][+-]?\d*$/.test(first);
  const parts=isBlock?[]:[first.replace(/^['"]|['"]$/g,'')];
  for(let j=i+1;j<lines.length;j++){
   const line=lines[j];
   if(/^\s+\S/.test(line)){parts.push(line.trim());continue;}
   if(isBlock&&/^\s*$/.test(line))continue;
   break;
  }
  return cleanText(parts.join(' '),max);
 }
 return '';
}

function parseSkillMeta(filePath,fallbackName,scope){
 try{
  const raw=readFileSync(filePath,'utf8').slice(0,8192);
  let name=fallbackName,description='';
  const fm=raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if(fm){
   const n=parseFrontmatterField(fm[1],'name',100);if(n)name=n;
   description=parseFrontmatterField(fm[1],'description',240);
  }
  return {name,description,scope};
 }catch{return {name:fallbackName,description:'',scope};}
}

function scanSkills(home,plugins){
 const roots=[
  {dir:join(home,'.agents','skills'),scope:'compartida'},
  {dir:join(home,'.gemini','config','skills'),scope:'usuario'},
  {dir:join(home,'.gemini','antigravity-cli','skills'),scope:'usuario'}
 ];
 const disabledPlugins=new Set((plugins?.items||[]).filter(p=>p&&typeof p.name==='string'&&p.enabled===false).map(p=>p.name.toLowerCase()));
 const pluginsDir=join(home,'.gemini','config','plugins');
 if(existsSync(pluginsDir)){
  try{
   for(const entry of readdirSync(pluginsDir,{withFileTypes:true})){
    if(!entry.isDirectory()||disabledPlugins.has(entry.name.toLowerCase()))continue;
    roots.push({dir:join(pluginsDir,entry.name,'skills'),scope:'plugin:'+entry.name});
   }
  }catch{}
 }
 roots.push({dir:join(home,'.gemini','antigravity-cli','builtin','skills'),scope:'integrada'});
 const found=[],seen=new Set();
 for(const {dir,scope} of roots){
  if(!existsSync(dir))continue;
  let entries=[];
  try{entries=readdirSync(dir,{withFileTypes:true});}catch{continue;}
  for(const entry of entries){
   if(!entry.isDirectory())continue;
   const skillFile=join(dir,entry.name,'SKILL.md');
   if(!existsSync(skillFile))continue;
   const meta=parseSkillMeta(skillFile,entry.name,scope);
   const key=meta.name.toLowerCase()+':'+scope;
   if(seen.has(key))continue;
   seen.add(key);found.push(meta);
  }
 }
 return found.slice(0,100);
}

function scanRules(home){
 const rules=[],seen=new Set();
 const addFile=(filePath,name,scope)=>{
  if(!existsSync(filePath))return;
  try{
   const info=statSync(filePath);
   if(!info.isFile())return;
   const key=name.toLowerCase()+':'+scope;
   if(seen.has(key))return;
   seen.add(key);
   rules.push({name,scope,bytes:info.size});
  }catch{}
 };
 const geminiMd=join(home,'.gemini','GEMINI.md');
 addFile(geminiMd,'GEMINI.md','global');
 const configGeminiMd=join(home,'.gemini','config','GEMINI.md');
 addFile(configGeminiMd,'GEMINI.md',existsSync(geminiMd)?'global (config)':'global');
 addFile(join(home,'.gemini','config','AGENTS.md'),'AGENTS.md','global');
 for(const rulesDir of [join(home,'.gemini','config','rules'),join(home,'.gemini','antigravity-cli','rules')]){
  if(!existsSync(rulesDir))continue;
  try{
   for(const entry of readdirSync(rulesDir,{withFileTypes:true})){
    if(!entry.isFile()||!entry.name.endsWith('.md'))continue;
    addFile(join(rulesDir,entry.name),basename(entry.name),'usuario');
   }
  }catch{}
 }
 return rules.slice(0,50);
}

function redactText(value,max=200){
 return cleanText(String(value||'').replace(/\x1b\[[0-9;]*m/g,''),max).replace(/\b(Bearer|token|secret|api[_-]?key|password)\s*[:=]?\s*\S+/gi,'$1 [redactado]').slice(0,max);
}

// Consulta a la CLI sin bloquear el servidor (antes era síncrona y congelaba el panel entero hasta 6 s por lista).
function runAgyList(binary,subcommand){
 if(!existsSync(binary))return Promise.resolve({available:false,items:[],note:'Antigravity CLI (agy) no encontrado.'});
 return new Promise(resolve=>execFile(binary,[subcommand,'list'],{encoding:'utf8',timeout:6000,maxBuffer:1<<20,env:{...process.env,NO_COLOR:'1'}},(error,stdout)=>{
  if(error)return resolve({available:true,items:[],note:'No se pudo consultar en este momento.'});
  const lines=(stdout||'').split(/\r?\n/).map(line=>line.replace(/\x1b\[[0-9;]*m/g,'').trim()).filter(Boolean);
  const items=[];
  for(const line of lines){
   if(/^no\s+(mcp|plugins?)/i.test(line)||/^installed plugins:?$/i.test(line))continue;
   items.push({label:redactText(line,200)});
  }
  resolve({available:true,items:items.slice(0,50)});
 }));
}

function runAgyPlugins(binary){
 if(!existsSync(binary))return Promise.resolve({available:false,items:[],note:'Antigravity CLI (agy) no encontrado.'});
 return new Promise(resolve=>execFile(binary,['plugin','list','--json'],{encoding:'utf8',timeout:6000,maxBuffer:1<<20,env:{...process.env,NO_COLOR:'1'}},(error,stdout)=>{
  if(!error&&stdout){
   try{
    const parsed=JSON.parse(stdout);
    if(Array.isArray(parsed)){
     const items=parsed.filter(p=>p&&typeof p.name==='string').slice(0,50).map(p=>{
      const name=redactText(p.name,100);
      const enabled=p.enabled!==false;
      const version=typeof p.version==='string'?redactText(p.version,40):'';
      const source=typeof p.source==='string'?redactText(p.source,80):'';
      const skillsCount=Array.isArray(p.skills)?p.skills.length:0;
      const skillsText=skillsCount?skillsCount+(skillsCount===1?' skill':' skills'):'';
      const label=[name+(version?' '+version:''),enabled?'activo':'desactivado',source,skillsText].filter(Boolean).join(' · ').slice(0,200);
      return {name,enabled,version,source,skillsCount,label};
     });
     return resolve({available:true,items});
    }
   }catch{}
  }
  runAgyList(binary,'plugin').then(resolve);
 }));
}

export function createGeminiPanel({root,dataDir:customDataDir,home=homedir(),agyBin=findBin('agy',{home})||join(home,'.local','bin','agy')}){
 const dataDir=customDataDir||join(root,'data');
 mkdirSync(dataDir,{recursive:true,mode:0o700});
 const gemsFile=join(dataDir,'gemini-gems.json');
 let agyCache=null;

 function loadGems(){
  if(!existsSync(gemsFile))return DEFAULT_GEMS.map(g=>({...g}));
  try{
   const parsed=JSON.parse(readFileSync(gemsFile,'utf8'));
   if(!Array.isArray(parsed?.gems))return DEFAULT_GEMS.map(g=>({...g}));
   return parsed.gems.filter(g=>g&&typeof g.id==='string'&&typeof g.name==='string'&&typeof g.instructions==='string').slice(0,MAX_GEMS).map(g=>({
    id:g.id.slice(0,80),
    name:cleanText(g.name,MAX_NAME),
    description:cleanText(g.description||'',MAX_DESC),
    instructions:String(g.instructions).trim().slice(0,MAX_INSTRUCTIONS)
   })).filter(g=>g.name&&g.instructions);
  }catch{return DEFAULT_GEMS.map(g=>({...g}));}
 }

 function saveGems(gems){
  const tmp=gemsFile+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,JSON.stringify({version:1,gems},null,2),{mode:0o600});
  renameSync(tmp,gemsFile);
 }

 return {
  // Plugins y MCP salen de la CLI: se piden en paralelo y se recuerdan 60 s salvo refresco explícito.
  async getPanel({refresh=false}={}){
   if(refresh||!agyCache||Date.now()-agyCache.at>60000){const [plugins,mcp]=await Promise.all([runAgyPlugins(agyBin),runAgyList(agyBin,'mcp')]);agyCache={at:Date.now(),plugins,mcp};}
   return {
    skills:scanSkills(home,agyCache.plugins),
    rules:scanRules(home),
    plugins:agyCache.plugins,
    mcp:agyCache.mcp,
    gems:loadGems(),
    shortcuts:GOOGLE_SHORTCUTS
   };
  },
  getGem(id){
   if(typeof id!=='string'||!id)return null;
   return loadGems().find(g=>g.id===id)||null;
  },
  saveGem(input){
   const name=cleanText(input?.name,MAX_NAME);
   const description=cleanText(input?.description||'',MAX_DESC);
   const instructions=typeof input?.instructions==='string'?input.instructions.trim().slice(0,MAX_INSTRUCTIONS):'';
   if(!name)throw Object.assign(Error('Escribe un nombre para el Gem.'),{status:400});
   if(!instructions)throw Object.assign(Error('Escribe las instrucciones del Gem.'),{status:400});
   const gems=loadGems();
   const existingId=typeof input?.id==='string'&&input.id.trim()?input.id.trim().slice(0,80):'';
   const idx=existingId?gems.findIndex(g=>g.id===existingId):-1;
   let saved;
   if(idx>=0){
    saved={id:gems[idx].id,name,description,instructions};
    gems[idx]=saved;
   }else{
    if(gems.length>=MAX_GEMS)throw Object.assign(Error('Has alcanzado el límite de '+MAX_GEMS+' Gems.'),{status:409});
    saved={id:'gem-'+randomUUID().slice(0,8),name,description,instructions};
    gems.push(saved);
   }
   saveGems(gems);
   return {ok:true,gem:saved,gems};
  },
  deleteGem(id){
   if(typeof id!=='string'||!id.trim())throw Object.assign(Error('Indica el Gem que quieres borrar.'),{status:400});
   const gems=loadGems();
   const next=gems.filter(g=>g.id!==id);
   if(next.length===gems.length)throw Object.assign(Error('Gem no encontrado.'),{status:404});
   saveGems(next);
   return {ok:true,gems:next};
  }
 };
}
