FROM node:24-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pil poppler-utils \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
COPY crew-ui ./crew-ui
COPY scripts ./scripts

ENV PORT=4399
ENV DEMO_PORT=4399
ENV DEMO_HOST=0.0.0.0
ENV LAB_ORIGIN=http://127.0.0.1:4399

EXPOSE 4399

# Runs isolated Demo Replay Mode by default (zero API keys, zero external processes)
CMD ["node", "crew-ui/demo/start-demo.mjs"]
