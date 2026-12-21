import {randomUUID} from 'node:crypto';

export function beginLive(agent, requestedModel) {
 return {id:randomUUID(),agent,startedAt:Date.now(),text:'',parts:{},model:{requested:requestedModel||null},tools:[],status:'Conectando con el agente…'};
}
export function applyLive(live,event) {
 if(event.type==='text') {
  const key=String(event.itemId||'answer').slice(0,160);
  if(!Object.hasOwn(live.parts,key)&&Object.keys(live.parts).length>=128)return;
  if(typeof event.text!=='string')return;
  live.parts[key]=(event.replace?event.text:(live.parts[key]||'')+event.text).slice(0,200000);
  live.text=Object.values(live.parts).join('\n\n').slice(0,200000);
  live.status='Escribiendo…';
 } else if(event.type==='thought'&&typeof event.text==='string'&&event.text) {
  live.thought=((live.thought||'')+event.text).slice(0,12000);
  live.status='Razonando…';
 } else if(event.type==='model') {
  // Only native model metadata belongs here, never model names inferred from prose.
  for(const key of ['effective','provider','source'])if(typeof event[key]==='string')live.model[key]=event[key].slice(0,200);
  if(Array.isArray(event.models))live.model.models=event.models.filter(x=>typeof x==='string').slice(0,16);
  if(typeof event.fallback==='boolean')live.model.fallback=event.fallback;
 } else if(event.type==='management') {
  live.management??={};
  for(const key of ['cwd','permissionMode','sandbox','profile','reasoningEffort'])if(typeof event[key]==='string')live.management[key]=event[key].slice(0,500);
  for(const key of ['toolsCount','skillsCount','durationMs','turns','denialsCount','contextTokens','contextWindow'])if(Number.isFinite(event[key])&&event[key]>=0)live.management[key]=event[key];
  if(Array.isArray(event.toolsets))live.management.toolsets=event.toolsets.filter(x=>typeof x==='string').slice(0,100).map(x=>x.slice(0,100));
  if(Array.isArray(event.connectors))live.management.connectors=event.connectors.filter(x=>x&&typeof x.name==='string'&&typeof x.status==='string').slice(0,100).map(x=>({name:x.name.slice(0,120),status:x.status.slice(0,80)}));
 } else if(event.type==='status'&&typeof event.text==='string')live.status=event.text.slice(0,600);
 else if(event.type==='activity') {
  const id=event.toolId||null;
  let tool=id?live.tools.find(t=>t.id===id):live.tools.find(t=>t.name===event.name&&t.status==='started');
  if(!tool){tool={id:id||randomUUID(),name:String(event.name||'Herramienta').slice(0,150),startedAt:Date.now()};live.tools.push(tool);}
  tool.status=event.status==='started'?'started':event.status==='failed'?'failed':'completed';
  if(tool.status!=='started')tool.endedAt=Date.now();
  live.status=live.tools.some(t=>t.status==='started')?'Usando herramientas…':'Preparando respuesta…';
 }
}
export function publicLive(live){if(!live)return null;const {parts,...rest}=live;return rest;}
export function finishLive(live,status){
 for(const tool of live.tools)if(tool.status==='started'){tool.status='interrupted';tool.endedAt=Date.now();}
 return {...publicLive(live),status,endedAt:Date.now()};
}

// --- Actividad guardada de herramientas (room.activity) ---
// Punto único por el que el servidor almacena eventos: acota cada `details` y el número de eventos por sala.
// Solo afecta a eventos nuevos; el historial ya guardado no se reescribe (el tope se aplica al añadir).
export const ACTIVITY_DETAILS_BYTES=4096,ACTIVITY_MAX_EVENTS=400;
const utf8Bytes=text=>Buffer.byteLength(text,'utf8');
function clipText(text,limit){
 if(utf8Bytes(text)<=limit)return text;
 // Corte por bytes sin dejar un carácter multibyte a medias.
 return Buffer.from(text,'utf8').subarray(0,limit).toString('utf8').replace(/�+$/,'')+'… recortado, '+utf8Bytes(text)+' bytes';
}
const BLOB=/data:[\w.+\/-]+;base64,[A-Za-z0-9+\/=]{64,}|[A-Za-z0-9+\/]{512,}={0,2}/g;
function mapStrings(value,fn,depth=0){
 if(typeof value==='string')return fn(value);
 if(depth>16)return '[anidado omitido]';
 if(Array.isArray(value))return value.map(item=>mapStrings(item,fn,depth+1));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,mapStrings(item,fn,depth+1)]));
 return value;
}
export function boundActivityDetails(value,limit=ACTIVITY_DETAILS_BYTES){
 if(value===undefined||value===null)return value;
 // 1) Fuera imágenes/blobs base64. 2) Si aún excede, recorta cadenas largas conservando la estructura. 3) Último recurso: texto plano recortado.
 const clean=mapStrings(value,text=>text.replace(BLOB,blob=>'[binario omitido, '+blob.length+' bytes]'));
 if(typeof clean==='string')return clipText(clean,limit);
 const size=item=>utf8Bytes(JSON.stringify(item)??'');
 if(size(clean)<=limit)return clean;
 const shorter=mapStrings(clean,text=>clipText(text,Math.floor(limit/4)));
 return size(shorter)<=limit?shorter:clipText(JSON.stringify(clean)??'',limit);
}
export function appendActivity(room,entry,maxEvents=ACTIVITY_MAX_EVENTS){
 room.activity??=[];
 const stored=entry.details===undefined?entry:{...entry,details:boundActivityDetails(entry.details)};
 room.activity.push(stored);
 // Tope por sala: se descartan los más antiguos, nunca el nuevo ni una solicitud aún pendiente.
 let extra=room.activity.length-maxEvents;
 if(extra>0)room.activity=room.activity.filter(event=>event===stored||event.status==='pending'||extra--<=0);
 return stored;
}
