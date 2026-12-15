# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
#
# better-orca-mcp: the MCP server over Streamable HTTP, plus the pinned Orca CLI as a pure client.
#
# Build arguments (all required; `npm run image:smoke` and CI pass them):
#   APP_VERSION        this package's version, checked against package.json
#   ORCA_VERSION       Orca release version from orca-pin.json
#   ORCA_SHA256_X64    SHA-256 of orca-server-linux-x64.tar.gz from orca-pin.json
#   ORCA_SHA256_ARM64  SHA-256 of orca-server-linux-arm64.tar.gz from orca-pin.json
# Nothing in this file names an Orca version. No secret is a build argument or has a default.
# Base images and the Dockerfile frontend (the syntax line) are pinned by the digest of their
# multi-platform index (linux/amd64 and linux/arm64); the tag names the release the digest was
# read from. A tag that moves upstream changes nothing here: bump the digest and the tag together.

# --- Build: compile the bundle. The JavaScript it produces is the same on every architecture, so
# this stage runs on the build machine's own platform instead of under emulation.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS build
ARG APP_VERSION
WORKDIR /build
COPY package.json package-lock.json ./
RUN test -n "$APP_VERSION" \
  && test "$(node -p 'require("./package.json").version')" = "$APP_VERSION"
RUN npm ci --ignore-scripts --no-audit --no-fund
# orca-pin.json is inlined into the bundle here; the runtime stage does not need it.
COPY tsconfig.json tsup.config.ts orca-pin.json ./
COPY src ./src
RUN npm run build

# --- Production dependencies, installed on the target platform so that any architecture-specific
# package resolves to the right binary. No install scripts run.
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS dependencies
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# --- Orca: download the pinned server tarball for the target architecture, verify its checksum
# against the pin, and unpack it whole. The CLI loads sibling files of the tarball at run time
# (worker entries such as the environment store that `environment add` writes through), so the
# tarball is kept exactly as Orca ships it, including Orca's MIT notice (LICENSE) and Node's
# (runtimes/NODE-LICENSE).
FROM --platform=$BUILDPLATFORM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS orca
ARG TARGETARCH
ARG ORCA_VERSION
ARG ORCA_SHA256_X64
ARG ORCA_SHA256_ARM64
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
  case "$TARGETARCH" in \
    amd64) arch=x64; sum="$ORCA_SHA256_X64" ;; \
    arm64) arch=arm64; sum="$ORCA_SHA256_ARM64" ;; \
    *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
  esac; \
  test -n "$ORCA_VERSION" && test -n "$sum"; \
  file="orca-server-linux-${arch}.tar.gz"; \
  curl -fsSL --retry 3 -o "/tmp/${file}" \
    "https://github.com/stablyai/orca/releases/download/v${ORCA_VERSION}/${file}"; \
  echo "${sum}  /tmp/${file}" | sha256sum -c -; \
  mkdir -p /opt/orca; \
  tar xzf "/tmp/${file}" -C /opt/orca --strip-components=1 --no-same-owner; \
  rm "/tmp/${file}"; \
  test "$(head -n 1 /opt/orca/VERSION)" = "orca ${ORCA_VERSION}"; \
  head -n 1 /opt/orca/LICENSE | grep -qx 'MIT License'

# --- Runtime.
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
ARG APP_VERSION
LABEL org.opencontainers.image.title="better-orca-mcp" \
  org.opencontainers.image.description="MCP server for observing and controlling Orca ADE across every machine you have paired." \
  org.opencontainers.image.source="https://github.com/mswdev/better-orca-mcp" \
  org.opencontainers.image.licenses="MIT" \
  org.opencontainers.image.version="${APP_VERSION}"

# tini is PID 1: it forwards SIGTERM and SIGINT to the server, whose own handlers shut it down,
# and it reaps orphaned processes. The server starts Orca CLI processes and kills them on timeout;
# anything they leave behind is re-parented to PID 1, and Node does not reap children it did not
# start.
# npm, npx, corepack and yarn are removed: nothing in the image installs packages.
# The server runs as a dedicated user with a fixed UID and GID and no home directory. It can
# write only to /data (pairings, audit log, OAuth state; mode 0700) and /tmp, so the other
# world-writable directories of the base image are closed.
RUN apt-get update \
  && apt-get install -y --no-install-recommends tini \
  && rm -rf /var/lib/apt/lists/* /var/log/apt/* /var/log/dpkg.log \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-v* /root/.npm \
  && groupadd --system --gid 10001 orca-mcp \
  && useradd --system --uid 10001 --gid 10001 --no-create-home --home-dir /nonexistent \
    --shell /usr/sbin/nologin orca-mcp \
  && mkdir -p /data \
  && chown 10001:10001 /data \
  && chmod 0700 /data \
  && chmod 0755 /var/tmp /run/lock

COPY --from=orca /opt/orca /opt/orca
RUN ln -s /opt/orca/bin/orca-ide /usr/local/bin/orca-ide

# Everything under /app belongs to root and is read-only for the server.
WORKDIR /app
COPY package.json LICENSE ./
COPY docker/healthcheck.mjs ./healthcheck.mjs
COPY --from=dependencies /build/node_modules ./node_modules
COPY --from=build /build/dist ./dist

ENV NODE_ENV=production \
  MCP_TRANSPORT=http \
  MCP_HTTP_HOST=0.0.0.0 \
  MCP_HTTP_PORT=3000 \
  ORCA_MCP_DATA_DIR=/data \
  ORCA_USER_DATA_PATH=/data/orca \
  ORCA_CLI_PATH=/opt/orca/bin/orca-ide

USER 10001:10001
VOLUME ["/data"]
EXPOSE 3000

# Up and locked: an unauthenticated POST /mcp answers 401. In the explicit unauthenticated mode
# a 2xx answer counts too. The probe sends a Host the server allows. See docker/healthcheck.mjs.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "/app/healthcheck.mjs"]

# Arguments pass through: `docker run <image> --version`, `docker run -i <image> pair add --name <name>`.
ENTRYPOINT ["/usr/bin/tini", "--", "node", "/app/dist/index.js"]
