# syntax=docker/dockerfile:1
# Thumbcode: standalone mobile-first Thumbcode, port 41739.
#
# Prebuilt images (amd64 + arm64), built by GitHub Actions on every release:
#   ghcr.io/anirban-dev/thumbcode:latest   slim: editor + git, curl, ssh, nano
#   ghcr.io/anirban-dev/thumbcode:full     "fat" dev box: + python3/pip/venv,
#                                           build-essential, node/npm, ripgrep,
#                                           jq, vim, htop, sudo
#
#   docker run -d -p 127.0.0.1:41739:41739 \
#     -e PUID=$(id -u) -e PGID=$(id -g) \
#     -v thumbcode-data:/home/node/.thumbcode -v "$PWD":/workspace \
#     ghcr.io/anirban-dev/thumbcode:latest
#
# Build it yourself:  docker build -t thumbcode .              (slim)
#                     docker build --target full -t thumbcode:full .
#
# No Node.js base image: Thumbcode runs on the Node runtime bundled inside
# the editor, so a plain Debian image is enough.

# ---------------------------------------------------------------- base ----
FROM debian:bookworm-slim AS base

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      tini ca-certificates curl git bash procps less openssh-client nano unzip \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/thumbcode
COPY package.json server.js THUMBCODE_EDITOR_VERSION LICENSE ./
COPY scripts ./scripts
COPY public ./public
COPY settings ./settings
COPY thumbcode-extension ./thumbcode-extension

# Downloads the editor for the image's CPU (x64/arm64; armhf gets an older one):
# the version in THUMBCODE_EDITOR_VERSION, or --build-arg THUMBCODE_EDITOR_VERSION=v4.x.y
# CI passes a GitHub token as a build secret (never stored in the image) so
# the GitHub API lookup isn't rate-limited; local builds work without it.
ARG THUMBCODE_EDITOR_VERSION=
RUN --mount=type=secret,id=github_token \
    GITHUB_TOKEN="$(cat /run/secrets/github_token 2>/dev/null || true)" \
    THUMBCODE_EDITOR_VERSION="${THUMBCODE_EDITOR_VERSION:-$(cat THUMBCODE_EDITOR_VERSION)}" bash scripts/fetch-editor.sh \
 && cp -r thumbcode-extension vendor/openvscode-server/extensions/thumbcode
# (The app runs as "node" and can't write here, so the built-in extension is
# put in place now. Updates come from a new image, not from the UI.)

# The "node" user. Its uid/gid can be changed when the container starts with
# -e PUID=... -e PGID=... (see scripts/docker-entrypoint.sh), so one prebuilt
# image works for everyone. The build args are kept for older setups.
ARG PUID=1000
ARG PGID=1000
RUN groupadd -o -g "$PGID" node && useradd -o -m -u "$PUID" -g "$PGID" -s /bin/bash node \
 && mkdir -p /home/node/.thumbcode /workspace \
 && chown -R node:node /home/node /workspace

ENV THUMBCODE_HOST=0.0.0.0 \
    THUMBCODE_UPDATE_VIA="a new image: docker compose pull && docker compose up -d" \
    THUMBCODE_FOLDER=/workspace \
    THUMBCODE_DATA_DIR=/home/node/.thumbcode \
    SHELL=/bin/bash

VOLUME ["/home/node/.thumbcode", "/workspace"]
EXPOSE 41739

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD curl -fsS http://127.0.0.1:41739/__thumbcode/health || exit 1

# tini reaps the processes editor terminals leave behind; the entrypoint
# applies PUID/PGID, fixes volume ownership and then drops to "node".
ENTRYPOINT ["tini", "--", "/opt/thumbcode/scripts/docker-entrypoint.sh"]
CMD ["/opt/thumbcode/vendor/openvscode-server/node", "server.js"]

# ---------------------------------------------------------------- full ----
# A "fat" dev container: common languages and tools ready in the terminal,
# and passwordless sudo so you can apt-get install more.
FROM base AS full
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 python3-pip python3-venv build-essential pkg-config \
      nodejs npm ripgrep fd-find jq zip wget vim htop tree sudo \
      iputils-ping dnsutils locales man-db \
 && rm -rf /var/lib/apt/lists/* \
 && ln -sf /usr/bin/fdfind /usr/local/bin/fd \
 && echo "node ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/node \
 && chmod 0440 /etc/sudoers.d/node \
 && sed -i 's/^# *en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen && locale-gen
ENV LANG=en_US.UTF-8 \
    THUMBCODE_IMAGE=full

# ---------------------------------------------------------------- slim ----
# Last stage = what a plain "docker build ." produces.
FROM base AS slim
ENV THUMBCODE_IMAGE=slim
