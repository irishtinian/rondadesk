// Guardián del modo demo. Se carga ANTES que server.mjs con `node --import ./demo/guard.mjs server.mjs`.
// Con MYCREWAI_DEMO=1 el servidor no puede:
//  - lanzar procesos, salvo los ayudantes internos del propio repo (attachment_cli.py, job_runner.py y kanvas-store.py) copiados en la demo;
//  - leer, listar ni abrir archivos fuera de la carpeta demo (MYCREWAI_DEMO_ROOT) y del propio Node;
//  - abrir conexiones TCP salientes ni sockets Unix fuera de la carpeta demo (ni siquiera a servicios locales del PC).
// Cada intento bloqueado lanza EACCES y queda anotado en <demo>/guard-violations.jsonl para que el test lo compruebe.
import {createRequire,syncBuiltinESMExports} from 'node:module';
import {dirname,resolve,sep} from 'node:path';

const require=createRequire(import.meta.url);
const fs=require('node:fs'),cp=require('node:child_process'),net=require('node:net');
const ROOT=process.env.MYCREWAI_DEMO_ROOT?resolve(process.env.MYCREWAI_DEMO_ROOT):'';
if(process.env.MYCREWAI_DEMO!=='1'||!ROOT)throw Error('demo/guard.mjs solo se carga con MYCREWAI_DEMO=1 y MYCREWAI_DEMO_ROOT');

const LOG=resolve(ROOT,'guard-violations.jsonl');
const NODE_HOME=resolve(dirname(process.execPath),'..');
// Lecturas permitidas: la carpeta demo, la instalación de Node y dispositivos inocuos que usa el propio runtime.
const READ_ROOTS=[ROOT,NODE_HOME];
const READ_EXACT=new Set(['/dev/null','/dev/urandom','/etc/localtime','/etc/ssl/certs/ca-certificates.crt']);
const PYTHON=process.env.RONDADESK_PYTHON,HELPERS=new Set([resolve(ROOT,'attachment_cli.py'),resolve(ROOT,'job_runner.py'),resolve(ROOT,'kanvas-store.py')]);

const original={appendFileSync:fs.appendFileSync};
function violation(kind,target){
 try{original.appendFileSync(LOG,JSON.stringify({kind,target:String(target).slice(0,300),at:Date.now()})+'\n');}catch{}
 return Object.assign(Error(`Modo demo: ${kind} bloqueado (${String(target).slice(0,120)})`),{code:'EACCES'});
}
const inside=(path,roots)=>{const full=resolve(String(path));return roots.some(root=>full===root||full.startsWith(root+sep));};
function pathOf(value){
 if(typeof value==='number')return null; // descriptor ya abierto: se comprobó al abrirlo
 if(value instanceof URL)return value.pathname;
 if(Buffer.isBuffer(value))return value.toString();
 return typeof value==='string'?value:null;
}
function checkRead(value){const path=pathOf(value);if(path===null)return;if(READ_EXACT.has(path)||inside(path,READ_ROOTS))return;throw violation('lectura',path);}
// Escrituras: solo dentro de la carpeta demo.
function checkWrite(value){const path=pathOf(value);if(path===null)return;if(inside(path,[ROOT]))return;throw violation('escritura',path);}

function wrap(object,name,check,{promise=false,callback=false}={}){
 const fn=object[name];if(typeof fn!=='function')return;
 object[name]=function(target,...rest){
  try{check(target);}catch(error){
   if(promise)return Promise.reject(error);
   const cb=callback&&rest.findLast?.(arg=>typeof arg==='function');
   if(cb){process.nextTick(cb,error);return;}
   throw error;
  }
  return fn.call(this,target,...rest);
 };
}
// open/openSync con flags de escritura cuentan como escritura.
function checkOpen(target,flags){const write=typeof flags==='string'?/[wa+]/.test(flags):typeof flags==='number'&&(flags&(fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT))!==0;(write?checkWrite:checkRead)(target);}
for(const name of ['readFileSync','readdirSync','createReadStream','opendirSync','readlinkSync'])wrap(fs,name,checkRead);
// realpath no lee contenido: pc-files.mjs resuelve su lista de carpetas prohibidas al arrancar. Fuera de la demo responde
// ENOENT (sin revelar si existe) y se anota como «ruta», no como lectura.
const realpathSync=fs.realpathSync;
fs.realpathSync=Object.assign(function(path,...rest){const p=pathOf(path);if(p!==null&&!READ_EXACT.has(p)&&!inside(p,READ_ROOTS)){violation('ruta',p);throw Object.assign(Error('ENOENT: '+p),{code:'ENOENT'});}return realpathSync.call(this,path,...rest);},{native:realpathSync.native});
for(const name of ['readFile','readdir','opendir','readlink'])wrap(fs,name,checkRead,{callback:true});
for(const name of ['writeFileSync','appendFileSync','mkdirSync','rmSync','unlinkSync','createWriteStream','chmodSync','copyFileSync','symlinkSync'])wrap(fs,name,checkWrite);
for(const name of ['writeFile','appendFile','mkdir','rm','unlink','chmod'])wrap(fs,name,checkWrite,{callback:true});
const openSync=fs.openSync,open=fs.open;
fs.openSync=function(path,flags,...rest){checkOpen(path,flags);return openSync.call(this,path,flags,...rest);};
fs.open=function(path,flags,...rest){try{checkOpen(path,typeof flags==='function'?'r':flags);}catch(error){const cb=[flags,...rest].findLast(arg=>typeof arg==='function');if(cb)return process.nextTick(cb,error);throw error;}return open.call(this,path,flags,...rest);};
// renameSync y copyFile mueven datos: origen y destino dentro de la demo.
const renameSync=fs.renameSync;fs.renameSync=function(from,to){checkWrite(from);checkWrite(to);return renameSync.call(this,from,to);};
const p=fs.promises;
for(const name of ['readFile','readdir','opendir','readlink'])wrap(p,name,checkRead,{promise:true});
for(const name of ['writeFile','appendFile','mkdir','rm','unlink'])wrap(p,name,checkWrite,{promise:true});
const pOpen=p.open;p.open=function(path,flags,...rest){try{checkOpen(path,flags);}catch(error){return Promise.reject(error);}return pOpen.call(this,path,flags,...rest);};
const pCopy=p.copyFile;p.copyFile=function(from,to,...rest){try{checkRead(from);checkWrite(to);}catch(error){return Promise.reject(error);}return pCopy.call(this,from,to,...rest);};

// Procesos: solo python3 ejecutando uno de los ayudantes internos copiados en la demo.
function checkSpawn(file,args){
 const list=Array.isArray(args)?args:[];
 if(file===PYTHON&&list.length>=1&&HELPERS.has(resolve(String(list[0]))))return;
 throw violation('proceso',[file,...list].join(' '));
}
const spawn=cp.spawn;
cp.spawn=function(file,args,...rest){checkSpawn(file,args);return spawn.call(this,file,args,...rest);};
for(const name of ['spawnSync','execFile','execFileSync','fork'])cp[name]=function(file,args){throw violation('proceso',[file,...(Array.isArray(args)?args:[])].join(' '));};
for(const name of ['exec','execSync'])cp[name]=function(command){throw violation('proceso',command);};

// Red: ninguna conexión TCP saliente; sockets Unix solo dentro de la demo (data/jobs.sock).
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){
 // net.connect() normaliza sus argumentos a [opciones, callback] antes de llamar aquí.
 const list=Array.isArray(args[0])?args[0]:args;
 const options=list[0]&&typeof list[0]==='object'?list[0]:null;
 const unixPath=options?.path??(typeof list[0]==='string'&&isNaN(Number(list[0]))?list[0]:null);
 if(unixPath&&inside(unixPath,[ROOT]))return connect.apply(this,args);
 const host=options?(options.host||'localhost')+':'+options.port:String(list[1]||'localhost')+':'+list[0];
 const error=violation('red',unixPath||host);
 process.nextTick(()=>this.destroy(error));return this;
};
globalThis.fetch=async url=>{throw violation('red',url);};
globalThis.WebSocket=class{constructor(url){throw violation('red',url);}};

syncBuiltinESMExports();
