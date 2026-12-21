"""Isolated protocol test: no account, daemon, or model is contacted."""
import importlib.util
import io
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('bridge',Path(__file__).with_name('native_bridge.py'))
bridge=importlib.util.module_from_spec(spec);spec.loader.exec_module(bridge)

def exercise(cancel=False,resume=False,full=False):
    bridge.os.environ['RONDADESK_CODEX_ACCESS']='full' if full else 'workspace'
    sent=[];events=[];handlers={};pending=[];commands=[]
    class Pipe:
        def write(self,line):
            msg=json.loads(line);sent.append(msg);method=msg.get('method')
            result={}
            if method in ('thread/start','thread/resume'):
                result={'thread':{'id':'own-thread'},'model':'native-model'}
            elif method=='turn/start':
                result={'turn':{'id':'own-turn'}}
            elif method=='turn/interrupt':
                pending.append({'method':'turn/completed','params':{'threadId':'own-thread','turn':{'id':'own-turn','status':'interrupted'}}})
            if 'id' in msg:pending.append({'id':msg['id'],'result':result})
            if method=='turn/start':
                pending.append({'method':'turn/completed','params':{'threadId':'other-thread','turn':{'id':'other-turn','status':'completed'}}})
                pending.append({'method':'item/agentMessage/delta','params':{'threadId':'other-thread','delta':'PRIVATE OTHER'}})
                if cancel:pending.append({'cancel':True})
                else:
                    pending.append({'method':'item/completed','params':{'threadId':'own-thread','item':{'id':'answer','type':'agentMessage','text':'OWN ANSWER'}}})
                    pending.append({'method':'turn/completed','params':{'threadId':'own-thread','turn':{'id':'own-turn','status':'completed'}}})
        def flush(self):pass
        def readline(self):
            event=pending.pop(0)
            if event.get('cancel'):
                handlers[bridge.signal.SIGTERM](bridge.signal.SIGTERM,None)
                return self.readline()
            return json.dumps(event)+'\n'
    class Process:
        stdin=stdout=Pipe()
        terminated=False
        def terminate(self):self.terminated=True
        def wait(self,timeout):return 0
        def kill(self):raise AssertionError('unexpected kill')
    process=Process()
    def signal(sig,fn):
        old=handlers.get(sig,bridge.terminate);handlers[sig]=fn;return old
    def run(args,**kw):commands.append(args);return SimpleNamespace(returncode=0)
    with patch.object(bridge,'CodexConnection',return_value=process),patch.object(bridge.subprocess,'run',run),patch.object(bridge.signal,'signal',signal),patch.object(bridge,'emit',lambda kind,**data:events.append((kind,data))):
        request={'prompt':'test','sessionId':'own-thread','resume':resume}
        if cancel:
            try:bridge.codex(request)
            except RuntimeError as e:assert str(e)=='codex_turn_interrupted'
            else:raise AssertionError('cancel was not reported')
        else:assert bridge.codex(request)=='OWN ANSWER'
    assert commands[0][-3:]==['app-server','daemon','start']
    assert len(commands)==1
    assert not any('stop' in c for c in commands)
    assert process.terminated
    assert 'PRIVATE OTHER' not in json.dumps(events)
    starts=[m for m in sent if m.get('method') in ('thread/start','thread/resume')]
    assert starts[0]['params']['approvalPolicy']==('never' if full else 'on-request')
    assert starts[0]['params']['sandbox']==('danger-full-access' if full else 'workspace-write')
    assert 'model' not in starts[0]['params']
    assert starts[0]['method']==('thread/resume' if resume else 'thread/start')
    interrupts=[m for m in sent if m.get('method')=='turn/interrupt']
    assert len(interrupts)==int(cancel)
    if cancel:assert interrupts[0]['params']=={'threadId':'own-thread','turnId':'own-turn'}

exercise();exercise(resume=True);exercise(cancel=True);exercise(full=True)
with patch.object(bridge.subprocess,'run',return_value=SimpleNamespace(returncode=1)),patch.object(bridge,'CodexConnection') as spawn:
    try:bridge.codex({'prompt':'test'})
    except RuntimeError as e:assert str(e)=='codex_daemon_unavailable'
    else:raise AssertionError('daemon failure hidden')
    spawn.assert_not_called()
print('PASS: native daemon persists; per-turn proxy closes; exact cancellation; unrelated thread events ignored; native model and permissions retained; unavailable fails closed.')
