#!/usr/bin/env bash
# Downloads the editor engine into vendor/openvscode-server: VS Code built for
# the browser, from Coder's code-server releases (MIT). Only its lib/ (the
# editor and a Node.js runtime, which Thumbcode also runs on) is kept; the
# code-server program around it (login, proxy, updates) isn't used. Nothing
# else needs to be installed. Needs only bash, curl/wget, tar.
#
#   scripts/fetch-editor.sh [dest] [--force]
#   scripts/fetch-editor.sh [dest] --node-only   # only its Node, to start Thumbcode with:
#       for images and read-only installs, where the editor itself is downloaded
#       into the data folder on the first start (scripts/editor-store.js)
#   THUMBCODE_EDITOR_VERSION=v4.151.0 scripts/fetch-editor.sh     # pin a version
#   THUMBCODE_ARCH=arm64 scripts/fetch-editor.sh dest               # another CPU (release builds)
# Release builds and Docker images use the version in THUMBCODE_EDITOR_VERSION.
#
# The folder keeps its old name, and the layout of the engine used before
# (Gitpod's openvscode-server): installed copies find their Node and editor by
# these paths. That engine is still used for v1.x versions, and on 32-bit ARM,
# which code-server has no build for.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="" FORCE=0 NODE_ONLY=0
for a in "$@"; do case "$a" in --force) FORCE=1 ;; --node-only) NODE_ONLY=1 ;; *) DEST="$a" ;; esac; done
DEST="${DEST:-$ROOT/vendor/openvscode-server}"

# Keeps only <folder>/node.
only_node() { find "$1" -mindepth 1 -maxdepth 1 ! -name node -exec rm -rf {} +; }
if [ "$NODE_ONLY" = 1 ] && [ -x "$DEST/node" ]; then   # (a release bundle brought the whole editor)
  only_node "$DEST"; echo "Kept only the editor's Node; the editor is downloaded on the first start"; exit 0
fi

# In GitHub Actions, GITHUB_TOKEN avoids the API's low anonymous rate limit.
fetch() {
  local auth=()
  [ -n "${GITHUB_TOKEN:-}" ] && [[ "$*" == *api.github.com* ]] && auth=(-H "authorization: Bearer $GITHUB_TOKEN")
  if command -v curl >/dev/null; then curl -fsSL ${auth[@]+"${auth[@]}"} "$@"; else wget -qO- "${@: -1}"; fi
}

[ -n "${THUMBCODE_ARCH:-}" ] || [ "$(uname -s)" = Linux ] || { echo "the editor has Linux builds only" >&2; exit 1; }
case "${THUMBCODE_ARCH:-$(uname -m)}" in
  x86_64|amd64|x64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; armv7l|armv7*|armhf) ARCH=armhf ;;
  *) echo "unsupported CPU: ${THUMBCODE_ARCH:-$(uname -m)}" >&2; exit 1 ;;
esac

want="${THUMBCODE_EDITOR_VERSION:-}"; want="${want#v}"
NAME=code-server REPO=coder/code-server PREFIX=v CPU="$ARCH"
[ "$ARCH" = x64 ] && CPU=amd64
if [ "$ARCH" = armhf ] || [[ "$want" == 1.* ]]; then
  [[ "$want" == 1.* ]] || want=1.109.5
  NAME=openvscode-server REPO=gitpod-io/openvscode-server PREFIX=openvscode-server-v CPU="$ARCH"
fi

current="$(cat "$DEST/.thumbcode-version" 2>/dev/null || true)"
if [ -n "$want" ]; then
  # A known version needs no lookup: GitHub's API allows only 60 requests an
  # hour per address, which shared ones (CI, offices, clouds) use up.
  version="v$want"
  url="https://github.com/$REPO/releases/download/$PREFIX$want/$NAME-$([ "$NAME" = code-server ] || echo v)$want-linux-$CPU.tar.gz"
elif ! rel="$(fetch -H 'accept: application/vnd.github+json' "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null)"; then
  if [ -n "$current" ] && [ -x "$DEST/node" ]; then
    echo "Could not check for updates; keeping the editor at $current"; exit 0
  fi
  echo "Could not reach GitHub to download the editor ($NAME)" >&2; exit 1
else
  tag="$(printf '%s' "$rel" | grep -o '"tag_name": *"[^"]*"' | head -1 | sed 's/.*"\([^"]*\)"$/\1/')"
  url="$(printf '%s' "$rel" | grep -o '"browser_download_url": *"[^"]*-linux-'"$CPU"'\.tar\.gz"' | head -1 | sed 's/.*"\(https[^"]*\)"$/\1/')"
  version="v${tag##*v}"
fi
[ -n "$url" ] && [ "$version" != v ] || { echo "No $NAME build found for linux-$ARCH" >&2; exit 1; }

if [ "$current" = "$version" ] && [ "$FORCE" = 0 ] && [ -x "$DEST/node" ]; then
  echo "The editor ($NAME $version) is already installed"; exit 0
fi

echo "Downloading the editor: $NAME $version (linux-$ARCH)…"
STAGE="$DEST.staging"
rm -rf "$STAGE" "$STAGE.full"; mkdir -p "$STAGE"
trap 'rm -rf "$STAGE" "$STAGE.full"' EXIT
no_download() { echo "Could not download $url" >&2; exit 1; }
if [ "$NAME" = code-server ]; then
  mkdir -p "$STAGE.full"
  fetch "$url" | tar -xz -C "$STAGE.full" --strip-components=1 || no_download
  rmdir "$STAGE"; mv "$STAGE.full/lib/vscode" "$STAGE"
  mv "$STAGE.full/lib/node" "$STAGE/node"
  mv "$STAGE.full/LICENSE" "$STAGE.full/ThirdPartyNotices.txt" "$STAGE/"
  rm -rf "$STAGE.full"
  mv "$STAGE/bin/code-server-oss" "$STAGE/bin/openvscode-server"
  # The terminal's `code` command: its Node is in our layout's place.
  sed -i 's#\$ROOT/lib/node#$VSROOT/node#' "$STAGE/bin/remote-cli/code-server"
  for c in code openvscode-server; do ln -sf code-server "$STAGE/bin/remote-cli/$c"; done
else
  fetch "$url" | tar -xz -C "$STAGE" --strip-components=1 || no_download
fi
[ -x "$STAGE/node" ] && [ -x "$STAGE/bin/openvscode-server" ] && [ -f "$STAGE/out/server-main.js" ] || { echo "$NAME $version has an unexpected layout; nothing was changed" >&2; exit 1; }
if [ "$NODE_ONLY" = 1 ]; then
  only_node "$STAGE"
  rm -rf "$DEST"; mv "$STAGE" "$DEST"; trap - EXIT
  echo "Installed Node from $NAME $version; the editor is downloaded on the first start"; exit 0
fi
echo "$version" > "$STAGE/.thumbcode-version"
# Serve webviews from this server instead of Microsoft's CDN (uses the bundled node).
# (A build for another CPU can't run here: then any local node does it.)
NODE="$STAGE/node"
"$NODE" -e 0 2>/dev/null || NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "can't run $STAGE/node (other CPU?) and no node on PATH to patch with" >&2; exit 1; }
"$NODE" "$ROOT/scripts/patch-webview.js" "$STAGE"
rm -rf "$DEST"; mv "$STAGE" "$DEST"; trap - EXIT
echo "Installed the editor: $NAME $version"
