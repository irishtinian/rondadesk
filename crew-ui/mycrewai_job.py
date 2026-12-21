#!/usr/bin/env python3
"""Trabajos largos de RondaDesk para agentes.

  python3 mycrewai_job.py start --ticket T --name "Render final" [--cwd DIR] [--output RUTA]... [--timeout-min 360] [--no-continue] -- comando args…
  python3 mycrewai_job.py list --ticket T
  python3 mycrewai_job.py status ID --ticket T
  python3 mycrewai_job.py log ID [--lines 80] --ticket T
  python3 mycrewai_job.py stop ID --ticket T

El ticket aparece en las instrucciones de RondaDesk de cada turno (también en la variable MYCREWAI_JOB_TICKET cuando el
runtime la hereda). Habla con el servidor por el socket privado data/jobs.sock; no necesita red.
"""
import argparse, json, os, socket, sys

DATA_DIR = os.environ.get('RONDADESK_DATA_DIR') or os.environ.get('MYCREWAI_DATA_DIR') or os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
SOCKET = os.path.join(DATA_DIR, 'jobs.sock')


def call(payload):
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
            conn.settimeout(15)
            conn.connect(SOCKET)
            conn.sendall((json.dumps(payload) + '\n').encode())
            data = b''
            while not data.endswith(b'\n'):
                chunk = conn.recv(65536)
                if not chunk:
                    break
                data += chunk
    except OSError as error:
        sys.exit('RondaDesk no responde (%s). ¿Está en marcha el servicio?' % error)
    reply = json.loads(data or b'{}')
    if not reply.get('ok'):
        sys.exit('Error: ' + str(reply.get('error') or 'respuesta no válida'))
    return reply


def show(job, tail=None):
    print('%s · %s · %s' % (job['id'], job['name'], job['label']))
    if job.get('exitCode') is not None:
        print('Código de salida: %s' % job['exitCode'])
    if job.get('error'):
        print('Aviso: ' + job['error'])
    for output in job.get('outputs') or []:
        print('Resultado declarado: ' + output['path'])
    if tail:
        print('--- últimas líneas ---\n' + tail)


def main(argv):
    command = []
    if '--' in argv:
        index = argv.index('--')
        argv, command = argv[:index], argv[index + 1:]
    parser = argparse.ArgumentParser(prog='mycrewai_job.py', description='Trabajos largos de RondaDesk')
    parser.add_argument('op', choices=['start', 'list', 'status', 'log', 'stop'])
    parser.add_argument('id', nargs='?')
    parser.add_argument('--ticket', default=os.environ.get('MYCREWAI_JOB_TICKET'))
    parser.add_argument('--name')
    parser.add_argument('--cwd', default=os.getcwd())
    parser.add_argument('--output', action='append', default=[])
    parser.add_argument('--timeout-min', type=int)
    parser.add_argument('--no-continue', action='store_true')
    parser.add_argument('--lines', type=int, default=80)
    args = parser.parse_args(argv)
    if not args.ticket:
        sys.exit('Falta --ticket (aparece en tus instrucciones de RondaDesk para este turno).')
    if args.op == 'start':
        if not command:
            sys.exit('Indica el comando después de «--». Ejemplo: … --name "Render" -- bash render.sh')
        reply = call({'op': 'start', 'ticket': args.ticket, 'name': args.name or '', 'cwd': os.path.abspath(args.cwd),
                      'outputs': [os.path.abspath(os.path.join(args.cwd, path)) for path in args.output],
                      'timeoutMinutes': args.timeout_min, 'continueAgent': not args.no_continue, 'command': command})
        job = reply['job']
        print('Trabajo largo lanzado: %s (%s).' % (job['name'], job['id']))
        print('Estado: %s. Sigue aunque termine tu turno; el dueño lo ve en la sala y puede detenerlo.' % job['label'])
        print('Al terminar, RondaDesk publicará los resultados declarados' + ('' if args.no_continue else ' y te devolverá el turno') + '.')
        return
    if args.op == 'list':
        jobs = call({'op': 'list', 'ticket': args.ticket})['jobs']
        if not jobs:
            print('No hay trabajos largos en esta conversación.')
        for job in jobs:
            print('%s · %s · %s' % (job['id'], job['name'], job['label']))
        return
    if not args.id:
        sys.exit('Indica el identificador del trabajo.')
    if args.op == 'status':
        reply = call({'op': 'status', 'ticket': args.ticket, 'id': args.id})
        show(reply['job'], reply['job'].get('tail'))
    elif args.op == 'log':
        reply = call({'op': 'log', 'ticket': args.ticket, 'id': args.id, 'lines': args.lines})
        show(reply['job'], reply.get('log'))
    elif args.op == 'stop':
        reply = call({'op': 'stop', 'ticket': args.ticket, 'id': args.id})
        show(reply['job'])


if __name__ == '__main__':
    main(sys.argv[1:])
