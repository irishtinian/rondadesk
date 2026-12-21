// Service worker mínimo de RondaDesk: solo recibe lo que Android comparte hacia la app (Web Share Target).
// No guarda en caché páginas, conversaciones ni respuestas de la API: cualquier otra petición va directa a la red.
// Lo compartido espera en una caché propia hasta que la página lo recoge (spaces.js, bloque «atajos-compartir»).
const SHARE_CACHE='crew-share-v1',SHARE_PATH='/share-target',SHARE_FILES=4,FILE_BYTES=20*1024*1024,PHOTO_BYTES=100*1024*1024,MEDIA_BYTES=200*1024*1024;
self.addEventListener('install',()=>self.skipWaiting());
// Al activarse borra las cachés de versiones antiguas (la app sin conexión retirada) y toma el control de las páginas abiertas.
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key!==SHARE_CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='POST'||url.origin!==self.location.origin||url.pathname!==SHARE_PATH)return;
 event.respondWith(receiveShare(event.request));
});
const sharedText=value=>typeof value==='string'?value.trim().slice(0,20000):'';
async function receiveShare(request){
 try{
  const form=await request.formData(),kept=[],rejected=[];let extra=0;
  for(const file of form.getAll('files')){
   if(typeof file==='string')continue;
   // Una foto grande se reduce después en la página; vídeo, audio y comprimidos admiten 200 MB; el resto no puede pasar de 20 MB. Lo que no cabe no se guarda.
   const photo=file.type.startsWith('image/'),media=/^(video|audio)\//.test(file.type)||/\.(zip|rar|7z)$/i.test(file.name)||/^application\/(zip|x-zip-compressed|vnd\.rar|x-rar-compressed|x-rar|x-7z-compressed)$/.test(file.type);
   if(file.size>(photo?PHOTO_BYTES:media?MEDIA_BYTES:FILE_BYTES))rejected.push({name:file.name,size:file.size});
   else if(kept.length>=SHARE_FILES)extra++;
   else kept.push(file);
  }
  await caches.delete(SHARE_CACHE);
  const cache=await caches.open(SHARE_CACHE);
  for(const [index,file] of kept.entries())await cache.put('/__share__/file-'+index,new Response(file,{headers:{'Content-Type':file.type||'application/octet-stream'}}));
  const meta={at:Date.now(),title:sharedText(form.get('title')),text:sharedText(form.get('text')),url:sharedText(form.get('url')),files:kept.map(file=>({name:file.name||'archivo',type:file.type||'',lastModified:file.lastModified||Date.now()})),rejected,extra};
  await cache.put('/__share__/meta',new Response(JSON.stringify(meta),{headers:{'Content-Type':'application/json'}}));
  return Response.redirect('/?shared=1',303);
 }catch{
  return Response.redirect('/?shared=error',303);
 }
}
