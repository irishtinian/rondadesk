// Reportes y terminal: rutas /api/v1/* que usa la interfaz. Sin dependencias npm ni servicio aparte.
// El servidor ya ha comprobado identidad, origen y CSRF antes de llamar aquí.
// - Reportes: notas Markdown de RONDADESK_REPORTS_DIR (por ejemplo una carpeta de tu bóveda de Obsidian). Solo lectura.
// - Terminal: desactivada salvo RONDADESK_TERMINAL=1. El cliente nunca envía el programa a ejecutar: siempre es tu shell.
//   La sesión vive en el servidor, así que cerrar la app no la mata; se abre con un ticket de un solo uso.
import {spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {existsSync,lstatSync,readdirSync,readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename,join,relative,resolve} from 'node:path';
import {StringDecoder} from 'node:string_decoder';
import {PYTHON,childPath} from './runtime-paths.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const KINDS=new Set(['scout','research','internal']);
const REPORT_NAME=/informe|reporte|report|briefing|investigaci[oó]n|research|an[aá]lisis|analysis/i;
const SKIP=new Set(['node_modules','attachments','adjuntos','assets']);
const MAX_FILES=5000,MAX_BYTES=256*1024;

export function redact(value){return value
 .replace(/^(\s*(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|password|contraseña|secret|authorization)\s*[:=]).*$/gim,'$1 [redactado]')
 .replace(/^(\s*[A-Z][A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD)[A-Z0-9_]*\s*=).*$/gm,'$1[redactado]')
 .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,'Bearer [redactado]')
 .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,})/g,'[credencial redactada]')
 .replace(/https?:\/\/[^/\s:@]+:[^@\s/]+@\S+/gi,'[URL con credenciales redactada]');}
export function frontmatter(raw){
 const block=raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);if(!block)return {fields:{},body:raw};
 const fields={};for(const line of block[1].split(/\r?\n/)){const m=line.match(/^([\w-]+):\s*(.*?)\s*$/);if(m)fields[m[1].toLowerCase()]=m[2].replace(/^(["'])([\s\S]*)\1$/,'$2');}
 return {fields,body:raw.slice(block[0].length)};
}
export function listReports(folder){
 const root=resolve(folder),paths=[];
 const walk=(dir,depth)=>{for(const entry of readdirSync(dir,{withFileTypes:true})){
  if(paths.length>=MAX_FILES)return;
  if(entry.isSymbolicLink()||entry.name.startsWith('.')||SKIP.has(entry.name.toLowerCase()))continue;
  const path=join(dir,entry.name);
  if(entry.isDirectory()){if(depth<6)try{walk(path,depth+1);}catch{}}else if(/\.md$/i.test(entry.name))paths.push(path);
 }};
 walk(root,0);
 const items=[];
 for(const path of paths)try{
  const stat=lstatSync(path);const {fields,body}=frontmatter(readFileSync(path,'utf8').slice(0,MAX_BYTES));
  const name=basename(path).replace(/\.md$/i,''),title=(body.match(/^#\s+(.+)$/m)?.[1]||name).trim().slice(0,180);
  const declared=(fields.report_kind||'').toLowerCase();
  if(!KINDS.has(declared)&&!REPORT_NAME.test(name)&&!REPORT_NAME.test(title))continue;
  const date=Date.parse(fields.updated||fields.actualizado||fields.date||fields.fecha||name.match(/\d{4}-\d{2}-\d{2}/)?.[0]||''),content=redact(body).trim();
  items.push({id:createHash('sha256').update(relative(root,path)).digest('hex').slice(0,24),title:redact(title),source:'Markdown',
   scoutLabel:fields.series||fields.agent||null,reportKind:KINDS.has(declared)?declared:'research',createdAt:new Date(Number.isFinite(date)?date:stat.mtimeMs).toISOString(),
   summary:content.replace(/[#>*_`]|\[\[|\]\]/g,' ').replace(/\s+/g,' ').trim().slice(0,240),content});
 }catch{/* una nota ilegible no impide mostrar el resto */}
 return items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id));
}

// WebSocket mínimo (RFC 6455): texto, ping y cierre. Suficiente para la terminal y sin dependencias.
function webSocket(req,socket,head,onText,onClose){
 const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
 socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
 let buffer=Buffer.alloc(0),parts=[],closed=false;
 const frame=(opcode,payload)=>{const size=payload.length,header=size<126?Buffer.from([0x80|opcode,size]):size<65536?Buffer.from([0x80|opcode,126,size>>8,size&255]):Buffer.concat([Buffer.from([0x80|opcode,127]),(()=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(size));return b;})()]);if(!socket.destroyed&&socket.writable)socket.write(Buffer.concat([header,payload]));};
 const finish=()=>{if(closed)return;closed=true;onClose();};
 const close=()=>{frame(8,Buffer.alloc(0));socket.end();finish();};
 function read(chunk){
  buffer=Buffer.concat([buffer,chunk]);
  while(buffer.length>=2){
   const fin=buffer[0]&0x80,opcode=buffer[0]&15,masked=buffer[1]&0x80;let size=buffer[1]&127,offset=2;
   if(size===126){if(buffer.length<4)return;size=buffer.readUInt16BE(2);offset=4;}else if(size===127)return close();
   if(!masked)return close();
   if(buffer.length<offset+4+size)return;
   const mask=buffer.subarray(offset,offset+4),data=Buffer.from(buffer.subarray(offset+4,offset+4+size));for(let i=0;i<size;i++)data[i]^=mask[i&3];
   buffer=buffer.subarray(offset+4+size);
   if(opcode===8)return close();
   if(opcode===9){frame(10,data);continue;}
   if(opcode===10)continue;
   parts.push(data);if(parts.reduce((n,p)=>n+p.length,0)>1024*1024)return close();
   if(fin){const text=Buffer.concat(parts).toString('utf8');parts=[];onText(text);}
  }
 }
 socket.on('data',read);socket.on('close',finish);socket.on('error',finish);if(head.length)read(head);
 return {send:value=>frame(1,Buffer.from(JSON.stringify(value))),close};
}

export function createLocalTools({root,env=process.env}){
 const MAX_SESSIONS=6,DETACHED_MS=8*60*60*1000,REPLAY=256*1024;
 const tickets=new Map(),sessions=new Map();let confirmedUntil=0;
 const terminalEnabled=()=>env.RONDADESK_TERMINAL==='1';
 const requireTerminal=()=>{if(!terminalEnabled())throw fail(503,'La terminal está desactivada. Actívala con RONDADESK_TERMINAL=1 en .env y reinicia.');};
 const summary=s=>({id:s.id,profile:'shell',label:'Shell',attached:!!s.client,createdAt:new Date(s.createdAt).toISOString(),exited:s.exited});
 function dispose(session){sessions.delete(session.id);clearTimeout(session.reaper);try{session.child.kill('SIGTERM');}catch{}session.client?.close();}
 function create(){
  const shell=[env.SHELL,'/bin/bash','/bin/sh'].find(path=>path&&existsSync(path));
  const child=spawn(PYTHON,[join(root,'pty_helper.py'),shell],{cwd:homedir(),env:{...env,PATH:childPath()},stdio:['pipe','pipe','ignore']}),decoder=new StringDecoder('utf8');
  const session={id:randomBytes(16).toString('hex'),child,client:null,buffer:'',createdAt:Date.now(),exited:false,reaper:null};
  child.stdin.on('error',()=>{});child.stdout.on('data',data=>{const text=decoder.write(data);session.buffer=(session.buffer+text).slice(-REPLAY);session.client?.send({type:'output',data:text});});
  const ended=()=>{if(session.exited)return;session.exited=true;session.client?.send({type:'exit'});dispose(session);};
  child.on('error',ended);child.on('close',ended);sessions.set(session.id,session);return session;
 }
 return {
  handles:path=>path.startsWith('/api/v1/'),
  handle(method,path,data={}){
   if(method==='GET'&&path==='/api/v1/session'||method==='POST'&&path==='/api/v1/session/bootstrap')return {authenticated:true,csrfToken:''};
   if(method==='GET'&&path==='/api/v1/reports'){
    const folder=env.RONDADESK_REPORTS_DIR;if(!folder)throw fail(503,'define RONDADESK_REPORTS_DIR en .env con la carpeta de tus notas Markdown.');
    try{return {items:listReports(folder)};}catch{throw fail(503,'no se puede leer RONDADESK_REPORTS_DIR.');}
   }
   if(method==='GET'&&path==='/api/v1/terminal/sessions')return {enabled:terminalEnabled(),items:[...sessions.values()].map(summary)};
   if(method==='POST'&&path==='/api/v1/session/step-up'){requireTerminal();confirmedUntil=Date.now()+120000;return {ok:true};}
   if(method==='POST'&&path==='/api/v1/terminal/ticket'){
    requireTerminal();if(confirmedUntil<Date.now())throw fail(403,'Confirma tu identidad antes de abrir la terminal.');
    if(data.profile!=='shell')throw fail(400,'Perfil de terminal no válido.');
    const sessionId=typeof data.sessionId==='string'?data.sessionId:null;
    if(sessionId&&!sessions.has(sessionId))throw fail(404,'Esa sesión de terminal ya no está disponible.');
    if(!sessionId&&sessions.size>=MAX_SESSIONS)throw fail(429,'Ya hay demasiadas terminales abiertas.');
    const ticket=randomBytes(24).toString('hex');for(const [id,item] of tickets)if(item.expiresAt<Date.now())tickets.delete(id);
    tickets.set(ticket,{sessionId,expiresAt:Date.now()+60000});return {ticket};
   }
   const closing=method==='POST'&&path.match(/^\/api\/v1\/terminal\/sessions\/([a-f0-9]{32})$/);
   if(closing){const session=sessions.get(closing[1]);if(!session)throw fail(404,'Esa sesión de terminal ya no está disponible.');dispose(session);return {ok:true};}
   throw fail(404,'No encontrado.');
  },
  upgrade(req,socket,head){
   const id=new URL(req.url,'http://localhost').searchParams.get('ticket'),ticket=tickets.get(id);tickets.delete(id);
   const reject=()=>socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
   if(!terminalEnabled()||!ticket||ticket.expiresAt<Date.now()||!req.headers['sec-websocket-key'])return reject();
   const existing=ticket.sessionId&&sessions.get(ticket.sessionId);if(ticket.sessionId&&!existing||!existing&&sessions.size>=MAX_SESSIONS)return reject();
   const session=existing||create();
   if(session.client){session.client.send({type:'detached',reason:'Se abrió esta sesión en otro sitio.'});const old=session.client;session.client=null;old.close();}
   clearTimeout(session.reaper);
   const client=webSocket(req,socket,head,text=>{
    let message;try{message=JSON.parse(text);}catch{return;}
    if(session.exited)return;
    if(message.type==='input'&&typeof message.data==='string')session.child.stdin.write(JSON.stringify({type:'input',data:message.data})+'\n');
    const cols=Math.trunc(message.cols),rows=Math.trunc(message.rows);
    if(message.type==='resize'&&cols>=2&&cols<=500&&rows>=2&&rows<=200)session.child.stdin.write(JSON.stringify({type:'resize',cols,rows})+'\n');
   },()=>{if(session.client!==client)return;session.client=null;session.reaper=setTimeout(()=>dispose(session),DETACHED_MS);session.reaper.unref();});
   session.client=client;client.send({type:'ready',sessionId:session.id,profile:'shell',resumed:!!existing});if(session.buffer)client.send({type:'output',data:session.buffer});
  },
  close(){for(const session of [...sessions.values()])dispose(session);},
 };
}
