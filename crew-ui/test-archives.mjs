// Comprimidos (zip, rar, 7z) como adjuntos: se validan y se listan sin descomprimir; el agente recibe la lista y el original.
// Almacén aislado en un directorio temporal; los archivos de prueba se crean con python3 (zipfile) y 7z. Sin agentes reales.
import assert from 'node:assert/strict';
import {mkdtempSync,cpSync,readFileSync,readdirSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {randomUUID} from 'node:crypto';import {spawnSync} from 'node:child_process';
const source=dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(join(tmpdir(),'mycrewai-archives-')),work=mkdtempSync(join(tmpdir(),'mycrewai-archives-src-'));
cpSync(join(source,'attachment_cli.py'),join(root,'attachment_cli.py'));
const {createAttachments,attachmentLimits}=await import('./attachments.mjs');
const room={id:randomUUID(),messages:[]},agents={claude:{platform:'claude'}};
const api=createAttachments({root,getRooms:()=>[room],agents});
const read=name=>readFileSync(join(work,name));
const run=(command,args)=>{const done=spawnSync(command,args,{cwd:work});assert.equal(done.status,0,String(done.stderr));};
// ZIP con zipfile: {nombre:contenido}; «stored» guarda sin comprimir (para el de más de 20 MB).
const zip=(name,files,stored=false)=>{run('/usr/bin/python3',['-c','import sys,json,zipfile,os\nz=zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_STORED if sys.argv[3]=="1" else zipfile.ZIP_DEFLATED)\nfor k,v in json.loads(sys.argv[2]).items():z.writestr(k,os.urandom(int(v[7:])) if v.startswith("random:") else v)\nz.close()',join(work,name),JSON.stringify(files),stored?'1':'0']);return read(name);};
try{
 // ZIP normal: se admite, no se descomprime y el agente recibe la lista y el original.
 const album=await api.upload(room.id,'album.zip',zip('album.zip',{'fotos/lucia-1.jpg':'x'.repeat(5000),'fotos/lucia-2.jpg':'y'.repeat(7000),'notas.txt':'hola','vacia/':''}));
 assert.equal(album.mime,'application/zip');assert(album.warnings.some(text=>/ZIP con 3 archivos/.test(text)),album.warnings.join(' | '));
 const stored=readdirSync(join(root,'data','attachments',room.id));assert(stored.some(name=>name.endsWith('.zip')));assert(!stored.some(name=>name.endsWith('.jpg')),'no se descomprime nada en el servidor');
 assert.equal(api.file(room.id,album.id).forceDownload,true);
 room.messages.push({id:'m1',role:'user',attachments:[album.id]});
 const turn=await api.prepareTurn(room,'claude',randomUUID(),0),sent=turn.attachments.find(item=>item.id===album.id);
 assert(sent.path.endsWith('.zip'));const list=readFileSync(sent.textPath,'utf8');
 assert.match(list,/fotos\/lucia-1\.jpg/);assert.match(list,/notas\.txt/);assert.match(list,/carpeta nueva/);assert.match(list,/unzip -q/);
 // Más de 20 MB: los comprimidos admiten hasta 200 MB, como el vídeo.
 const big=await api.upload(room.id,'grande.zip',zip('grande.zip',{'datos.bin':'random:'+(21*1024*1024)},true));assert.equal(big.mime,'application/zip');assert(big.size>attachmentLimits.fileBytes);
 // Rutas que salen de la carpeta: se admite, pero se avisa (también al agente).
 const evil=await api.upload(room.id,'raro.zip',zip('raro.zip',{'../fuera.txt':'x','ok.txt':'y'}));assert(evil.warnings.some(text=>/fuera de su carpeta/.test(text)));
 // Con contraseña (entradas cifradas): se ve la lista y se avisa.
 writeFileSync(join(work,'secreto.txt'),'privado');run('/usr/bin/7z',['a','-tzip','-pclave','-y','cifrado.zip','secreto.txt']);
 const locked=await api.upload(room.id,'cifrado.zip',read('cifrado.zip'));assert(locked.warnings.some(text=>/protegidos con contraseña/.test(text)));
 // 7z normal y 7z con la lista cifrada (-mhe): el segundo se admite sin lista.
 mkdirSync(join(work,'carpeta'));writeFileSync(join(work,'carpeta','a.txt'),'a');run('/usr/bin/7z',['a','-y','normal.7z','carpeta']);
 const seven=await api.upload(room.id,'normal.7z',read('normal.7z'));assert.equal(seven.mime,'application/x-7z-compressed');assert(seven.warnings.some(text=>/7z con 1 archivo /.test(text)),seven.warnings.join(' | '));
 run('/usr/bin/7z',['a','-y','-pclave','-mhe=on','oculto.7z','carpeta']);
 const hidden=await api.upload(room.id,'oculto.7z',read('oculto.7z'));assert(hidden.warnings.some(text=>/no se puede ver su contenido/.test(text)));
 // RAR (RAR4 «stored» de 87 bytes, fixture de pruebas de Homebrew): se lista con 7z.
 writeFileSync(join(work,'container.rar'),Buffer.from('UmFyIRoHAM+QcwAADQAAAAAAAABbn3QgkCsAEQAAABEAAAAD4oZFw/AVFEkdMAkA7YEAAGNvbnRhaW5lcgDAIyEvYmluL3NoCmV4aXQgMArEPXsAQAcA','base64'));
 const rar=await api.upload(room.id,'container.rar',read('container.rar'));assert.equal(rar.mime,'application/vnd.rar');assert(rar.warnings.some(text=>/RAR con 1 archivo /.test(text)));
 const codecs=spawnSync('/usr/bin/7z',['i'],{encoding:'utf8'}).stdout,decoder=/\s4030[1235]\s/.test(codecs);
 assert.equal(rar.warnings.some(text=>/falta el descompresor de RAR/.test(text)),!decoder,'avisa solo si falta el descompresor');
 // Dañados o vacíos: se rechazan sin dejar restos.
 const before=readdirSync(join(root,'data','attachments',room.id)).length;
 await assert.rejects(api.upload(room.id,'roto.zip',Buffer.concat([Buffer.from('PK\x03\x04','latin1'),Buffer.alloc(300,7)])),/ZIP no se puede abrir/);
 await assert.rejects(api.upload(room.id,'roto.rar',Buffer.concat([Buffer.from('Rar!\x1a\x07\x00','latin1'),Buffer.alloc(300,7)])),/RAR no se puede abrir/);
 await assert.rejects(api.upload(room.id,'vacio.zip',zip('vacio.zip',{'solo-carpeta/':''})),/está vacío/);
 assert.equal(readdirSync(join(root,'data','attachments',room.id)).length,before);
 // Un documento de Office sigue siendo documento (no comprimido) aunque por dentro sea un ZIP.
 const w='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
 const docx=await api.upload(room.id,'informe.docx',zip('informe.docx',{'word/document.xml':`<w:document ${w}><w:body><w:p><w:r><w:t>Hola</w:t></w:r></w:p></w:body></w:document>`}));assert.match(docx.mime,/wordprocessingml/);
 // Un agente puede entregar un ZIP como resultado.
 const runId=randomUUID(),prepared=await api.prepareTurn(room,'claude',runId,0);assert.match(prepared.prompt,/comprimidos \(ZIP, RAR, 7z\)/);
 writeFileSync(join(prepared.outbox,'entrega.zip'),zip('entrega.zip',{'video/final.txt':'listo'}));
 const done=await api.finishTurn(room,'claude',runId,randomUUID(),'Aquí está.\n[[archivo:entrega.zip|Entrega]]');
 assert.equal(done.results.length,1,done.warnings.join(' | '));assert.equal(done.results[0].kind,'result');assert.equal(done.results[0].mime,'application/zip');
 console.log('PASS: archives — zip/rar/7z accepted and listed without extracting, >20 MB zip, encrypted entries and encrypted listing, unsafe paths flagged, RAR decoder notice, damaged/empty rejected, Office still Office, agent result zip, turn context with listing.');
}finally{rmSync(root,{recursive:true,force:true});rmSync(work,{recursive:true,force:true});}
