#!/usr/bin/env bash
# Builds the release bundles: one ready-to-run tarball per CPU, with the VS
# Code server (and its Node runtime) already inside, patched, and with
# Thumbcode's built-in extension in place. install.sh downloads these from
# GitHub Releases, so installing needs no git and no second download.
#
#   scripts/build-dist.sh                 # x64 arm64 armhf
#   scripts/build-dist.sh arm64           # just one
#
# Output in dist/: thumbcode-linux-<arch>.tar.gz and SHA256SUMS. Each tarball
# holds one folder, thumbcode/. The editor version comes from THUMBCODE_EDITOR_VERSION
# (override with THUMBCODE_EDITOR_VERSION). Building for another CPU works: the
# webview patch then runs with the node on PATH.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ARCHES=("$@"); [ ${#ARCHES[@]} -gt 0 ] || ARCHES=(x64 arm64 armhf)
EDITOR_VERSION="${THUMBCODE_EDITOR_VERSION:-$(cat THUMBCODE_EDITOR_VERSION)}"
VERSION="$(grep -o '"version": *"[^"]*"' package.json | head -1 | cut -d'"' -f4)"
# The files an installed copy has: the same list install.sh uses.
FILES="$(sed -n 's/^FILES="\(.*\)"$/\1/p' install.sh)"
[ -n "$FILES" ] || { echo "FILES= not found in install.sh" >&2; exit 1; }

mkdir -p dist
for arch in "${ARCHES[@]}"; do
  echo "==> thumbcode $VERSION, Thumbcode editor $EDITOR_VERSION, linux-$arch"
  stage="dist/stage-$arch/thumbcode"
  rm -rf "dist/stage-$arch"; mkdir -p "$stage"
  for f in $FILES; do [ -e "$f" ] && cp -a "$f" "$stage/"; done
  THUMBCODE_ARCH="$arch" THUMBCODE_EDITOR_VERSION="$EDITOR_VERSION" bash scripts/fetch-editor.sh "$stage/vendor/openvscode-server"
  cp -r thumbcode-extension "$stage/vendor/openvscode-server/extensions/thumbcode"
  chmod +x "$stage/bin/thumbcode" "$stage/install.sh" "$stage/scripts/"*.sh
  tar -C "dist/stage-$arch" --owner=0 --group=0 -czf "dist/thumbcode-linux-$arch.tar.gz" thumbcode
  rm -rf "dist/stage-$arch"
  echo "    dist/thumbcode-linux-$arch.tar.gz ($(du -h "dist/thumbcode-linux-$arch.tar.gz" | cut -f1))"
done
(cd dist && sha256sum thumbcode-linux-*.tar.gz > SHA256SUMS)
echo "==> dist/SHA256SUMS"
