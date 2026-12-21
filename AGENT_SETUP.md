# Instalación con tu propio agente

Copia uno de estos mensajes en Claude Code, Codex, Gemini, Cursor o el agente que uses.

**Español**

> Clona `https://github.com/irishtinian/rondadesk.git` y sigue `AGENT_SETUP.md`. Empieza por la demo y dame la dirección para probarla. Cuando te dé el visto bueno, pregúntame qué agentes quiero conectar y ayúdame a configurar `.env`. No subas nunca `.env` ni expongas el servidor fuera de `127.0.0.1` sin que yo lo confirme.

**English**

> Clone `https://github.com/irishtinian/rondadesk.git` and follow `AGENT_SETUP.md`. Start with the demo and give me the address so I can try it. Once I approve, ask me which agents I want to connect and help me set up `.env`. Never commit `.env` or expose the server beyond `127.0.0.1` unless I confirm it.

## Instrucciones para el agente

**Límites**
- No escribas claves en el chat ni las subas a Git. Si hace falta una, pide al usuario que la ponga él en `.env`.
- No cambies la escucha en `127.0.0.1`, ni actives `RONDADESK_TERMINAL=1`, `RONDADESK_CODEX_ACCESS=full` o `RONDADESK_GEMINI_MODE=auto` sin que lo pida.
- Pregunta antes de instalar paquetes del sistema, Tailscale, ntfy o servicios.

**1. Comprobar y probar la demo**
```bash
npm run doctor     # requisitos y agentes detectados
npm test           # no necesita claves; termina con «PASS: privacy-check»
npm start          # http://127.0.0.1:4399
```

**2. Conectar agentes**
1. `cp .env.example .env`
2. Pregunta qué quiere usar. Las CLI instaladas (`claude`, `codex`, `agy`, `openclaw`, Hermes) se detectan solas; el usuario debe haber iniciado sesión en ellas. Para Ollama, OpenAI u otra API, define `EXAMPLE_AGENT_API_URL` y `EXAMPLE_AGENT_MODEL`.
3. Repite `npm run doctor`, arranca con `npm run start:live` y pide al usuario que abra `http://127.0.0.1:4399`.

**3. Solo si lo pide:** móvil, avisos, reportes o dictado, según [ONBOARDING.md](./ONBOARDING.md).

**Conectar un agente que no está en la lista:** implementa `launchNative({root, agent, platform, request, timeoutMs, env, onEvent})` como describe [ADAPTERS.md](./crew-ui/adapters/ADAPTERS.md), toma `crew-ui/adapters/example-adapter.mjs` como modelo y añade una prueba de respuesta y cancelación como `crew-ui/test-example-adapter.mjs`.
