# syntax=docker/dockerfile:1
# VS Code Mobile: standalone mobile-first VS Code, port 41739.
#
# Prebuilt images (amd64 + arm64), built by GitHub Actions on every release:
#   ghcr.io/anirban-dev/vs-code-mobile:latest   slim: VS Code + git, curl, ssh, nano
#   ghcr.io/anirban-dev/vs-code-mobile:full     "fat" dev box: + python3/pip/venv,
#                                           build-essential, node/npm, ripgrep,
#                                           jq, vim, htop, sudo
#
#   docker run -d -p 127.0.0.1:41739:41739 \
#     -e PUID=$(id -u) -e PGID=$(id -g) \
#     -v vscode-mobile-data:/home/node/.vscode-mobile -v "$PWD":/workspace \
#     ghcr.io/anirban-dev/vs-code-mobile:latest
#
# Build it yourself:  docker build -t vscode-mobile .              (slim)
#                     docker build --target full -t vscode-mobile:full .
#
# No Node.js base image: VS Code Mobile runs on the Node runtime bundled inside
# openvscode-server, so a plain Debian image is enough.

# ---------------------------------------------------------------- base ----
FROM debian:bookworm-slim AS base

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      tini ca-certificates curl git bash procps less openssh-client nano unzip \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/vscode-mobile
COPY package.json server.js VSCODE_VERSION ./
COPY scripts ./scripts
COPY public ./public
COPY settings ./settings
COPY vscode-extension ./vscode-extension

# Downloads openvscode-server for the image's CPU (x64/arm64/armhf): the
# version in VSCODE_VERSION, or --build-arg VSCODE_MOBILE_VSCODE_VERSION=v1.x.y
# CI passes a GitHub token as a build secret (never stored in the image) so
# the GitHub API lookup isn't rate-limited; local builds work without it.
ARG VSCODE_MOBILE_VSCODE_VERSION=
RUN --mount=type=secret,id=github_token \
    GITHUB_TOKEN="$(cat /run/secrets/github_token 2>/dev/null || true)" \
    VSCODE_MOBILE_VSCODE_VERSION="${VSCODE_MOBILE_VSCODE_VERSION:-$(cat VSCODE_VERSION)}" bash scripts/fetch-vscode.sh \
 && cp -r vscode-extension vendor/openvscode-server/extensions/vscode-mobile
# (The app runs as "node" and can't write here, so the built-in extension is
# put in place now. Updates come from a new image, not from the UI.)

# The "node" user. Its uid/gid can be changed when the container starts with
# -e PUID=... -e PGID=... (see scripts/docker-entrypoint.sh), so one prebuilt
# image works for everyone. The build args are kept for older setups.
ARG PUID=1000
ARG PGID=1000
RUN groupadd -o -g "$PGID" node && useradd -o -m -u "$PUID" -g "$PGID" -s /bin/bash node \
 && mkdir -p /home/node/.vscode-mobile /workspace \
 && chown -R node:node /home/node /workspace

ENV VSCODE_MOBILE_HOST=0.0.0.0 \
    VSCODE_MOBILE_UPDATE_VIA="a new image: docker compose pull && docker compose up -d" \
    VSCODE_MOBILE_FOLDER=/workspace \
    VSCODE_MOBILE_DATA_DIR=/home/node/.vscode-mobile \
    SHELL=/bin/bash

VOLUME ["/home/node/.vscode-mobile", "/workspace"]
EXPOSE 41739

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD curl -fsS http://127.0.0.1:41739/__vscode-mobile/health || exit 1

# tini reaps the processes VS Code terminals leave behind; the entrypoint
# applies PUID/PGID, fixes volume ownership and then drops to "node".
ENTRYPOINT ["tini", "--", "/opt/vscode-mobile/scripts/docker-entrypoint.sh"]
CMD ["/opt/vscode-mobile/vendor/openvscode-server/node", "server.js"]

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
    VSCODE_MOBILE_IMAGE=full

# ---------------------------------------------------------------- slim ----
# Last stage = what a plain "docker build ." produces.
FROM base AS slim
ENV VSCODE_MOBILE_IMAGE=slim
