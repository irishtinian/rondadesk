// «Archivos del PC»: lectura de carpetas autorizadas del host local desde RondaDesk. Solo lectura, sin borrar ni escribir.
// Raíces por defecto: carpetas personales habituales (Vídeos, Documentos, Descargas, Imágenes, Música) y los workspaces de los
// agentes. Se pueden cambiar en data/pc-files.json: {"roots":[{"id":"videos","label":"Vídeos","path":"/path/to/videos"}]}.
// Nunca se sirven elementos ocultos (.algo), enlaces que salgan de su raíz ni nombres con pinta de secreto.
import {existsSync,lstatSync,readFileSync,readdirSync,realpathSync,statSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename,extname,join,relative,resolve,sep} from 'node:path';

const fail=(text,status=400)=>Object.assign(Error(text),{status});
const SECRET_NAME=/(^|[._-])(secrets?|credentials?|passw(or)?ds?|contrase(ñ|n)as?|api[_-]?keys?|tokens?|id_rsa|id_ed25519|id_ecdsa)([._-]|$)|\.(pem|key|p12|pfx|kdbx|gpg|asc|ovpn)$|^\.env/i;
const TYPES={
 '.mp4':['video/mp4','video'],'.m4v':['video/mp4','video'],'.mov':['video/quicktime','video'],'.webm':['video/webm','video'],'.mkv':['video/x-matroska','video'],
 '.mp3':['audio/mpeg','audio'],'.m4a':['audio/mp4','audio'],'.wav':['audio/wav','audio'],'.ogg':['audio/ogg','audio'],'.oga':['audio/ogg','audio'],'.opus':['audio/ogg','audio'],'.flac':['audio/flac','audio'],
 '.jpg':['image/jpeg','image'],'.jpeg':['image/jpeg','image'],'.png':['image/png','image'],'.webp':['image/webp','image'],'.gif':['image/gif','image'],
 '.pdf':['application/pdf','pdf'],
 '.txt':['text/plain','text'],'.md':['text/plain','text'],'.log':['text/plain','text'],'.csv':['text/plain','text'],'.json':['text/plain','text'],'.srt':['text/plain','text'],'.vtt':['text/plain','text'],
};
export function fileType(name){const [mime,kind]=TYPES[extname(name).toLowerCase()]||['application/octet-stream','other'];return {mime,kind};}

export function createPcFiles({root,dataDir,home=homedir(),configFile}={}){
 const data=dataDir||join(root,'data');
 configFile=configFile||join(data,'pc-files.json');
 const defaults=[
  ['videos','Vídeos',join(home,'Vídeos')],['videos-en','Videos',join(home,'Videos')],
  ['documentos','Documentos',join(home,'Documentos')],['documents','Documents',join(home,'Documents')],
  ['descargas','Descargas',join(home,'Descargas')],['imagenes','Imágenes',join(home,'Imágenes')],['musica','Música',join(home,'Música')],
  ['workspaces','Workspaces de los agentes',join(root,'workspaces')],
 ];
 // Carpetas que nunca se sirven aunque una raíz las contenga.
 const denied=[join(home,'.ssh'),join(home,'.config'),join(home,'.local'),join(home,'.claude'),join(home,'.codex'),join(home,'.hermes'),join(home,'.openclaw'),join(home,'.gnupg'),join(root,'data'),data].map(path=>{try{return realpathSync(path);}catch{return resolve(path);}});
 const inside=(child,parent)=>child===parent||child.startsWith(parent.endsWith(sep)?parent:parent+sep);
 let cache={at:0,roots:[]};
 function roots(){
  if(Date.now()-cache.at<15000)return cache.roots;
  let list=defaults.map(([id,label,path])=>({id,label,path}));
  try{if(existsSync(configFile)){const stored=JSON.parse(readFileSync(configFile,'utf8'));if(Array.isArray(stored?.roots))list=stored.roots.filter(item=>/^[a-z0-9-]{1,40}$/.test(item?.id||'')&&typeof item.path==='string'&&item.path.startsWith('/')).map(item=>({id:item.id,label:String(item.label||item.id).slice(0,60),path:item.path}));}}catch(error){console.error('pc-files.json ilegible; se usan las carpetas por defecto:',error.message);}
  const seen=new Set(),result=[];
  for(const item of list){
   let real;try{real=realpathSync(item.path);if(!statSync(real).isDirectory())continue;}catch{continue;}
   if(real==='/'||real===resolve(home)||seen.has(real)||denied.some(path=>inside(real,path)))continue;
   seen.add(real);result.push({...item,real});
  }
  cache={at:Date.now(),roots:result};return result;
 }
 const rootFor=id=>{const item=roots().find(value=>value.id===id);if(!item)throw fail('Carpeta no autorizada.',404);return item;};
 // Comprueba nombre a nombre: nada oculto ni con pinta de secreto; y la ruta real debe quedar dentro de la raíz.
 function check(item,rel){
  if(typeof rel!=='string'||rel.length>2000||rel.includes('\0'))throw fail('Ruta no válida.');
  const parts=rel.split('/').filter(Boolean);
  for(const part of parts)if(part==='..'||part==='.'||part.startsWith('.')||SECRET_NAME.test(part))throw fail('Ese elemento no se puede abrir desde RondaDesk.',403);
  const target=resolve(item.real,...parts);let real;
  try{real=realpathSync(target);}catch{throw fail('No existe.',404);}
  if(!inside(real,item.real)||denied.some(path=>inside(real,path)))throw fail('Ese elemento está fuera de las carpetas autorizadas.',403);
  return {real,parts,name:parts.at(-1)||item.label};
 }
 function entryFor(item,relParts,name,stat){const type=stat.isDirectory()?{mime:null,kind:'folder'}:fileType(name);return {name,path:[...relParts,name].join('/'),type:stat.isDirectory()?'dir':'file',size:stat.isDirectory()?null:stat.size,mtime:Math.round(stat.mtimeMs),mime:type.mime,kind:type.kind};}
 function visible(dirReal,name,rootReal){
  if(name.startsWith('.')||SECRET_NAME.test(name))return null;
  const full=join(dirReal,name);let stat;
  try{const link=lstatSync(full);if(link.isSymbolicLink()){const real=realpathSync(full);if(!inside(real,rootReal)||denied.some(path=>inside(real,path)))return null;stat=statSync(real);}else stat=link;}catch{return null;}
  if(!stat.isDirectory()&&!stat.isFile())return null;
  return stat;
 }
 return {
  roots:()=>roots().map(({id,label,path})=>({id,label,path})),
  list(rootId,rel=''){
   const item=rootFor(rootId),{real,parts}=check(item,rel);
   if(!statSync(real).isDirectory())throw fail('No es una carpeta.');
   const names=readdirSync(real),entries=[];let hidden=0;
   for(const name of names.slice(0,5000)){const stat=visible(real,name,item.real);if(!stat){hidden++;continue;}entries.push(entryFor(item,parts,name,stat));}
   entries.sort((a,b)=>a.type===b.type?a.name.localeCompare(b.name,'es',{numeric:true}):a.type==='dir'?-1:1);
   return {root:{id:item.id,label:item.label,path:item.path},path:parts.join('/'),entries:entries.slice(0,2000),truncated:entries.length>2000||names.length>5000,hidden};
  },
  // Archivos modificados en los últimos días en todas las raíces (lo que acaban de entregar los agentes, por ejemplo).
  recent({days=14,limit=60}={}){
   const since=Date.now()-days*86400000,found=[];let budget=40000;
   for(const item of roots()){
    const queue=[{real:item.real,parts:[],depth:0}];
    while(queue.length&&budget>0){
     const {real,parts,depth}=queue.shift();let names;try{names=readdirSync(real);}catch{continue;}
     for(const name of names){
      if(--budget<0)break;
      if(name==='node_modules'||name==='__pycache__')continue;
      const stat=visible(real,name,item.real);if(!stat)continue;
      if(stat.isDirectory()){if(depth<5)queue.push({real:join(real,name),parts:[...parts,name],depth:depth+1});continue;}
      if(stat.mtimeMs>=since&&stat.size>0)found.push({...entryFor(item,parts,name,stat),root:item.id,rootLabel:item.label});
     }
    }
   }
   const media=found.filter(file=>['video','audio','image','pdf'].includes(file.kind)),rest=found.filter(file=>!media.includes(file));
   return {files:[...media.sort((a,b)=>b.mtime-a.mtime),...rest.sort((a,b)=>b.mtime-a.mtime)].slice(0,limit),days};
  },
  file(rootId,rel){
   const item=rootFor(rootId),{real,name}=check(item,rel),stat=statSync(real);
   if(!stat.isFile())throw fail('No es un archivo.');
   return {path:real,size:stat.size,mtime:stat.mtimeMs,name,...fileType(name)};
  },
  // Ruta absoluta (enlaces que escriben los agentes, resultados de trabajos): la raíz se deduce sola.
  resolveAbsolute(path){
   if(typeof path!=='string'||!path.startsWith('/'))throw fail('Ruta no válida.');
   const target=resolve(path);
   for(const item of roots()){
    const candidates=[item.path,item.real];
    for(const base of candidates)if(inside(target,resolve(base)))return {root:item.id,rel:relative(resolve(base),target).split(sep).join('/'),...this.file(item.id,relative(resolve(base),target).split(sep).join('/'))};
   }
   throw fail('Esa ruta está fuera de las carpetas autorizadas del PC.',403);
  },
  // Para resultados de trabajos: además de las raíces, se acepta la carpeta del propio trabajo (con las mismas exclusiones).
  allowedInside(path,base){
   const target=resolve(path),parts=relative(resolve(base),target).split(sep);
   if(parts[0]==='..'||parts.some(part=>!part||part.startsWith('.')||SECRET_NAME.test(part)))return null;
   let real,baseReal;try{real=realpathSync(target);baseReal=realpathSync(base);}catch{return null;}
   // Un enlace dentro de la carpeta del trabajo no puede sacar archivos de fuera.
   if(!inside(real,baseReal)||denied.some(item=>inside(real,item)))return null;
   const stat=statSync(real);return stat.isFile()?{path:real,size:stat.size,name:basename(real),...fileType(real)}:null;
  },
 };
}
