# RondaDesk Architecture

## High-level topology

```text
[Phone / Desktop Browser (PWA)]
       │  (127.0.0.1 in Local/Demo Mode · or Tailscale HTTPS + Identity Header in Private Mode)
       ▼
[RondaDesk Server (Node.js · loopback only)]
  ├── Room & Concurrency Engine
  │     ├── Parallel rounds ("A la vez": lead + parallel slots over SSE)
  │     ├── Bounded automatic relays ([[llamar:ID|...]], MAX_AGENT_RELAYS)
  │     └── Owner-confirmed invitations ([[invitar:ID|...]]) & 1:1 → Room promotion
  ├── Pluggable Agent Adapters (`launchNative` contract)
  │     ├── Demo Replay Adapter (`crew-ui/demo/replay-runtime.mjs` + `guard.mjs`)
  │     ├── Reference HTTP Adapter (`crew-ui/adapters/example-adapter.mjs`)
  │     └── Full native runtimes (OpenClaw · Hermes · Claude Code · Codex · Gemini)
  ├── Detached Job Runner (`jobs.mjs` + `job_runner.py`) & Artifact Outbox
  ├── Validated Attachments (`attachments.mjs` + `attachment_cli.py`, PDF previews)
  └── Optional Stack: Kanvas Boards · Private ntfy Push · Termux SSH · Obsidian Vault
```

## Key design principles

1. **Loopback-first security:** The HTTP server binds loopback (`127.0.0.1`). Private mobile access is layered on top via Tailscale Serve rather than opening router ports.
2. **Real concurrency + bounded relays:** Multiple rooms can run concurrently (`MAX_ACTIVE_CONVERSATIONS`), and within one room multiple agents can execute simultaneously (`parallel: true`) before handing off via bounded `[[llamar:ID|...]]` relays.
3. **Human authority boundary:** Agent messages are context, never authorization for external actions, deployments, or invitations.
4. **Demo isolation as code:** `crew-ui/demo/start-demo.mjs` copies the runtime into a fresh temporary folder, preloads `crew-ui/demo/guard.mjs` (blocking external processes, outside filesystem reads/writes, outbound TCP, `fetch`, and `WebSocket`), and cleans up on exit.
