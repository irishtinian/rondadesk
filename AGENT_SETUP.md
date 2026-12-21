# Delegating RondaDesk Setup to Your AI Agent

Don't want to configure everything by hand? You can hand this repository directly to your coding or ops agent (**Claude Code**, **OpenAI Codex**, **Google Gemini CLI / Antigravity**, **Cursor**, **Windsurf**, **OpenClaw**, or **Hermes**) and let it install, verify, and wire up your first live agent for you.

---

## Copy-paste prompts for your agent

### Español (copiar y pegar)

> Clona `https://github.com/irishtinian/rondadesk.git` y sigue `AGENT_SETUP.md` paso a paso:
> 1. Verifica que tengo Node.js 22+ (o Docker) y ejecuta `npm test` para confirmar que las 4 pruebas pasan en local.
> 2. Arranca primero la Demo Replay aislada (`npm start`) y dame la URL local (`http://127.0.0.1:4399`) para probarla sin claves.
> 3. Cuando te dé el OK, pregúntame qué modelo o agente quiero conectar (Ollama local, API compatible con OpenAI, Claude Code, Codex, Gemini, OpenClaw o Hermes) y ayúdame a configurar `.env` o un adaptador siguiendo `crew-ui/adapters/ADAPTERS.md`, sin subir nunca `.env` ni exponer el servidor fuera de `127.0.0.1` sin mi confirmación.

### English (copy & paste)

> Clone `https://github.com/irishtinian/rondadesk.git` and follow `AGENT_SETUP.md` step by step:
> 1. Check that Node.js 22+ (or Docker) is installed and run `npm test` to verify all 4 checks pass locally.
> 2. Start the isolated Demo Replay first (`npm start`) and give me the local URL (`http://127.0.0.1:4399`) so I can test it with zero API keys.
> 3. Once I confirm, ask me which runtime or model I want to connect (local Ollama, OpenAI-compatible API, Claude Code, Codex, Gemini, OpenClaw, or Hermes) and help me configure `.env` or write an adapter following `crew-ui/adapters/ADAPTERS.md` — never commit `.env` and never expose the server beyond `127.0.0.1` without my explicit approval.

---

## Playbook for the AI Agent (read & execute safely)

If you are an AI agent setting up RondaDesk for your user, follow this exact order and respect the safety boundaries below.

### Safety boundaries (mandatory)
- **Never commit secrets or `.env`:** `.env` is gitignored; verify `git status` before any commit.
- **Keep loopback-only by default:** bind to `127.0.0.1` (`PORT=4399`). Never expose RondaDesk on `0.0.0.0` behind an unauthenticated proxy or public port.
- **Never invent credentials or endpoints:** ask the user which provider/runtime they already use locally.
- **Ask before external/system changes:** installing Tailscale, `ntfy`, systemd services, or opening network access always requires explicit user confirmation.

### Phase 1 — Verify environment & run tests (Level 0)
1. Check prerequisites:
   ```bash
   node -v   # needs >= 22.0.0 (or use Docker)
   ```
2. Run the full verification suite (no API keys or network required):
   ```bash
   npm test
   ```
   Confirm all 4 suites report `PASS`:
   - `crew-ui/test-demo.mjs` (isolated Demo Replay + guardrails)
   - `crew-ui/test-example-adapter.mjs` (adapter contract)
   - `crew-ui/test-live-e2e.mjs` (`.env` auto-load, shell override, live auth + mock adapter E2E)
   - `scripts/privacy-check.mjs` (hygiene check)
3. Start the isolated Demo Replay:
   ```bash
   npm start
   ```
   *(Or `docker compose up --build` if the user prefers Docker.)*
   Tell the user to open `http://127.0.0.1:4399` and try the seeded room **Festival SolNaciente 2026 · Viabilidad**.

### Phase 2 — Connect the user's own agent (Level 1)
Ask the user which option they want:

- **Option A — Local Ollama or any OpenAI-compatible HTTP endpoint (fastest, zero new code):**
  1. Copy `.env.example` to `.env`:
     ```bash
     cp .env.example .env
     ```
  2. Set `LAB_OWNER`, `LAB_ORIGIN=http://127.0.0.1:4399`, `EXAMPLE_AGENT_API_URL`, `EXAMPLE_AGENT_MODEL`, and (if required by the provider) `EXAMPLE_AGENT_API_KEY`.
  3. Optionally set `RONDADESK_DATA_DIR` to store rooms, attachments, and `jobs.sock` in a dedicated local folder.
  4. Start live mode (`npm run start:live`). Explain that requests must pass the authenticated owner identity (`Tailscale-User-Login` matching `LAB_OWNER`, either via Tailscale Serve or a local authenticated reverse proxy).

- **Option B — Native CLI / multi-runtime integration (Claude Code, Codex, Gemini, OpenClaw, Hermes):**
  1. Read [crew-ui/adapters/ADAPTERS.md](./crew-ui/adapters/ADAPTERS.md) and [crew-ui/adapters/example-adapter.mjs](./crew-ui/adapters/example-adapter.mjs).
  2. Wire the user's chosen runtime into `crew-ui/native-runtime.mjs` implementing `launchNative(agentId, prompt, options)` with `{ onDelta, onPhase, onDone, onError }` callbacks and proper cancellation (`abort()` / `stop()`).
  3. Add or update an isolated test verifying streaming output and cancellation before asking the user to run live mode.

### Phase 3 — Optional mobile & ops stack (Level 2)
Only if the user explicitly asks for remote mobile access or push alerts, follow [ONBOARDING.md](./ONBOARDING.md#level-2--optional-mobile--private-ops-stack):
- **Tailscale Serve** (`tailscale serve --bg http://127.0.0.1:4399`) for private HTTPS + authenticated identity header.
- **Self-hosted `ntfy`** for content-free mobile push notifications (`?room=<id>`).
- **Termux** (Android SSH over Tailscale) + **Obsidian** shared vault + **Git worktrees**.
