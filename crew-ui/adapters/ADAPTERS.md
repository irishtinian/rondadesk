# Contrato común de adaptadores de agente

El servidor habla con cualquier agente a través de una sola función, exportada por `native-runtime.mjs`:

```js
launchNative({root, agent, platform, request, timeoutMs, env, onEvent}) → handle
```

## Entrada

| Campo | Significado |
|---|---|
| `root` | Carpeta del servidor (en la demo, la carpeta temporal). |
| `agent` / `platform` | Id del participante (`claude`, `codex`…) y su plataforma (`participants.json`). |
| `request.prompt` | Prompt completo del turno: mensajes nuevos de la sala + reglas (relevos, invitaciones, entregas). |
| `request.sessionId` / `request.resume` | Sesión nativa del agente en esa sala; `resume` indica si ya existe. |
| `request.attachments` / `request.outbox` | Adjuntos del turno y carpeta donde dejar resultados `[[archivo:…]]`. |
| `request.model` / `request.mode` / `request.workspace` | Modelo, modo y proyecto elegidos en la sala. |
| `env.MYCREWAI_JOB_TICKET` | Ticket del turno para lanzar trabajos largos por `data/jobs.sock`. |
| `onEvent(event)` | Canal de eventos en directo hacia la sala. |

## Eventos (`onEvent`)

| `type` | Campos | Efecto |
|---|---|---|
| `session` | `sessionId` | Guarda la sesión nativa para el siguiente turno. |
| `accepted` | — | El agente aceptó el turno; avanza el cursor de mensajes leídos. |
| `model` | `effective`, `source` | Modelo efectivo mostrado en la sala. |
| `status` | `text` | Línea de estado del turno en directo. |
| `text` | `text` | Trozo de respuesta (se concatena). |
| `activity` | `toolId`, `name`, `status` (`started`/`completed`/`failed`) | Herramienta en curso / terminada. |
| `approval` / `question` / `approvalResolved` | `id`, `title`, `details`… | Peticiones que el dueño responde desde la sala. |
| `background` / `foregroundFinished` | — | Trabajo en segundo plano que sigue tras el turno (Hermes). |

## Salida (`handle`)

```js
{
  promise,          // resuelve con el texto final de la respuesta (o rechaza)
  finished,         // resuelve {ok:true} o {ok:false,error} cuando el proceso terminó del todo
  pending,          // Map de aprobaciones pendientes (puede estar vacío)
  ended,            // getter booleano
  cancel(),         // Detener: debe cortar el turno y rechazar promise
}
```

## Adaptadores existentes

- **Nativo** — `native-runtime.mjs` lanza `native_bridge.py`, que traduce Claude Code, Codex, Hermes, OpenClaw y
  Gemini (Antigravity) a estos eventos. Requiere cada CLI instalada y con la sesión iniciada.
- **HTTP** — `adapters/example-adapter.mjs`, para cualquier API compatible con OpenAI. Es el mejor punto de partida.
- **Replay** — `demo/replay-runtime.mjs` reproduce el guion de la demo, sin procesos ni red.

`runtimeFor()` elige entre nativo y HTTP según `RONDADESK_RUNTIME` o el campo `runtime` del agente en `participants.json`.

## Dos detalles que conviene no pasar por alto

- **`request.prompt` trae solo los mensajes nuevos.** Si tu motor no guarda sesiones, conserva tú el historial por
  `request.sessionId`, como hace el adaptador HTTP; si no, el agente olvidará los turnos anteriores.
- **Emite `accepted` solo cuando el motor tenga el mensaje a salvo.** A partir de ahí la sala no lo vuelve a enviar.

Un adaptador propio debe emitir al menos `session`, `accepted` y `text`, y resolver `promise` y `finished`.
