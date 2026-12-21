// Deliberately fixed messages: provider output can contain secrets or user content.
export function runtimeError(code){
 const known={
  timeout:'Se alcanzó el tiempo máximo del turno y se detuvo todo lo que había lanzado. Las tareas largas (renders, descargas, conversiones) deben ir como «trabajo largo», que sigue aunque el turno termine. Revisa sus herramientas y resultados antes de continuar.',
  unavailable:'No se pudo iniciar el runtime. Comprueba que su servicio o ejecutable esté disponible.',
  project_unavailable:'La carpeta del proyecto ya no está disponible. Recupérala o empieza otra sesión con un proyecto distinto.',
  openclaw_workspace_unavailable:'No se encontró el workspace del agente OpenClaw. Revisa su configuración en el Centro de control.',
  approval_channel_unavailable:'No se pudo conectar el canal del gateway. Comprueba su estado en el Centro de control OpenClaw.',
  approval_rpc_failed:'El gateway no confirmó la solicitud. Actualiza su estado antes de repetir una operación.',
  hermes_session_store_unavailable:'Hermes no pudo abrir su historial nativo. Revisa su almacenamiento antes de empezar otra sesión.',
  codex_disconnected:'Se perdió la conexión con Codex durante el turno.',
  claude_disconnected:'Claude terminó la conexión sin entregar una respuesta final.',
  claude_init_failed:'Claude no pudo inicializar la sesión. Revisa el proyecto y su configuración nativa.',
  empty_response:'El runtime terminó sin entregar texto. Revisa las herramientas para comprobar si realizó acciones.',
  antigravity_not_installed:'Antigravity CLI (agy) no está instalado en este PC. Instálalo e inicia sesión antes de hablar con Gemini.',
  antigravity_auth_required:'Gemini no tiene una sesión de Google válida. Abre una terminal, ejecuta «agy», inicia sesión y vuelve a intentarlo.',
  antigravity_quota_exhausted:'Gemini informó de cuota agotada o límite de uso. Espera a que se renueve o elige otro modelo.',
  antigravity_init_failed:'Antigravity no pudo iniciar su servidor de agente. Comprueba su instalación y su sesión.',
  antigravity_session_failed:'Antigravity no pudo crear la conversación. Comprueba su sesión de Google y la carpeta de trabajo.',
  antigravity_session_unavailable:'Antigravity no pudo retomar esta conversación nativa. Empieza una sesión nueva para continuar.',
  antigravity_model_unavailable:'Antigravity no reconoce el modelo elegido. Elige otro modelo para esta sesión.',
  antigravity_mode_failed:'Antigravity no confirmó el modo de permisos, así que el turno no se ha ejecutado.',
  antigravity_refused:'Gemini rechazó responder a este turno.',
  antigravity_denied:'Gemini terminó el turno sin responder después de que una operación no fuera autorizada. Lo denegado no se ejecutó.',
  antigravity_turn_failed:'Gemini no completó el turno. Revisa la actividad antes de repetir una operación.',
  antigravity_disconnected:'Antigravity terminó la conexión sin entregar una respuesta final.',
  attachment_path_invalid:'Un archivo de este turno no superó la comprobación de rutas. No se ha iniciado el agente.',
  response_too_large:'La respuesta del runtime superó el límite del puente.',
 };
 return known[code]||'El runtime no completó el turno y no informó un motivo verificable. Revisa la actividad; si el fallo se repite, comprueba el modelo y la conexión.';
}
