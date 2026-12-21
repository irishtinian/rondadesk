function activeRounds(){return state?.rounds??(state?.active?[state.active]:[]);}
function roomRound(id){return activeRounds().find(r=>r.roomId===id)||null;}
function workingRooms(){return state?.concurrency?.activeRoomIds??[...new Set([...activeRounds().map(r=>r.roomId),...(state?.backgroundWorkers||[]).map(w=>w.roomId)])];}
function capacityFull(id){const ids=workingRooms();return !ids.includes(id)&&ids.length>=(state?.concurrency?.limit||3);}
// Aviso de versión nueva: el servidor expone en `state.build` un hash de los estáticos; si cambia respecto al que
// había al cargar la página, se ofrece recargar. Nunca recarga solo y va en el flujo, arriba, sin tapar el compositor.
let loadedBuild=null;
function renderBuildNotice(){
 const build=state?.build;if(typeof build!=='string'||!build)return;
 if(loadedBuild===null){loadedBuild=build;return;}
 let banner=document.querySelector('#build-notice');
 if(build===loadedBuild){if(banner)banner.hidden=true;return;}
 if(!banner){
  banner=document.createElement('div');banner.id='build-notice';banner.className='build-notice';banner.setAttribute('role','status');
  const text=document.createElement('span');text.textContent='Hay una versión nueva';
  const reload=document.createElement('button');reload.type='button';reload.textContent='Recargar';reload.onclick=()=>location.reload();
  banner.append(text,reload);document.querySelector('.spaces-nav').before(banner);
 }
 banner.hidden=false;
}
function renderConcurrency(){
 renderBuildNotice();
 let panel=document.querySelector('#working-conversations');
 if(!panel){panel=document.createElement('section');panel.id='working-conversations';panel.className='working-conversations';panel.setAttribute('aria-label','Conversaciones trabajando');document.querySelector('.spaces-nav').after(panel);}
 const ids=workingRooms();const key=JSON.stringify([ids,state.concurrency,activeRounds().map(r=>[r.roomId,r.agent,r.stopping]),state.rooms.map(r=>[r.id,r.title])]);
 if(panel.dataset.key===key)return;panel.dataset.key=key;panel.replaceChildren();
 const label=document.createElement('p');label.textContent=ids.length+' de '+(state.concurrency?.limit||3)+' conversaciones trabajando';panel.append(label);
 for(const id of ids){const room=state.rooms.find(r=>r.id===id);if(!room)continue;const active=roomRound(id);const button=document.createElement('button');button.textContent=room.title+' · '+(active?(active.stopping?'Deteniéndose':state.agents[active.agent]?.name||'Preparando turno'):'Segundo plano');button.onclick=()=>navigateSpace(room.agentId?state.agents[room.agentId].platform:'room',room.agentId,room.id);panel.append(button);}
 if(ids.length>=(state.concurrency?.limit||3)){const hint=document.createElement('p');hint.textContent='Puedes abrir y preparar otra sesión. Para enviarla, espera a que termine una de estas conversaciones.';panel.append(hint);}
}
