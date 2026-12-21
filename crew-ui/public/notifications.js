// Only the private server contacts ntfy. No provider credentials are kept by the browser.
(()=>{
 const node=(tag,text,className)=>{const value=document.createElement(tag);if(text!==undefined)value.textContent=text;if(className)value.className=className;return value;};
 const button=(text,action)=>{const value=node('button',text);value.type='button';value.onclick=action;return value;};
 const mount=document.querySelector('#chat-dock .chat-dock-tools');if(!mount)return;
 let settings=null,pending=false,revision=0,poll=null,keyTimer=null;
 const open=button('🔔 Avisos',show);open.id='notifications-open';open.setAttribute('aria-haspopup','dialog');open.setAttribute('aria-label','Configurar avisos al móvil');mount.append(open);
 const dialog=node('dialog');dialog.id='notifications-dialog';dialog.setAttribute('aria-labelledby','notifications-title');
 const heading=node('div',undefined,'heading'),title=node('h2','Avisos al móvil');title.id='notifications-title';
 const close=button('Cerrar',()=>dialog.close());close.setAttribute('aria-label','Cerrar avisos');heading.append(title,close);dialog.append(heading);
 dialog.append(node('p','Recibe un aviso cuando termine el trabajo, haga falta tu respuesta o haya un problema. Cada aviso abre su conversación.','notifications-intro'));
 const summary=node('p','Cargando ajustes…','notifications-summary');dialog.append(summary);
 const options=node('div',undefined,'notifications-options');
 const enableLabel=node('label'),enabled=node('input');enabled.type='checkbox';enableLabel.append(enabled,node('span','Activar avisos'));
 const muteLabel=node('label'),muted=node('input');muted.type='checkbox';muteLabel.append(muted,node('span','Silenciar avisos'));
 options.append(enableLabel,muteLabel);dialog.append(options);
 enabled.onchange=()=>change({enabled:enabled.checked});muted.onchange=()=>change({muted:muted.checked});
 const actions=node('div',undefined,'notifications-actions'),test=button('Enviar aviso de prueba',sendTest),reload=button('Actualizar estado',()=>load(true));actions.append(test,reload);dialog.append(actions);
 const last=node('p',undefined,'notifications-last');dialog.append(last);
 const status=node('p');status.id='notifications-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');dialog.append(status);
 const setup=node('details',undefined,'notifications-setup');setup.append(node('summary','Conectar mi móvil'));
 const instructions=node('ol');
 const first=node('li','Instala ntfy en Android. '),app=node('a','Abrir Google Play');app.href='https://play.google.com/store/apps/details?id=io.heckel.ntfy';app.target='_blank';app.rel='noopener noreferrer';first.append(app);
 instructions.append(first,node('li','Conecta Tailscale en el móvil.'),node('li','En ntfy, añade una suscripción, elige otro servidor y copia estos datos. Introduce la cuenta del móvil cuando la aplicación la solicite.'),node('li','Permite las notificaciones y prueba la recepción con la pantalla apagada. Mantén conectados ntfy y Tailscale.'));
 setup.append(instructions);const fields=node('div',undefined,'notifications-fields');
 function field(label){const wrap=node('label',label),input=node('input');input.type='text';input.readOnly=true;input.autocomplete='off';input.spellcheck=false;wrap.append(input);fields.append(wrap);return input;}
 const server=field('Servidor'),topic=field('Tema'),user=field('Usuario del móvil');setup.append(fields);
 const reveal=button('Mostrar clave del móvil',revealPassword),keyWrap=node('div',undefined,'notifications-key'),keyLabel=node('label','Clave del móvil'),key=node('input');
 key.type='text';key.readOnly=true;key.autocomplete='off';key.spellcheck=false;keyLabel.append(key);keyWrap.append(keyLabel,node('p','Se ocultará al cerrar este panel o tras un minuto.'));keyWrap.hidden=true;setup.append(reveal,keyWrap);
 const setupNote=node('p');setup.append(setupNote);dialog.append(setup);
 dialog.append(node('p','Los avisos contienen solo un mensaje breve y el enlace. No incluyen el contenido ni el nombre de tus conversaciones.','notifications-privacy'));
 document.body.append(dialog);
 function say(text,error=false){status.textContent=text;status.dataset.error=String(error);}
 function clearPassword(){clearTimeout(keyTimer);key.value='';keyWrap.hidden=true;}
 function currentCsrf(){return typeof state!=='undefined'?state?.csrf:null;}
 function paint(){
  const ready=!!settings?.configured&&!settings?.storageError;
  enabled.checked=!!settings?.enabled;muted.checked=!!settings?.muted;
  enabled.disabled=pending||!ready;muted.disabled=pending||!settings||settings.storageError;
  test.disabled=pending||!ready;reload.disabled=pending;reveal.disabled=pending||!settings?.subscription?.canReveal;
  summary.textContent=settings?.message||'No se han podido leer los ajustes.';
  open.dataset.active=String(!!settings?.active);open.setAttribute('aria-label','Avisos al móvil: '+(settings?.active?'activados':settings?.muted?'silenciados':'configuración'));
  const delivery=settings?.lastDelivery,labels={queued:'Hay un aviso pendiente de envío.',sending:'Se está enviando un aviso.',sent:'El último aviso fue aceptado por el servidor. Su llegada al móvil aún debe comprobarse.',failed:'No se pudo enviar el último aviso.',interrupted:'El último envío se interrumpió. No se repetirá automáticamente.'};
  last.textContent=delivery?(labels[delivery.status]||'')+(delivery.error?' '+delivery.error:'')+(delivery.at?' '+new Date(delivery.at).toLocaleString('es'):''):'Todavía no se ha enviado ningún aviso.';
  const subscription=settings?.subscription;server.value=subscription?.url||'';topic.value=subscription?.topic||'';user.value=subscription?.user||'';
  fields.hidden=!subscription;reveal.hidden=!subscription?.canReveal;
  setupNote.textContent=subscription?'Esta cuenta sirve para recibir avisos. El botón de prueba también funciona con los avisos silenciados.':'Falta preparar la conexión privada del móvil en el servidor.';
 }
 async function request(path,payload){
  if(payload!==undefined&&!currentCsrf())throw Error('Espera a que RondaDesk termine de conectar y vuelve a intentarlo.');
  const response=await fetch(path,{cache:'no-store',...(payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Crew-CSRF':currentCsrf()},body:JSON.stringify(payload)})});
  const data=await response.json();if(!response.ok)throw Error(typeof data.error==='string'?data.error:'No se pudo completar la solicitud.');return data;
 }
 async function load(feedback=false){
  const token=++revision;
  try{const data=await request('/api/notifications'+(dialog.open?'?setup=1':''));if(token!==revision)return;settings={...settings,...data};paint();if(feedback)say('Estado actualizado.');}
  catch(error){if(token!==revision)return;paint();say(error.message,true);}
 }
 async function change(payload){
  if(pending)return;pending=true;++revision;paint();
  try{const data=await request('/api/notifications/settings',payload);settings={...settings,...data};say(data.message);}
  catch(error){say(error.message,true);}finally{pending=false;paint();}
 }
 async function sendTest(){
  if(pending)return;pending=true;++revision;paint();say('Enviando prueba…');
  try{const id=typeof roomId==='string'?roomId:null;const data=await request('/api/notifications/test',id?{roomId:id}:{});settings={...settings,...data};say(data.test.message);}
  catch(error){say(error.message,true);}finally{pending=false;paint();}
 }
 async function revealPassword(){
  if(pending)return;pending=true;const token=++revision;paint();clearPassword();
  try{const data=await request('/api/notifications/setup',{reveal:true});if(!dialog.open||token!==revision)return;key.value=data.subscription.password;keyWrap.hidden=false;keyTimer=setTimeout(clearPassword,60000);key.focus();key.select();say('Usa esta clave solo en ntfy del móvil.');}
  catch(error){say(error.message,true);}finally{pending=false;paint();}
 }
 function show(){dialog.showModal();say('');void load();clearInterval(poll);poll=setInterval(()=>{if(dialog.open&&!pending&&!document.hidden)void load();},15000);}
 dialog.addEventListener('close',()=>{++revision;clearPassword();clearInterval(poll);open.focus({preventScroll:true});});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clearPassword();});
 void load();
})();
