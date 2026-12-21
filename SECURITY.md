# Security & Privacy Policy (RondaDesk)

## Demo Replay Mode guarantees (`npm start` / `MYCREWAI_DEMO=1`)

When running in Demo Replay Mode (`node crew-ui/demo/start-demo.mjs`):
- **Preloaded Node application guard (`crew-ui/demo/guard.mjs`):** Application-level guard that intercepts the verified Node primitives to block external process spawning (allowing only the internal demo helpers `attachment_cli.py`, `job_runner.py` and `kanvas-store.py` inside the temporary demo folder), outbound TCP/HTTP/WebSocket connections, and filesystem reads/writes outside the isolated temporary workspace. *(Note: `guard.mjs` is an application-layer safeguard, not an OS kernel sandbox against arbitrary hostile native code.)*
- **Ephemeral workspace:** Each run copies minimal code and synthetic fixtures into a new temporary folder and deletes it on shutdown—never reading host production data, `.env` files, or user home directories.
- **Public proxy allowlist:** Restricts API endpoints to demo conversation routes and returns `403` for admin, terminal, host files, upload, settings, and restart routes.
- **Docker defense-in-depth:** The provided `Dockerfile` and `docker-compose.yml` run the demo as a non-root `node` user (`1000:1000`) with a read-only root filesystem, writable `/tmp` tmpfs (`noexec,nosuid`), `cap_drop: [ALL]`, `no-new-privileges:true`, and loopback-only port binding (`127.0.0.1:4399`).
- **Automated verification (`npm test`):** Explicitly probes process spawn, outside read/write, `fetch`, and TCP sockets under the guard; verifies zero serious violations across the full E2E demo run; tests the live `.env` + adapter flow; and scans the repository for secrets/PII.

## Running with real agents (`npm run start:live`)

- **Loopback only.** The server binds `127.0.0.1`. With a loopback `LAB_ORIGIN`, direct requests to `127.0.0.1:PORT` or `localhost:PORT` are treated as the owner; any other `Host`, any proxy header or a different Tailscale identity is refused. Set `RONDADESK_LOCAL_ACCESS=0` to disable it. Other programs and users on the same computer can reach the port, so do not run it on a shared machine.
- **Remote access** goes through Tailscale Serve, which injects the verified identity checked against `LAB_OWNER`. Never use Tailscale Funnel or a proxy that lets callers set `Tailscale-User-Login`.
- **Agents act on your computer.** By default Codex is limited to its workspace and asks for approval, Gemini asks before irreversible actions and Claude Code keeps your own rules. `RONDADESK_CODEX_ACCESS=full` and `RONDADESK_GEMINI_MODE=auto` remove those questions. OpenClaw and Hermes follow their own policies.
- **The terminal is off** unless `RONDADESK_TERMINAL=1`. It gives a shell to whoever enters as owner.
- **Cloud models** receive the prompts you send them, under each provider's terms.
- **Prompt injection.** Files and web pages can contain instructions. Never share a live instance with people you do not trust.
- **Never commit** `.env` or `crew-ui/data/`. `npm run check:privacy` scans the files and the Git history.

Found a vulnerability? Use GitHub's private vulnerability reporting instead of a public issue.
