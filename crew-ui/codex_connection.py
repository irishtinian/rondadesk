"""JSONL-compatible connection to Codex's native local WebSocket control socket.

The daemon owns agent and memory work; this object owns only one connection.
No TCP listener, alternate CODEX_HOME, or secondary memory store is created.
"""
import socket


class CodexConnection:
    def __init__(self, home):
        import websocket
        transport=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
        transport.settimeout(15)
        self.ws=websocket.WebSocket(enable_multithread=True)
        try:
            transport.connect(str(home/'.codex/app-server-control/app-server-control.sock'))
            self.ws.connect('ws://localhost/',socket=transport,timeout=15)
            self.ws.settimeout(1800)
        except Exception:
            transport.close()
            raise
        self.stdin=self.stdout=self

    def write(self,line):
        self.ws.send(line.rstrip('\n'))

    def flush(self):
        pass

    def readline(self):
        value=self.ws.recv()
        return value+'\n' if value else ''

    def terminate(self):
        self.ws.close(timeout=1)

    def wait(self,timeout=None):
        return 0

    def kill(self):
        self.ws.shutdown()
