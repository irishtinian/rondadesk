"""Ayudas de Hermes para el turno en proceso de RondaDesk.

Hermes v1.0 borró de ``hermes_cli.oneshot`` el runner en proceso y, con él, las tres ayudas que
usa ``native_bridge.hermes``. Si la versión instalada aún las trae, se usan las originales; si no,
se rehacen aquí sobre la interfaz de persistencia actual, con el mismo contrato que tenían.
"""
import logging, os
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

try:
    from hermes_cli.oneshot import _resolve_model_and_provider as resolve_model_and_provider
    from hermes_cli.oneshot import _create_session_db_for_oneshot as create_session_db
    from hermes_cli.oneshot import _load_resume_target as load_resume_target
except ImportError:

    @dataclass
    class ModelChoice:
        model: str
        provider: Optional[str]
        base_url: Optional[str] = None
        api_key: Optional[str] = None
        api_mode: Optional[str] = None

    def _configured_model(model_cfg):
        if isinstance(model_cfg, str):
            return model_cfg
        raw = model_cfg.get('default') or model_cfg.get('model') or ''
        if isinstance(raw, dict):
            from hermes_cli.config import split_model_config_default
            return split_model_config_default(raw)[0]
        return str(raw or '')

    def resolve_model_and_provider(cfg, model, provider):
        """Modelo: argumento, entorno o config. Proveedor: argumento, autodetección o config."""
        from hermes_cli.models import detect_provider_for_model
        from hermes_cli import model_switch as ms
        model_cfg = cfg.get('model') or {}
        explicit = (model or '').strip() or os.getenv('HERMES_INFERENCE_MODEL', '').strip()
        choice = ModelChoice(explicit or _configured_model(model_cfg), (provider or '').strip() or None)
        if choice.provider is not None or not explicit:
            return choice
        try:
            ms._ensure_direct_aliases()
            direct = ms.DIRECT_ALIASES.get(explicit.lower())
        except Exception:
            direct = None
        if direct is None:
            cfg_provider = str(model_cfg.get('provider') or '').strip().lower() if isinstance(model_cfg, dict) else ''
            current = cfg_provider or os.getenv('HERMES_INFERENCE_PROVIDER', '').strip().lower() or 'auto'
            route = ms.resolve_startup_model_route(explicit, current_provider=current,
                                                   user_providers=cfg.get('providers'), custom_providers=cfg.get('custom_providers'))
            if route is not None:
                choice.provider, choice.model = route.provider, route.model
                return choice
            detected = detect_provider_for_model(explicit, current)
            if detected:
                choice.provider, choice.model = detected
            return choice
        choice.model, choice.provider = direct.model, direct.provider
        try:
            choice.provider, choice.api_key = ms.direct_alias_runtime_request(direct)
        except Exception:
            choice.api_key = None
        if direct.base_url:
            choice.base_url = direct.base_url.rstrip('/')
        return choice

    def create_session_db():
        """El almacén de sesiones del perfil activo (HERMES_HOME), o None si no se puede abrir."""
        try:
            from persistence_assembly import open_persistence, profile_scope
            home = os.environ.get('HERMES_HOME')
            return open_persistence(profile_scope(home=Path(home) if home else None), eager=True)
        except Exception as exc:
            logging.debug('Hermes session store unavailable for RondaDesk: %s', exc)
            return None

    def load_resume_target(db, resume):
        """``(session_id, historial, meta)`` de una sesión a reanudar; sesión desconocida = error, nunca una nueva."""
        if not resume:
            return None, [], None
        if db is None:
            raise RuntimeError('cannot resume session %s: session store unavailable' % resume)
        resolved = db.lineage.resolve_resume_target(resume) or resume
        record = db.sessions.get(resolved)
        if record is None:
            raise RuntimeError('session not found: %s' % resume)
        from hermes_cli.kanban_resume_guard import kanban_resume_refusal
        refusal = kanban_resume_refusal(None, resolved, persistence=db)
        if refusal is not None:
            raise RuntimeError('cannot resume session %s: %s' % (resume, refusal))
        from storage_limits import resolved_max_resume_messages
        db.messages.assert_resume_safe(resolved, max_messages=resolved_max_resume_messages(), tip_only=True)
        restored = [m.as_openai_message() for m in db.messages.read_resume_conversations(resolved).model]
        history = [m for m in restored if m.get('role') != 'session_meta']
        try:
            db.sessions.reopen(resolved)
        except Exception:
            logging.debug('reopen failed for resumed RondaDesk session %s', resolved, exc_info=True)
        return resolved, history, record.as_session_row()


def agent_store_kwargs(db):
    """Cómo se entrega el almacén a ``AIAgent``: la interfaz de persistencia (Hermes v1) va por ``persistence``;
    un ``SessionDB`` clásico, por ``session_db``. Pasar la interfaz como ``session_db`` hace fallar cada escritura."""
    if hasattr(db, 'read_only') and hasattr(db, 'scope'):
        return {'persistence': db}
    return {'session_db': db}
