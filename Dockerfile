FROM node:24-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pil poppler-utils \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --chown=node:node package.json ./
COPY --chown=node:node crew-ui ./crew-ui
COPY --chown=node:node scripts ./scripts

ENV PORT=4399
ENV DEMO_PORT=4399
ENV DEMO_HOST=0.0.0.0
ENV LAB_ORIGIN=http://127.0.0.1:4399

USER node

EXPOSE 4399

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.DEMO_PORT||4399)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Demo aislada: sin claves ni agentes reales. El modo real usa las CLI del equipo, así que se ejecuta fuera de Docker.
CMD ["node", "crew-ui/demo/start-demo.mjs"]
