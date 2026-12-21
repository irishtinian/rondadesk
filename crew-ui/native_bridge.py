"""Private stdio bridge. Native sessions own full tool transcripts; no API keys copied."""
import json, os, shutil, sys, uuid, subprocess, threading, time, signal, contextlib, io, logging, queue, base64, stat, re
from pathlib import Path
from codex_connection import CodexConnection

ROOT=Path(__file__).resolve().parent
HOME=Path.home()
DATA=Path(os.environ.get('RONDADESK_DATA_DIR') or ROOT/'data').resolve()
PROJECTS=Path(os.environ.get('RONDADESK_PROJECTS_DIR') or HOME/'Projects')

def find_bin(name):
    """Mismo orden que runtime-paths.mjs: variable, ~/.local/bin y PATH."""
    fixed=os.environ.get('RONDADESK_'+name.upper()+'_BIN')
    if fixed:return fixed
    local=HOME/'.local/bin'/name
    return str(local) if os.access(local,os.X_OK) else shutil.which(name) or str(local)
OUT=sys.stdout
IN=sys.stdin
LOCK=threading.Lock()
INPUT_LOCK=threading.Lock()
CHILD=None

def emit(kind, **fields):
    with LOCK:
        OUT.write(json.dumps({'type':kind,**fields},ensure_ascii=False)+'\n');OUT.flush()

def approve(title, details):
    with INPUT_LOCK:
        request_id=str(uuid.uuid4())
        emit('approval',requestId=request_id,title=title,details=details)
        for line in IN:
            try: response=json.loads(line)
            except ValueError: continue
            if isinstance(response,dict) and response.get('requestId')==request_id:
                return response.get('decision')=='allow'
        return False

def spawn(args,cwd):
    global CHILD
    CHILD=subprocess.Popen(args,cwd=cwd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,bufsize=1)
    return CHILD

def send(p,message):
    p.stdin.write(json.dumps(message,ensure_ascii=False)+'\n');p.stdin.flush()

def terminate(*_):
    # Only this bridge process's jobs; never scan or interrupt the shared gateway.
    jobs=sys.modules.get('agent.subagents.background') or sys.modules.get('tools.async_delegation')
    if jobs:
        try:jobs.interrupt_all(reason='rondadesk_stop')
        except Exception:pass
    if CHILD and CHILD.poll() is None: CHILD.terminate()
    raise SystemExit(143)

def coding_workspace(req, platform):
    value=req.get('workspace')
    if not value:
        own=ROOT/'workspaces'/platform;own.mkdir(parents=True,exist_ok=True);return own
    path=Path(value).resolve();base=PROJECTS.resolve()
    if path.parent!=base or not path.is_dir() or not (path/'.git').exists():raise RuntimeError('project_unavailable')
    return path

def attachment_images(req):
    """Only normalized previews from the private store may enter native image inputs."""
    images=[];total=0;base=DATA/'attachments'
    for attachment in req.get('attachments') or []:
        for value in attachment.get('imagePaths') or []:
            if len(images)>=4:raise RuntimeError('attachment_image_limit')
            path=Path(value)
            try:parts=path.relative_to(base).parts
            except ValueError:raise RuntimeError('attachment_path_invalid')
            if not path.is_absolute() or any(part in ('.','..') for part in parts) or not re.fullmatch(r'[0-9a-f-]{36}\.(?:preview|page-\d+|frame-\d+)\.(?:jpg|png)',path.name):raise RuntimeError('attachment_path_invalid')
            current=DATA
            for part in ('attachments',*parts):
                current=current/part
                if current.is_symlink():raise RuntimeError('attachment_path_invalid')
            fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
            with os.fdopen(fd,'rb') as file:
                info=os.fstat(file.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or info.st_size>4*1024*1024:raise RuntimeError('attachment_image_invalid')
                data=file.read(4*1024*1024+1)
            mime='image/jpeg' if data.startswith(b'\xff\xd8\xff') else 'image/png' if data.startswith(b'\x89PNG\r\n\x1a\n') else None
            total+=len(data)
            if not mime or total>8*1024*1024:raise RuntimeError('attachment_image_invalid')
            images.append({'path':str(path),'mime':mime,'data':base64.b64encode(data).decode('ascii')})
    return images

def native_codex_input(req):
    return [{'type':'text','text':req['prompt'],'text_elements':[]}]+[{'type':'localImage','path':image['path']} for image in attachment_images(req)]

def native_user_content(req,platform):
    images=attachment_images(req)
    if not images:return req['prompt']
    content=[{'type':'text','text':req['prompt']}]
    for image in images:
        if platform=='claude':content.append({'type':'image','source':{'type':'base64','media_type':image['mime'],'data':image['data']}})
        else:content.append({'type':'image_url','image_url':{'url':'data:'+image['mime']+';base64,'+image['data']}})
    return content

def codex(req):
    workspace=coding_workspace(req,'codex')
    binary=find_bin('codex')
    # Native daemon owns background memory consolidation. Closing this per-turn
    # connection must not terminate the shared server or another conversation.
    ready=subprocess.run([binary,'app-server','daemon','start'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)
    if ready.returncode:raise RuntimeError('codex_daemon_unavailable')
    p=CodexConnection(HOME)
    responses={};answers=[];serial=0;items={}
    sid=None;turn_id=None;stopping=False;interrupt_sent=False;completed=False
    def interrupt():
        nonlocal interrupt_sent
        if sid and turn_id and not interrupt_sent and not completed:
            send(p,{'id':'rondadesk-interrupt','method':'turn/interrupt','params':{'threadId':sid,'turnId':turn_id}})
            interrupt_sent=True
    def stop(*_):
        nonlocal stopping
        stopping=True
        interrupt()
    previous_signal=signal.signal(signal.SIGTERM,stop)
    def handle(event):
        nonlocal turn_id
        method=event.get('method','');params=event.get('params',{})
        if sid and params.get('threadId') and params['threadId']!=sid:return
        if method=='turn/started':
            turn_id=params.get('turn',{}).get('id')
            if stopping:interrupt()
        if 'id' in event and method:
            # Never apply a permanent policy amendment, even if suggested by the runtime.
            if method in ('item/commandExecution/requestApproval','item/fileChange/requestApproval'):
                details={**params}
                if params.get('itemId') in items:details['operation']=items[params['itemId']]
                ok=approve('Codex · '+('ejecutar comando' if 'command' in method else 'cambiar archivos'),details)
                result={'decision':'accept' if ok else 'decline'}
            elif method=='item/permissions/requestApproval':
                ok=approve('Codex · permiso adicional',params)
                result={'permissions':params.get('permissions',{}) if ok else {},'scope':'turn'}
            else:
                send(p,{'id':event['id'],'error':{'code':-32601,'message':'Solicitud no soportada por RondaDesk; no autorizada.'}});return
            send(p,{'id':event['id'],'result':result})
        elif method=='item/started':
            item=params.get('item',{})
            if item.get('id'):items[item['id']]=item
            if item.get('type') not in ('agentMessage','userMessage','reasoning','plan'):
                emit('activity',toolId=item.get('id'),name=item.get('type','herramienta'),status='started')
        elif method=='item/agentMessage/delta':
            emit('text',itemId=params.get('itemId'),text=params.get('delta',''))
        elif method=='model/rerouted':
            if params.get('toModel'):emit('model',effective=params['toModel'],source='runtime',fallback=True)
        elif method=='thread/tokenUsage/updated':
            usage=params.get('tokenUsage') or {};last=usage.get('last') or {}
            emit('management',contextTokens=last.get('totalTokens'),contextWindow=usage.get('modelContextWindow'))
        elif method=='item/completed':
            item=params.get('item',{});kind=item.get('type')
            if kind=='agentMessage':
                answers.append(item.get('text',''))
                emit('text',itemId=item.get('id'),text=item.get('text',''),replace=True)
            elif kind not in ('userMessage','reasoning'):
                emit('activity',toolId=item.get('id'),name=kind or 'herramienta',status=item.get('status','completed'),details=item)
        elif 'id' in event: responses[event['id']]=event
    def read():
        line=p.stdout.readline()
        if not line: raise RuntimeError('codex_disconnected')
        return json.loads(line)
    def rpc(method,params):
        nonlocal serial
        serial+=1;rid=serial;send(p,{'id':rid,'method':method,'params':params})
        while rid not in responses: handle(read())
        result=responses.pop(rid)
        if 'error' in result: raise RuntimeError('codex_'+method.replace('/','_')+'_failed')
        return result['result']
    try:
        rpc('initialize',{'clientInfo':{'name':'rondadesk','version':'2.0.0'},'capabilities':{'experimentalApi':True}})
        send(p,{'method':'initialized','params':{}})
        # Workspace access with approvals by default; RONDADESK_CODEX_ACCESS=full removes both limits.
        # This affects this app's threads only; native account configuration is unchanged.
        full=os.environ.get('RONDADESK_CODEX_ACCESS')=='full'
        policy='never' if full else 'on-request';sandbox='danger-full-access' if full else 'workspace-write'
        opts={'cwd':str(workspace),'approvalPolicy':policy,'sandbox':sandbox}
        if req.get('model'):opts['model']=req['model']
        if req.get('resume'):opts['threadId']=req['sessionId']
        result=rpc('thread/resume' if req.get('resume') else 'thread/start',opts)
        emit('management',cwd=str(workspace),permissionMode=str(result.get('approvalPolicy') or policy),sandbox=sandbox,reasoningEffort=result.get('reasoningEffort'))
        if result.get('model'):emit('model',effective=result['model'],provider=result.get('modelProvider',''),source='runtime')
        sid=result['thread']['id'];emit('session',sessionId=sid)
        turn={'threadId':sid,'cwd':str(workspace),'input':native_codex_input(req),'approvalPolicy':policy,**({'sandboxPolicy':{'type':'dangerFullAccess'}} if full else {})}
        if req.get('model'):turn['model']=req['model']
        if stopping:raise RuntimeError('stopped')
        result=rpc('turn/start',turn)
        turn_id=result.get('turn',{}).get('id') or turn_id
        if stopping:interrupt()
        emit('accepted')
        while True:
            event=read();handle(event)
            if event.get('method')=='turn/completed' and event.get('params',{}).get('threadId')==sid:
                status=event.get('params',{}).get('turn',{}).get('status')
                completed=True
                if status!='completed':raise RuntimeError('codex_turn_'+str(status))
                break
        return '\n'.join(answers)
    finally:
        if not completed:
            try:interrupt()
            except (OSError,ValueError):pass
        p.terminate()
        try:p.wait(timeout=5)
        except subprocess.TimeoutExpired:p.kill()
        signal.signal(signal.SIGTERM,previous_signal)

def claude(req):
    # Keep the owner's configured permission mode and allow/deny rules.
    args=[find_bin('claude'),'-p','--input-format','stream-json','--output-format','stream-json','--verbose','--include-partial-messages','--permission-prompts','host','--permission-prompt-tool','stdio']
    args+=['--resume' if req.get('resume') else '--session-id',req['sessionId']]
    if req.get('model'):args+=['--model',req['model']]
    workspace=coding_workspace(req,'claude')
    p=spawn(args,workspace)
    # CLI's SDK control channel; keep stdin open while permission requests are pending.
    send(p,{'type':'control_request','request_id':'init','request':{'subtype':'initialize'}})
    started=False;tool_names={};stream_id='';text_blocks={};last_context=0;last_model=None
    try:
        for line in p.stdout:
            try:event=json.loads(line)
            except ValueError:continue
            kind=event.get('type')
            if kind=='control_response' and not started:
                response=event.get('response',{})
                if response.get('request_id')!='init':continue
                if response.get('subtype')=='error':raise RuntimeError('claude_init_failed')
                emit('session',sessionId=req['sessionId'])
                send(p,{'type':'user','session_id':req['sessionId'],'message':{'role':'user','content':native_user_content(req,'claude')},'parent_tool_use_id':None})
                started=True;emit('accepted')
            elif kind=='control_request':
                request=event.get('request',{})
                if request.get('subtype')=='can_use_tool':
                    ok=approve('Claude · '+request.get('tool_name','herramienta'),{'input':request.get('input',{}),'reason':request.get('decision_reason')})
                    result={'behavior':'allow','updatedInput':request.get('input',{})} if ok else {'behavior':'deny','message':'El dueño no autorizó esta operación en RondaDesk. No la repitas por otra vía.'}
                    send(p,{'type':'control_response','response':{'subtype':'success','request_id':event['request_id'],'response':result}})
                else:
                    send(p,{'type':'control_response','response':{'subtype':'error','request_id':event['request_id'],'error':'No soportado por RondaDesk'}})
            elif kind=='system' and event.get('subtype')=='init':
                if event.get('model'):emit('model',effective=event['model'],source='runtime')
                emit('management',cwd=str(workspace),permissionMode=event.get('permissionMode'),toolsCount=len(event['tools']) if isinstance(event.get('tools'),list) else None,skillsCount=len(event['skills']) if isinstance(event.get('skills'),list) else None,connectors=[{'name':str(m.get('name',''))[:120],'status':str(m.get('status','desconocido'))[:80]} for m in event.get('mcp_servers',[]) if isinstance(m,dict)])
            elif kind=='stream_event' and not event.get('parent_tool_use_id'):
                e=event.get('event',{});ek=e.get('type');index=e.get('index',0)
                if ek=='message_start':
                    stream_id=e.get('message',{}).get('id') or str(uuid.uuid4())
                    actual=e.get('message',{}).get('model')
                    if actual:emit('model',effective=actual,source='response')
                elif ek=='content_block_start' and e.get('content_block',{}).get('type')=='text':
                    emit('text',itemId=f'{stream_id}:{index}',text=e['content_block'].get('text',''),replace=True)
                elif ek=='content_block_delta' and e.get('delta',{}).get('type')=='text_delta':
                    emit('text',itemId=f'{stream_id}:{index}',text=e['delta'].get('text',''))
            elif kind=='assistant':
                if not event.get('parent_tool_use_id') and event.get('message',{}).get('model'):
                    emit('model',effective=event['message']['model'],source='response')
                if not event.get('parent_tool_use_id'):
                    # Context size of the last main call: what the model re-reads on every step.
                    usage=event.get('message',{}).get('usage') or {}
                    size=sum(usage.get(k) or 0 for k in ('input_tokens','cache_creation_input_tokens','cache_read_input_tokens','output_tokens') if isinstance(usage.get(k) or 0,int))
                    if size>0:last_context=size;last_model=event.get('message',{}).get('model') or last_model
                for part in event.get('message',{}).get('content',[]):
                    if part.get('type')=='tool_use':
                        tool_names[part.get('id')]=part.get('name','herramienta')
                        emit('activity',toolId=part.get('id'),name=part.get('name','herramienta'),status='started',details=part.get('input'))
            elif kind=='user':
                for part in event.get('message',{}).get('content',[]):
                    if isinstance(part,dict) and part.get('type')=='tool_result':emit('activity',toolId=part.get('tool_use_id'),name=tool_names.get(part.get('tool_use_id'),'herramienta'),status='failed' if part.get('is_error') else 'completed',details=part.get('content'))
            elif kind=='result':
                if event.get('modelUsage'):emit('model',models=list(event['modelUsage']),source='response')
                usage_by_model=event.get('modelUsage') if isinstance(event.get('modelUsage'),dict) else {}
                windows={name:value.get('contextWindow') for name,value in usage_by_model.items() if isinstance(value,dict) and isinstance(value.get('contextWindow'),int) and value['contextWindow']>0}
                window=windows.get(last_model) or (max(windows.values()) if windows else None)
                emit('management',durationMs=event.get('duration_ms'),turns=event.get('num_turns'),denialsCount=len(event['permission_denials']) if isinstance(event.get('permission_denials'),list) else None,contextTokens=last_context or None,contextWindow=window)
                if event.get('is_error'):raise RuntimeError('claude_turn_failed')
                return event.get('result','')
        raise RuntimeError('claude_disconnected')
    finally:
        p.terminate()
        try:p.wait(timeout=5)
        except subprocess.TimeoutExpired:p.kill()

# --- Antigravity (Gemini) ---
# `agy -p` no puede pedir permisos (los deniega solo), así que se usa su servidor ACP por stdio:
# un proceso por turno, permisos por session/request_permission y cancelación con session/cancel.
# Por defecto pregunta antes de lo irreversible. RONDADESK_GEMINI_MODE=auto quita las preguntas; la sala puede cambiarlo.
ANTIGRAVITY_MODES=('auto','accept-edits','plan')
ANTIGRAVITY_MODE=os.environ.get('RONDADESK_GEMINI_MODE') if os.environ.get('RONDADESK_GEMINI_MODE') in ANTIGRAVITY_MODES else 'accept-edits'
ANTIGRAVITY_ACTIONS={'execute':'ejecutar comando','edit':'modificar archivos','delete':'eliminar archivos','move':'mover archivos','read':'leer archivos','search':'buscar en archivos','fetch':'acceder a la red'}
# Comandos o acciones irreversibles que siempre requieren aprobación del dueño en RondaDesk.
ANTIGRAVITY_IRREVERSIBLE_RE=re.compile(
    r'(?:^|[\s;&|(`\'"])(?:'
    r'rm|rmdir|shred|unlink|dd|mkfs(?:\.\w+)?|fdisk|parted|wipefs|truncate|'
    r'sudo|su|doas|chmod|chown|reboot|shutdown|poweroff|halt|killall|pkill|'
    r'kill\s+-9|'
    r'systemctl\s+(?:stop|restart|disable|mask)|'
    r'git\s+(?:push|reset\s+--hard|clean\b|branch\s+-D|rebase\b|checkout\s+--\s|restore\b)|'
    r'(?:apt|apt-get|dpkg|snap)\s+(?:remove|purge|autoremove)|'
    r'docker\s+(?:rm|rmi|system\s+prune|volume\s+rm)|'
    r'drop\s+(?:table|database|schema)|truncate\s+table|delete\s+from'
    r')(?:\s|$|;|&|\|)'
    r'|(?:curl|wget)\b[^|\n]*\|\s*(?:sh|bash|zsh)\b',
    re.IGNORECASE,
)

def antigravity_command_text(call):
    raw=call.get('rawInput')
    if isinstance(raw,dict):
        for key in ('CommandLine','commandLine','command','cmd'):
            val=raw.get(key)
            if isinstance(val,str) and val.strip():return val.strip()
    if isinstance(raw,str) and raw.strip():return raw.strip()
    args=call.get('args')
    if isinstance(args,dict):
        for key in ('CommandLine','commandLine','command','cmd'):
            val=args.get(key)
            if isinstance(val,str) and val.strip():return val.strip()
    title=call.get('title')
    return title.strip() if isinstance(title,str) else ''

def antigravity_requires_approval(call):
    """No se pide permiso por cada operación, solo para acciones destructivas o sin vuelta atrás."""
    kind=str(call.get('kind') or '').lower()
    if kind in ('read','search','fetch','edit'):return False
    if kind in ('delete','move'):return True
    if kind=='execute':
        cmd=antigravity_command_text(call)
        if not cmd:return True
        return bool(ANTIGRAVITY_IRREVERSIBLE_RE.search(cmd))
    return True

def antigravity_failure(error,fallback):
    """Clasifica un error JSON-RPC de agy. Su texto nunca se copia al panel."""
    text=json.dumps(error,ensure_ascii=False).lower() if error is not None else ''
    if re.search(r'resource_exhausted|quota|rate.?limit|usage limit|\b429\b',text):return 'antigravity_quota_exhausted'
    # -32000 es el código «auth_required» del protocolo ACP.
    if (isinstance(error,dict) and error.get('code')==-32000) or re.search(r'unauthenticated|authenticat|not logged in|\b(?:log ?in|sign ?in)\b|credential|oauth|\b401\b',text):return 'antigravity_auth_required'
    return fallback

def antigravity_directories(req):
    """Solo la carpeta de entrega de este turno se añade al workspace; debe estar dentro del almacén privado."""
    value=req.get('outbox')
    if not value:return []
    base=(DATA/'attachments').resolve();path=Path(value)
    if not path.is_absolute() or path.is_symlink() or not path.is_dir() or base not in path.resolve().parents:raise RuntimeError('attachment_path_invalid')
    return [str(path)]

def antigravity_texts(req):
    """Texto de adjuntos (original en texto plano o extracción de PDF) como recursos incrustados.
    Fuera de su carpeta agy pide permiso por cada lectura; así el contenido ya preparado llega sin preguntas."""
    blocks=[];total=0;base=DATA/'attachments'
    for attachment in req.get('attachments') or []:
        value=attachment.get('textPath') or (attachment.get('path') if attachment.get('mime')=='text/plain' else None)
        if not value or len(blocks)>=12:continue
        path=Path(value)
        try:parts=path.relative_to(base).parts
        except ValueError:raise RuntimeError('attachment_path_invalid')
        if not path.is_absolute() or any(part in ('.','..') for part in parts):raise RuntimeError('attachment_path_invalid')
        current=DATA
        for part in ('attachments',*parts):
            current=current/part
            if current.is_symlink():raise RuntimeError('attachment_path_invalid')
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        with os.fdopen(fd,'rb') as file:
            info=os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1:raise RuntimeError('attachment_path_invalid')
            # Lo que no quepa sigue disponible por su ruta, con aprobación de lectura.
            if info.st_size>2*1024*1024 or total+info.st_size>4*1024*1024:continue
            data=file.read(2*1024*1024+1)
        try:text=data.decode('utf-8')
        except UnicodeDecodeError:continue
        total+=len(data)
        blocks.append({'type':'resource','resource':{'uri':path.as_uri(),'mimeType':'text/plain','text':text}})
    return blocks

def spawn_antigravity(args,cwd):
    global CHILD
    def isolate():
        # Grupo propio: «Detener» llega primero al puente, que cancela el turno con limpieza.
        # PDEATHSIG evita que agy sobreviva si el puente muere sin poder cerrarlo.
        os.setsid()
        try:
            import ctypes
            ctypes.CDLL(None).prctl(1,signal.SIGKILL)
        except Exception:pass
    CHILD=subprocess.Popen(args,cwd=cwd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,bufsize=1,preexec_fn=isolate)
    return CHILD

def stop_antigravity(p,grace=3):
    for sig in (signal.SIGTERM,signal.SIGKILL):
        if p.poll() is not None:return
        try:os.killpg(p.pid,sig)
        except (ProcessLookupError,PermissionError):
            try:p.send_signal(sig)
            except Exception:pass
        try:p.wait(timeout=grace)
        except subprocess.TimeoutExpired:pass

def antigravity(req):
    binary=Path(find_bin('agy'))
    if not binary.is_file() or not os.access(binary,os.X_OK):raise RuntimeError('antigravity_not_installed')
    workspace=coding_workspace(req,'antigravity')
    if not req.get('workspace'):workspace.mkdir(parents=True,exist_ok=True)
    # Se validan adjuntos y carpeta de entrega antes de arrancar nada.
    images=attachment_images(req);texts=antigravity_texts(req);directories=antigravity_directories(req)
    p=spawn_antigravity([str(binary),'acp'],workspace)
    serial=0;responses={};sid=None;prompting=False;stopping=False;parts=[];open_part=False;thinking=False;tools={};denied=0
    mode=req.get('mode') if req.get('mode') in ANTIGRAVITY_MODES else ANTIGRAVITY_MODE
    def notify_cancel():
        if sid and prompting:
            try:send(p,{'jsonrpc':'2.0','method':'session/cancel','params':{'sessionId':sid}})
            except Exception:pass
    def stop(*_):
        nonlocal stopping
        if stopping:return
        stopping=True
        notify_cancel()
        # Si agy no confirma la cancelación enseguida, se cierra su grupo de procesos.
        timer=threading.Timer(2,stop_antigravity,args=(p,1));timer.daemon=True;timer.start()
    previous_signal=signal.signal(signal.SIGTERM,stop)
    def permission(message):
        nonlocal denied
        params=message.get('params') or {};call=params.get('toolCall') or {}
        options=[o for o in params.get('options') or [] if isinstance(o,dict)]
        # Solo decisiones de un uso: nunca se elige una opción permanente aunque agy la ofrezca.
        allow=next((o for o in options if o.get('kind')=='allow_once'),None);reject=next((o for o in options if o.get('kind')=='reject_once'),None)
        ok=False
        if allow and not stopping and params.get('sessionId')==sid:
            if mode=='auto' or not antigravity_requires_approval(call):
                ok=True
            else:
                name=str(call.get('name') or 'herramienta')
                ok=approve('Gemini · '+ANTIGRAVITY_ACTIONS.get(call.get('kind'),name),{'tool':name,'operation':call.get('title'),'input':call.get('rawInput') if call.get('rawInput') is not None else call.get('args')})
        if stopping:outcome={'outcome':'cancelled'}
        elif ok:outcome={'outcome':'selected','optionId':allow.get('optionId')}
        else:
            denied+=1
            outcome={'outcome':'selected','optionId':reject.get('optionId')} if reject else {'outcome':'cancelled'}
        send(p,{'jsonrpc':'2.0','id':message['id'],'result':{'outcome':outcome}})
    def update(u):
        nonlocal open_part,thinking
        kind=u.get('sessionUpdate')
        if kind=='agent_message_chunk':
            content=u.get('content') or {}
            if content.get('type')!='text' or not isinstance(content.get('text'),str):return
            if not open_part:parts.append('');open_part=True
            thinking=False;parts[-1]+=content['text']
            emit('text',itemId='gemini:'+str(len(parts)-1),text=content['text'])
        elif kind=='agent_thought_chunk':
            if not thinking:thinking=True;emit('status',text='Razonando…')
            content=u.get('content') or {}
            if content.get('type')=='text' and isinstance(content.get('text'),str) and content['text']:
                emit('thought',text=content['text'])
        elif kind in ('tool_call','tool_call_update'):
            tool_id=u.get('toolCallId');status=u.get('status')
            if not tool_id:return
            open_part=False;thinking=False
            name=str(u.get('name') or u.get('kind') or 'herramienta')
            if tool_id not in tools:
                tools[tool_id]='started'
                emit('activity',toolId=tool_id,name=name,status='started',details=u.get('rawInput') if u.get('rawInput') is not None else u.get('args'))
            if status in ('completed','failed') and tools[tool_id]=='started':
                tools[tool_id]=status
                emit('activity',toolId=tool_id,name=name,status=status,details=u.get('rawOutput') if u.get('rawOutput') is not None else u.get('content'))
        elif kind=='usage_update':
            if isinstance(u.get('used'),int) and isinstance(u.get('size'),int):emit('management',contextTokens=u['used'],contextWindow=u['size'])
        elif kind=='current_mode_update':
            # En «auto» agy trabaja en accept-edits por debajo: el panel sigue mostrando el modo de RondaDesk.
            if isinstance(u.get('currentModeId'),str) and mode!='auto':emit('management',permissionMode=u['currentModeId'])
    def handle(message):
        if not isinstance(message,dict):return
        method=message.get('method')
        if method and 'id' in message:
            if method=='session/request_permission':permission(message)
            else:send(p,{'jsonrpc':'2.0','id':message['id'],'error':{'code':-32601,'message':'Solicitud no soportada por RondaDesk; no autorizada.'}})
        elif method=='session/update':
            params=message.get('params') or {}
            # Solo el turno propio: nada de lo anterior a enviar el mensaje ni de otra sesión.
            if prompting and params.get('sessionId')==sid and isinstance(params.get('update'),dict):update(params['update'])
        elif 'id' in message:responses[message['id']]=message
    def read():
        while True:
            line=p.stdout.readline()
            if not line:raise RuntimeError('stopped' if stopping else 'antigravity_disconnected')
            try:return json.loads(line)
            except ValueError:continue
    def rpc(method,params,failure):
        nonlocal serial
        serial+=1;rid=serial;send(p,{'jsonrpc':'2.0','id':rid,'method':method,'params':params})
        while rid not in responses:handle(read())
        result=responses.pop(rid)
        if stopping:raise RuntimeError('stopped')
        if 'error' in result:raise RuntimeError(antigravity_failure(result['error'],failure))
        return result.get('result') or {}
    try:
        rpc('initialize',{'protocolVersion':1,'clientCapabilities':{'fs':{'readTextFile':False,'writeTextFile':False},'terminal':False},'clientInfo':{'name':'rondadesk','version':'2.0.0'}},'antigravity_init_failed')
        # No se usan --project/--new-project: la conversación vive en el directorio de trabajo, sin proyectos de Antigravity nuevos.
        scope={'cwd':str(workspace),'mcpServers':[],**({'additionalDirectories':directories} if directories else {})}
        if req.get('resume'):session=rpc('session/resume',{'sessionId':req['sessionId'],**scope},'antigravity_session_unavailable');sid=req['sessionId']
        else:
            session=rpc('session/new',scope,'antigravity_session_failed');sid=session.get('sessionId')
            if not isinstance(sid,str) or not sid:raise RuntimeError('antigravity_session_failed')
        emit('session',sessionId=sid)
        # Al retomar, agy vuelve a su modelo y modo por defecto: se fijan en cada turno.
        if req.get('model'):
            rpc('session/set_model',{'sessionId':sid,'modelId':req['model']},'antigravity_model_unavailable')
            # agy aceptó el modelo pedido, pero ninguna respuesta suya confirma el modelo servido.
            emit('model',effective=req['model'],source='requested')
        else:
            current=(session.get('models') or {}).get('currentModelId')
            if isinstance(current,str) and current:emit('model',effective=current,source='runtime')
        # Modo fijado por turno (RONDADESK_GEMINI_MODE por defecto; puede cambiarse por sesión).
        # agy rechaza su propio «auto» (exige el sandbox de terminal del SO, no disponible aquí): el «auto» de RondaDesk
        # se aplica en el puente (permission() concede sin preguntar) y a agy se le fija «accept-edits».
        rpc('session/set_mode',{'sessionId':sid,'modeId':'accept-edits' if mode=='auto' else mode},'antigravity_mode_failed')
        emit('management',cwd=str(workspace),permissionMode=mode)
        content=[{'type':'text','text':req['prompt']}]+texts+[{'type':'image','mimeType':image['mime'],'data':image['data']} for image in images]
        serial+=1;prompt_id=serial;prompting=True
        send(p,{'jsonrpc':'2.0','id':prompt_id,'method':'session/prompt','params':{'sessionId':sid,'prompt':content}})
        emit('accepted')
        if stopping:notify_cancel()
        while prompt_id not in responses:handle(read())
        result=responses.pop(prompt_id)
        if stopping:raise RuntimeError('stopped')
        if 'error' in result:raise RuntimeError(antigravity_failure(result['error'],'antigravity_turn_failed'))
        reason=(result.get('result') or {}).get('stopReason')
        if reason=='cancelled':raise RuntimeError('stopped')
        if reason=='refusal':raise RuntimeError('antigravity_refused')
        answer='\n\n'.join(part.strip() for part in parts if part.strip())
        # Verificado con agy 1.5: tras una denegación suele cerrar el turno sin escribir nada.
        if not answer and denied:raise RuntimeError('antigravity_denied')
        return answer
    finally:
        try:p.stdin.close()
        except Exception:pass
        stop_antigravity(p)
        signal.signal(signal.SIGTERM,previous_signal)

def ask_question(question, choices=None):
    # Serialize interactive requests if native tool workers run concurrently.
    with INPUT_LOCK:
        request_id=str(uuid.uuid4())
        emit('question',requestId=request_id,title='Hermes · pregunta',details={'question':question,'choices':choices})
        for line in IN:
            try: response=json.loads(line)
            except ValueError: continue
            if isinstance(response,dict) and response.get('requestId')==request_id:
                answer=response.get('answer')
                return answer if isinstance(answer,str) else ''
        return None

def hermes_clarify(questions):
    """Hermes clarify contract: callback(normalized) -> {answers:{qid:raw}, outcome, notice?}.
    Empty answer = cancelled/expired: stop asking and never invent a reply."""
    answers={}
    for q in questions:
        answer=ask_question(q['question'],q.get('choices_offered'))
        if answer is None:
            return {'answers':answers,'outcome':'undelivered','notice':'RondaDesk question channel closed.'}
        if answer=='':
            return {'answers':answers,'outcome':'cancelled','notice':'The owner cancelled the question or it expired in RondaDesk.'}
        answers[q['qid']]=answer
    return {'answers':answers,'outcome':'submitted'}

def hermes_cwd(cfg,home):
    configured=(cfg.get('terminal') or {}).get('cwd')
    path=Path(os.path.expanduser(str(configured))) if configured else None
    return str(path) if path and path.is_dir() else str(home)

def hermes(req,entry):
    global IN
    from hermes_subagents import DelegationMonitor, InputRouter
    monitor=DelegationMonitor(emit)
    IN=InputRouter(IN,monitor.commands)
    profile=entry['profile'];home=HOME/'.hermes' if profile=='default' else HOME/'.hermes/profiles'/profile
    os.environ['HERMES_HOME']=str(home);os.chdir(home)
    sys.path.insert(0,str(HOME/'.hermes/hermes-agent'))
    with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):
        import hermes_bootstrap
        from hermes_cli.config import load_config
        from hermes_compat import resolve_model_and_provider as _resolve_model_and_provider, create_session_db as _create_session_db_for_oneshot, load_resume_target as _load_resume_target, agent_store_kwargs
        from hermes_cli.runtime_provider import resolve_runtime_with_fallback
        from hermes_cli.tools_config import _get_platform_tools
        from hermes_cli.fallback_config import get_fallback_chain
        from hermes_cli.mcp_startup import ensure_mcp_discovery_before_agent_build
        from tools.terminal_tool import set_approval_callback
        from tools.approval_context import set_hermes_interactive_context
        from run_agent import AIAgent
        cfg=load_config();choice=_resolve_model_and_provider(cfg,req.get('model'),req.get('provider'))
        emit('management',cwd=hermes_cwd(cfg,home),profile=profile,permissionMode=str((cfg.get('approvals') or {}).get('mode','predeterminado')),toolsets=sorted(_get_platform_tools(cfg,'cli')))
        # Respect this profile's original approval policy; never save_config().
        runtime,fallback=resolve_runtime_with_fallback(cfg,requested=choice.provider,target_model=choice.model or None,explicit_base_url=choice.base_url,explicit_api_key=choice.api_key)
        model=fallback['model'] if fallback else choice.model
        db=_create_session_db_for_oneshot()
        if db is None:raise RuntimeError('hermes_session_store_unavailable')
        sid,history,_=_load_resume_target(db,req['sessionId'] if req.get('resume') else None)
        sid=sid or req['sessionId']
        set_hermes_interactive_context(True)
        set_approval_callback(lambda command,description,**kw:'once' if approve('Hermes · autorizar operación',{'command':command,'reason':description}) else 'deny')
        ensure_mcp_discovery_before_agent_build(logger=logging.getLogger(__name__),single_query=True)
        def progress(kind,name='',*args,**kwargs):
            if kind in ('tool.started','tool.completed'):
                emit('activity',name=name,status='failed' if kwargs.get('is_error') else kind.split('.')[-1])
        def delta(text,*args,**kwargs):
            if isinstance(text,str):emit('text',text=text)
        def status(kind,message='',**kwargs):
            emit('status',text=str(message or kind))
        agent=AIAgent(model=model,api_key=runtime.get('api_key'),base_url=runtime.get('base_url'),provider=runtime.get('provider'),requested_provider=runtime.get('requested_provider'),api_mode=runtime.get('api_mode'),credential_pool=runtime.get('credential_pool'),request_overrides=runtime.get('request_overrides'),enabled_toolsets=sorted(_get_platform_tools(cfg,'cli')),fallback_model=get_fallback_chain(cfg) or None,quiet_mode=True,stream_delta_callback=delta,status_callback=status,load_soul_identity=True,**agent_store_kwargs(db),session_id=sid,cwd=hermes_cwd(cfg,home),platform='cli',clarify_callback=hermes_clarify,tool_progress_callback=progress)
        agent.stream_delta_callback=delta
        agent.status_callback=status
        # Hermes disables streaming for every external-process provider. Providers listed in
        # RONDADESK_HERMES_STREAM_PROVIDERS are known to stream; enable it only for this agent.
        from agent import turn_api_call
        native_should_stream=turn_api_call._should_stream
        stream_providers={p.strip() for p in os.environ.get('RONDADESK_HERMES_STREAM_PROVIDERS','').split(',') if p.strip()}
        def should_stream(candidate):
            if candidate is agent and candidate.provider in stream_providers:
                return not getattr(candidate,'_disable_streaming',False)
            return native_should_stream(candidate)
        turn_api_call._should_stream=should_stream
        emit('model',effective=str(agent.model),provider=str(agent.provider),source='runtime',fallback=bool(fallback))
        emit('session',sessionId=sid);emit('accepted')
        monitor.start()
        try:
            result=agent.run_conversation(native_user_content(req,'hermes'),conversation_history=history or None)
            emit('model',effective=str(agent.model),provider=str(agent.provider),source='runtime',fallback=bool(fallback or getattr(agent,'_fallback_activated',False)))
            emit('session',sessionId=agent.session_id)
            emit_context(*hermes_context(agent))
            answer=result.get('final_response','')
            if not answer:raise RuntimeError('empty_response')
            # Release the foreground round, not the native owner/resources of its children.
            emit('foregroundResult',text=answer)
            from hermes_background import wait_for_background
            wait_for_background(lambda *a,**kw:None)
            return result.get('final_response','')
        finally:
            monitor.close()
            turn_api_call._should_stream=native_should_stream
            agent.close();db.close()

CLAW_CHANNEL=None
CLAW_LOCK=threading.Lock()
CLAW_REPLIES=queue.Queue()
CLAW_KEY=None

def claw_event(event):
    payload=event.get('payload') or {}
    if payload.get('sessionKey')!=CLAW_KEY:return
    stream=payload.get('stream');data=payload.get('data') or {}
    if stream=='assistant':
        if isinstance(data.get('text'),str):emit('text',itemId=data.get('itemId','answer'),text=data['text'],replace=True)
        elif isinstance(data.get('delta'),str):emit('text',itemId=data.get('itemId','answer'),text=data['delta'])
    elif stream=='tool' and data.get('phase') in ('start','result'):
        emit('activity',toolId=data.get('toolCallId'),name=data.get('name') or data.get('toolName') or 'herramienta',status='started' if data['phase']=='start' else 'failed' if data.get('isError') else 'completed')

def read_claw():
    try:
        for line in CLAW_CHANNEL.stdout:
            try:message=json.loads(line)
            except ValueError:continue
            if 'event' in message:
                try:claw_event(message)
                except Exception:pass
            else:CLAW_REPLIES.put(message)
    finally:CLAW_REPLIES.put({'error':'channel_closed'})
def claw_rpc(method,params):
    global CLAW_CHANNEL
    with CLAW_LOCK:
        if CLAW_CHANNEL is None:
            CLAW_CHANNEL=subprocess.Popen(['node',str(ROOT/'claw-channel.mjs')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,bufsize=1,env={**os.environ,'MYCREWAI_SESSION_KEY':CLAW_KEY or ''})
            ready=json.loads(CLAW_CHANNEL.stdout.readline())
            if not ready.get('ready'):raise RuntimeError('approval_channel_unavailable')
            threading.Thread(target=read_claw,daemon=True).start()
        rid=str(uuid.uuid4());send(CLAW_CHANNEL,{'id':rid,'method':method,'params':params})
        while True:
            response=CLAW_REPLIES.get(timeout=20)
            if response.get('error'):raise RuntimeError('approval_rpc_failed')
            if response.get('id')==rid:return response['result']

# OpenClaw 2026.12 pide los cambios de su propia configuración (herramienta `openclaw`) como aprobaciones «system-agent»:
# se listan con openclaw.approval.list y se resuelven con approval.resolve + kind, igual que la Control UI oficial.
# Sin esto caducaban a los 10 min sin que la sala las mostrara.
CLAW_SYSTEM_REASON='El agente quiere cambiar la configuración de OpenClaw. «Permitir» autoriza solo este cambio.'

def poll_claw_approvals(key,finished):
    seen=set()
    while not finished.wait(2):
        for kind in ('exec','plugin','system-agent'):
            try:
                records=claw_rpc(('openclaw' if kind=='system-agent' else kind)+'.approval.list',{})
                for record in records:
                    request=record.get('request',{})
                    if request.get('sessionKey')!=key or record.get('id') in seen:continue
                    seen.add(record['id'])
                    if kind=='system-agent':
                        ok=approve('OpenClaw · cambiar su configuración',{'command':request.get('command'),'reason':CLAW_SYSTEM_REASON})
                        claw_rpc('approval.resolve',{'id':record['id'],'kind':kind,'decision':'allow-once' if ok else 'deny'})
                        continue
                    ok=approve('OpenClaw · autorizar '+kind,{'command':request.get('command'),'cwd':request.get('cwd'),'reason':request.get('description'),'plugin':request.get('pluginId'),'request':request if kind=='plugin' else None})
                    claw_rpc(kind+'.approval.resolve',{'id':record['id'],'decision':'allow-once' if ok else 'deny'})
            except Exception:continue

def openclaw(req,entry):
    global CLAW_KEY
    import tempfile
    native=entry['nativeId'];sid=req['sessionId'];key=f'agent:{native}:explicit:{sid}'
    CLAW_KEY=key
    cfg=json.loads((HOME/'.openclaw/openclaw.json').read_text())
    if native not in {b.get('agentId') for b in cfg.get('bindings',[])}:raise RuntimeError('direct_chat_unavailable')
    # Use the native agent's workspace, not RondaDesk's folder.
    metadata=subprocess.run([find_bin('openclaw'),'agents','list','--json'],capture_output=True,text=True,timeout=30)
    workspace=None
    if metadata.returncode==0:
        for i,c in enumerate(metadata.stdout):
            if c!='[':continue
            try:entries=json.loads(metadata.stdout[i:])
            except ValueError:continue
            own=next((a for a in entries if a.get('id')==native),{})
            if own.get('workspace'):workspace=Path(own['workspace']).expanduser().resolve()
            break
    if workspace is None or not workspace.is_dir():raise RuntimeError('openclaw_workspace_unavailable')
    emit('management',cwd=str(workspace),profile=native)
    # Register the approval receiver before an agent can request permission.
    claw_rpc('exec.approval.list',{})
    finished=threading.Event()
    monitor=threading.Thread(target=poll_claw_approvals,args=(key,finished),daemon=True);monitor.start()
    def abort(*_):
        try:claw_rpc('chat.abort',{'sessionKey':key})
        except Exception:pass
        terminate()
    signal.signal(signal.SIGTERM,abort)
    try:
        with tempfile.NamedTemporaryFile(mode='w',encoding='utf-8',dir=ROOT/'runtime',suffix='.txt') as message:
            message.write(req['prompt']);message.flush()
            args=[find_bin('openclaw'),'agent','--agent',native,'--session-id',sid,'--message-file',message.name,'--timeout','1800','--json']
            if req.get('model'):args+=['--model',req['model']]
            emit('session',sessionId=sid);emit('accepted')
            p=spawn(args,workspace);out,_=p.communicate()
        if p.returncode:raise RuntimeError('openclaw_turn_failed')
        data=None
        for i,c in enumerate(out):
            if c=='{':
                try:data=json.loads(out[i:]);break
                except ValueError:pass
        if not data or data.get('status')!='ok':raise RuntimeError('openclaw_turn_failed')
        meta=data.get('result',{}).get('meta',{}).get('agentMeta',{})
        if meta.get('model'):emit('model',effective=meta['model'],provider=meta.get('provider',''),source='response')
        emit_context(openclaw_context(meta))
        return '\n'.join(x.get('text','') for x in data.get('result',{}).get('payloads',[]))
    finally:finished.set()

# --- Context size reported to RondaDesk (warning for oversized conversations) ---
def positive_int(value):
    return value if isinstance(value,int) and not isinstance(value,bool) and value>0 else None

def emit_context(tokens,window=None):
    tokens=positive_int(tokens)
    if tokens:emit('management',contextTokens=tokens,contextWindow=positive_int(window))

def hermes_context(agent):
    # Hermes keeps the last prompt size in its context compressor; missing fields only skip the warning.
    compressor=getattr(agent,'context_compressor',None)
    return getattr(compressor,'last_prompt_tokens',None),getattr(compressor,'context_length',None)

def openclaw_context(meta):
    tokens=positive_int(meta.get('promptTokens'))
    usage=meta.get('lastCallUsage')
    if not tokens and isinstance(usage,dict):
        tokens=sum(positive_int(usage.get(k)) or 0 for k in ('input','cacheRead','cacheWrite'))
    return tokens

if __name__=='__main__':
    os.umask(0o077);signal.signal(signal.SIGTERM,terminate)
    try:
        req=json.loads(IN.readline());entry=json.loads((ROOT/'participants.json').read_text())['agents'][req['agent']]
        platform=entry['platform']
        answer=codex(req) if platform=='codex' else claude(req) if platform=='claude' else antigravity(req) if platform=='antigravity' else hermes(req,entry) if platform=='hermes' else openclaw(req,entry)
        if not answer:raise RuntimeError('empty_response')
        emit('result',text=answer)
    except Exception as error:
        emit('error',code=str(error) if isinstance(error,RuntimeError) else type(error).__name__)
        sys.exit(1)


