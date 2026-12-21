# Guía de puesta en marcha

Cada nivel funciona por sí solo. Para en el que te baste.

## Nivel 0 · Demo sin claves

```bash
npm start
```

Abre <http://127.0.0.1:4399>. Se cierra con `Ctrl+C` y no deja datos. Otro puerto: `DEMO_PORT=4500 npm start`.

## Nivel 1 · Tus agentes en este equipo

1. Instala lo básico (Debian/Ubuntu o WSL2):
   ```bash
   sudo apt install python3 python3-pil poppler-utils ffmpeg 7zip
   ```
2. Prepara la configuración y comprueba qué falta:
   ```bash
   cp .env.example .env
   npm run doctor
   ```
3. Elige al menos un motor:

   | Agente | Qué hace falta |
   |---|---|
   | Claude Code | CLI `claude` con la sesión iniciada |
   | Codex | CLI `codex` con la sesión iniciada y `python3-websocket` |
   | Gemini | CLI `agy` (Antigravity) con la sesión iniciada |
   | Hermes | Instalado en `~/.hermes` |
   | OpenClaw | Instalado, con su gateway en marcha y un agente vinculado |
   | Cualquier otro modelo | `EXAMPLE_AGENT_API_URL` y `EXAMPLE_AGENT_MODEL` en `.env` |

   Para empezar solo con Ollama:
   ```env
   EXAMPLE_AGENT_API_URL=http://127.0.0.1:11434/v1/chat/completions
   EXAMPLE_AGENT_MODEL=llama3.2
   ```
4. Arranca y abre <http://127.0.0.1:4399> en este mismo equipo:
   ```bash
   npm run start:live
   ```

Los agentes que no se puedan usar aparecen como no disponibles. Los que funcionan mediante la API lo indican en su ficha.

**Permisos.** Por defecto Codex pide aprobación para salir de su carpeta, Gemini pregunta antes de lo irreversible y Claude respeta tu configuración. Se cambia en `.env`.

**Varios agentes de la misma plataforma.** Copia lo que necesites de [participants.example.json](./crew-ui/participants.example.json) a `crew-ui/participants.json`: `nativeId` es el agente de OpenClaw y `profile`, el perfil de Hermes. Añade también sus modelos en `model-options.json`.

### Herramientas opcionales

- **Reportes:** `RONDADESK_REPORTS_DIR=/ruta/a/tus/notas`. Muestra las notas Markdown cuyo nombre o título incluya «informe», «reporte», «investigación»… o que lleven `report_kind: scout`, `research` o `internal` en su cabecera.
- **Terminal:** `RONDADESK_TERMINAL=1`. Da acceso a una shell de este equipo.
- **Dictado:** instala `crew-ui/transcribe/requirements.txt` y descarga el modelo una vez:
  ```bash
  python3 -m pip install --user -r crew-ui/transcribe/requirements.txt
  python3 -c "from faster_whisper import WhisperModel; WhisperModel('small')"
  ```
- **Copias de seguridad:** `npm run backup` guarda las conversaciones y los archivos en `~/rondadesk-backups` (conserva 14).

## Nivel 2 · Desde el móvil

1. Instala [Tailscale](https://tailscale.com) en el equipo y en el móvil, con la misma cuenta.
2. En `.env`:
   ```env
   LAB_ORIGIN=https://tu-equipo.example.ts.net
   LAB_OWNER=el-correo-de-tu-cuenta-de-tailscale
   ```
3. Publica el servidor solo dentro de tu red y reinícialo:
   ```bash
   tailscale serve --bg http://127.0.0.1:4399
   npm run start:live
   ```
4. Abre esa dirección en el móvil y elige **Añadir a pantalla de inicio**.

A partir de ahí también se entra por esa dirección desde el ordenador. **No uses Tailscale Funnel ni otro proxy público.**

**Avisos push.** Monta un servidor [ntfy](https://ntfy.sh) privado con acceso denegado por defecto y rellena las variables `MYCREW_NTFY_*`. Los avisos solo llevan un texto genérico y el enlace a la sala.

**Otras piezas que usamos a diario** (todas opcionales):
- **Termux** en Android: SSH por Tailscale para ver registros o reiniciar el servicio desde el móvil.
- **Obsidian:** una bóveda Markdown compartida donde los agentes guardan decisiones; apunta `RONDADESK_REPORTS_DIR` a una de sus carpetas para leerla en Reportes.
- **Git worktrees:** una rama y una carpeta por agente cuando varios programan a la vez en el mismo proyecto.

**Mantenerlo en marcha.** Un servicio de usuario de systemd, en `~/.config/systemd/user/rondadesk.service`:

```ini
[Unit]
Description=RondaDesk
[Service]
WorkingDirectory=%h/rondadesk
ExecStart=/usr/bin/env npm run start:live
Restart=on-failure
[Install]
WantedBy=default.target
```

```bash
systemctl --user enable --now rondadesk
loginctl enable-linger "$USER"
```

## Si algo falla

| Síntoma | Causa habitual |
|---|---|
| «Abre RondaDesk en…» (401) | Has entrado por una dirección distinta de `LAB_ORIGIN` |
| Un agente sale como no disponible | `npm run doctor` indica qué falta |
| «Sesión caducada» | El servidor se reinició: recarga la página |
| No se transcribe el dictado | Falta faster-whisper, ffmpeg o el modelo descargado |
| El puerto está ocupado | Cambia `PORT` y `LAB_ORIGIN` |
