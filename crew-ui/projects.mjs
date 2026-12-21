import {readdirSync,realpathSync,existsSync} from 'node:fs';
import {join,dirname,basename} from 'node:path';
import {homedir} from 'node:os';
export function projectCatalog(base=process.env.RONDADESK_PROJECTS_DIR||join(homedir(),'Projects')){
 try{const root=realpathSync(base);return readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()&&!d.isSymbolicLink()).flatMap(d=>{try{const path=realpathSync(join(root,d.name));return dirname(path)===root&&existsSync(join(path,'.git'))?[{id:basename(path),name:d.name,path}]:[];}catch{return [];}}).sort((a,b)=>a.name.localeCompare(b.name));}catch{return [];}
}
export function resolveProject(id,base){if(!id)return null;const item=projectCatalog(base).find(p=>p.id===id);if(!item)throw Error('project_unavailable');return item.path;}
