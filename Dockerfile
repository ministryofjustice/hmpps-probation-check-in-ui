# syntax=docker/dockerfile:1
# Stage: base image
FROM node:24-alpine AS base

LABEL maintainer="HMPPS Digital Studio <info@digital.justice.gov.uk>"

RUN apk --update-cache upgrade --available \
        && apk --no-cache add tzdata tini \
        && rm -rf /var/cache/apk/*

ENV TZ=Europe/London
RUN ln -snf "/usr/share/zoneinfo/$TZ" /etc/localtime && echo "$TZ" > /etc/timezone

RUN addgroup --gid 2000 --system appgroup && \
        adduser --uid 2000 --system appuser --ingroup appgroup

WORKDIR /app

ARG BUILD_NUMBER
ARG GIT_REF
ARG GIT_BRANCH

# Cache breaking and ensure required build / git args defined
RUN test -n "$BUILD_NUMBER" || (echo "BUILD_NUMBER not set" && false)
RUN test -n "$GIT_REF" || (echo "GIT_REF not set" && false)
RUN test -n "$GIT_BRANCH" || (echo "GIT_BRANCH not set" && false)

# Define env variables for runtime health / info
ENV BUILD_NUMBER=${BUILD_NUMBER}
ENV GIT_REF=${GIT_REF}
ENV GIT_BRANCH=${GIT_BRANCH}

# Stage: build assets
FROM base AS build

ARG BUILD_NUMBER
ARG GIT_REF
ARG GIT_BRANCH

COPY package*.json .allowed-scripts.mjs .npmrc ./
# TEMP: NODE_AUTH_TOKEN is mounted as a BuildKit secret because the internal
# @justiceaiunit/chatbot-widget package lives in JAIU's GitHub Packages and
# needs auth during `npm ci`. When the widget moves to a public / MoJ-scoped
# registry, revert this to a plain `RUN npm run setup` and revert the inlined
# docker build in .github/workflows/pipeline.yml back to docker_build.yml@v2.
RUN --mount=type=secret,id=NODE_AUTH_TOKEN,env=NODE_AUTH_TOKEN \
    NPM_CONFIG_AUDIT=false NPM_CONFIG_FUND=false npm run setup
ENV NODE_ENV='production'

COPY . .
RUN npm run build

RUN npm prune --no-audit --omit=dev

# Stage: copy production assets and dependencies
FROM base

# Package managers (npm, npx, corepack, yarn) are only needed at build time.
# The copies bundled in the node base image carry their own dependency tree
# (undici, brace-expansion, http-cache-semantics, etc.) that package.json
# overrides cannot reach, and which Snyk's image scan reports as
# vulnerabilities. Remove them from the runtime image entirely.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
        /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
        /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

COPY --from=build --chown=appuser:appgroup \
        /app/package.json \
        /app/package-lock.json \
        ./

COPY --from=build --chown=appuser:appgroup \
        /app/dist ./dist

COPY --from=build --chown=appuser:appgroup \
        /app/node_modules ./node_modules

EXPOSE 3000
ENV NODE_ENV='production'
USER 2000

# tini runs as PID 1 and forwards signals to node, which runs directly (no npm,
# shell or bunyan pipe in between). Node as PID 1 would ignore SIGTERM/SIGINT
# whenever no handler is registered (e.g. locally or under docker-compose, where
# APPLICATIONINSIGHTS_CONNECTION_STRING is unset), so `docker stop` would hang
# until SIGKILL. Under tini, node exits on SIGTERM by default, and when telemetry
# is enabled the handler in server/utils/telemetry.ts flushes before exiting.
# Logs are emitted as raw bunyan JSON; pipe them through `bunyan` locally to
# pretty-print. NODE_OPTIONS is read from the environment by node itself.
ENTRYPOINT [ "/sbin/tini", "--" ]
CMD [ "node", "dist/server.js" ]
