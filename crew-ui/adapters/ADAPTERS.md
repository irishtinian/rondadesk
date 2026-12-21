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

- **Real** — `native-runtime.mjs`: lanza `native_bridge.py`, que traduce cada plataforma (Claude Code CLI, Codex
  app-server, Hermes, OpenClaw, Antigravity/Gemini) a estos eventos. Requiere las CLIs autenticadas en el equipo.
- **Replay** — `demo/replay-runtime.mjs`: reproduce `demo/fixtures/scenario.json` con tiempos, herramientas,
  relevos y un trabajo largo, sin procesos ni red. Es el ejemplo mínimo para escribir un adaptador nuevo.

Para conectar un agente propio basta con un módulo que cumpla este contrato y emita al menos
`session`, `accepted` y `text`, y resuelva `promise`/`finished`.
