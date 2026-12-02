# syntax=docker/dockerfile:1.7
#
# One image for every process (planner, worker, ops-api, CLIs) and for the mock internal API:
# the compose file picks the command. A single image means a single build and a single set of
# production dependencies to audit (R36).
#
# The mock API lives in tools/, which tsconfig.build.json does not compile on purpose (tools are
# not part of the shipped product). Instead of running it with tsx in a dev-only image, it gets
# its own tsconfig (tsconfig.tools.json -> dist-tools/): it is compiled by the same `tsc` in the
# same build stage, runs on plain `node` like everything else, and needs no dev dependencies at
# runtime. The mock is deliberately self-contained (it imports nothing from src/), so the two
# compilations are independent.

# Base image pinned to an exact version and the multi-arch index digest (R36): the tag stays
# readable, the digest makes the build reproducible. Written out in both FROM lines, not through an
# ARG, because Dependabot's docker updater only bumps literal FROM references.
FROM node:22.23.5-alpine3.24@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS base
# pnpm comes from the "packageManager" field of package.json, so the version is pinned in one place.
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.json tsconfig.build.json tsconfig.tools.json ./
COPY src ./src
COPY tools/mock-internal-api ./tools/mock-internal-api
RUN pnpm exec tsc -p tsconfig.build.json && pnpm exec tsc -p tsconfig.tools.json

FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

FROM node:22.23.5-alpine3.24@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/dist-tools ./dist-tools
COPY --chown=node:node package.json ./
# Never root (R36).
USER node
# Build metadata, declared last so a new version or commit does not invalidate the layers above.
# The app reads APP_VERSION and GIT_SHA to report its version in logs and in /health/live.
ARG APP_VERSION=dev
ARG GIT_SHA=unknown
ENV APP_VERSION=$APP_VERSION GIT_SHA=$GIT_SHA
LABEL org.opencontainers.image.title="tapi-dispatcher" \
      org.opencontainers.image.description="Daily dispatcher: one API call per catalog record per business day" \
      org.opencontainers.image.version=$APP_VERSION \
      org.opencontainers.image.revision=$GIT_SHA
# No image-level HEALTHCHECK on purpose: this one image runs several processes and each has its own
# check (compose.yaml locally, the task definition on ECS, which ignores the Dockerfile HEALTHCHECK).
# The memory limit is set per task with NODE_OPTIONS=--max-old-space-size (about 75% of the
# container memory), not in the image. With a read-only root filesystem, /tmp must be a writable
# tmpfs: the worker and planner write their heartbeat files there.
# Overridden per service in compose.yaml.
CMD ["node", "dist/entrypoints/worker/main.js"]
