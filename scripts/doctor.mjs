#!/usr/bin/env node
// Comprueba requisitos y dice qué funcionará en este equipo. No instala ni cambia nada.
import '../crew-ui/load-env.mjs';
import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PYTHON,findBin} from '../crew-ui/runtime-paths.mjs';
import {runtimeFor} from '../crew-ui/native-runtime.mjs';

const ROOT=join(fileURLToPath(import.meta.url),'..','..'),env=process.env;let missing=0;
const show=(ok,name,detail,required=false)=>{if(!ok&&required)missing++;console.log((ok?'  ✓ ':required?'  ✗ ':'  – ')+name+(detail?' · '+detail:''));};
const py=code=>spawnSync(PYTHON,['-c',code],{stdio:'ignore'}).status===0;
const tool=(name,why,required)=>show(!!findBin(name),name,findBin(name)?'':why,required);

console.log('\nImprescindible');
show(Number(process.versions.node.split('.')[0])>=22,'Node '+process.versions.node,'hace falta 22 o superior',true);
show(process.platform!=='win32','Sistema '+process.platform,process.platform==='win32'?'usa WSL2 o Docker':process.platform==='darwin'?'macOS no está probado con agentes nativos':'',true);
show(py('import sys;assert sys.version_info>=(3,9)'),'Python 3.9+',PYTHON,true);
tool('pdfinfo','paquete poppler-utils: PDF y sus vistas previas',true);
show(py('import PIL'),'Pillow','paquete python3-pil: imágenes adjuntas',true);

console.log('\nOpcional');
tool('ffmpeg','vídeo, audio y dictado');tool('7z','archivos RAR y 7z (paquete 7zip)');
show(py('import faster_whisper'),'faster-whisper','dictado y transcripción local');
show(!!env.RONDADESK_REPORTS_DIR&&existsSync(env.RONDADESK_REPORTS_DIR),'Reportes','RONDADESK_REPORTS_DIR = carpeta de notas Markdown');
show(env.RONDADESK_TERMINAL==='1','Terminal','RONDADESK_TERMINAL=1 para activarla');
show(!!env.MYCREW_NTFY_URL,'Avisos ntfy','variables MYCREW_NTFY_*');

console.log('\nAgentes en modo real');
for(const [id,agent] of Object.entries(JSON.parse(readFileSync(join(ROOT,'crew-ui','participants.json'),'utf8')).agents)){
 const engine=runtimeFor(agent),notes={codex:py('import websocket')?'':'falta el paquete de Python websocket-client',openclaw:existsSync(join(homedir(),'.openclaw','openclaw.json'))?'':'falta ~/.openclaw/openclaw.json'}[agent.platform];
 show(!!engine&&(engine!=='native'||!notes),agent.name+' ('+id+')',engine==='native'?'CLI nativa'+(notes?', '+notes:', inicia sesión en ella antes de usarla'):engine==='http'?'API compatible, modelo '+(env.EXAMPLE_AGENT_MODEL||'llama3.2'):'no instalado');
}
console.log(missing?'\nFaltan '+missing+' requisitos. En Debian/Ubuntu: sudo apt install python3 python3-pil poppler-utils ffmpeg 7zip\n':'\nTodo listo: `npm start` (demo) o `npm run start:live` (modo real).\n');
process.exit(missing?1:0);
