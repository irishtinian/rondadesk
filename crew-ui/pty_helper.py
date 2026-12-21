"""Terminal real para local-tools.mjs. Entrada: líneas JSON {type:input|resize}. Salida: bytes de la terminal."""
import errno, fcntl, json, os, pty, select, signal, struct, sys, termios

def main():
    shell = sys.argv[1]
    pid, fd = pty.fork()
    if pid == 0:
        os.environ['TERM'] = 'xterm-256color'
        os.execv(shell, [shell, '-l'])
    signal.signal(signal.SIGTERM, lambda *_: os.kill(pid, signal.SIGHUP))
    buffer = b''
    while True:
        try:
            ready, _, _ = select.select([fd, 0], [], [])
        except InterruptedError:
            continue
        if fd in ready:
            try:
                data = os.read(fd, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                data = b''
            if not data:
                break
            view = memoryview(data)
            while view:
                view = view[os.write(1, view):]
        if 0 in ready:
            chunk = os.read(0, 65536)
            if not chunk:  # el servidor se cerró: la terminal termina con él
                os.kill(pid, signal.SIGHUP)
                break
            buffer += chunk
            while b'\n' in buffer:
                line, buffer = buffer.split(b'\n', 1)
                message = json.loads(line)
                if message['type'] == 'input':
                    view = memoryview(message['data'].encode())
                    while view:
                        view = view[os.write(fd, view):]
                elif message['type'] == 'resize':
                    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', message['rows'], message['cols'], 0, 0))
    os.close(fd)
    _, status = os.waitpid(pid, 0)
    sys.exit(os.waitstatus_to_exitcode(status) & 255)

main()
