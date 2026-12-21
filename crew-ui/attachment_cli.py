"""Bounded local inspection for RondaDesk files; never invokes a model."""
import io, json, os, re, shutil, subprocess, sys, warnings, resource
from pathlib import Path

ROOT=Path(__file__).resolve().parent
MAX_BYTES=20*1024*1024
MEDIA_BYTES=200*1024*1024
RESULT_MEDIA_BYTES=2*1024*1024*1024
tool=lambda name:shutil.which(name,path=os.environ.get('PATH','')+':/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin') or '/usr/bin/'+name
FFMPEG=tool('ffmpeg');FFPROBE=tool('ffprobe');SEVENZIP=tool('7z')
MEDIA_MEMORY=4*1024*1024*1024
def media_limits():resource.setrlimit(resource.RLIMIT_AS,(MEDIA_MEMORY,MEDIA_MEMORY))
OFFICE={'word/document.xml':('application/vnd.openxmlformats-officedocument.wordprocessingml.document','.docx'),
        'xl/workbook.xml':('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','.xlsx'),
        'ppt/presentation.xml':('application/vnd.openxmlformats-officedocument.presentationml.presentation','.pptx')}

def safe_path(value):
    path=Path(value)
    base=ROOT/'data'/'attachments'
    try: path.relative_to(base)
    except ValueError: raise ValueError('Archivo fuera del almacén privado.')
    current=base
    for part in path.relative_to(base).parts:
        current=current/part
        if current.is_symlink(): raise ValueError('No se permiten enlaces simbólicos.')
    if base.is_symlink(): raise ValueError('Almacén no válido.')
    return path

def write(path,data):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as file:file.write(data)

def media_container(head):
    """Contenedor de vídeo o audio según la cabecera, o None. Las fotos HEIC/AVIF (también ftyp) no cuentan."""
    if head[4:8]==b'ftyp':
        brand=head[8:12]
        if brand in (b'heic',b'heix',b'hevc',b'hevx',b'heim',b'heis',b'mif1',b'msf1',b'avif',b'avis'):return None
        return 'mov' if brand==b'qt  ' else 'm4a' if brand in (b'M4A ',b'M4B ') else 'mp4'
    if head[:4]==b'\x1aE\xdf\xa3':return 'webm'
    if head[:4]==b'OggS':return 'ogg'
    if head[:4]==b'fLaC':return 'flac'
    if head[:4]==b'RIFF' and head[8:12]==b'WAVE':return 'wav'
    if head[:3]==b'ID3' or len(head)>1 and head[0]==0xff and head[1]&0xe0==0xe0 and head[1]&0x06!=0:return 'mp3'
    return None

# Comprimidos: se validan y se listan, nunca se descomprimen aquí. El agente los extrae él mismo en su espacio de trabajo.
ARCHIVES={'zip':('application/zip','.zip','ZIP'),'rar':('application/vnd.rar','.rar','RAR'),'7z':('application/x-7z-compressed','.7z','7z')}

def archive_kind(head):
    if head[:4] in (b'PK\x03\x04',b'PK\x05\x06'):return 'zip'
    if head[:7]==b'Rar!\x1a\x07\x00' or head[:8]==b'Rar!\x1a\x07\x01\x00':return 'rar'
    if head[:6]==b"7z\xbc\xaf'\x1c":return '7z'
    return None

def size_text(value):
    value=float(value)
    for unit in ('bytes','KB','MB','GB'):
        if value<1024 or unit=='GB':return ('%d %s'%(value,unit)) if unit=='bytes' else ('%.1f %s'%(value,unit)).replace('.0 ',' ')
        value/=1024

def rar_decoder():
    """El 7-Zip libre de Ubuntu lista los RAR pero no descomprime su contenido sin el paquete 7zip-rar (o unrar)."""
    try:codecs=subprocess.run([SEVENZIP,'i'],capture_output=True,text=True,timeout=10,stdin=subprocess.DEVNULL).stdout
    except Exception:codecs=''
    return bool(re.search(r'\s4030[1235]\s',codecs)) or any(shutil.which(name) for name in ('unrar','unar'))

def archive_entries(path,kind,label):
    """Lista del contenido: [(nombre, tamaño, es_carpeta, cifrado)]; None si la propia lista está cifrada."""
    if kind=='zip':
        import zipfile
        try:
            with zipfile.ZipFile(path) as archive:infos=archive.infolist()
        except Exception:raise ValueError('El ZIP no se puede abrir o está dañado.')
        return [(info.filename,info.file_size,info.is_dir(),bool(info.flag_bits&1)) for info in infos]
    try:done=subprocess.run([SEVENZIP,'l','-slt','-ba','-pRondaDesk-sin-clave','--',str(path)],capture_output=True,text=True,timeout=40,stdin=subprocess.DEVNULL,preexec_fn=media_limits)
    except subprocess.TimeoutExpired:raise ValueError('El %s tardó demasiado en abrirse.'%label)
    except FileNotFoundError:raise ValueError('Falta 7-Zip en el PC para leer archivos %s.'%label)
    if done.returncode:
        if re.search(r'Wrong password|encrypted',done.stdout+done.stderr,re.I):return None
        raise ValueError('El %s no se puede abrir o está dañado.'%label)
    entries=[]
    for block in done.stdout.split('\n\n'):
        fields=dict(line.split(' = ',1) for line in block.splitlines() if ' = ' in line)
        if 'Path' not in fields:continue
        try:size=int(fields.get('Size') or 0)
        except ValueError:size=0
        entries.append((fields['Path'],size,fields.get('Folder')=='+' or (fields.get('Attributes') or '').startswith('D'),fields.get('Encrypted')=='+'))
    return entries

def inspect_archive(path,folder,stem,size,kind):
    mime,extension,label=ARCHIVES[kind]
    entries=archive_entries(path,kind,label)
    result={'size':size,'pages':None,'textFile':None,'previews':[],'warnings':[],'mime':mime,'extension':extension}
    extract={'zip':'unzip -q ARCHIVO -d CARPETA_NUEVA  (o: 7z x ARCHIVO -oCARPETA_NUEVA)','rar':'7z x ARCHIVO -oCARPETA_NUEVA','7z':'7z x ARCHIVO -oCARPETA_NUEVA'}[kind]
    lines=['Archivo comprimido %s enviado por el dueño. RondaDesk no lo ha descomprimido: esta es la lista de su contenido.'%label,
           'Para usarlo, extráelo en una carpeta nueva de tu espacio de trabajo, nunca encima de carpetas existentes: '+extract+'.']
    if entries is None:
        result['warnings'].append('El %s está protegido con contraseña: no se puede ver su contenido sin ella. Si quieres que lo usen, pon la contraseña en tu mensaje.'%label)
        lines.append('La lista del contenido está cifrada: hace falta la contraseña para verla y extraerlo.')
    else:
        files=[entry for entry in entries if not entry[2]];total=sum(entry[1] for entry in files)
        if not files:raise ValueError('El %s está vacío.'%label)
        summary='%s con %d archivo%s (%s descomprimido).'%(label,len(files),'' if len(files)==1 else 's',size_text(total))
        result['warnings'].append(summary+' Los agentes reciben la lista del contenido y lo extraen ellos si lo necesitan.')
        lines.append(summary)
        if any(entry[3] for entry in files):result['warnings'].append('Algunos archivos están protegidos con contraseña. Si quieres que los usen, pon la contraseña en tu mensaje.');lines.append('Algunos archivos están cifrados con contraseña.')
        if any(name.startswith(('/','\\')) or re.match(r'^[A-Za-z]:',name) or '..' in re.split(r'[\\/]',name) for name,_,_,_ in entries):
            result['warnings'].append('Contiene rutas que apuntan fuera de su carpeta: se avisa a los agentes para que lo extraigan con cuidado.');lines.append('ATENCIÓN: contiene rutas absolutas o con «..». Extráelo solo en una carpeta nueva y revisa las rutas antes.')
        if total>50*1024**3 or size and total/size>200 and total>2*1024**3:
            result['warnings'].append('Descomprimido ocuparía %s: los agentes deben comprobar el espacio antes de extraerlo.'%size_text(total));lines.append('ATENCIÓN: descomprimido ocupa %s; comprueba el espacio libre antes de extraer.'%size_text(total))
        if kind=='rar' and not rar_decoder():
            result['warnings'].append('En el PC falta el descompresor de RAR (paquete 7zip-rar): los agentes ven la lista, pero quizá no puedan extraerlo.');lines.append('Puede que 7z no pueda extraer este RAR: en el PC falta el paquete 7zip-rar. Si falla, díselo al dueño.')
        lines.append('');lines.append('Tamaño\tRuta')
        for name,entry_size,is_dir,encrypted in entries[:3000]:lines.append(('carpeta' if is_dir else size_text(entry_size))+'\t'+name+(' (cifrado)' if encrypted else ''))
        if len(entries)>3000:lines.append('… y %d elementos más.'%(len(entries)-3000))
    filename=stem+'.text.txt';write(folder/filename,'\n'.join(lines).encode()[:400000]);result['textFile']=filename
    return result

def clock(seconds):
    seconds=int(seconds);return '%d:%02d'%(seconds//60,seconds%60) if seconds<3600 else '%d:%02d:%02d'%(seconds//3600,seconds%3600//60,seconds%60)

def inspect_media(path,folder,stem,size,container):
    """Vídeo o audio: se valida con ffprobe y, si hay imagen, se preparan fotogramas repartidos. La transcripción la hace el servidor después."""
    try:probe=subprocess.run([FFPROBE,'-v','error','-of','json','-show_entries','format=duration:stream=codec_type,codec_name,width,height:stream_disposition=attached_pic',str(path)],capture_output=True,text=True,timeout=20,preexec_fn=media_limits)
    except (subprocess.TimeoutExpired,FileNotFoundError):raise ValueError('No se pudo analizar el vídeo o audio en el PC.')
    try:info=json.loads(probe.stdout) if probe.returncode==0 else None
    except ValueError:info=None
    if not info:raise ValueError('El vídeo o audio no se puede abrir o está dañado.')
    streams=info.get('streams') or []
    video=[s for s in streams if s.get('codec_type')=='video' and not (s.get('disposition') or {}).get('attached_pic')]
    audio=[s for s in streams if s.get('codec_type')=='audio']
    if not video and not audio:raise ValueError('El archivo no contiene vídeo ni audio reconocible.')
    try:duration=float((info.get('format') or {}).get('duration'))
    except (TypeError,ValueError):duration=0.0
    if duration<=0 or duration>4*3600:raise ValueError('No se pudo determinar la duración, o supera 4 horas.')
    if video:
        mime,extension={'mov':('video/quicktime','.mov'),'webm':('video/webm','.webm')}.get(container,('video/mp4','.mp4'))
        if container not in ('mp4','mov','webm','m4a'):raise ValueError('Formato de vídeo no admitido. Usa MP4, MOV o WebM.')
    else:
        mime,extension={'mp3':('audio/mpeg','.mp3'),'wav':('audio/wav','.wav'),'ogg':('audio/ogg','.ogg'),'flac':('audio/flac','.flac'),'webm':('audio/webm','.webm')}.get(container,('audio/mp4','.m4a'))
    result={'size':size,'pages':None,'textFile':None,'previews':[],'warnings':[],'mime':mime,'extension':extension,'media':'video' if video else 'audio','duration':round(duration,2),'hasAudio':bool(audio)}
    if video:
        # Seis instantes repartidos, evitando el primer y el último fotograma (suelen ser negros o fundidos).
        count=1 if duration<2 else 6
        for index in range(count):
            moment=duration*(index+0.5)/count;filename='%s.frame-%d.jpg'%(stem,index+1)
            try:done=subprocess.run([FFMPEG,'-v','error','-nostdin','-ss','%.2f'%moment,'-i',str(path),'-frames:v','1','-vf','scale=1280:1280:force_original_aspect_ratio=decrease','-q:v','4','-threads','2','-n',str(folder/filename)],capture_output=True,timeout=20,preexec_fn=media_limits).returncode==0
            except (subprocess.TimeoutExpired,FileNotFoundError):done=False
            target=folder/filename
            if done and target.is_file() and not target.is_symlink() and target.stat().st_size>0:
                os.chmod(target,0o600);result['previews'].append(filename)
            elif target.exists() and not target.is_symlink():target.unlink()
        if result['previews']:result['warnings'].append('Vídeo de %s: se prepararon %d fotogramas repartidos; el original se conserva completo.'%(clock(duration),len(result['previews'])))
        else:result['warnings'].append('No se pudieron preparar fotogramas del vídeo; el original se conserva.')
        if not audio:result['warnings'].append('El vídeo no tiene pista de audio.')
    return result

def office_text(data,kind):
    """Texto de un docx, xlsx o pptx con la biblioteca estándar. Lectura acotada: un ZIP puede declarar mucho más de lo que pesa."""
    import zipfile
    from xml.etree import ElementTree as ET
    archive=zipfile.ZipFile(io.BytesIO(data));budget=[60*1024*1024]
    def read(name):
        info=archive.getinfo(name)
        if info.file_size>budget[0]:raise ValueError('El documento es demasiado grande para extraer su texto.')
        budget[0]-=info.file_size
        with archive.open(info) as file:return ET.fromstring(file.read(info.file_size+1))
    local=lambda element:element.tag.rsplit('}',1)[-1]
    names=set(archive.namelist());order=lambda name:[int(n) for n in re.findall(r'\d+',name)]
    lines=[]
    if kind=='.docx':
        for block in read('word/document.xml').iter():
            if local(block)=='p':
                parts=[]
                for node in block.iter():
                    tag=local(node)
                    if tag=='t' and node.text:parts.append(node.text)
                    elif tag=='tab':parts.append('\t')
                    elif tag in ('br','cr'):parts.append('\n')
                lines.append(''.join(parts))
    elif kind=='.pptx':
        slides=sorted((n for n in names if re.fullmatch(r'ppt/slides/slide\d+\.xml',n)),key=order)
        for number,name in enumerate(slides,1):
            lines.append('--- Diapositiva %d ---'%number)
            for block in read(name).iter():
                if local(block)=='p':
                    text=''.join(node.text for node in block.iter() if local(node)=='t' and node.text)
                    if text.strip():lines.append(text)
    else:
        shared=[]
        if 'xl/sharedStrings.xml' in names:
            shared=[''.join(node.text or '' for node in item.iter() if local(node)=='t') for item in read('xl/sharedStrings.xml') if local(item)=='si']
        titles=[sheet.get('name') or '' for sheet in read('xl/workbook.xml').iter() if local(sheet)=='sheet']
        sheets=sorted((n for n in names if re.fullmatch(r'xl/worksheets/sheet\d+\.xml',n)),key=order)
        for number,name in enumerate(sheets):
            lines.append('--- Hoja: %s ---'%(titles[number] if number<len(titles) and titles[number] else number+1))
            for row in read(name).iter():
                if local(row)!='row':continue
                cells=[]
                for cell in row:
                    if local(cell)!='c':continue
                    kind_=cell.get('t');value=''.join(node.text or '' for node in cell.iter() if local(node) in ('v','t'))
                    if kind_=='s':
                        try:value=shared[int(value)]
                        except (ValueError,IndexError):value=''
                    cells.append(value.replace('\t',' ').replace('\n',' '))
                if any(cells):lines.append('\t'.join(cells))
    return '\n'.join(lines)

def office_marker(path):
    import zipfile
    try:
        with zipfile.ZipFile(path) as archive:names=set(archive.namelist())
    except Exception:return None
    return next((value for marker,value in OFFICE.items() if marker in names),None)

def inspect_office(data,folder,stem):
    import zipfile
    try:
        names=set(zipfile.ZipFile(io.BytesIO(data)).namelist())
        found=next((value for marker,value in OFFICE.items() if marker in names),None)
        if not found:raise ValueError('El documento de Office no se puede abrir o está dañado.')
        mime,extension=found;text=office_text(data,extension)
    except ValueError:raise
    except Exception:raise ValueError('El documento de Office no se puede abrir o está dañado.')
    result={'size':len(data),'pages':None,'textFile':None,'previews':[],'warnings':[],'mime':mime,'extension':extension}
    if text.strip():
        filename=stem+'.text.txt';write(folder/filename,text[:400000].encode());result['textFile']=filename
        result['warnings'].append('Se extrajo el texto del documento; el formato visual, las imágenes y las fórmulas no se incluyen.' if extension!='.xlsx' else 'Se extrajeron los valores de las celdas; fórmulas, formato y gráficos no se incluyen.')
        if len(text)>400000:result['warnings'].append('Texto extraído recortado a 400.000 caracteres; el original se conserva.')
    else:result['warnings'].append('No se encontró texto en el documento; el original se conserva.')
    return result

def inspect(payload):
    path=safe_path(payload['path']);folder=safe_path(payload['dir'])
    stem=payload['stem']
    if not re.fullmatch(r'[a-f0-9-]{36}',stem):raise ValueError('Identificador no válido.')
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as file:
        size=os.fstat(file.fileno()).st_size;head=file.read(4096);container=media_container(head)
        if container:
            # Vídeo y audio no se cargan en memoria: los analiza ffprobe directamente del disco.
            # Lo que sube el dueño admite 200 MB; los resultados de los agentes, hasta 2 GB (el servidor indica el tope).
            limit=min(int(payload.get('mediaLimit') or MEDIA_BYTES),RESULT_MEDIA_BYTES)
            if size>limit:raise ValueError('El vídeo o audio supera %s.'%('2 GB' if limit>MEDIA_BYTES else '200 MB'))
            return inspect_media(path,folder,stem,size,container)
        kind=archive_kind(head)
        if kind:
            limit=min(int(payload.get('mediaLimit') or MEDIA_BYTES),RESULT_MEDIA_BYTES)
            if size>limit:raise ValueError('El archivo comprimido supera %s.'%('2 GB' if limit>MEDIA_BYTES else '200 MB'))
            # Un docx, xlsx o pptx también es un ZIP: si lo es, se trata como documento (hasta 20 MB) y se extrae su texto.
            if kind=='zip' and office_marker(path):
                if size>MAX_BYTES:raise ValueError('El documento de Office supera 20 MB.')
                file.seek(0);return inspect_office(file.read(MAX_BYTES+1),folder,stem)
            # Un .docx/.xlsx/.pptx que no lo es por dentro: dañado, no un comprimido.
            if kind=='zip' and re.search(r'\.(docx|xlsx|pptx)$',str(payload.get('name') or ''),re.I):raise ValueError('El documento de Office no se puede abrir o está dañado.')
            return inspect_archive(path,folder,stem,size,kind)
        data=head+file.read(MAX_BYTES+1-len(head))
    if not data or len(data)>MAX_BYTES:raise ValueError('El archivo está vacío o supera 20 MB.')
    result={'size':len(data),'pages':None,'textFile':None,'previews':[],'warnings':[]}
    if data.startswith(b'%PDF-'):
        try:info=subprocess.run([tool('pdfinfo'),str(path)],capture_output=True,text=True,timeout=12)
        except subprocess.TimeoutExpired:raise ValueError('El PDF tardó demasiado en abrirse. Prueba con una versión más ligera.')
        if info.returncode:raise ValueError('El PDF no se puede abrir o está dañado.')
        count=re.search(r'^Pages:\s*(\d+)',info.stdout,re.M)
        pages=int(count.group(1)) if count else 0
        if pages<1 or pages>100:raise ValueError('Se admiten PDF de 1 a 100 páginas.')
        if re.search(r'^Encrypted:\s*yes',info.stdout,re.M):raise ValueError('El PDF está cifrado. Adjunta una copia sin contraseña.')
        result.update(mime='application/pdf',extension='.pdf',pages=pages)
        # Un PDF lento no impide adjuntarlo: se conserva el original y se avisa de lo que falta.
        try:
            text=subprocess.run([tool('pdftotext'),'-f','1','-l',str(min(40,pages)),'-layout',str(path),'-'],capture_output=True,timeout=15)
            extracted=text.stdout.decode('utf-8','replace')[:200000] if text.returncode==0 else ''
        except subprocess.TimeoutExpired:extracted=''
        if extracted.strip():
            filename=stem+'.text.txt';write(folder/filename,extracted.encode());result['textFile']=filename
        else:result['warnings'].append('PDF sin texto extraíble; las páginas preparadas requieren lectura visual.')
        if pages>40:result['warnings'].append('Texto extraído de las primeras 40 páginas; el PDF completo se conserva.')
        prefix=folder/(stem+'.page')
        try:rendered=subprocess.run([tool('pdftoppm'),'-f','1','-l',str(min(3,pages)),'-scale-to','1600','-jpeg','-jpegopt','quality=82',str(path),str(prefix)],capture_output=True,timeout=25).returncode==0
        except subprocess.TimeoutExpired:
            rendered=False
            for partial in folder.glob(stem+'.page-*.jpg'):
                if partial.is_file() and not partial.is_symlink():partial.unlink()
        if rendered:
            result['previews']=[p.name for p in sorted(folder.glob(stem+'.page-*.jpg')) if p.is_file() and not p.is_symlink()][:3]
        if not result['previews']:result['warnings'].append('No se pudo preparar una vista previa del PDF; puedes descargarlo.')
        elif pages>3:result['warnings'].append('Vista visual preparada para las primeras 3 páginas; el archivo completo sigue disponible.')
        return result
    if data.startswith(b'\x89PNG\r\n\x1a\n') or data.startswith(b'\xff\xd8\xff') or data[:4]==b'RIFF' and data[8:12]==b'WEBP':
        from PIL import Image, ImageOps
        Image.MAX_IMAGE_PIXELS=25000000
        with warnings.catch_warnings():
            warnings.simplefilter('error',Image.DecompressionBombWarning)
            try:image=Image.open(io.BytesIO(data));fmt=image.format
            except (Image.DecompressionBombWarning,Image.DecompressionBombError):raise ValueError('La imagen supera 25 megapíxeles. Redúcela antes de adjuntarla.')
            except Exception:raise ValueError('La imagen está dañada o incompleta. Vuelve a exportarla como JPG o PNG.')
            if fmt not in ('PNG','JPEG','WEBP'):raise ValueError('Formato de imagen no admitido.')
            image.load();image=ImageOps.exif_transpose(image)
            if image.width>15000 or image.height>15000:raise ValueError('La imagen es demasiado grande.')
            image.thumbnail((1600,1600))
            if image.mode not in ('RGB','RGBA'):image=image.convert('RGBA' if 'transparency' in image.info else 'RGB')
            if image.mode=='RGBA':
                background=Image.new('RGB',image.size,'white');background.paste(image,mask=image.getchannel('A'));image=background
            output=io.BytesIO();image.save(output,format='JPEG',quality=85);filename=stem+'.preview.jpg';write(folder/filename,output.getvalue())
            result.update(mime={'PNG':'image/png','JPEG':'image/jpeg','WEBP':'image/webp'}[fmt],extension={'PNG':'.png','JPEG':'.jpg','WEBP':'.webp'}[fmt],previews=[filename])
        return result
    # Formatos habituales del móvil que no se admiten: se nombran en vez de dar un error genérico.
    brand=data[8:12] if data[4:8]==b'ftyp' else b''
    if brand in (b'heic',b'heix',b'hevc',b'hevx',b'heim',b'heis',b'mif1',b'msf1',b'avif',b'avis'):raise ValueError('Las fotos HEIC/AVIF no se admiten. Envíala como JPG o PNG.')
    if data[:8]==b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1':raise ValueError('Los formatos antiguos de Office (.doc, .xls, .ppt) no se admiten. Guárdalo como .docx, .xlsx o .pptx, o expórtalo a PDF.')
    if data[:6] in (b'GIF87a',b'GIF89a') or data[:2]==b'BM' or data[:4] in (b'II*\x00',b'MM\x00*'):raise ValueError('Este formato de imagen no se admite. Envíala como JPG, PNG o WebP.')
    try:text=data.decode('utf-8-sig')
    except UnicodeDecodeError:raise ValueError('Formato no admitido. Se admiten fotos, PDF, texto UTF-8, vídeo, audio, documentos de Office (docx, xlsx, pptx) y comprimidos (zip, rar, 7z). Si es un CSV de Excel, guárdalo como «CSV UTF-8».')
    if len(data)>2*1024*1024:raise ValueError('Los archivos de texto admiten hasta 2 MB.')
    if any(ord(c)<32 and c not in '\t\n\r\f' for c in text):raise ValueError('No es una foto, un PDF ni un archivo de texto legible.')
    result.update(mime='text/plain',extension='.txt',textFile=path.name)
    return result

if __name__=='__main__':
    os.umask(0o077)
    # El tope duro queda más alto solo para que ffmpeg/ffprobe (media_limits) puedan decodificar vídeo; este proceso sigue en 768 MB.
    resource.setrlimit(resource.RLIMIT_AS,(768*1024*1024,MEDIA_MEMORY))
    resource.setrlimit(resource.RLIMIT_FSIZE,(24*1024*1024,24*1024*1024))
    resource.setrlimit(resource.RLIMIT_CPU,(55,55))
    try:print(json.dumps({'ok':True,**inspect(json.load(sys.stdin))},ensure_ascii=False))
    except Exception as error:print(json.dumps({'ok':False,'error':str(error) if isinstance(error,(ValueError,TimeoutError)) else 'No se pudo validar el archivo o generar su vista previa.'},ensure_ascii=False))
