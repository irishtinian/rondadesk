// Localiza ejecutables sin rutas fijas. Orden: variable RONDADESK_<NOMBRE>_BIN, ~/.local/bin y PATH.
import {accessSync,constants,existsSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {delimiter,dirname,join} from 'node:path';

const executable=path=>{try{accessSync(path,constants.X_OK);return true;}catch{return false;}};
export function findBin(name,{home=homedir(),env=process.env}={}){
 const fixed=env['RONDADESK_'+name.toUpperCase().replace(/[^A-Z0-9]/g,'_')+'_BIN'];
 if(fixed)return executable(fixed)?fixed:null;
 for(const folder of [join(home,'.local','bin'),...(env.PATH||'').split(delimiter).filter(Boolean)]){const path=join(folder,name);if(executable(path))return path;}
 return null;
}
export const PYTHON=process.env.RONDADESK_PYTHON||(existsSync('/usr/bin/python3')?'/usr/bin/python3':'python3');
// PATH de los procesos hijos: el del servidor más ~/.local/bin, donde se instalan casi todas las CLI de agentes.
export const childPath=()=>[...new Set([join(homedir(),'.local','bin'),...(process.env.PATH||'/usr/local/bin:/usr/bin:/bin').split(delimiter)])].join(delimiter);
// Hermes relanza el proceso si arranca con otro intérprete y pierde la petición: se usa el que fija su propio lanzador.
export function hermesPython(){
 if(process.env.HERMES_PYTHON)return process.env.HERMES_PYTHON;
 try{const found=readFileSync(join(homedir(),'.hermes','hermes-agent','.hermes','bin','hermes'),'utf8').match(/^exec (\/\S+\/bin\/python3(?:\.\d+)?) /m);if(found)return found[1];}catch{}
 return PYTHON;
}
// Carpeta dist/ de OpenClaw: variable, instalación de usuario, global de npm o la que contiene el ejecutable.
export function openclawDist(){
 const candidates=[process.env.RONDADESK_OPENCLAW_DIST,join(homedir(),'.local/lib/node_modules/openclaw/dist'),join(dirname(process.execPath),'../lib/node_modules/openclaw/dist')];
 const bin=findBin('openclaw');if(bin)try{let folder=dirname(realpathSync(bin));for(let i=0;i<3;i++){candidates.push(join(folder,'dist'),folder);folder=dirname(folder);}}catch{}
 for(const path of candidates)if(path)try{if(readdirSync(path).some(file=>file.startsWith('client-')))return path.replace(/\/?$/,'/');}catch{}
 return join(homedir(),'.local/lib/node_modules/openclaw/dist/');
}
