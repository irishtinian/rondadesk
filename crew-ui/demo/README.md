# RondaDesk · modo demo replay

Recorrido simulado de la sala multiagente con datos 100 % ficticios (Festival Vecinal SolNaciente 2026).
No usa agentes reales, modelos, claves, red ni datos del PC.

## Arrancar

```sh
cd crew-ui
node demo/start-demo.mjs            # http://127.0.0.1:4399
node demo/start-demo.mjs --port 4410 --keep   # otro puerto; conserva la carpeta temporal al salir
```

Ctrl+C para la demo y borra su carpeta temporal.

## Guion (demo/fixtures/scenario.json)

En la sala «Festival SolNaciente 2026 · Viabilidad»:

1. Elige **Claude Code** y **Codex**, activa **A la vez** y envía el mensaje del paso 1
   (`scriptedTurns[0].trigger.userMessageSample`). Los dos trabajan en paralelo, cada uno con sus herramientas en curso.
2. Codex termina con un relevo `[[llamar:hermes|…]]`: **Vega (Hermes)** toma el turno sola, sin mensaje del usuario,
   y propone las opciones A/B.
3. Elige **Gemini** y envía la decisión (`scriptedTurns[2].trigger.userMessageSample`). Gemini lanza un **trabajo largo**
   (visible en la sala con su registro) que, al terminar, publica `informe-solnaciente-2026.pdf` en la conversación.

Cada agente reproduce sus respuestas en orden; agotado el guion, responde con un aviso de recorrido simulado.
Para repetir la toma, reinicia la demo: cada arranque parte de cero.

## Aislamiento

| Capa | Qué hace |
|---|---|
| Carpeta temporal | Copia mínima del servidor y datos sembrados. Nunca lee `data/` del repo ni de producción. |
| `replay-runtime.mjs` | Sustituye a `native-runtime.mjs`. Ningún CLI de agente se ejecuta. |
| `guard.mjs` (precargado) | Bloquea procesos (salvo `attachment_cli.py` y `job_runner.py` de la propia carpeta demo), lecturas y escrituras fuera de la carpeta demo, TCP saliente y sockets Unix ajenos. Anota cada intento en `guard-violations.jsonl`. |
| Entorno | Entorno mínimo (`PATH`, `HOME` dentro de la demo): no hereda variables ni claves del usuario. |
| Proxy público | Identidad ficticia `alex@demo.local`, lista blanca de APIs de conversación; ajustes, terminal, archivos del PC, consolas, notificaciones, subidas y reinicio responden 403. Muestra la marca y el distintivo «Demo Replay». |

El trabajo largo ficticio (`demo-job.py`) lo arranca `job_runner.py`, que es un proceso hijo de Python fuera del guardián
de Node. Su comando es fijo y lo decide el guion, nunca quien usa la demo.

`node test-demo.mjs` (incluido en `run-tests.mjs`) comprueba el guardián por separado y luego recorre el guion entero
por el proxy: ronda en paralelo con solape real, relevo sin mensaje del dueño, PDF descargable desde la sala,
APIs peligrosas en 403, sin rastro de datos privados en el estado y cero procesos/lecturas/red bloqueados durante el recorrido.

## Limitaciones conocidas

- Kanvas (tablero) no se siembra: su almacén usa un proceso Python aparte y la demo lo deja fuera. `demoBoard` del guion no se usa aún.
- Subir archivos está desactivado en la demo.
- Los textos de la interfaz se renombran en el proxy (RondaDesk → RondaDesk, nombre del dueño → Alex). El código fuente no cambia.
