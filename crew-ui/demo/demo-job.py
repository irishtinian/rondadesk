"""Trabajo largo ficticio del modo demo: escribe los pasos del guion con sus tiempos y copia el PDF de ejemplo.

Recibe un JSON con steps [{atMs, log}], durationMs, source y output. Escribe primero un temporal y lo renombra al final.
No usa red ni lee nada fuera de la carpeta demo.
"""
import json, os, shutil, sys, time

spec = json.loads(sys.argv[1])
begin = time.monotonic()
for step in spec.get('steps') or []:
    wait = step['atMs'] / 1000 - (time.monotonic() - begin)
    if wait > 0:
        time.sleep(wait)
    print(step['log'], flush=True)
rest = spec.get('durationMs', 0) / 1000 - (time.monotonic() - begin)
if rest > 0:
    time.sleep(rest)
os.makedirs(os.path.dirname(spec['output']), exist_ok=True)
tmp = spec['output'] + '.part'
shutil.copyfile(spec['source'], tmp)
os.replace(tmp, spec['output'])
print('Listo: ' + os.path.basename(spec['output']), flush=True)
