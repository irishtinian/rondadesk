"""Exercise installed native dispatcher in an isolated profile, no model or user jobs."""
import os,sys,tempfile,subprocess,json,time
from pathlib import Path
SOURCE=Path.home()/'.hermes/hermes-agent'
if len(sys.argv)>1:
    # Reuse installed dependencies without the bootstrap's per-home installation path.
    sys.path.insert(0,str(SOURCE));isolated=os.environ['HERMES_HOME']
    os.environ['HERMES_HOME']=str(Path.home()/'.hermes')
    from pm.environments import activate_dependencies
    activate_dependencies(SOURCE)
    os.environ['HERMES_HOME']=isolated
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    from hermes_background import delegation_jobs
    ad=delegation_jobs()
    root=Path(os.environ['HERMES_HOME'])
    assert ad.get_hermes_home()==root
    if sys.argv[1]=='recover':
        ad.recover_abandoned_delegations()
        record=ad.get_durable_delegation((root/'handle').read_text())
        print(json.dumps({'state':record['state']}));sys.exit()
    def runner():
        time.sleep(3);(root/'completed').write_text('native-runner-finished')
        return {'status':'completed','summary':'test only'}
    handle=ad.dispatch_async_delegation(goal='Isolated RondaDesk lifecycle check',context=None,toolsets=[],role='test',model=None,session_key='mycrewai-isolated-test',runner=runner)
    assert handle['status']=='dispatched',handle
    (root/'handle').write_text(handle['delegation_id'])
    if sys.argv[1]=='stay':
        from hermes_background import wait_for_background
        events=[]
        wait_for_background(lambda kind,**event:events.append(event),interval=0.1)
        assert events[-1]['status']=='completed',events
        assert events[-1]['result']['summary']=='test only',events
    sys.exit()
for mode in ['exit','stay']:
    with tempfile.TemporaryDirectory(prefix='mycrewai-background-') as folder:
        env={**os.environ,'HERMES_HOME':folder}
        result=subprocess.run([sys.executable,__file__,mode],env=env,capture_output=True,text=True,timeout=30)
        assert result.returncode==0,result.stderr[-1500:]
        time.sleep(4 if mode=='exit' else 0)
        completed=(Path(folder)/'completed').exists()
        assert completed==(mode=='stay'),(mode,completed)
        recovery=subprocess.run([sys.executable,__file__,'recover'],env=env,capture_output=True,text=True,timeout=30)
        assert recovery.returncode==0,recovery.stderr[-1500:]
        state=json.loads(recovery.stdout.strip().splitlines()[-1])['state']
        assert state==('unknown' if mode=='exit' else 'completed'),state
        print(json.dumps({'owner':mode,'completed':completed,'nativeRecoveryState':state}))

