"""Keep this private turn's native delegation owner alive until its work settles.
No global recovery scan: each process owns exactly one RondaDesk turn/profile.
"""
import time

LIVE={'running','finalizing','stalling'}
JOBS_MODULES=('agent.subagents.background','tools.async_delegation')

def delegation_jobs():
    # Hermes v1.0 moved tools.async_delegation to agent.subagents.background.
    import importlib
    for name in JOBS_MODULES:
        try:return importlib.import_module(name)
        except ImportError:continue
    raise ImportError('hermes_async_delegation_unavailable')

def wait_for_background(emit, interval=0.5):
    jobs=delegation_jobs()
    seen={}
    while True:
        records=jobs.list_async_delegations()
        for record in records:
            identifier=record['delegation_id'];status=record.get('status','unknown')
            if seen.get(identifier)==status:continue
            result=None
            if status not in LIVE:
                saved=jobs.get_durable_delegation(identifier)
                result=(saved or {}).get('result')
                if result is None:
                    status='unknown';result={'error':'No se pudo recuperar el resultado nativo. Comprueba sus efectos antes de repetirlo.'}
            emit('background',jobId=identifier,status=status,goal=record.get('goal','Trabajo de Hermes'),result=result)
            seen[identifier]=status
        if not any(record.get('status') in LIVE for record in records):return
        time.sleep(interval)
