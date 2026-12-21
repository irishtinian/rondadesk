function renderInvitations(room){
 let panel=document.querySelector('#room-invitations');if(!panel){panel=document.createElement('section');panel.id='room-invitations';panel.className='card';panel.setAttribute('aria-label','Invitaciones a la sala');document.querySelector('#messages').after(panel);}
 const items=room.invitations||[],key=JSON.stringify([room.id,room.agentId,items,room.closedAt,!!roomRound(room.id),state.concurrency,state.backgroundWorkers]);if(panel.dataset.key===key)return;panel.dataset.key=key;
 const expanded=panel.querySelector('details')?.open;panel.replaceChildren();panel.hidden=!items.length;if(panel.hidden)return;
 const el=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};panel.append(el('h3','Invitaciones a la sala'));
 const history=document.createElement('details');history.open=!!expanded;history.append(el('summary','Invitaciones anteriores'));
 for(const invite of items){const target=state.agents[invite.target]?.name||invite.target,author=state.agents[invite.author]?.name||invite.author,card=el('article','');card.className='claw-card';card.append(el('h4',invite.ownerRequested?'El dueño quiere invitar a '+target:author+' propone invitar a '+target),el('p',invite.reason));
  if(invite.status==='pending'){
   const permissionNotice=state.agents[invite.target]?.permissionNotice;
   if(permissionNotice)card.append(el('p',permissionNotice));
   card.append(el('p',room.agentId?'Al confirmar, esta conversación pasará al historial de Sala conservando mensajes y continuidad. '+target+' recibirá su contexto y responderá una vez.':'Recibirá el contexto de esta sala y responderá una vez cuando confirmes.'));
   for(const [decision,label] of [['accept',(room.agentId?'Pasar a sala e invitar a ':'Invitar a ')+target],['dismiss','Descartar']]){
    const button=el('button',label);button.disabled=!!room.closedAt||(decision==='accept'&&(!!roomRound(room.id)||capacityFull(room.id)||navBusy||(state.backgroundWorkers||[]).some(w=>w.roomId===room.id&&(room.agentId||w.agent===invite.target))));
    button.onclick=async()=>{
     if(decision==='accept'&&room.agentId&&(navBusy||recorder?.state==='recording'||$('#record').disabled))return notice('Termina el dictado o el cambio de espacio antes de continuar.');
     button.disabled=true;const source=room.agentId;
     try{
      if(source&&roomId===room.id)localStorage.setItem('crew-draft-'+room.id,$('#draft').value);
      const result=await post('/api/invitations',{roomId:room.id,id:invite.id,decision,...(source&&decision==='accept'?{promote:true}:{})});
      if(result.promoted){await refresh();await navigateSpace('room',null,result.id);selected=new Set([source,invite.target]);render();}
      notice(decision==='accept'?'Invitación confirmada. '+target+' responderá con el contexto de la sala.':'Propuesta descartada.');
     }catch(e){notice(e.message);}finally{panel.dataset.key='';await refresh();}
    };card.append(button);
   }
   if(roomRound(room.id))card.append(el('small','Podrás invitar cuando termine la ronda.'));panel.append(card);
  }else{card.append(el('p',invite.status==='accepted'?'Confirmada por ti':'Descartada por ti'));history.append(card);}
 }
 if(history.children.length>1)panel.append(history);
}
const renderBeforeInvitations=window.renderSessions;
window.renderSessions=room=>{renderBeforeInvitations?.(room);renderInvitations(room);};
