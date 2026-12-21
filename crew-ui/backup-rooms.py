"""Daily RondaDesk backup: validated room snapshots and a full data/ snapshot.

1. `crew-rooms-<fecha>.json`: copia validada de rooms.json (formato, destino y rotación de siempre).
2. `crew-data-<fecha>/`: instantánea de TODO data/ (adjuntos, tableros, workflows, avisos, versiones de ajustes…).
   Es incremental con hardlinks: un fichero que no cambió (mismo tamaño y mtime) se enlaza a la instantánea anterior
   en vez de copiarse, así que conservar 14 copias de ~1 GB de adjuntos ocupa ~1 GB más lo que cambie cada día.
   Cada instantánea es un árbol completo y autónomo: restaurar = `cp -a crew-data-<fecha>/. data/` con el servicio parado.
   No modificar ficheros dentro de una instantánea (comparten inodo con las demás).
Sin argumentos usa RONDADESK_DATA_DIR (o crew-ui/data) y RONDADESK_BACKUP_DIR (o ~/rondadesk-backups).
"""
import argparse
import datetime
import json
import os
import re
import shutil
import stat
from pathlib import Path

KEEP=14
SKIP_DIRS={'outbox'}              # salidas temporales de los agentes
SKIP_SUFFIXES=('.tmp','.upload')  # escrituras y subidas a medias
SNAPSHOT=re.compile(r'crew-data-\d{8}-\d{6}')

parser=argparse.ArgumentParser(description=__doc__.splitlines()[0])
parser.add_argument('--data',type=Path,default=Path(os.environ.get('RONDADESK_DATA_DIR') or Path(__file__).resolve().parent/'data'))
parser.add_argument('--destination',type=Path,default=Path(os.environ.get('RONDADESK_BACKUP_DIR') or Path.home()/'rondadesk-backups'))
args=parser.parse_args()

os.umask(0o077)
data_dir=args.data.resolve()
destination=args.destination
destination.mkdir(parents=True,exist_ok=True,mode=0o700)
stamp=datetime.datetime.now().strftime('%Y%m%d-%H%M%S')

# --- 1. rooms.json validado (sin cambios de formato) ---
source=data_dir/'rooms.json'
data=json.loads(source.read_text())
assert isinstance(data.get('rooms'),list)
output=destination/('crew-rooms-'+stamp+'.json')
output.write_text(json.dumps(data,ensure_ascii=False))
assert json.loads(output.read_text())==data
for old in sorted(destination.glob('crew-rooms-*.json'),reverse=True)[KEEP:]:
    if old.is_file() and not old.is_symlink() and old.resolve().parent==destination.resolve():
        old.unlink()
print('Room backup validated')

# --- 2. Instantánea completa de data/ ---
def snapshots():
    """Instantáneas completas (las `.partial` de una ejecución interrumpida no cuentan), de la más reciente a la más antigua."""
    return sorted((p for p in destination.iterdir() if SNAPSHOT.fullmatch(p.name) and p.is_dir() and not p.is_symlink()),reverse=True)

def signature(info):
    return (info.st_size,info.st_mtime_ns)

def copy_stable(src,dst):
    """Copia un fichero y repite si cambió mientras se leía (el servidor escribe con tmp+rename, así que basta reintentar)."""
    for _ in range(3):
        before=os.lstat(src)
        shutil.copyfile(src,dst,follow_symlinks=False)
        if signature(os.lstat(src))==signature(before) and os.lstat(dst).st_size==before.st_size:
            break
    os.chmod(dst,0o600)
    os.utime(dst,ns=(before.st_atime_ns,before.st_mtime_ns))  # el mtime permite enlazar en la siguiente instantánea

previous=next(iter(snapshots()),None)
final=destination/('crew-data-'+stamp)
partial=destination/(final.name+'.partial')
assert not final.exists() and not partial.exists()
partial.mkdir(mode=0o700)
linked=copied=0
for current,dirs,files in os.walk(data_dir,followlinks=False):
    relative=Path(current).relative_to(data_dir)
    dirs[:]=sorted(d for d in dirs if d not in SKIP_DIRS and not (Path(current)/d).is_symlink())
    (partial/relative).mkdir(mode=0o700,exist_ok=True)
    for name in sorted(files):
        if name.endswith(SKIP_SUFFIXES):
            continue
        src=Path(current)/name
        try:
            info=os.lstat(src)
        except FileNotFoundError:
            continue  # borrado mientras se recorría
        if not stat.S_ISREG(info.st_mode):
            continue  # ni symlinks ni especiales
        dst=partial/relative/name
        old=previous/relative/name if previous else None
        try:
            if old is None:
                raise FileNotFoundError
            old_info=os.lstat(old)
            if not stat.S_ISREG(old_info.st_mode) or signature(old_info)!=signature(info):
                raise FileNotFoundError
            os.link(old,dst)
            linked+=1
        except OSError:
            try:
                copy_stable(src,dst)
                copied+=1
            except FileNotFoundError:
                dst.unlink(missing_ok=True)
# Validación: rooms.json debe leerse desde la copia con su forma; otro JSON ilegible se avisa pero no bloquea el respaldo.
assert isinstance(json.loads((partial/'rooms.json').read_text()).get('rooms'),list)
for item in sorted(partial.glob('*.json')):
    try:
        json.loads(item.read_text())
    except ValueError:
        print('Warning: unreadable JSON kept as-is in snapshot: '+item.name)
partial.rename(final)

def remove_tree(path):
    if path.is_dir() and not path.is_symlink() and path.resolve().parent==destination.resolve():
        shutil.rmtree(path)

for old in snapshots()[KEEP:]:
    remove_tree(old)
for stale in destination.glob('crew-data-*.partial'):
    remove_tree(stale)
print(f'Data snapshot validated: {final.name} ({linked} linked, {copied} copied)')
