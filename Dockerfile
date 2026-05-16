# syntax=docker/dockerfile:1.7
#
# HyperFrames Studio — self-contained image
#
#   Stage 1 (build):    Node 22 + dev deps + tsc + vite build → dist/{server,web}
#   Stage 2 (runtime):  Node 22 + ffmpeg + Chrome system libs + Python/Kokoro
#                       + production node_modules + dist/ + prompts/
#
# Build:  docker build -t hyperframes-web .
# Run:    docker compose up
#
# `videos/` is mounted as a bind volume so projects live alongside the source
# tree on the host. Anonymous volumes are used for the npx cache and the
# chrome-headless-shell download so the next start is instant.

############################
# 1. build stage
############################
FROM node:22-bookworm-slim AS build
WORKDIR /app

# System deps for native module builds (zero today; reserved for future).
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig*.json ./
COPY vite.config.ts ./
COPY tailwind.config.ts postcss.config.js ./
COPY server ./server
COPY web ./web

RUN npm run build

############################
# 2. runtime stage
############################
FROM node:22-bookworm-slim AS runtime
WORKDIR /app

# Runtime dependencies:
#   ffmpeg/ffprobe              — render encoding + duration probe
#   python3 + kokoro-onnx + soundfile + edge-tts  — Narration step (TTS)
#   git, build-essential, cmake — Transcribe step. The hyperframes CLI clones
#                                 https://github.com/ggml-org/whisper.cpp.git
#                                 and builds whisper-cli from source on first
#                                 `npx hyperframes transcribe`. Multilingual
#                                 models (incl. Dutch) are auto-downloaded into
#                                 /root/.cache/hyperframes/whisper/models — the
#                                 cache is persisted across container restarts
#                                 by the hyperframes-chrome-cache volume.
#   Chrome shared libs          — chrome-headless-shell for capture/inspect/render
#   fonts-noto*                 — Asian + emoji glyphs in storyboards
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg \
      python3 python3-pip \
      git build-essential cmake \
      ca-certificates curl \
      # Chrome runtime deps
      libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libxkbcommon0 \
      libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 \
      libpango-1.0-0 libcairo2 libasound2 libatspi2.0-0 libxshmfence1 \
      libdrm2 libxss1 \
      # Fonts
      fonts-liberation fonts-noto fonts-noto-color-emoji fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

# TTS engines:
#   kokoro-onnx + soundfile — local Kokoro voices
#   edge-tts                — Microsoft online TTS (used by edge-tts.py)
# `--break-system-packages` is required on Debian Bookworm (PEP 668).
RUN python3 -m pip install --break-system-packages --no-cache-dir \
      kokoro-onnx soundfile edge-tts

# Production-only Node dependencies.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Pre-fetch the hyperframes CLI so the first capture/render doesn't have to.
# `|| true` because npm registry hiccups shouldn't break the image build.
RUN npx --yes hyperframes@latest --version || true

# App artifacts.
COPY --from=build /app/dist ./dist
COPY prompts ./prompts
COPY edge-tts.py ./edge-tts.py
COPY .env.example ./.env.example

# `videos/` and the chrome-headless-shell + npx caches survive across runs
# via Docker volumes declared in docker-compose.yml.
RUN mkdir -p /app/videos /root/.cache/hyperframes /root/.npm

ENV NODE_ENV=production
ENV PORT=5173
ENV HYPERFRAMES_API_PORT=5173

EXPOSE 5173
VOLUME ["/app/videos"]

# Set HYPERFRAMES_WEB_SECRET and GEMINI_API_KEY at runtime — never bake them
# into the image. See docker-compose.yml.
CMD ["node", "dist/server/index.js"]
