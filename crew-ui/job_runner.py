"""Ejecuta un trabajo largo de RondaDesk y deja su estado en disco.

Lo lanza jobs.mjs (normalmente dentro de una unidad transitoria de systemd --user) con la carpeta del trabajo como único
argumento. Lee spec.json, ejecuta el comando en su propio grupo de procesos, copia su salida a log.txt (con tope) y escribe
state.json: «running» al arrancar y el estado final al terminar (completed, failed, cancelled, timeout o interrupted).
Nunca invoca modelos ni decide nada: solo ejecuta lo que el agente declaró.
"""
import json, os, select, signal, subprocess, sys, time

LOG_CAP = 50 * 1024 * 1024


def main():
    folder = sys.argv[1]
    state_path = os.path.join(folder, 'state.json')

    def write_state(**values):
        tmp = state_path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as file:
            json.dump(values, file)
        os.chmod(tmp, 0o600)
        os.replace(tmp, state_path)

    with open(os.path.join(folder, 'spec.json'), encoding='utf-8') as file:
        spec = json.load(file)
    log_fd = os.open(os.path.join(folder, 'log.txt'), os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
    started = time.time()
    written = 0

    def log(data):
        nonlocal written
        if written >= LOG_CAP:
            return
        chunk = data[:LOG_CAP - written]
        os.write(log_fd, chunk)
        written += len(chunk)
        if written >= LOG_CAP:
            os.write(log_fd, '\n[RondaDesk] Registro recortado a 50 MB; el trabajo sigue.\n'.encode())

    log(('[RondaDesk] %s · inicio %s\n[RondaDesk] Carpeta: %s\n' % (spec.get('name', 'Trabajo'), time.strftime('%Y-%m-%d %H:%M:%S'), spec['cwd'])).encode())
    try:
        proc = subprocess.Popen(spec['command'], cwd=spec['cwd'], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, start_new_session=True)
    except Exception as error:  # comando inexistente, permisos…
        log(('[RondaDesk] No se pudo ejecutar el comando: %s\n' % error).encode())
        write_state(status='failed', exitCode=None, pid=os.getpid(), startedAt=started, endedAt=time.time(), error='No se pudo ejecutar el comando: %s' % error)
        return
    write_state(status='running', pid=os.getpid(), childPid=proc.pid, startedAt=started)

    reason = {'value': None, 'signalled_at': None}

    def terminate(value):
        if reason['value'] is None:
            reason['value'] = value
        if reason['signalled_at'] is None:
            reason['signalled_at'] = time.time()
            try:
                os.killpg(proc.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass

    def on_signal(signum, frame):
        # Con el marcador «stop» lo pidió el dueño o el agente; sin él es un apagado del sistema o de la unidad.
        terminate('cancelled' if os.path.exists(os.path.join(folder, 'stop')) else 'interrupted')

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)
    deadline = started + int(spec.get('timeoutSec') or 21600)
    out = proc.stdout.fileno()
    exited_at = None
    open_output = True

    def watchdog(now):
        if now > deadline and reason['value'] is None:
            log('\n[RondaDesk] Tiempo máximo alcanzado; se detiene el trabajo.\n'.encode())
            terminate('timeout')
        if reason['signalled_at'] is not None and now - reason['signalled_at'] > 15:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

    while True:
        if open_output:
            ready, _, _ = select.select([out], [], [], 1.0)
            if ready:
                chunk = os.read(out, 65536)
                if chunk:
                    log(chunk)
                else:
                    open_output = False
        else:
            time.sleep(1.0)
        now = time.time()
        watchdog(now)
        if proc.poll() is not None:
            # Un nieto puede quedarse con la salida abierta: no se espera más de 5 s tras salir el proceso principal.
            exited_at = exited_at or now
            if not open_output or now - exited_at > 5:
                break
    code = proc.wait()
    status = reason['value'] or ('completed' if code == 0 else 'failed')
    log(('\n[RondaDesk] Fin %s · código %s · estado %s\n' % (time.strftime('%H:%M:%S'), code, status)).encode())
    os.close(log_fd)
    write_state(status=status, exitCode=code, pid=os.getpid(), startedAt=started, endedAt=time.time())


if __name__ == '__main__':
    main()
