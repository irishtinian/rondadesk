// Adjuntos de vídeo, audio y Office: validación real con ffprobe/ffmpeg, fotogramas, transcripción (transcriptor falso), texto extraído y límites.
// Almacén aislado en un directorio temporal. Sin agentes reales ni modelo de transcripción.
import assert from 'node:assert/strict';
import {mkdtempSync,cpSync,writeFileSync,readFileSync,chmodSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {randomUUID} from 'node:crypto';import {spawnSync} from 'node:child_process';
const source=dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(join(tmpdir(),'mycrewai-media-')),work=mkdtempSync(join(tmpdir(),'mycrewai-media-src-'));
cpSync(join(source,'attachment_cli.py'),join(root,'attachment_cli.py'));
// Transcriptor falso con el mismo contrato que el real: anota qué recibió y devuelve lo que diga FAKE_TRANSCRIPT.
const worker=join(work,'transcribe'),calls=join(work,'calls.log');
writeFileSync(worker,`#!/bin/sh\necho "$1" >> ${JSON.stringify(calls)}\nif [ "$FAKE_TRANSCRIPT" = fail ]; then echo '{"transcript":"","language":null,"duration":null,"error":{"code":"X","message":"x"}}'; exit 1; fi\nprintf '{"transcript":"%s","language":"es","duration":1,"error":null}\\n' "$FAKE_TRANSCRIPT"\n`);chmodSync(worker,0o755);
process.env.RONDADESK_TRANSCRIBE_BIN=worker;process.env.FAKE_TRANSCRIPT='hola desde el video';
const {createAttachments,attachmentLimits}=await import('./attachments.mjs');
const room={id:randomUUID(),messages:[]},agents={claude:{platform:'claude'},gemini:{platform:'antigravity'}};
const api=createAttachments({root,getRooms:()=>[room],agents});
const ffmpeg=(...args)=>{const done=spawnSync('/usr/bin/ffmpeg',['-v','error','-y',...args],{cwd:work});assert.equal(done.status,0,String(done.stderr));};
const read=name=>readFileSync(join(work,name)),stored=()=>readdirSync(join(root,'data','attachments',room.id));
const office=(name,files)=>{const done=spawnSync('/usr/bin/python3',['-c','import sys,json,zipfile\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor k,v in json.loads(sys.argv[2]).items():z.writestr(k,v)\nz.close()',join(work,name),JSON.stringify(files)]);assert.equal(done.status,0,String(done.stderr));return read(name);};
try{
 assert.equal(attachmentLimits.mediaBytes,200*1024*1024);assert.equal(attachmentLimits.resultMediaBytes,2*1024*1024*1024);assert.equal(attachmentLimits.fileBytes,20*1024*1024);
 // Vídeo con audio: fotogramas repartidos, transcripción y duración; el original se conserva.
 ffmpeg('-f','lavfi','-i','testsrc=size=320x240:rate=10:duration=4','-f','lavfi','-i','sine=frequency=440:duration=4','-pix_fmt','yuv420p','-shortest','clip.mp4');
 const video=await api.upload(room.id,'clip.mp4',read('clip.mp4'));
 assert.equal(video.mime,'video/mp4');assert.equal(video.media,'video');assert(video.duration>3&&video.duration<5);assert.equal(video.size,read('clip.mp4').length);
 assert.equal(stored().filter(name=>name.includes('.frame-')).length,6);assert(stored().some(name=>name.endsWith('.mp4')));assert(!stored().some(name=>name.includes('.audio.')),'El audio temporal se borra');
 assert(video.warnings.some(text=>/6 fotogramas/.test(text))&&video.warnings.some(text=>/Transcripción automática/.test(text)));
 assert.match(readFileSync(calls,'utf8'),/\.audio\.flac/);
 const preview=api.file(room.id,video.id,true);assert.equal(preview.mime,'image/jpeg');assert.equal(readFileSync(preview.path)[0],0xff);
 assert.equal(readFileSync(api.file(room.id,video.id).path).length,video.size);assert.equal(api.file(room.id,video.id).size,video.size);
 // En el turno: el original, los fotogramas (cuatro incluidos como imagen) y la transcripción.
 room.messages.push({id:'m1',role:'user',attachments:[video.id]});
 const turn=await api.prepareTurn(room,'claude',randomUUID(),0);const sent=turn.attachments[0];
 assert.equal(sent.mime,'video/mp4');assert(sent.path.endsWith('.mp4'));assert.equal(sent.imagePaths.length,4);assert.match(readFileSync(sent.textPath,'utf8'),/hola desde el video/);
 assert.match(turn.prompt,/"durationSeconds":4/);assert.match(turn.prompt,/ábrelo solo si tu modelo admite ese formato/);
 // Vídeo sin audio: no se llama al transcriptor.
 writeFileSync(calls,'');ffmpeg('-f','lavfi','-i','testsrc=size=320x240:rate=10:duration=3','-pix_fmt','yuv420p','mudo.webm');
 const silent=await api.upload(room.id,'mudo.webm',read('mudo.webm'));assert.equal(silent.mime,'video/webm');assert.equal(readFileSync(calls,'utf8'),'');assert(silent.warnings.some(text=>/no tiene pista de audio/.test(text)));
 // Audio: sin fotogramas; si la transcripción falla se adjunta igual, con aviso.
 ffmpeg('-f','lavfi','-i','sine=frequency=300:duration=2','nota.mp3');ffmpeg('-f','lavfi','-i','sine=frequency=300:duration=2','-c:a','libvorbis','voz.ogg');ffmpeg('-f','lavfi','-i','sine=frequency=300:duration=2','onda.wav');
 const mp3=await api.upload(room.id,'nota.mp3',read('nota.mp3'));assert.equal(mp3.mime,'audio/mpeg');assert.equal(mp3.media,'audio');assert.equal(api.file(room.id,mp3.id,true).mime,'audio/mpeg','Sin vista previa se sirve el original');
 process.env.FAKE_TRANSCRIPT='fail';const ogg=await api.upload(room.id,'voz.ogg',read('voz.ogg'));assert.equal(ogg.mime,'audio/ogg');assert(ogg.warnings.some(text=>/No se pudo transcribir/.test(text)));
 process.env.FAKE_TRANSCRIPT='';const wav=await api.upload(room.id,'onda.wav',read('onda.wav'));assert.equal(wav.mime,'audio/wav');assert(wav.warnings.some(text=>/No se detectó voz/.test(text)));
 process.env.FAKE_TRANSCRIPT='ok';
 // Dañados o disfrazados: se rechazan y no dejan restos.
 const before=stored().length;
 await assert.rejects(api.upload(room.id,'roto.mp4',Buffer.concat([Buffer.from('\x00\x00\x00\x18ftypisom','latin1'),Buffer.alloc(200)])),/no se puede abrir o está dañado/);
 await assert.rejects(api.upload(room.id,'foto.heic',Buffer.concat([Buffer.from('\x00\x00\x00\x18ftypheic','latin1'),Buffer.alloc(200)])),/HEIC\/AVIF/);
 await assert.rejects(api.upload(room.id,'grande.txt',Buffer.alloc(attachmentLimits.fileBytes+1,97)),/20 MB/);
 assert.equal(stored().length,before);
 // Office: texto extraído de docx, xlsx (cadenas compartidas y números) y pptx.
 const w='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
 const docx=await api.upload(room.id,'informe.docx',office('informe.docx',{'word/document.xml':`<w:document ${w}><w:body><w:p><w:r><w:t>Primer párrafo</w:t></w:r></w:p><w:p><w:r><w:t>Total:</w:t><w:tab/><w:t>42 €</w:t></w:r></w:p></w:body></w:document>`}));
 assert.match(docx.mime,/wordprocessingml/);
 const s='xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
 const xlsx=await api.upload(room.id,'cuentas.xlsx',office('cuentas.xlsx',{'xl/workbook.xml':`<workbook ${s}><sheets><sheet name="Ventas" sheetId="1"/></sheets></workbook>`,'xl/sharedStrings.xml':`<sst ${s}><si><t>Producto</t></si><si><t>Cerveza</t></si></sst>`,
  'xl/worksheets/sheet1.xml':`<worksheet ${s}><sheetData><row><c t="s"><v>0</v></c><c t="inlineStr"><is><t>Precio</t></is></c></row><row><c t="s"><v>1</v></c><c><v>3.5</v></c></row></sheetData></worksheet>`}));
 const a='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
 const pptx=await api.upload(room.id,'charla.pptx',office('charla.pptx',{'ppt/presentation.xml':`<p:presentation ${a}/>`,'ppt/slides/slide2.xml':`<p:sld ${a}><a:p><a:r><a:t>Segunda</a:t></a:r></a:p></p:sld>`,'ppt/slides/slide1.xml':`<p:sld ${a}><a:p><a:r><a:t>Portada</a:t></a:r></a:p></p:sld>`}));
 room.messages.push({id:'m2',role:'user',attachments:[docx.id,xlsx.id,pptx.id]});
 const office_turn=await api.prepareTurn(room,'gemini',randomUUID(),1),texts=Object.fromEntries(office_turn.attachments.map(item=>[item.name,item.textPath&&readFileSync(item.textPath,'utf8')]));
 assert.equal(texts['informe.docx'],'Primer párrafo\nTotal:\t42 €');assert.equal(texts['cuentas.xlsx'],'--- Hoja: Ventas ---\nProducto\tPrecio\nCerveza\t3.5');
 assert.equal(texts['charla.pptx'],'--- Diapositiva 1 ---\nPortada\n--- Diapositiva 2 ---\nSegunda');
 assert.equal(api.file(room.id,docx.id).forceDownload,true);
 const zipped=await api.upload(room.id,'cosas.zip',office('cosas.zip',{'a.txt':'hola'}));assert.equal(zipped.mime,'application/zip','un ZIP normal se admite (ver test-archives)');
 await assert.rejects(api.upload(room.id,'viejo.doc',Buffer.concat([Buffer.from('d0cf11e0a1b11ae1','hex'),Buffer.alloc(64)])),/formatos antiguos de Office/);
 console.log('PASS: media and Office attachments — video frames, local transcription (fake worker), audio, silent video, failed/empty transcription, corrupt and disguised files, size limits, docx/xlsx/pptx text, turn context. No real agents or speech model.');
}finally{rmSync(root,{recursive:true,force:true});rmSync(work,{recursive:true,force:true});}
