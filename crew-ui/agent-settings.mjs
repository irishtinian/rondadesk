import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
// Mismo intérprete que fija el lanzador de Hermes (cambia al actualizarse); copia de native-runtime.mjs, que los tests sustituyen.
function hermesPython(){
 try{const found=readFileSync(join(homedir(),'.hermes','hermes-agent','.hermes','bin','hermes'),'utf8').match(/^exec (\/\S+\/bin\/python3(?:\.\d+)?) /m);if(found)return found[1];}catch{}
 return process.env.HERMES_PYTHON||'python3';
}
const editable={hermes:['SOUL.md'],openclaw:['SOUL.md','AGENTS.md']};
const readable={hermes:['SOUL.md','MEMORY.md','USER.md'],openclaw:['SOUL.md','AGENTS.md','MEMORY.md','USER.md']};
const messages={conflict:'El archivo cambió desde que lo abriste. Tu borrador sigue aquí. Recarga la versión actual y revisa los cambios antes de guardar.',busy:'El agente tiene trabajo pendiente en RondaDesk. Espera a que termine antes de guardar.',expired:'La revisión caducó. Revisa los cambios de nuevo.',invalid_file:'Archivo no disponible.',invalid_content:'El texto debe tener contenido y un máximo de 100 KB.',unsafe_file:'Este archivo no admite edición segura desde aquí.',too_large:'El archivo supera el límite de lectura de 100 KB.'};
function fail(code,status=400){const error=Error(messages[code]||'No se pudo acceder a la configuración nativa. No se ha confirmado ningún cambio.');error.status=status;throw error;}
export function nativeSettings(root,agent,request){return new Promise((resolve,reject)=>{
 const child=spawn(agent==='hermes'?hermesPython():process.execPath,[join(root,agent==='hermes'?'settings-hermes.py':'settings-claw.mjs')],{cwd:root,stdio:['pipe','pipe','pipe']});let output='';
 const timer=setTimeout(()=>child.kill('SIGTERM'),30000);child.stderr.resume();child.stdin.on('error',()=>{});
 child.stdout.setEncoding('utf8');
 child.stdout.on('data',chunk=>{output+=chunk;if(output.length>2000000)child.kill();});
 child.on('error',()=>{clearTimeout(timer);reject(Error('Configuración no disponible.'));});
 child.on('close',code=>{clearTimeout(timer);try{if(code!==0)fail('unavailable',503);const result=JSON.parse(output);if(result.error)fail(result.error,result.error==='conflict'?409:400);resolve(result);}catch(e){reject(e);}});
 child.stdin.end(JSON.stringify(request)+'\n');
});}
export function createSettings({root,dataDir,busy,native=(agent,req)=>nativeSettings(root,agent,req)}){
 const reviews=new Map(),locks=new Set(),folder=join(dataDir||join(root,'data'),'settings-versions');mkdirSync(folder,{recursive:true,mode:0o700});
 function validate(agent,file,write=false){if(!Object.hasOwn(readable,agent)||file&&!(write?editable:readable)[agent].includes(file))fail('invalid_file');}
 function versions(agent,file){return readdirSync(folder).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(n=>JSON.parse(readFileSync(join(folder,n),'utf8'))).filter(v=>v.agent===agent&&v.file===file).sort((a,b)=>b.time-a.time);}
 return {isSaving:agent=>locks.has(agent),async handle(action,data){
  const {agent,file}=data;validate(agent,file,action==='review'||action==='commit');
  if(action==='catalog')return {...await native(agent,{op:'catalog'}),busy:busy(agent)||locks.has(agent)};
  if(!file)fail('invalid_file');
  if(action==='read')return {...await native(agent,{op:'read',file}),editable:editable[agent].includes(file),versions:versions(agent,file).map(({id,time})=>({id,time}))};
  if(action==='review'){
   let content=data.content;
   if(data.versionId){const v=versions(agent,file).find(v=>v.id===data.versionId);if(!v)fail('invalid_file');content=v.content;}
   if(typeof content!=='string'||!content.trim()||Buffer.byteLength(content)>100000||content.includes('\0'))fail('invalid_content');
   const before=await native(agent,{op:'read',file});if(!before.exists||typeof before.hash!=='string'||!/^[a-f0-9]{64}$/.test(before.hash)||before.hash!==data.hash)fail('conflict',409);
   for(const [id,r] of reviews)if(r.expires<Date.now())reviews.delete(id);
   if(reviews.size>=20)fail('busy',409);
   const id=randomUUID(),review={id,agent,file,content,before:before.content,hash:before.hash,expires:Date.now()+300000};reviews.set(id,review);
   return {id,before:review.before,after:content,unchanged:review.before===content,restoring:!!data.versionId};
  }
  if(action==='commit'){
   const review=reviews.get(data.reviewId);if(!review||review.agent!==agent||review.file!==file||review.expires<Date.now())fail('expired',409);
   if(busy(agent)||locks.has(agent))fail('busy',409);locks.add(agent);
   try{
    const current=await native(agent,{op:'read',file});if(current.hash!==review.hash)fail('conflict',409);
    if(current.content===review.content){reviews.delete(review.id);return {ok:true,unchanged:true};}
    const version={id:randomUUID(),agent,file,time:Date.now(),content:current.content,hash:current.hash};
    writeFileSync(join(folder,version.id+'.json'),JSON.stringify(version),{mode:0o600,flag:'wx'});
    await native(agent,{op:'write',file,hash:review.hash,content:review.content});
    reviews.delete(review.id);return {ok:true};
   }finally{locks.delete(agent);}
  }
  fail('invalid_operation');
 }};
}
