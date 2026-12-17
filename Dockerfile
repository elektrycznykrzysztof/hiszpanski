# syntax=docker/dockerfile:1
ARG BUN_VERSION=1.4.4

# --- All dependencies (for building) ---
FROM oven/bun:${BUN_VERSION} AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN bun install --frozen-lockfile

# --- Build: Prisma client + production Vue bundle ---
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web
RUN cd apps/api && bunx prisma generate
RUN cd apps/web && bun run build

# --- Production dependencies only (includes the Prisma CLI for migrations) ---
FROM oven/bun:${BUN_VERSION} AS prod-deps
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN bun install --frozen-lockfile --production

# --- Runtime: one image serving the API and the built web app ---
FROM oven/bun:${BUN_VERSION} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    WEB_DIST_PATH=/app/apps/web/dist \
    TTS_LEGACY_AUDIO_PATH=/data/audio
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/api/node_modules ./apps/api/node_modules
COPY package.json bun.lock tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api/package.json apps/api/tsconfig.json apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
COPY apps/api/src apps/api/src
COPY apps/api/scripts apps/api/scripts
COPY --from=build /app/apps/api/src/generated apps/api/src/generated
COPY --from=build /app/apps/web/dist apps/web/dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# /data/audio is only a mount point for MP3 files of the previous version (read-only).
# All recordings live in PostgreSQL, so the image declares no volume of its own.
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
    && mkdir -p /data/audio
USER bun
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
