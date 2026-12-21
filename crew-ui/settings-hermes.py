"""Fixed-profile settings adapter. No arbitrary paths or configuration writes."""
import sys,os,json,hashlib,stat,fcntl,contextlib,io
from pathlib import Path
HOME=Path.home()/'.hermes'
SOURCE=HOME/'hermes-agent'
FILES={'SOUL.md':HOME/'SOUL.md','MEMORY.md':HOME/'memories/MEMORY.md','USER.md':HOME/'memories/USER.md'}
LIMIT=100000

def read_document(path):
    if path.is_symlink():raise ValueError('unsafe_file')
    if not path.exists():return {'content':'','exists':False,'hash':None}
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):raise ValueError('unsafe_file')
        data=stream.read(LIMIT+1)
    if len(data)>LIMIT:raise ValueError('too_large')
    return {'content':data.decode('utf-8'),'exists':True,'hash':hashlib.sha256(data).hexdigest()}

def save_document(path,expected,content,atomic_write):
    if not isinstance(content,str) or len(content.encode('utf-8'))>LIMIT or not content.strip():raise ValueError('invalid_content')
    # Serializes RondaDesk writers; external writers need not honor this advisory lock.
    fd=os.open(path.parent/'.rondadesk-soul.lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        before=read_document(path)
        if not before['exists'] or not expected or before['hash']!=expected:raise ValueError('conflict')
        atomic_write(path,content,preserve_mode=True,create_mode=0o600)
        after=read_document(path)
        if after['content']!=content:raise ValueError('conflict')
        return {'ok':True}

def execute(req):
    sys.path.insert(0,str(SOURCE));os.environ['HERMES_HOME']=str(HOME)
    from pm.environments import activate_dependencies
    activate_dependencies(SOURCE)
    if req['op']=='catalog':
        from hermes_cli.config import load_config
        from hermes_cli.skills_config import get_disabled_skills
        try:from tools.skills_tool import find_all_skills as _find_all_skills
        except ImportError:from tools.skills_tool import _find_all_skills  # Hermes < 1.0
        cfg=load_config();disabled=get_disabled_skills(cfg)
        return {'files':[{'name':name,'exists':p.exists(),'editable':name=='SOUL.md' and p.exists() and not p.is_symlink()} for name,p in FILES.items()], 'folder':str(HOME),'cwd':str((cfg.get('terminal') or {}).get('cwd') or HOME),'skills':[{'name':s['name'],'description':s.get('description',''),'enabled':s['name'] not in disabled,'status':'Desactivada' if s['name'] in disabled else 'Disponible','source':s.get('category','')} for s in _find_all_skills(skip_disabled=True)],'application':'Perfil de Hermes completo, también en sus otros canales. Las sesiones retomadas conservan sus instrucciones anteriores: empieza una sesión nueva después de guardar. No requiere reiniciar RondaDesk.'}
    if req.get('file') not in FILES:raise ValueError('invalid_file')
    path=FILES[req['file']]
    if req['op']=='read':return read_document(path)
    if req['op']=='write' and req['file']=='SOUL.md':
        from utils import atomic_write_text
        return save_document(path,req.get('hash'),req.get('content'),atomic_write_text)
    raise ValueError('invalid_operation')

if __name__=='__main__':
    try:
        req=json.loads(sys.stdin.readline())
        with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):result=execute(req)
    except Exception as e:result={'error':str(e) if isinstance(e,ValueError) else 'native_error'}
    print(json.dumps(result))
