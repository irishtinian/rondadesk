"""Observe only this bridge's native delegations; never scan shared durable jobs."""
import json, queue, threading, time
from hermes_background import LIVE, delegation_jobs

class InputRouter:
    def __init__(self, source, commands):
        self.responses=queue.Queue()
        def read():
            try:
                for line in source:
                    try: data=json.loads(line)
                    except ValueError: continue
                    if data.get('type')=='stopDelegation':commands.put(data)
                    else:self.responses.put(line)
            finally:self.responses.put(None)
        threading.Thread(target=read,daemon=True).start()
    def __iter__(self):return self
    def __next__(self):
        line=self.responses.get()
        if line is None:
            self.responses.put(None);raise StopIteration
        return line

def stop_delegation(jobs, identifier):
    # Installed Hermes has no public per-ID stop. Use its locked registry and
    # native interrupt callback, scoped to this single-turn process. Fail closed.
    with jobs._records_lock:
        record=jobs._records.get(identifier)
        if not record or record.get('status') not in LIVE:return False
        callback=record.get('interrupt_fn')
    if not callable(callback):return False
    callback()
    return True

def public_task(record):
    goals=record.get('goals') or [record.get('goal','Trabajo de Hermes')]
    indexes=record.get('task_indexes')
    if indexes is not None:goals=[goals[i] for i in indexes if isinstance(i,int) and 0<=i<len(goals)]
    activity=record.get('children_activity') or []
    children=[]
    for i,goal in enumerate(goals[:32]):
        a=activity[i] if i<len(activity) and isinstance(activity[i],dict) else {}
        children.append({'label':f'Subagente {i+1}','goal':str(goal)[:2000], 'tool':str(a.get('current_tool') or '')[:160], 'apiCalls':a.get('api_calls') if isinstance(a.get('api_calls'),int) else None})
    return {'children':children,'role':str(record.get('role') or '')[:100],'model':str(record.get('model') or '')[:200]}

class DelegationMonitor:
    def __init__(self,emit):
        self.emit=emit;self.commands=queue.Queue();self.closed=threading.Event();self.seen={};self.stopping=set()
    def poll(self):
        jobs=delegation_jobs()
        while True:
            try:c=self.commands.get_nowait()
            except queue.Empty:break
            identifier=c.get('jobId');ok=False
            try:
                if isinstance(identifier,str) and identifier not in self.stopping:
                    ok=stop_delegation(jobs,identifier)
                    if ok:self.stopping.add(identifier)
            except Exception:pass
            self.emit('delegationStop',requestId=c.get('requestId'),jobId=identifier,ok=ok)
        for record in jobs.list_async_delegations():
            identifier=record['delegation_id'];status=record.get('status','unknown');result=None
            if status not in LIVE:
                result=(jobs.get_durable_delegation(identifier) or {}).get('result')
                if result is None:status='unknown';result={'error':'Resultado nativo no confirmado.'}
            fields=dict(jobId=identifier,status=status,goal=record.get('goal','Trabajo de Hermes'),result=result,stopping=identifier in self.stopping,**public_task(record))
            key=json.dumps(fields,sort_keys=True,default=str)
            if self.seen.get(identifier)!=key:self.emit('background',**fields);self.seen[identifier]=key
    def start(self):
        def run():
            while not self.closed.is_set():
                try:self.poll()
                except Exception:pass
                self.closed.wait(0.5)
        self.thread=threading.Thread(target=run,daemon=True);self.thread.start()
    def close(self):
        self.closed.set();self.thread.join(timeout=2);self.poll()
