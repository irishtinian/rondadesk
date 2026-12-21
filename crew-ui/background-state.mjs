import {randomUUID} from 'node:crypto';
export const pendingStatus=status=>['running','finalizing','stalling'].includes(status);
export function recordBackground(room,runId,agent,event){
 room.backgroundRuns??=[];
 let run=room.backgroundRuns.find(r=>r.id===runId);
 if(!run){run={id:runId,agent,startedAt:Date.now(),tasks:[]};room.backgroundRuns.push(run);}
 let task=run.tasks.find(t=>t.id===event.jobId);
 if(!task){task={id:event.jobId};run.tasks.push(task);}
 Object.assign(task,{status:event.status,goal:String(event.goal||'Trabajo de Hermes').slice(0,2000),result:event.result,updatedAt:Date.now()});
 if(Array.isArray(event.children))task.children=event.children.slice(0,32).map(c=>({label:String(c.label||'Subagente').slice(0,80),goal:String(c.goal||'').slice(0,2000),tool:String(c.tool||'').slice(0,160),apiCalls:Number.isFinite(c.apiCalls)?c.apiCalls:null}));
 if(typeof event.model==='string')task.model=event.model.slice(0,200);
 if(typeof event.role==='string')task.role=event.role.slice(0,100);
 if(event.stopping===true)task.stopping=true;
 return run;
}
export function deliverBackground(room,run,agentName){
 if(!run)return;
 for(const task of run.tasks){
  if(pendingStatus(task.status)||task.delivered)continue;
  // A stable native task ID deduplicates delivery even after reconnect/replay.
  if(!room.messages.some(m=>m.backgroundJobId===task.id)){
   const result=task.result||{};
   const status=result.results?.length&&result.results.every(r=>r.status==='interrupted')?'interrupted':task.status;
   const summary=result.summary||result.error||(Array.isArray(result.results)?result.results.map(r=>r.summary||r.error||({interrupted:'Subagente interrumpido.',completed:'Subagente terminado sin resumen.'}[r.status]||'Subagente finalizado sin resumen verificable.')).join('\n\n'):JSON.stringify(result));
   room.messages.push({id:randomUUID(),role:'assistant',agent:run.agent,agentName:agentName+' · segundo plano',backgroundJobId:task.id,backgroundStatus:status,time:Date.now(),text:'Trabajo en segundo plano · '+({completed:'terminado',failed:'falló',interrupted:'interrumpido',unknown:'resultado no confirmado',cancelled:'detenido',stalled:'sin progreso'}[status]||status)+'\n\n'+task.goal+'\n\n'+summary});
  }
  task.delivered=true;
 }
}
