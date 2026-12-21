"""Native registry isolation/cancellation/progress test, no LLM or user jobs."""
import os,sys,tempfile,threading,time,json,io,queue
from pathlib import Path
source=Path.home()/'.hermes/hermes-agent'
sys.path.insert(0,str(source))
from pm.environments import activate_dependencies
activate_dependencies(source)
from hermes_subagents import DelegationMonitor,InputRouter,public_task
with tempfile.TemporaryDirectory(prefix='crew-subagents-') as folder:
 os.environ['HERMES_HOME']=folder
 from hermes_background import delegation_jobs
 jobs=delegation_jobs()
 events=[];a=threading.Event();b=threading.Event()
 def runner(stop):
  stop.wait(10)
  return {'status':'interrupted','summary':'Isolated test stopped'}
 def dispatch(label,stop):
  return jobs.dispatch_async_delegation(goal=label,context=None,toolsets=[],role='test',model=None,session_key='isolated',runner=lambda:runner(stop),interrupt_fn=stop.set,progress_fn=lambda:(((1,'terminal',time.time()),),True))['delegation_id']
 first=dispatch('First',a);second=dispatch('Second',b)
 m=DelegationMonitor(lambda kind,**kw:events.append(dict(type=kind,**kw)));m.poll()
 assert next(e for e in events if e.get('jobId')==first)['children'][0]['tool']=='terminal'
 m.commands.put(dict(requestId='stop-first',jobId=first));m.poll()
 assert a.is_set() and not b.is_set()
 assert any(e.get('requestId')=='stop-first' and e['ok'] for e in events)
 m.commands.put(dict(requestId='wrong',jobId='external-job'));m.poll()
 assert any(e.get('requestId')=='wrong' and not e['ok'] for e in events)
 assert not b.is_set()
 b.set()
 for _ in range(50):
  m.poll()
  if all(r['status'] not in {'running','finalizing','stalling'} for r in jobs.list_async_delegations()):break
  time.sleep(.1)
 assert all(r['status']=='interrupted' for r in jobs.list_async_delegations())
 safe=public_task({'goals':['outside','included'],'task_indexes':[1],'context':'private','children_activity':[{'current_tool':'terminal','api_calls':2}]})
 assert len(safe['children'])==1 and safe['children'][0]['goal']=='included' and 'context' not in safe
 commands=queue.Queue();router=InputRouter(io.StringIO(json.dumps({'type':'stopDelegation','jobId':'one'})+'\n'+json.dumps({'requestId':'approval','decision':'deny'})+'\n'),commands)
 assert json.loads(next(router))['decision']=='deny'
 assert commands.get(timeout=1)['jobId']=='one'
 jobs._reset_for_tests()
 print('PASS native: per-delegation stop, sibling survives, progress, terminal result, command/question isolation')
