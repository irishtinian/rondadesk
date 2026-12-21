#!/usr/bin/env python3
"""Private RondaDesk adapter for the pinned Kanvas model. No server or agent execution."""
import importlib.util
import json
import os
import re
import sys
import uuid
from pathlib import Path

os.umask(0o077)
sys.stdout.reconfigure(encoding='utf-8', errors='backslashreplace')
ROOT = Path(sys.argv[1]).resolve()
spec = importlib.util.spec_from_file_location('mycrewai_kanvas_vendor', ROOT / 'vendor' / 'kanvas' / 'kanvas.py')
kanvas = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kanvas)
BOARDS = (Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else ROOT / 'data') / 'boards'
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
MAX_BYTES = 20 * 1024 * 1024


class Rejected(Exception):
    def __init__(self, message, status=400, current=None):
        super().__init__(message)
        self.status = status
        self.current = current


def text(value, name, maximum, empty=False):
    if not isinstance(value, str) or len(value) > maximum or (not empty and not value.strip()):
        raise Rejected(f'{name}: usa {"0" if empty else "1"}–{maximum} caracteres.')
    return value.strip()


def board_path(board_id, existing=True):
    if not isinstance(board_id, str) or not UUID.fullmatch(board_id):
        raise Rejected('Identificador de tablero no válido.')
    folder = BOARDS / board_id
    path = folder / 'kanvas.json'
    if BOARDS.is_symlink() or folder.is_symlink() or path.is_symlink():
        raise Rejected('La ruta del tablero no es válida.')
    if existing and not path.is_file():
        raise Rejected('Tablero no encontrado.', 404)
    return path


def read_board(path):
    if path.stat().st_size > MAX_BYTES:
        raise Rejected('El tablero supera el tamaño admitido.', 413)
    raw = path.read_bytes()
    return kanvas.parse_board(raw.decode('utf-8-sig')), kanvas.etag_of(raw)


def meta(board):
    value = board.get('mycrewai')
    return value if isinstance(value, dict) else {}


def summary(board, board_id):
    return {'id': board_id, 'title': board.get('title', ''), 'projectId': meta(board).get('projectId') or None, 'taskCount': len(board['tasks'])}


def detail(board, board_id, revision, request):
    allowed_agents = set(request.get('agents', []))
    allowed_rooms = set(request.get('roomIds', []))
    tasks = kanvas.task_map(board)
    result = []
    for task in board['tasks']:
        extension = task.get('mycrewai') if isinstance(task.get('mycrewai'), dict) else {}
        notes = [{'text': kanvas._js_text(note.get('text')), 'by': kanvas._js_text(note.get('by')), 'at': kanvas._js_text(note.get('at'))} for note in task.get('notes', [])]
        room_id = extension.get('roomId')
        if room_id not in allowed_rooms:
            room_id = None
            # Agents use a normal CLI note; no custom CLI or hand-written JSON required.
            for note in reversed(notes) if 'roomId' not in extension else []:
                match = re.fullmatch(r'\[\[mycrewai-room:([0-9a-f-]{36})\]\]', note['text'].strip())
                if match and match.group(1) in allowed_rooms:
                    room_id = match.group(1)
                    break
        assignee = extension.get('assignee')
        reviewer = extension.get('reviewer')
        result.append({'id': task['id'], 'title': task.get('title', ''), 'desc': task.get('desc', ''), 'state': task['state'],
                       'assignee': assignee if assignee in allowed_agents else '', 'roomId': room_id,
                       'reviewer': reviewer if reviewer in allowed_agents else '', 'workflowId': extension.get('workflowId'),
                       'deps': task.get('deps', []), 'notes': notes, 'blocked': kanvas.view_state(task, tasks) == 'blocked'})
    return {'board': {'id': board_id, 'title': board.get('title', ''), 'projectId': meta(board).get('projectId') or None, 'tasks': result}, 'revision': revision}


def list_boards():
    if not BOARDS.exists():
        return []
    if BOARDS.is_symlink():
        raise Rejected('La ruta de tableros no es válida.')
    result = []
    for folder in sorted(BOARDS.iterdir()):
        if not UUID.fullmatch(folder.name):
            continue
        if not (folder / 'kanvas.json').exists() and not folder.is_symlink():
            continue
        path = board_path(folder.name)
        board, _ = read_board(path)
        result.append(summary(board, folder.name))
    return result


def extension_fields(task, payload, request):
    extension = dict(task.get('mycrewai')) if isinstance(task.get('mycrewai'), dict) else {}
    if 'assignee' in payload:
        assignee = payload['assignee']
        if not isinstance(assignee, str) or (assignee and assignee not in request['agents']):
            raise Rejected('Responsable no válido.')
        extension['assignee'] = assignee
    if 'reviewer' in payload:
        reviewer = payload['reviewer']
        if not isinstance(reviewer, str) or (reviewer and reviewer not in request['agents']):
            raise Rejected('Revisor no válido.')
        extension['reviewer'] = reviewer
    if extension.get('reviewer') and extension.get('reviewer') == extension.get('assignee'):
        raise Rejected('El responsable y el revisor deben ser distintos.')
    if 'roomId' in payload:
        room_id = payload['roomId']
        if not isinstance(room_id, str) or (room_id and room_id not in request['roomIds']):
            raise Rejected('La conversación debe estar vinculada a este mismo tablero.')
        extension['roomId'] = room_id or None
    if extension:
        task['mycrewai'] = extension


def dependencies(board, values):
    if not isinstance(values, list) or len(values) > 100 or any(not isinstance(value, str) for value in values):
        raise Rejected('Las dependencias deben ser una lista de hasta 100 tareas.')
    return list(dict.fromkeys(kanvas.find_task(board, value)['id'] for value in values))


def change_task(board, payload, request):
    action = payload.get('action')
    common = {'boardId', 'revision', 'action'}
    allowed = {'create': {'title', 'desc', 'state', 'assignee', 'reviewer', 'roomId', 'deps'},
               'edit': {'taskId', 'title', 'desc', 'assignee', 'reviewer', 'roomId', 'deps'},
               'state': {'taskId', 'state'}, 'note': {'taskId', 'text'}}
    if action not in allowed or set(payload) - common - allowed[action]:
        raise Rejected('Acción o campos de tarea no válidos.')
    if action == 'create':
        if len(board['tasks']) >= 1000:
            raise Rejected('El tablero ya tiene 1000 tareas.', 409)
        title = text(payload.get('title'), 'Título', 180)
        desc = text(payload.get('desc', ''), 'Descripción', 20000, empty=True)
        state = payload.get('state', 'todo')
        if state not in kanvas.STATES:
            raise Rejected('Estado no válido.')
        task = kanvas.add_task(board, title, desc=desc, deps=dependencies(board, payload.get('deps', [])), state=state, by='human')
        extension_fields(task, payload, request)
    else:
        task = kanvas.find_task(board, payload.get('taskId', ''))
        if action == 'edit':
            if not set(payload) & {'title', 'desc', 'assignee', 'reviewer', 'roomId', 'deps'}:
                raise Rejected('Indica qué quieres cambiar en la tarea.')
            if 'title' in payload:
                task['title'] = text(payload['title'], 'Título', 180)
            if 'desc' in payload:
                task['desc'] = text(payload['desc'], 'Descripción', 20000, empty=True)
            if 'deps' in payload:
                task['deps'] = dependencies(board, payload['deps'])
            extension_fields(task, payload, request)
        elif action == 'state':
            if payload.get('state') not in kanvas.STATES:
                raise Rejected('Estado no válido.')
            task['state'] = payload['state']
        else:
            if len(task.get('notes', [])) >= 500:
                raise Rejected('Esta tarea ya tiene 500 notas.', 409)
            kanvas.add_note(task, text(payload.get('text'), 'Nota', 8000), 'human')
    errors, _ = kanvas.problems(board)
    if errors:
        raise Rejected('Dependencias o estructura no válidas: ' + '; '.join(errors))
    if task['state'] in ('doing', 'review', 'done') and kanvas.unmet_deps(task, kanvas.task_map(board)):
        raise Rejected('Completa las dependencias antes de avanzar esta tarea.', 409)


def change_workflow(board, payload, request):
    """Private adapter operations, never reachable through /api/boards/task."""
    task = kanvas.find_task(board, payload.get('taskId', ''))
    extension = dict(task.get('mycrewai')) if isinstance(task.get('mycrewai'), dict) else {}
    workflow_id = payload.get('workflowId')
    if not isinstance(workflow_id, str) or not UUID.fullmatch(workflow_id):
        raise Rejected('Encargo no válido.')
    if kanvas.unmet_deps(task, kanvas.task_map(board)):
        raise Rejected('Completa las dependencias antes de ejecutar o aprobar.', 409)
    if payload.get('action') == 'claim':
        if task['state'] != 'todo':
            raise Rejected('El encargo debe estar pendiente y aprobado para ejecutarse.', 409)
        if not extension.get('assignee') or extension.get('assignee') not in request['agents']:
            raise Rejected('Elige un responsable disponible.')
        room_id = payload.get('roomId')
        if room_id not in request['roomIds']:
            raise Rejected('La conversación del encargo no está vinculada.')
        extension['workflowId'] = workflow_id
        extension['roomId'] = room_id
        task['mycrewai'] = extension
        task['state'] = 'doing'
        # Workflow completion always needs human acceptance, even on an imported YOLO task.
        task['yolo'] = False
    elif payload.get('action') == 'approve':
        if extension.get('workflowId') != workflow_id or task['state'] != 'review':
            raise Rejected('El resultado ya no coincide con esta revisión.', 409)
        task['state'] = 'done'
        kanvas.add_note(task, 'Resultado aprobado por el dueño en RondaDesk.', 'human')
    elif payload.get('action') == 'changes':
        if extension.get('workflowId') != workflow_id or task['state'] != 'review':
            raise Rejected('El resultado ya no coincide con esta revisión.', 409)
        task['state'] = 'todo'
        kanvas.add_note(task, 'Sent back: ' + text(payload.get('text'), 'Cambios solicitados', 8000), 'human')
    else:
        raise Rejected('Operación de encargo no válida.')


def handle(request):
    operation = request.get('op')
    if operation == 'list':
        return {'boards': list_boards()}
    if operation == 'create':
        title = text(request.get('title'), 'Nombre del tablero', 120)
        project_id = request.get('projectId') or None
        if project_id is not None and not isinstance(project_id, str):
            raise Rejected('Proyecto no válido.')
        if BOARDS.is_symlink():
            raise Rejected('La ruta de tableros no es válida.')
        BOARDS.mkdir(mode=0o700, parents=True, exist_ok=True)
        # Only short local operations under the upstream lock (stale age is 5 seconds).
        with kanvas.locked(str(BOARDS / '.catalog')):
            existing = list_boards()
            if len(existing) >= 200:
                raise Rejected('Ya hay 200 tableros guardados.', 409)
            if any(board['title'].casefold() == title.casefold() or project_id and board['projectId'] == project_id for board in existing):
                raise Rejected('Ya existe un tablero con ese nombre o proyecto. Selecciónalo en la lista.', 409)
            board_id = str(uuid.uuid4())
            path = board_path(board_id, existing=False)
            path.parent.mkdir(mode=0o700)
            board = kanvas.new_board(title)
            board['mycrewai'] = {'id': board_id, 'projectId': project_id, 'createdAt': kanvas.now_iso()}
            content = kanvas.dumps(board)
            with kanvas.locked(str(path)):
                kanvas.write_text_atomic(str(path), content)
        return detail(board, board_id, kanvas.etag_of(content.encode('utf-8')), request)
    board_id = request.get('boardId')
    path = board_path(board_id)
    if operation == 'detail':
        board, revision = read_board(path)
        return detail(board, board_id, revision, request)
    if operation not in ('task', 'workflow'):
        raise Rejected('Operación de tablero no válida.')
    payload = request.get('payload', {})
    with kanvas.locked(str(path)):
        board, revision = read_board(path)
        if payload.get('revision') != revision:
            raise Rejected('El tablero ha cambiado. Actualiza y revisa antes de guardar de nuevo.', 409, detail(board, board_id, revision, request))
        if operation == 'workflow':
            change_workflow(board, payload, request)
        else:
            change_task(board, payload, request)
        content = kanvas.dumps(board)
        if len(content.encode('utf-8')) > MAX_BYTES:
            raise Rejected('El tablero supera el tamaño admitido.', 413)
        kanvas.write_text_atomic(str(path), content)
        return detail(board, board_id, kanvas.etag_of(content.encode('utf-8')), request)


try:
    request = json.load(sys.stdin)
    if not isinstance(request, dict):
        raise Rejected('Solicitud no válida.')
    print(json.dumps({'status': 200, 'body': handle(request)}, ensure_ascii=False))
except Rejected as error:
    print(json.dumps({'status': error.status, 'body': {'error': str(error), **(error.current or {})}}, ensure_ascii=False))
except kanvas.KanvasError as error:
    print(json.dumps({'status': 400, 'body': {'error': str(error)}}, ensure_ascii=False))
except Exception:
    print(json.dumps({'status': 503, 'body': {'error': 'No se pudo leer o guardar el tablero. Conserva tus cambios y vuelve a intentarlo.'}}))
