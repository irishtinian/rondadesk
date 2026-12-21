// Trabajos largos de punta a punta en el servidor: un agente lanza un trabajo con su ticket, el turno termina, el trabajo publica su
// resultado en la sala, avisa y devuelve el turno al agente. El dueño lo ve, lee su registro y lo detiene. También: «Archivos del PC»
// (raíces, listado, recientes, exclusiones) y envío por trozos (Range) de adjuntos y archivos, incluido un vídeo publicado por ruta.
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,rmSync,readFileSync,symlinkSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn,spawnSync} from 'node:child_process';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-jobs-api-')),work=join(dir,'work'),home=join(dir,'home'),videos=join(home,'Vídeos');
for(const f of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(root,f),join(dir,f));
for(const folder of [work,videos,join(videos,'Lucía'),join(dir,'data'),join(dir,'outside')])mkdirSync(folder,{recursive:true});
writeFileSync(join(dir,'data','pc-files.json'),JSON.stringify({roots:[{id:'videos',label:'Vídeos',path:videos},{id:'datos',label:'Datos',path:join(dir,'data')}]}));
// Carpeta autorizada: un vídeo real, texto, un oculto, un «secreto» y un enlace que sale de la raíz.
const ff=spawnSync('/usr/bin/ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc=size=160x120:rate=10:duration=2','-pix_fmt','yuv420p',join(videos,'Lucía','felicidades.mp4')]);assert.equal(ff.status,0,String(ff.stderr));
writeFileSync(join(videos,'notas.txt'),'0123456789');writeFileSync(join(videos,'.oculto.txt'),'no');writeFileSync(join(videos,'passwords.txt'),'no');
writeFileSync(join(dir,'outside','fuera.txt'),'privado');symlinkSync(join(dir,'outside','fuera.txt'),join(videos,'enlace.txt'));
// Runtime ficticio. «JOB <args>» lanza un trabajo largo con el CLI real y el ticket del entorno antes de responder.
writeFileSync(join(dir,'native-runtime.mjs'),`import {appendFileSync,readFileSync,writeFileSync,existsSync} from 'node:fs';import {join} from 'node:path';import {spawn} from 'node:child_process';
export function launchNative({root,agent,request,onEvent,env}){
 const file=join(root,'replies.json'),list=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[],reply=list.shift()??'Sin más que añadir.';writeFileSync(file,JSON.stringify(list));
 appendFileSync(join(root,'calls.jsonl'),JSON.stringify({agent,prompt:request.prompt})+'\\n');
 let ended=false;
 const promise=new Promise(resolve=>{
  const done=text=>setTimeout(()=>{onEvent({type:'session',sessionId:request.sessionId});onEvent({type:'accepted'});resolve(text);},50);
  if(!reply.startsWith('JOB ')){done(reply);return;}
  const args=JSON.parse(reply.slice(4)),cli=spawn('/usr/bin/python3',[join(root,'mycrewai_job.py'),'start',...args],{env:{...process.env,...env},cwd:join(root,'work')});
  let out='';cli.stdout.on('data',d=>out+=d);cli.stderr.on('data',d=>out+=d);cli.on('close',()=>done('He lanzado el trabajo.\\n'+out.trim()));
 });
 const finished=promise.then(()=>{ended=true;return {ok:true};});return {promise,finished,pending:new Map(),cancel(){},get ended(){return ended;}};
}`);
const base='http://127.0.0.1:4373',pause=ms=>new Promise(r=>setTimeout(r,ms));let child,csrf;
const headers=extra=>({'Tailscale-User-Login':'owner@rondadesk.local',Origin:base,'X-Crew-CSRF':csrf||'','Content-Type':'application/json',...extra});
async function req(path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:headers(),body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()};}
const raw=(path,range)=>fetch(base+path,{headers:headers(range?{Range:range}:{})});
const state=async()=>(await req('/api/state')).data;
async function wait(fn,label='condición',tries=400){for(let i=0;i<tries;i++){const s=await state();if(fn(s))return s;await pause(50);}throw Error('timeout: '+label);}
const calls=()=>{try{return readFileSync(join(dir,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);}catch{return [];}};
const script=replies=>writeFileSync(join(dir,'replies.json'),JSON.stringify(replies));
const send=(roomId,agents)=>req('/api/messages',{roomId,agents,text:'Hazme el vídeo',requestId:randomUUID()});
async function start(){child=spawn(process.execPath,[join(dir,'server.mjs')],{env:{...process.env,PORT:'4373',LAB_ORIGIN:base,RONDADESK_LOCAL_ACCESS:'0',MYCREW_JOB_LAUNCHER:'direct',MYCREW_JOB_POLL_MS:'200'},stdio:'ignore'});for(let i=0;i<40;i++){try{csrf=(await state()).csrf;return;}catch{await pause(100);}}throw Error('startup');}
try{
 await start();const a=(await req('/api/rooms',{title:'Vídeo de Lucía'})).data.id;
 // 1. El agente lanza un trabajo largo; su turno termina enseguida y el trabajo sigue.
 script(['JOB '+JSON.stringify(['--name','Render final','--cwd',work,'--output','resultado.txt','--','sh','-c','echo renderizando; sleep 2; echo listo > resultado.tmp && mv resultado.tmp resultado.txt']),'Comprobado: el resultado está bien.']);
 assert.equal((await send(a,['claude'])).status,202);
 let s=await wait(s=>!s.rounds.length&&s.jobs.length===1,'turno terminado con el trabajo en marcha');
 assert.equal(s.jobs[0].roomId,a);assert.equal(s.jobs[0].agent,'claude');assert.match(s.rooms.find(r=>r.id===a).messages.at(-1).text,/Trabajo largo lanzado: Render final/);
 const list=(await req('/api/jobs?roomId='+a)).data.jobs;assert.equal(list.length,1);assert.equal(list[0].name,'Render final');assert.deepEqual(list[0].outputs.map(o=>o.name),['resultado.txt']);
 const jobId=list[0].id;
 assert.equal((await req('/api/jobs/log?roomId='+a+'&id='+jobId)).status,200);
 const other=(await req('/api/rooms',{title:'Otra'})).data.id;assert.equal((await req('/api/jobs/log?roomId='+other+'&id='+jobId)).status,404,'el registro no se ve desde otra sala');
 // Con un trabajo activo la sala no se puede borrar.
 assert.equal((await req('/api/rooms/delete',{roomId:a})).status,409);
 // 2. Al terminar: mensaje del trabajo con el archivo publicado, aviso y turno devuelto al agente con la indicación de RondaDesk.
 s=await wait(s=>s.rooms.find(r=>r.id===a).messages.some(m=>m.jobId===jobId),'entrega del trabajo');
 let room=s.rooms.find(r=>r.id===a);const delivered=room.messages.find(m=>m.jobId===jobId);
 assert.equal(delivered.jobStatus,'completed');assert.equal(delivered.agentName,'Claude Code · trabajo largo');assert.match(delivered.text,/Archivo disponible: resultado\.txt/);assert.match(delivered.text,/renderizando/);assert.equal(delivered.attachments.length,1);
 s=await wait(s=>!s.rounds.length&&calls().length===2&&s.rooms.find(r=>r.id===a).messages.at(-1).text==='Comprobado: el resultado está bien.','turno devuelto');
 assert.match(calls()[1].prompt,/Turno iniciado por RondaDesk, no por el dueño/);assert.match(calls()[1].prompt,/Render final/);
 const notices=JSON.parse(readFileSync(join(dir,'data','notifications.json'),'utf8'));assert(notices.events.some(event=>event.id===createHash('sha256').update('job:'+jobId).digest('hex')&&event.kind==='finished'),'avisa al terminar');
 // 3. El adjunto se sirve por trozos.
 const fileId=delivered.attachments[0];
 let r=await raw('/api/attachments/file?roomId='+a+'&id='+fileId,'bytes=0-2');assert.equal(r.status,206);assert.equal(await r.text(),'lis');assert.equal(r.headers.get('content-range'),'bytes 0-2/6');assert.equal(r.headers.get('accept-ranges'),'bytes');
 r=await raw('/api/attachments/file?roomId='+a+'&id='+fileId);assert.equal(r.status,200);assert.equal(await r.text(),'listo\n');assert.match(r.headers.get('content-security-policy'),/sandbox/);
 r=await raw('/api/attachments/file?roomId='+a+'&id='+fileId,'bytes=99-120');assert.equal(r.status,416);
 // 4. El dueño detiene un trabajo: queda «Detenido», se avisa y no se devuelve el turno.
 await pause(3100);const before=calls().length;
 script(['JOB '+JSON.stringify(['--name','Espera larga','--cwd',work,'--','sleep','60'])]);assert.equal((await send(a,['claude'])).status,202);
 s=await wait(s=>!s.rounds.length&&s.jobs.length===1,'segundo trabajo en marcha');const slowId=s.jobs[0].id;
 await wait(s=>s.jobs[0]?.status==='running','en curso');
 assert.equal((await req('/api/jobs/stop',{roomId:other,id:slowId})).status,409,'otra sala no lo detiene');
 assert.equal((await req('/api/jobs/stop',{roomId:a,id:slowId})).status,200);
 s=await wait(s=>s.rooms.find(r=>r.id===a).messages.some(m=>m.jobId===slowId),'entrega del detenido');
 room=s.rooms.find(r=>r.id===a);const stopped=room.messages.find(m=>m.jobId===slowId);assert.equal(stopped.jobStatus,'cancelled');assert.match(stopped.text,/Lo detuvo el dueño/);
 await pause(1500);assert.equal(calls().length,before+1,'tras detenerlo el dueño no se devuelve el turno');
 // 5. Archivos del PC: solo raíces autorizadas, sin ocultos, secretos ni enlaces que salgan; la carpeta data nunca se sirve.
 const roots=(await req('/api/pcfiles/roots')).data.roots;assert.deepEqual(roots.map(x=>x.id),['videos']);
 const listing=(await req('/api/pcfiles/list?root=videos')).data;const names=listing.entries.map(e=>e.name);
 assert.deepEqual(names,['Lucía','notas.txt']);assert.equal(listing.hidden,3);
 const inner=(await req('/api/pcfiles/list?root=videos&path='+encodeURIComponent('Lucía'))).data;assert.equal(inner.entries[0].kind,'video');
 const recent=(await req('/api/pcfiles/recent')).data;assert.equal(recent.files[0].name,'felicidades.mp4','los vídeos primero');
 for(const bad of ['/api/pcfiles/list?root=videos&path=..','/api/pcfiles/raw?root=videos&path=.oculto.txt','/api/pcfiles/raw?root=videos&path=passwords.txt','/api/pcfiles/raw?root=videos&path=enlace.txt','/api/pcfiles/raw?root=datos&path=rooms.json','/api/pcfiles/raw?abs='+encodeURIComponent(join(dir,'outside','fuera.txt')),'/api/pcfiles/raw?abs='+encodeURIComponent(join(dir,'data','rooms.json'))]){
  const denied=await raw(bad);assert(denied.status>=400&&denied.status<500,bad+' → '+denied.status);
 }
 r=await raw('/api/pcfiles/raw?root=videos&path=notas.txt','bytes=-3');assert.equal(r.status,206);assert.equal(await r.text(),'789');
 const video=join(videos,'Lucía','felicidades.mp4'),size=readFileSync(video).length;
 r=await raw('/api/pcfiles/raw?abs='+encodeURIComponent(video),'bytes=10-');assert.equal(r.status,206);assert.equal(r.headers.get('content-type'),'video/mp4');assert.equal(r.headers.get('content-range'),'bytes 10-'+(size-1)+'/'+size);assert.match(r.headers.get('content-disposition'),/^inline/);assert.equal((await r.arrayBuffer()).byteLength,size-10);
 r=await raw('/api/pcfiles/raw?root=videos&path=notas.txt&download=1');assert.match(r.headers.get('content-disposition'),/^attachment/);
 // 6. Un agente publica un vídeo que ya está en una carpeta autorizada, por su ruta absoluta (sin copiarlo a mano).
 await pause(3100);script(['Aquí lo tienes.\n[[archivo:'+video+'|Felicidades]]\n[[archivo:'+join(dir,'outside','fuera.txt')+'|Fuera]]']);
 assert.equal((await send(a,['claude'])).status,202);
 s=await wait(s=>!s.rounds.length&&s.rooms.find(r=>r.id===a).messages.at(-1).text.includes('Archivo disponible: Felicidades'),'vídeo publicado');
 const last=s.rooms.find(r=>r.id===a).messages.at(-1);assert.equal(last.attachments.length,1);assert.match(last.text,/No se pudo publicar .*fuera\.txt/);
 const files=(await req('/api/attachments?roomId='+a)).data.files;const published=files.find(f=>f.id===last.attachments[0]);assert.equal(published.media,'video');assert.equal(published.kind,'result');
 r=await raw('/api/attachments/file?roomId='+a+'&id='+published.id,'bytes=0-99');assert.equal(r.status,206);assert.equal((await r.arrayBuffer()).byteLength,100);
 console.log('PASS: long jobs end to end — launched from a turn with its ticket, outputs published, notification, agent turn returned, log and stop by el dueño, room isolation, delete blocked; PC files roots/list/recent/exclusions; Range streaming of attachments and PC files; agent publishes a video by absolute path. No real agents.');
}finally{child?.kill();rmSync(dir,{recursive:true,force:true});}
