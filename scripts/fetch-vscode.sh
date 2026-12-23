#!/usr/bin/env bash
# Downloads openvscode-server (open-source VS Code server, MIT, by Gitpod).
# It ships its own Node.js runtime (<dest>/node), which VS Code Mobile also runs
# on, so nothing else needs to be installed. Needs only bash, curl/wget, tar.
#
#   scripts/fetch-vscode.sh [dest] [--force]
#   VSCODE_MOBILE_VSCODE_VERSION=v1.109.5 scripts/fetch-vscode.sh     # pin a version
#   VSCODE_MOBILE_ARCH=arm64 scripts/fetch-vscode.sh dest               # another CPU (release builds)
# Release builds and Docker images use the version in VSCODE_VERSION.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="" FORCE=0
for a in "$@"; do case "$a" in --force) FORCE=1 ;; *) DEST="$a" ;; esac; done
DEST="${DEST:-$ROOT/vendor/openvscode-server}"

# In GitHub Actions, GITHUB_TOKEN avoids the API's low anonymous rate limit.
fetch() {
  local auth=()
  [ -n "${GITHUB_TOKEN:-}" ] && [[ "$*" == *api.github.com* ]] && auth=(-H "authorization: Bearer $GITHUB_TOKEN")
  if command -v curl >/dev/null; then curl -fsSL ${auth[@]+"${auth[@]}"} "$@"; else wget -qO- "$@"; fi
}

[ -n "${VSCODE_MOBILE_ARCH:-}" ] || [ "$(uname -s)" = Linux ] || { echo "openvscode-server has Linux builds only" >&2; exit 1; }
case "${VSCODE_MOBILE_ARCH:-$(uname -m)}" in
  x86_64|amd64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; armv7l|armv7*) ARCH=armhf ;;
  armhf) ARCH=armhf ;; x64) ARCH=x64 ;;
  *) echo "unsupported CPU: ${VSCODE_MOBILE_ARCH:-$(uname -m)}" >&2; exit 1 ;;
esac

if [ -n "${VSCODE_MOBILE_VSCODE_VERSION:-}" ]; then
  api="https://api.github.com/repos/gitpod-io/openvscode-server/releases/tags/openvscode-server-${VSCODE_MOBILE_VSCODE_VERSION}"
else
  api="https://api.github.com/repos/gitpod-io/openvscode-server/releases/latest"
fi

current="$(cat "$DEST/.vscode-mobile-version" 2>/dev/null || true)"
if ! rel="$(fetch -H 'accept: application/vnd.github+json' "$api" 2>/dev/null)"; then
  if [ -n "$current" ] && [ -x "$DEST/node" ]; then
    echo "Could not check for updates; keeping openvscode-server $current"; exit 0
  fi
  echo "Could not reach GitHub to download openvscode-server" >&2; exit 1
fi
tag="$(printf '%s' "$rel" | grep -o '"tag_name": *"[^"]*"' | head -1 | sed 's/.*"\(openvscode-server-\)\{0,1\}\([^"]*\)"$/\2/')"
url="$(printf '%s' "$rel" | grep -o '"browser_download_url": *"[^"]*-linux-'"$ARCH"'\.tar\.gz"' | head -1 | sed 's/.*"\(https[^"]*\)"$/\1/')"
version="${tag#openvscode-server-}"
[ -n "$url" ] && [ -n "$version" ] || { echo "No openvscode-server build found for linux-$ARCH" >&2; exit 1; }

if [ "$current" = "$version" ] && [ "$FORCE" = 0 ] && [ -x "$DEST/node" ]; then
  echo "openvscode-server $version already installed"; exit 0
fi

echo "Downloading openvscode-server $version (linux-$ARCH)…"
STAGE="$DEST.staging"
rm -rf "$STAGE"; mkdir -p "$STAGE"
trap 'rm -rf "$STAGE"' EXIT
fetch "$url" | tar -xz -C "$STAGE" --strip-components=1
echo "$version" > "$STAGE/.vscode-mobile-version"
# Serve webviews from this server instead of Microsoft's CDN (uses the bundled node).
# (A build for another CPU can't run here: then any local node does it.)
NODE="$STAGE/node"
"$NODE" -e 0 2>/dev/null || NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "can't run $STAGE/node (other CPU?) and no node on PATH to patch with" >&2; exit 1; }
"$NODE" "$ROOT/scripts/patch-webview.js" "$STAGE"
rm -rf "$DEST"; mv "$STAGE" "$DEST"; trap - EXIT
echo "Installed openvscode-server $version"
