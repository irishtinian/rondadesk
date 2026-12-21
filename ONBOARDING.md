# RondaDesk Onboarding Guide

Start locally with zero keys, then connect your own AI runtime and optional mobile ops stack step by step.

> **Prefer to delegate setup to an AI agent?** Hand this repository to Claude Code, Codex, Gemini, Cursor, OpenClaw, or Hermes and follow [AGENT_SETUP.md](./AGENT_SETUP.md). For a visual overview of the full stack, see [docs/RondaDesk-Capacidades.pdf](./docs/RondaDesk-Capacidades.pdf) and the [desktop demo video](./docs/media/rondadesk-demo-16x9.mp4).

---

## Level 0 · Local Demo Replay (zero accounts, zero keys)

1. Run with Node.js (22+):
   ```bash
   npm start
   ```
   Or with Docker:
   ```bash
   docker compose up --build
   ```
2. Open `http://127.0.0.1:4399`.
3. Every start runs inside a fresh temporary folder seeded with fictional fixtures and deletes it automatically on exit (`Ctrl+C`).
4. Run the verification suite at any time:
   ```bash
   npm test
   ```

---

## Level 1 · Connect Your First Real Agent

RondaDesk communicates with any agent runtime through a single function contract (`launchNative`), documented in [crew-ui/adapters/ADAPTERS.md](./crew-ui/adapters/ADAPTERS.md).

This starter includes a working reference adapter at [crew-ui/adapters/example-adapter.mjs](./crew-ui/adapters/example-adapter.mjs) compatible with any **OpenAI-style HTTP endpoint** (such as local **Ollama**, LM Studio, vLLM, OpenAI, or OpenRouter).

1. **Option A — Using `.env` (loaded automatically by `npm run start:live`):**
   ```bash
   cp .env.example .env
   ```
   Uncomment and set your local endpoint or provider values in `.env` (never commit `.env`), for example with local Ollama:
   ```env
   LAB_OWNER=you@local
   LAB_ORIGIN=http://127.0.0.1:4399
   EXAMPLE_AGENT_API_URL=http://127.0.0.1:11434/v1/chat/completions
   EXAMPLE_AGENT_MODEL=llama3.2
   ```
   Then start live mode:
   ```bash
   npm run start:live
   ```
   *(Any variable explicitly exported in your shell takes precedence over `.env`. You can also point `RONDADESK_DATA_DIR` to a custom folder to store rooms, attachments, and `jobs.sock` together.)*
2. **Option B — Exporting environment variables directly (no `.env` file needed):**
   ```bash
   export LAB_OWNER=you@local
   export LAB_ORIGIN=http://127.0.0.1:4399
   export EXAMPLE_AGENT_API_URL=http://127.0.0.1:11434/v1/chat/completions
   export EXAMPLE_AGENT_MODEL=llama3.2
   npm run start:live
   ```
   *(In live mode without Tailscale, put a local authenticated reverse proxy in front or pass the `Tailscale-User-Login` header matching `LAB_OWNER`.)*
3. To connect full native runtimes (**OpenClaw**, **Hermes**, **Anthropic Claude Code**, **OpenAI Codex**, **Google Gemini / Antigravity**), implement the same `launchNative` contract in `crew-ui/native-runtime.mjs` per `crew-ui/adapters/ADAPTERS.md`.

---

## Level 2 · Optional Mobile & Private Ops Stack

Tailscale, ntfy, Termux, and Obsidian are **completely optional** — you do not need any of them to run RondaDesk locally.

### 1. Tailscale (Private HTTPS from your phone, zero open router ports)
- Keep RondaDesk listening on loopback (`127.0.0.1:4399`).
- Expose it privately inside your tailnet with `tailscale serve --bg http://127.0.0.1:4399`.
- Set `LAB_OWNER` to your Tailscale login email and `LAB_ORIGIN` to your private `https://<host>.<tailnet>.ts.net` origin.
- **Security rule:** Never expose RondaDesk through a public proxy that lets untrusted callers spoof `Tailscale-User-Login`.

### 2. Self-hosted `ntfy` (Private push alerts)
- Run a private `ntfy` server behind Tailscale with default-deny access.
- Configure `MYCREW_NTFY_URL`, `MYCREW_NTFY_TOPIC`, `MYCREW_NTFY_TOKEN`, `MYCREW_NTFY_PUBLIC_URL`, and a separate read-only phone account (`MYCREW_NTFY_PHONE_USER` / `MYCREW_NTFY_PHONE_PASSWORD`).
- Alerts contain only generic status text and a `?room=<id>` link—never chat titles, prompts, or file contents.

### 3. Termux + Obsidian + Git Worktrees
- **Termux (Android):** SSH over Tailscale to inspect service logs, run scripts, or manage repositories from your phone.
- **Obsidian:** Store durable team decisions and checklists in a shared local Markdown vault.
- **Git worktrees:** Give each concurrent coding agent its own branch and worktree to avoid overwriting concurrent edits.
