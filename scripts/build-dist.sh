#!/usr/bin/env bash
# Builds the release bundles: one ready-to-run tarball per CPU, with the VS
# Code server (and its Node runtime) already inside, patched, and with
# VS Code Mobile's built-in extension in place. install.sh downloads these from
# GitHub Releases, so installing needs no git and no second download.
#
#   scripts/build-dist.sh                 # x64 arm64 armhf
#   scripts/build-dist.sh arm64           # just one
#
# Output in dist/: vs-code-mobile-linux-<arch>.tar.gz and SHA256SUMS. Each tarball
# holds one folder, vscode-mobile/. The VS Code version comes from VSCODE_VERSION
# (override with VSCODE_MOBILE_VSCODE_VERSION). Building for another CPU works: the
# webview patch then runs with the node on PATH.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ARCHES=("$@"); [ ${#ARCHES[@]} -gt 0 ] || ARCHES=(x64 arm64 armhf)
VSCODE="${VSCODE_MOBILE_VSCODE_VERSION:-$(cat VSCODE_VERSION)}"
VERSION="$(grep -o '"version": *"[^"]*"' package.json | head -1 | cut -d'"' -f4)"
# The files an installed copy has: the same list install.sh uses.
FILES="$(sed -n 's/^FILES="\(.*\)"$/\1/p' install.sh)"
[ -n "$FILES" ] || { echo "FILES= not found in install.sh" >&2; exit 1; }

mkdir -p dist
for arch in "${ARCHES[@]}"; do
  echo "==> vscode-mobile $VERSION, VS Code $VSCODE, linux-$arch"
  stage="dist/stage-$arch/vscode-mobile"
  rm -rf "dist/stage-$arch"; mkdir -p "$stage"
  for f in $FILES; do [ -e "$f" ] && cp -a "$f" "$stage/"; done
  VSCODE_MOBILE_ARCH="$arch" VSCODE_MOBILE_VSCODE_VERSION="$VSCODE" bash scripts/fetch-vscode.sh "$stage/vendor/openvscode-server"
  cp -r vscode-extension "$stage/vendor/openvscode-server/extensions/vscode-mobile"
  chmod +x "$stage/bin/vscode-mobile" "$stage/install.sh" "$stage/scripts/"*.sh
  tar -C "dist/stage-$arch" --owner=0 --group=0 -czf "dist/vs-code-mobile-linux-$arch.tar.gz" vscode-mobile
  rm -rf "dist/stage-$arch"
  echo "    dist/vs-code-mobile-linux-$arch.tar.gz ($(du -h "dist/vs-code-mobile-linux-$arch.tar.gz" | cut -f1))"
done
(cd dist && sha256sum vs-code-mobile-linux-*.tar.gz > SHA256SUMS)
echo "==> dist/SHA256SUMS"
