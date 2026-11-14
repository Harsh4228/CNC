# CNC MES production image (build from the repo root).
#   API image:      docker compose -f deploy/docker-compose.yml build cnc-api
#   Web build only: docker build --target web-export --output type=local,dest=deploy/web-dist .
# See deploy/README.md.

FROM oven/bun:1.4.2 AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN bun install --frozen-lockfile

# ── Web: static files, served by Caddy. VITE_API_URL stays unset so the app calls /api/v1 on its own address
#    (the main domain and every company subdomain alike).
FROM deps AS web-build
COPY apps/web apps/web
RUN bun run --cwd apps/web build

FROM scratch AS web-export
COPY --from=web-build /app/apps/web/dist /

# ── API (last stage = the default target). At start it migrates the platform database and every company
#    database (src/platform/migrate.ts), then serves.
FROM deps AS api
# UPLOAD_DIR stays relative: stored file paths ("uploads/<company>/<file>") are also the public link paths
ENV NODE_ENV=production \
    PORT=4000 \
    UPLOAD_DIR=uploads
COPY apps/api apps/api
WORKDIR /app/apps/api
RUN mkdir -p uploads && chown -R bun:bun uploads
USER bun
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["bun", "run", "src/main.ts"]
