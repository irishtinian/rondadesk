#!/usr/bin/env node
// Busca secretos y datos personales en los archivos versionados y, con --history, en todo el historial de Git.
// Términos propios (nombres, máquinas, dominios) sin publicarlos: PRIVACY_EXTRA_TERMS="termino1,termino2" npm run check:privacy
import {execFileSync} from 'node:child_process';
import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT=join(fileURLToPath(import.meta.url),'..','..');
const SAFE_MAIL=/@(?:[\w.-]+\.)?(?:example(?:\.\w+)?|test|local|localhost|invalid)$|@users\.noreply\.github\.com$/i;
const SAFE_USER=/^(?:node|user|usuario|you|tu-usuario|linuxbrew|\[a-z)/i;
const PATTERNS=[
 ['Clave privada',/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g],
 ['Token o clave de API',/\b(?:sk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{30,}|xox[abprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{16}|\d{8,10}:AA[A-Za-z0-9_-]{30,})/g],
 ['Correo real',/\b[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi,v=>!SAFE_MAIL.test(v)&&!/@\d|\.(?:png|js|mjs|css)$/i.test(v)],
 ['Ruta personal',/(?:\/home\/|\/Users\/|[A-Z]:[\\/]+Users[\\/]+)([A-Za-z0-9._-]+)/g,(v,m)=>!SAFE_USER.test(m[1])],
 ['Disco personal',/\/mnt\/[a-z0-9_-]+\/[A-Za-z0-9]/g],
 ['Dominio de Tailscale',/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net\b/gi,v=>!/(?:^|\.)example\.ts\.net$/i.test(v)],
 ['IP de Tailscale o red local',/\b(?:100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|192\.168|10\.\d{1,3})\.\d{1,3}\.\d{1,3}\b/g],
 ['Teléfono',/\+\d{2}[ .-]?\d{3}[ .-]?\d{3}[ .-]?\d{3}\b/g],
];
for(const term of (process.env.PRIVACY_EXTRA_TERMS||'').split(',').map(s=>s.trim()).filter(Boolean))
 PATTERNS.push(['Término propio',new RegExp('(?<![\\p{L}\\p{N}])'+term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}])','giu')]);

const hits=new Set();
function scan(text,where){
 for(const [name,re,keep] of PATTERNS)for(const match of text.matchAll(re))if(!keep||keep(match[0],match)){
  const line=text.slice(0,match.index).split('\n').length;hits.add(where+':'+line+' ['+name+'] '+match[0].slice(0,6)+'…');
 }
}
function tracked(){
 try{return execFileSync('git',['ls-files','-co','--exclude-standard','-z'],{cwd:ROOT,encoding:'utf8',stdio:['ignore','pipe','ignore']}).split('\0').filter(Boolean);}
 catch{const out=[];const walk=dir=>{for(const e of readdirSync(join(ROOT,dir),{withFileTypes:true})){if(['.git','node_modules','data','runtime','workspaces'].includes(e.name))continue;const p=join(dir,e.name);e.isDirectory()?walk(p):out.push(p);}};walk('');return out;}
}
const files=tracked();
for(const file of files){
 if(file==='scripts/privacy-check.mjs'||/(?:^|\/)vendor\/(?!kanvas\/UPSTREAM)/.test(file))continue;
 let bytes;try{if(!statSync(join(ROOT,file)).isFile())continue;bytes=readFileSync(join(ROOT,file));}catch{continue;}
 scan(file,'nombre de archivo '+file);
 // Los binarios (PDF, vídeo, imágenes) también llevan metadatos; se buscan solo cadenas inequívocas para no dar falsos avisos.
 if(bytes.includes(0)){const text=bytes.toString('latin1');for(const [name,re] of PATTERNS.filter(p=>p[0]==='Clave privada'||p[0]==='Término propio'&&p[1].source.length>48))if(new RegExp(re.source,re.flags).test(text))hits.add(file+' ['+name+' en binario]');}
 else scan(bytes.toString('utf8'),file);
}
if(process.argv.includes('--history'))scan(execFileSync('git',['log','--all','-p','--no-color','--format=%an <%ae>%n%B','--','.',':!scripts/privacy-check.mjs',':!*/vendor/*'],{cwd:ROOT,encoding:'utf8',maxBuffer:1<<29}),'historial');
if(hits.size){console.error('FAIL: privacy-check encontró '+hits.size+' posible(s) problema(s):\n'+[...hits].slice(0,80).join('\n'));process.exit(1);}
console.log('PASS: privacy-check ('+files.length+' archivos, sin secretos ni datos personales).');
