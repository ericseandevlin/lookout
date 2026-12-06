# syntax=docker/dockerfile:1
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 CHROMIUM_PATH=/usr/bin/chromium-browser PORT=3000 HOSTNAME=0.0.0.0 DATA_DIR=/data MIGRATIONS_DIR=/app/drizzle
# Chromium for the auto-apply browser worker (fills application forms headless).
# app is 100:101, the owner of the /data volume on staging and prod. Make it before apk runs:
# apk upgrade can add system users (klogd) that would take those ids (#2140).
RUN addgroup -S -g 101 app && adduser -S -u 100 -G app app && apk upgrade --no-cache && apk add --no-cache chromium ttf-freefont && mkdir -p /data && chown app:app /data
# The app runs with node alone. npm and its bundled packages only add scan findings (cross-spawn CVE-2026-137199).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
COPY --from=build --chown=app:app /app/drizzle ./drizzle
# Release notes are read at run time by the What's new modal and /updates (#1950).
COPY --from=build --chown=app:app /app/releases ./releases
COPY --from=build --chown=app:app /app/scripts/login-link.mjs ./scripts/login-link.mjs
COPY --from=build --chown=app:app /app/scripts/reencrypt.mjs ./scripts/reencrypt.mjs
COPY --from=build --chown=app:app /app/scripts/group-invite.mjs ./scripts/group-invite.mjs
COPY --from=build --chown=app:app /app/scripts/loadtest.mjs ./scripts/loadtest.mjs
# The standalone trace does not keep postgres as a plain package; give the CLI its own copy (it has no deps).
COPY --from=deps --chown=app:app /app/node_modules/postgres ./scripts/node_modules/postgres
# The standalone trace drops playwright-core's data files (browsers.json etc.); ship the whole package.
COPY --from=deps --chown=app:app /app/node_modules/playwright-core ./node_modules/playwright-core
# Short commit for /api/health. Last, so a new commit does not rebuild the layers above.
ARG GIT_COMMIT=
ENV GIT_COMMIT=$GIT_COMMIT
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.js"]
