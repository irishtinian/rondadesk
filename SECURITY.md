# Security & Privacy Policy (RondaDesk)

## Demo Replay Mode guarantees (`npm start` / `MYCREWAI_DEMO=1`)

When running in Demo Replay Mode (`node crew-ui/demo/start-demo.mjs`):
- **Preloaded Node application guard (`crew-ui/demo/guard.mjs`):** Application-level guard that intercepts the verified Node primitives to block external process spawning (allowing only the two internal demo helpers `attachment_cli.py` and `job_runner.py` inside the temporary demo folder), outbound TCP/HTTP/WebSocket connections, and filesystem reads/writes outside the isolated temporary workspace. *(Note: `guard.mjs` is an application-layer safeguard, not an OS kernel sandbox against arbitrary hostile native code.)*
- **Ephemeral workspace:** Each run copies minimal code and synthetic fixtures into a new temporary folder and deletes it on shutdown—never reading host production data, `.env` files, or user home directories.
- **Public proxy allowlist:** Restricts API endpoints to demo conversation routes and returns `403` for admin, terminal, host files, upload, settings, and restart routes.
- **Docker defense-in-depth:** The provided `Dockerfile` and `docker-compose.yml` run the demo as a non-root `node` user (`1000:1000`) with a read-only root filesystem, writable `/tmp` tmpfs (`noexec,nosuid`), `cap_drop: [ALL]`, `no-new-privileges:true`, and loopback-only port binding (`127.0.0.1:4399`).
- **Automated verification (`npm test`):** Explicitly probes process spawn, outside read/write, `fetch`, and TCP sockets under the guard; verifies zero serious violations across the full E2E demo run; tests the live `.env` + adapter flow; and scans the repository for secrets/PII.

## Running with real agents (`npm run start:live`)

- **Control plane vs cloud providers:** The RondaDesk UI, room history, and operational files stay self-hosted on your machine. Prompts sent to external cloud model providers (Anthropic, OpenAI, Google, etc.) are processed according to the provider you connect.
- **Never expose RondaDesk directly to the public internet.** Keep it on `127.0.0.1` behind Tailscale Serve (or an authenticated private tunnel that cannot be bypassed to spoof `Tailscale-User-Login`).
- **Never commit `.env`, `crew-ui/data/`, transcripts, memories, or API keys.**
- **Prompt injection boundary:** Never share a live instance wired to local shell/file-capable agents with untrusted users.
- **Private push hygiene:** Self-hosted `ntfy` notices emit only generic status text and a `?room=<id>` deep link—never titles, prompts, or file contents.
