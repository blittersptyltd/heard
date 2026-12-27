FROM node:22-bookworm-slim AS build
WORKDIR /srv/heard
RUN npm install -g pnpm@11.21.0
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/config/package.json packages/config/tsconfig.base.json packages/config/
COPY packages/core/package.json packages/core/
COPY apps/web/package.json apps/web/
RUN pnpm install --filter web... --frozen-lockfile
COPY packages/core/test/fixtures packages/core/test/fixtures
COPY packages/core/src packages/core/src
COPY packages/core/tsconfig*.json packages/core/
COPY apps/web/next.config.ts apps/web/postcss.config.mjs apps/web/tsconfig.json apps/web/
COPY apps/web/public apps/web/public
COPY apps/web/src apps/web/src
ARG HEARD_DOMAIN
ARG NEXT_PUBLIC_VAPID_PUBLIC_KEY
ARG HEARD_MATRIX_URL=https://matrix.${HEARD_DOMAIN}
ENV NEXT_PUBLIC_SERVER_NAME=$HEARD_DOMAIN NEXT_PUBLIC_HOMESERVER_URL=$HEARD_MATRIX_URL NEXT_TELEMETRY_DISABLED=1 HEARD_STANDALONE=true
RUN test -n "$HEARD_DOMAIN" && pnpm --filter @heard/core build && pnpm --filter web build
FROM node:22-bookworm-slim AS runtime
WORKDIR /srv/heard
COPY --from=build --chown=node:node /srv/heard/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /srv/heard/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /srv/heard/apps/web/public ./apps/web/public
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
USER node
CMD ["node","apps/web/server.js"]
