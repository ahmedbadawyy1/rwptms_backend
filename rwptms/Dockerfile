FROM node:22-bookworm-slim AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="${PNPM_HOME}:${PATH}"

RUN corepack enable && corepack prepare pnpm@9.0.0 --activate
# Avoid interactive Corepack download when `docker compose run migrations` invokes pnpm
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app

FROM base AS deps

COPY package.json pnpm-lock.yaml nest-cli.json ./
COPY tsconfig.json tsconfig.build.json tsconfig.runtime.json tsconfig.typeorm.json ./
COPY apps ./apps
COPY libs ./libs
COPY scripts ./scripts

RUN pnpm install --frozen-lockfile

FROM deps AS build

RUN pnpm build
# Nest emits dist/apps/<app>/src/main.js. Older compose used `node dist/apps/<app>/main`.
# Symlink main.js -> src/main.js so both paths work until every deploy has updated compose.
RUN set -e; \
  for mainjs in dist/apps/*/src/main.js; do \
    [ -f "$mainjs" ] || continue; \
    appdir=$(dirname "$(dirname "$mainjs")"); \
    ln -sf src/main.js "$appdir/main.js"; \
  done

FROM base AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/package.json ./package.json
COPY --from=deps /app/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=deps /app/nest-cli.json ./nest-cli.json
COPY --from=deps /app/tsconfig.json ./tsconfig.json
COPY --from=deps /app/tsconfig.build.json ./tsconfig.build.json
COPY --from=deps /app/tsconfig.runtime.json ./tsconfig.runtime.json
COPY --from=deps /app/tsconfig.typeorm.json ./tsconfig.typeorm.json
COPY --from=deps /app/apps ./apps
COPY --from=deps /app/libs ./libs
COPY --from=deps /app/scripts ./scripts
COPY --from=build /app/dist ./dist

CMD ["node", "dist/apps/gateway/src/main"]
