// Se importa antes que nada en server.mjs para que todos los módulos vean ya la configuración.
import {existsSync,readFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const ROOT=dirname(fileURLToPath(import.meta.url));
// Carga .env local en modo live (npm run start:live) sin sobreescribir variables ya exportadas en el shell.
// En Demo Replay (MYCREWAI_DEMO=1) no lee ficheros externos para mantener el aislamiento estricto.
if(process.env.MYCREWAI_DEMO!=='1'){
 const envCandidates=process.env.RONDADESK_ENV_FILE?[resolve(process.env.RONDADESK_ENV_FILE)]:[...new Set([join(process.cwd(),'.env'),join(ROOT,'..','.env')])];
 for(const envPath of envCandidates){
  if(!existsSync(envPath))continue;
  try{
   for(const rawLine of readFileSync(envPath,'utf8').split(/\r?\n/)){
    const line=rawLine.trim();if(!line||line.startsWith('#'))continue;
    const eq=line.indexOf('=');if(eq<=0)continue;
    const key=line.slice(0,eq).replace(/^export\s+/,'').trim();
    if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)||Object.hasOwn(process.env,key))continue;
    let val=line.slice(eq+1).trim();
    if((val.startsWith('"')&&val.endsWith('"'))||(val.startsWith("'")&&val.endsWith("'")))val=val.slice(1,-1);
    process.env[key]=val;
   }
  }catch(error){console.error('No se pudo leer '+envPath+':',error.message);}
  break;
 }
}
