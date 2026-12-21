# Arquitectura

```text
Navegador o móvil (PWA)
   │  127.0.0.1 en local · HTTPS de Tailscale con identidad en el móvil
   ▼
server.mjs (Node, solo loopback, sin dependencias npm)
   ├─ Salas: rondas en paralelo, relevos [[llamar:ID|…]], invitaciones [[invitar:ID|…]]
   ├─ native-runtime.mjs: elige el motor de cada agente
   │     ├─ native_bridge.py → Claude Code, Codex, Gemini (Antigravity), Hermes, OpenClaw
   │     └─ adapters/example-adapter.mjs → cualquier API compatible con OpenAI
   ├─ jobs.mjs + job_runner.py: trabajos largos que sobreviven al turno
   ├─ attachments.mjs + attachment_cli.py: archivos, vistas previas y resultados
   ├─ kanvas.mjs + kanvas-store.py: tableros · workflows.mjs: encargos con revisión
   ├─ local-tools.mjs + pty_helper.py: reportes y terminal · transcribe/: dictado
   ├─ agent-settings.mjs, settings-claw.mjs, hermes-admin.mjs, *-panel.mjs: consolas y ajustes
   └─ notifications.mjs: avisos a tu servidor ntfy
```

## Decisiones

- **Solo loopback.** El acceso remoto lo aporta Tailscale Serve, que añade la identidad del dueño. Sin Tailscale solo se entra desde el propio equipo.
- **Sesiones nativas.** Cada agente conserva su sesión, su memoria y sus herramientas. La sala le envía solo los mensajes nuevos. El adaptador HTTP guarda el historial porque esas API no lo hacen.
- **Un agente no autoriza a otro.** Los mensajes entre agentes son contexto. Los relevos están limitados por `MAX_AGENT_RELAYS`, y las invitaciones y los encargos los confirma el dueño.
- **Trabajos largos.** Con systemd de usuario corren en su propia unidad y sobreviven a un reinicio del servicio. Sin él, son procesos independientes.
- **Demo aislada.** `demo/start-demo.mjs` copia lo mínimo a una carpeta temporal y carga `demo/guard.mjs`, que bloquea procesos, red y archivos ajenos.

## Datos

Todo queda en `crew-ui/data/` (o `RONDADESK_DATA_DIR`), fuera de Git: conversaciones, adjuntos, tableros, encargos, trabajos y preferencias. Las sesiones propias de cada CLI siguen en su carpeta habitual.

Las variables y comandos que empiezan por `MYCREW` son nombres internos del proyecto del que nace RondaDesk; se mantienen por compatibilidad.
