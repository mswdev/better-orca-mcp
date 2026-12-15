# Integration harness images. Built only by integration/run.sh; never published.
# The Orca version and tarball checksums arrive as build arguments read from orca-pin.json.
# Base images are pinned by the digest of their multi-platform index (linux/amd64 and
# linux/arm64); the tag names the release the digest was read from. A tag that moves upstream
# changes nothing here: bump the digest and the tag together.

# --- Download the pinned Orca server tarball for the build architecture and verify it.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS orca-fetch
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
  tar xzf "/tmp/${file}" -C /opt/orca --strip-components=1; \
  rm "/tmp/${file}"; \
  test "$(head -n 1 /opt/orca/VERSION)" = "orca ${ORCA_VERSION}"

# --- Orca's headless server with a small seeded git project.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS server
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git procps \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --create-home --uid 1000 orca \
  && mkdir -p /pairing && chown orca:orca /pairing && chmod 0700 /pairing
COPY --from=orca-fetch /opt/orca /opt/orca
COPY integration/server/entrypoint.sh /usr/local/bin/orca-harness-server
RUN ln -s /opt/orca/bin/orca-ide /usr/local/bin/orca-ide
# Stub agents (integration/agents): `claude` on PATH, run by Orca's bundled Node through a link
# named `claude`. A profile settings seed turns session search on before the first `serve`.
COPY integration/agents/claude /usr/local/bin/claude
COPY integration/agents/terminal-agent.ts integration/agents/chat-agent.ts /opt/agent-stubs/
# The stubs refuse to run unless both the variable and the file below are present.
RUN mkdir /opt/agent-stubs/bin \
  && ln -s /opt/orca/runtimes/node-*/bin/node /opt/agent-stubs/bin/claude \
  && /opt/agent-stubs/bin/claude --version \
  && touch /etc/better-orca-mcp-harness-server \
  && install -d -o orca -g orca -m 0700 /home/orca/orca-data /home/orca/orca-data/profiles \
    /home/orca/orca-data/profiles/local-default
COPY --chown=orca:orca integration/agents/session-search-seed.json \
  /home/orca/orca-data/profiles/local-default/orca-data.json
USER orca
ENV ORCA_USER_DATA_PATH=/home/orca/orca-data \
  BETTER_ORCA_MCP_HARNESS_SERVER=1
ENTRYPOINT ["/usr/local/bin/orca-harness-server"]

# --- Pure Orca client (CLI only) plus this repository, where integration tests run.
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS runner
COPY --from=orca-fetch /opt/orca /opt/orca
# /run/image-secrets is the image suite's token volume: owned by node here, so a fresh volume
# mounted on it is too, and the runner can write the tokens the product containers read.
RUN mkdir -p /pairing /data /workspace /run/image-secrets \
  && chown node:node /pairing /data /workspace /run/image-secrets && chmod 0700 /data \
  && touch /etc/better-orca-mcp-integration-runner
WORKDIR /workspace
COPY --chown=node:node package.json package-lock.json ./
USER node
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY --chown=node:node . .
ENV ORCA_USER_DATA_PATH=/data/orca \
  ORCA_CLI_PATH=/opt/orca/bin/orca-ide \
  BETTER_ORCA_MCP_INTEGRATION_RUNNER=1
CMD ["sleep", "infinity"]
