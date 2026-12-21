# RondaDesk

**Una sala privada para hablar con varios agentes de IA a la vez, desde el ordenador o el móvil.** Claude Code, Codex, Gemini, Hermes, OpenClaw o cualquier modelo compatible con OpenAI trabajan en la misma conversación, se pasan el turno y te entregan archivos. Todo corre en tu equipo.

*English: a self-hosted, phone-first room where several AI agents work together. The interface is in Spanish; setup steps are the commands below.*

[![Demo de RondaDesk](./docs/media/demo-preview.png)](./docs/media/rondadesk-demo-16x9.mp4)

[Vídeo de la demo (1 min)](./docs/media/rondadesk-demo-16x9.mp4) · [Dossier en PDF](./docs/RondaDesk-Capacidades.pdf)

## Pruébalo en dos minutos, sin claves

```bash
git clone https://github.com/irishtinian/rondadesk.git
cd rondadesk
npm start          # o: docker compose up --build
```

Abre <http://127.0.0.1:4399>. No hay nada que instalar con npm. La demo reproduce un guion ficticio: no llama a ningún modelo y borra sus datos al cerrarse.

1. Abre **Festival SolNaciente 2026 · Viabilidad**.
2. Elige **Claude** y **Codex**, marca **A la vez** y envía un mensaje. Verás a los dos trabajar en paralelo y a Codex pasar el turno a Vega.
3. Elige **Gemini** y aprueba la **Opción B**: un trabajo largo genera un PDF y lo entrega en la sala.

## Úsalo con tus agentes

```bash
cp .env.example .env
npm run doctor       # dice qué tienes instalado y qué falta
npm run start:live
```

Abre la misma dirección. RondaDesk usa las CLI que ya tengas instaladas y con sesión iniciada; para lo demás puedes configurar Ollama u otra API en `.env`. Los pasos completos, el acceso desde el móvil y los avisos están en [ONBOARDING.md](./ONBOARDING.md). ¿Prefieres que lo haga tu agente? Dale [AGENT_SETUP.md](./AGENT_SETUP.md).

## Qué incluye

| Función | Demo | Modo real | Necesita |
|---|:-:|:-:|---|
| Salas, turnos en paralelo, relevos e invitaciones | ✓ | ✓ | |
| Trabajos largos y entrega de archivos | ✓ | ✓ | Un agente nativo |
| Tablero Kanvas | ✓ | ✓ | |
| Encargos: autor → revisor → tu aprobación | | ✓ | Agentes nativos |
| Adjuntos: PDF, imágenes, vídeo, audio y comprimidos | | ✓ | Poppler y Pillow; ffmpeg y 7-Zip según el tipo |
| Aprobaciones y preguntas de los agentes en la sala | | ✓ | Un agente nativo |
| Consola de OpenClaw y administración de Hermes | | ✓ | Tenerlos instalados |
| Paneles de Claude, Codex y Gemini, Gems y modelos | | ✓ | La CLI de cada uno |
| Reportes y archivos del PC | | ✓ | Elegir la carpeta de reportes |
| Terminal | | ✓ | Activarla en `.env` |
| Dictado y transcripción local | | ✓ | faster-whisper y ffmpeg |
| Avisos push | | ✓ | Tu servidor ntfy |

Con una API compatible (Ollama, OpenAI…) los participantes conversan y recuerdan la sala, pero no ejecutan herramientas ni trabajos.

**Requisitos:** Linux o WSL2, Node 22+, Python 3.9+, Pillow y Poppler. En Debian/Ubuntu: `sudo apt install python3 python3-pil poppler-utils`. Con Docker, la demo no necesita nada más. macOS no está probado.

## Seguridad

El servidor solo escucha en `127.0.0.1`. En el móvil se entra por Tailscale con tu identidad. Los agentes nativos pueden leer y modificar archivos de tu equipo: no compartas una instancia real. Detalles en [SECURITY.md](./SECURITY.md).

## Más documentación

- [ARCHITECTURE.md](./ARCHITECTURE.md): piezas y cómo se comunican.
- [Contrato de adaptadores](./crew-ui/adapters/ADAPTERS.md): conectar otro agente.
- `npm test` pasa las comprobaciones básicas; `npm run test:full`, toda la batería (necesita también ffmpeg y 7-Zip).

Licencia [MIT](./LICENSE). [Avisos de terceros](./THIRD_PARTY_NOTICES.md).
