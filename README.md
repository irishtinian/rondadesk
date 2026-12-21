# RondaDesk *(provisional name)*

> **Private, phone-first multi-agent control room** where heterogeneous AI runtimes collaborate in parallel, hand off tasks automatically, run detached background jobs, and deliver verified files straight to your phone — under explicit human control.

**RondaDesk** is a clean, open-source starter derived from a daily-driver multi-agent cockpit. It lets you:

1. **Test everything locally with zero API keys** using the isolated **Demo Replay Mode** (`npm start` or `docker compose up --build`).
2. **Connect your own AI agent** via the documented `launchNative` adapter contract (`crew-ui/adapters/example-adapter.mjs`).
3. **Optionally add private mobile access, push alerts, and terminal ops** with **Tailscale**, **ntfy**, **Termux**, **Kanvas**, and **Obsidian**.

---

## Full transparent ecosystem

We keep every piece of the full stack transparent. You start locally with zero external accounts, and adopt optional layers only when you want them:

| Layer | Connected tools & providers in the full setup | Required for local starter demo? |
|---|---|---|
| **Agent Runtimes** | **OpenClaw**, **Hermes**, **Anthropic (Claude Code)**, **OpenAI (Codex)**, **Google (Gemini / Antigravity)**, or any OpenAI-compatible/Ollama endpoint | No — Demo Replay needs zero keys |
| **Collaboration** | Shared rooms, **parallel rounds («A la vez»)**, bounded automatic relays (`[[llamar:ID\|...]]`), owner-confirmed invitations | Included in local Demo Replay |
| **Jobs & Files** | Detached long-running jobs (`jobs`) + validated file delivery (`[[archivo:...]]`) & PDF previews | Included in local Demo Replay |
| **Boards & Knowledge** | Embedded **Kanvas** project board (`author → reviewer → human acceptance`), **Obsidian** shared vault, Git worktrees | Optional / Own installation |
| **Private Mobile Access** | **Tailscale** (zero-trust HTTPS + identity header, zero open router ports) | Optional (Level 2 Onboarding) |
| **Push Alerts & Terminal** | Self-hosted **ntfy** (generic notices + `?room=<id>` link, zero content leakage) and **Termux** (Android SSH over Tailscale) | Optional (Level 2 Onboarding) |

> **Self-hosting transparency:** The RondaDesk control plane, UI, and operational state run locally on your machine. When you connect external cloud models (Anthropic, OpenAI, Google, etc.), prompts are processed according to the provider you choose.

---

## Quickstart — Level 0: Local Demo Replay (zero keys)

### Option A · Node.js (22+)

```bash
git clone <YOUR_REPO_URL> rondadesk
cd rondadesk
npm start
```

Open `http://127.0.0.1:4399`.

### Option B · Docker Compose

```bash
docker compose up --build
```

Open `http://127.0.0.1:4399`.

### Try the seeded scenario (*Festival SolNaciente 2026*)

1. Open the room **Festival SolNaciente 2026 · Viabilidad**.
2. Select **Claude Code** and **Codex**, enable **A la vez** (parallel), and send your prompt.
3. Watch both agents stream simultaneously, then see **Codex** automatically relay to **Vega (Hermes)** without waiting for you.
4. Select **Gemini**, approve **Opción B**, and watch the detached background job generate and deliver `informe-solnaciente-2026.pdf` directly into the room.

---

## Verify isolation & adapter contract

```bash
npm test
```

Runs four automated checks:
1. `crew-ui/test-demo.mjs` — verifies that `demo/guard.mjs` blocks external processes, outside filesystem reads/writes, outbound `fetch` and TCP sockets; verifies restricted APIs return `403`; and runs the full parallel → relay → background job → PDF download scenario.
2. `crew-ui/test-example-adapter.mjs` — verifies the real pluggable adapter (`crew-ui/adapters/example-adapter.mjs`) against a loopback mock OpenAI-compatible API, including cancellation.
3. `crew-ui/test-live-e2e.mjs` — starts the real live server (`crew-ui/server.mjs`), verifies automatic `.env` loading and shell-variable precedence, checks unified `RONDADESK_DATA_DIR` (including `jobs.sock`), authenticates, and executes a full room turn through `example-adapter.mjs`.
4. `scripts/privacy-check.mjs` — scans the repository for secrets, personal emails, hardcoded host paths, and non-example Tailscale URLs.

---

## Onboarding & documentation

- [ONBOARDING.md](./ONBOARDING.md) — Level 0 (Local Demo Replay) → Level 1 (Connect your own agent) → Level 2 (Optional Tailscale, ntfy, Termux & Obsidian).
- [ARCHITECTURE.md](./ARCHITECTURE.md) — System topology, concurrency, relays, guardrails, and adapters.
- [crew-ui/adapters/ADAPTERS.md](./crew-ui/adapters/ADAPTERS.md) — Exact `launchNative` adapter contract.
- [SECURITY.md](./SECURITY.md) — Threat model, Demo Guard guarantees, and private deployment rules.

---

## License & third-party notices

MIT — see [LICENSE](./LICENSE) and [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). This starter repository contains code and synthetic demo fixtures only.
