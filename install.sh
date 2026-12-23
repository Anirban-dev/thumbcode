#!/usr/bin/env bash
# VS Code Mobile installer — mobile-first VS Code.
#
#   From a checkout:   ./install.sh                 install or update
#                      ./install.sh --no-start      install, don't start
#
#   Uninstall: in VS Code Mobile open the menu (☰) → Uninstall…  (or: vscode-mobile uninstall)
#   Remote:            curl -fsSL https://raw.githubusercontent.com/Anirban-dev/vs-code-mobile/main/install.sh | bash
#                      Downloads the latest release bundle for this CPU (VS Code included).
#                      A specific release: curl … | VSCODE_MOBILE_VERSION=v1.2.0 bash
#
# Installs everything under ~/.local, like opencode and other CLI tools, so it
# survives rebuilds of a fat dev container where ~/.local is a mounted volume:
#   ~/.local/lib/vscode-mobile      app + bundled VS Code server (openvscode-server)
#   ~/.local/share/vscode-mobile    your settings, extensions, logs
#   ~/.local/bin/vscode-mobile      the command
#
# Fully standalone: needs only bash, curl (or wget) and tar. No Node.js, npm or
# build step; VS Code Mobile runs on the Node runtime bundled inside the VS Code server.
#
# Options (env vars):
#   VSCODE_MOBILE_VERSION  release to install, e.g. v1.2.0 (default: the latest release)
#   VSCODE_MOBILE_SOURCE   install from elsewhere instead of a release: a local folder,
#                   a git URL or a .tar.gz URL ("release" = the default)
#   VSCODE_MOBILE_REPO     git URL for remote installs (default: github.com/Anirban-dev/vs-code-mobile)
#   VSCODE_MOBILE_BRANCH   branch to install when git is missing (default: main)
#   VSCODE_MOBILE_PREFIX   install prefix (default ~/.local)
#   VSCODE_MOBILE_NO_START=1  don't start it after installing
set -euo pipefail

NO_START="${VSCODE_MOBILE_NO_START:-0}"
for a in "$@"; do
  case "$a" in
    --no-start) NO_START=1 ;;
    --uninstall|uninstall)
      exec "${VSCODE_MOBILE_PREFIX:-$HOME/.local}/bin/vscode-mobile" uninstall ;;
    -h|--help) sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $a (try --help)"; exit 1 ;;
  esac
done

VSCODE_MOBILE_GITHUB="${VSCODE_MOBILE_GITHUB:-Anirban-dev/vs-code-mobile}"   # GitHub owner/repo of releases
VSCODE_MOBILE_REPO="${VSCODE_MOBILE_REPO:-https://github.com/$VSCODE_MOBILE_GITHUB.git}"
PREFIX="${VSCODE_MOBILE_PREFIX:-$HOME/.local}"
APP="$PREFIX/lib/vscode-mobile"
BIN="$PREFIX/bin"
DATA="${VSCODE_MOBILE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/vscode-mobile}"

if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; D=$'\e[2m'; N=$'\e[0m'; else B= G= Y= R= D= N=; fi
step() { echo; echo "${B}==>${N} ${B}$*${N}"; }
info() { echo "  ${G}✓${N} $*"; }
warn() { echo "  ${Y}!${N} $*"; }
die()  { echo "  ${R}✗${N} $*" >&2; exit 1; }
fetch() { if command -v curl >/dev/null; then curl -fsSL "$1"; else wget -qO- "$1"; fi; }

echo "${B}VS Code Mobile installer${N} ${D}— mobile-first VS Code${N}"

# ---------------------------------------------------------------- platform
[ "$(uname -s)" = Linux ] || die "Linux only (openvscode-server has Linux builds only)"
case "$(uname -m)" in
  x86_64|amd64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; armv7*) ARCH=armhf ;;
  *) die "unsupported CPU: $(uname -m) (VS Code server builds: x64, arm64, armhf)" ;;
esac
command -v tar >/dev/null || die "tar is required"
command -v curl >/dev/null || command -v wget >/dev/null || die "curl or wget is required"

# ---------------------------------------------------------------- persistence
step "Checking where files will live"
mkdir -p "$PREFIX" "$BIN"
persistent() { local t; t="$(findmnt -no TARGET -T "$1" 2>/dev/null || echo /)"; [ "$t" != "/" ] && echo "$t"; }
if m="$(persistent "$PREFIX")"; then
  info "$PREFIX is on mounted volume ${B}$m${N} — survives container rebuilds"
else
  warn "$PREFIX is not on a mounted volume. In a container it is lost on rebuild."
  warn "Mount a volume at ~/.local (or set VSCODE_MOBILE_PREFIX to a mounted folder)."
fi

# ---------------------------------------------------------------- source
step "Getting VS Code Mobile"
SRC="${VSCODE_MOBILE_SOURCE:-}"
if [ -z "$SRC" ]; then
  here="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" 2>/dev/null && pwd || true)"
  if [ -n "$here" ] && [ -f "$here/server.js" ] && [ -f "$here/bin/vscode-mobile" ]; then SRC="$here"
  else SRC=release; fi
fi

STAGE="$APP.new"
rm -rf "$STAGE"; mkdir -p "$STAGE"
# on any failure: give the old install its VS Code back and drop the half-built copy
cleanup() { [ -d "$STAGE/vendor" ] && [ -d "$APP" ] && [ ! -d "$APP/vendor" ] && mv "$STAGE/vendor" "$APP/vendor"; rm -rf "$STAGE" "$STAGE.git" "$STAGE.tgz"; }
trap 'cleanup; echo "  ${R}✗${N} install failed — nothing was changed" >&2' ERR
# Top-level paths an installed copy has (scripts/build-dist.sh reads this line too).
FILES="server.js package.json install.sh bin public settings scripts docs deploy Dockerfile .dockerignore vscode-mobile.service README.md llms.txt vscode-extension"
# The release bundle: everything, VS Code included, for this CPU.
if [ "$SRC" = release ]; then
  if [ -n "${VSCODE_MOBILE_VERSION:-}" ]; then url="https://github.com/$VSCODE_MOBILE_GITHUB/releases/download/v${VSCODE_MOBILE_VERSION#v}/vs-code-mobile-linux-$ARCH.tar.gz"
  else url="https://github.com/$VSCODE_MOBILE_GITHUB/releases/latest/download/vs-code-mobile-linux-$ARCH.tar.gz"; fi
  if fetch "$url" > "$STAGE.tgz" 2>/dev/null && tar -tzf "$STAGE.tgz" vscode-mobile/server.js >/dev/null 2>&1; then
    tar -xzf "$STAGE.tgz" -C "$STAGE" --strip-components=1; rm -f "$STAGE.tgz"
    info "downloaded $url"
  else
    rm -f "$STAGE.tgz"
    [ -z "${VSCODE_MOBILE_VERSION:-}" ] || die "release $VSCODE_MOBILE_VERSION not found for linux-$ARCH ($url)"
    warn "no release bundle found; installing from the source instead ($VSCODE_MOBILE_REPO)"
    SRC="$VSCODE_MOBILE_REPO"
  fi
fi
if [ "$SRC" = release ]; then :
elif [ -d "$SRC" ]; then
  SRC="$(cd "$SRC" && pwd)"
  [ "$SRC" = "$APP" ] && die "can't install from the installed copy itself; use vscode-mobile update"
  for f in $FILES; do [ -e "$SRC/$f" ] && cp -a "$SRC/$f" "$STAGE/"; done
  info "copied from $SRC"
fi
# No git? GitHub also serves each branch as a tarball (only bash, curl and tar needed).
if [ ! -d "$SRC" ] && ! command -v git >/dev/null && [[ "$SRC" =~ ^https://github\.com/([^/]+)/([^/]+)$ ]]; then
  SRC="https://codeload.github.com/${BASH_REMATCH[1]}/${BASH_REMATCH[2]%.git}/tar.gz/refs/heads/${VSCODE_MOBILE_BRANCH:-main}"
fi
if [ "$SRC" = release ] || [ -d "$SRC" ]; then :
elif [ -f "$SRC" ]; then   # a downloaded bundle or tarball on disk
  SRC="$(cd "$(dirname "$SRC")" && pwd)/$(basename "$SRC")"
  tar -xzf "$SRC" -C "$STAGE" --strip-components=1
  info "unpacked $SRC"
elif [[ "$SRC" == *.tar.gz || "$SRC" == *.tgz || "$SRC" == https://codeload.github.com/* ]]; then
  fetch "$SRC" | tar -xz -C "$STAGE" --strip-components=1
  info "downloaded $SRC"
else
  command -v git >/dev/null || die "git is required to install from $SRC"
  git clone --quiet --depth 1 "$SRC" "$STAGE.git"
  for f in $FILES; do [ -e "$STAGE.git/$f" ] && cp -a "$STAGE.git/$f" "$STAGE/"; done
  rm -rf "$STAGE.git"
  info "cloned $SRC"
fi
[ -f "$STAGE/server.js" ] || die "source does not look like VS Code Mobile (no server.js)"
chmod +x "$STAGE/bin/vscode-mobile" "$STAGE/install.sh" "$STAGE/scripts/"*.sh 2>/dev/null || true

# ---------------------------------------------------------------- VS Code server
step "VS Code server (openvscode-server, with its own Node runtime)"
ver_of() { sed 's/^v//' "$1/.vscode-mobile-version" 2>/dev/null || true; }
newer() { [ -n "$1" ] && [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -1)" = "$1" ]; }
if [ -d "$STAGE/vendor/openvscode-server" ]; then
  # A bundle brings its VS Code; keep the installed one only if it's newer
  # (updated from the UI since), so an update never downgrades VS Code.
  have="$(ver_of "$APP/vendor/openvscode-server")" got="$(ver_of "$STAGE/vendor/openvscode-server")"
  if newer "$have" "$got"; then
    rm -rf "$STAGE/vendor"; mv "$APP/vendor" "$STAGE/vendor"; info "keeping your newer VS Code $have"
    cp -r "$STAGE/vscode-extension" "$STAGE/vendor/openvscode-server/extensions/vscode-mobile.new" 2>/dev/null \
      && rm -rf "$STAGE/vendor/openvscode-server/extensions/vscode-mobile" \
      && mv "$STAGE/vendor/openvscode-server/extensions/vscode-mobile.new" "$STAGE/vendor/openvscode-server/extensions/vscode-mobile" || true
  else info "VS Code $got (from the bundle)"; fi
else
  if [ -d "$APP/vendor/openvscode-server" ]; then
    mv "$APP/vendor" "$STAGE/vendor"; info "keeping the installed copy"
  elif [ -d "$SRC/vendor/openvscode-server" ] && [ -d "$SRC" ]; then
    cp -a "$SRC/vendor" "$STAGE/vendor"; info "copied from $SRC/vendor"
  fi
  bash "$STAGE/scripts/fetch-vscode.sh" "$STAGE/vendor/openvscode-server" | sed 's/^/  /'
fi

# ---------------------------------------------------------------- swap in
step "Installing into $APP"
was_running=0
if [ -x "$BIN/vscode-mobile" ] && "$BIN/vscode-mobile" status 2>/dev/null | grep -q "running (pid"; then
  was_running=1; "$BIN/vscode-mobile" stop | sed 's/^/  /'
fi
echo "$SRC" > "$STAGE/.vscode-mobile-source"
trap - ERR
rm -rf "$APP.old"; [ -d "$APP" ] && mv "$APP" "$APP.old"
mv "$STAGE" "$APP"; rm -rf "$APP.old"
ln -sfn "$APP/bin/vscode-mobile" "$BIN/vscode-mobile"
info "app:     $APP"
info "command: $BIN/vscode-mobile"

mkdir -p "$DATA"; chmod 700 "$DATA"
# older versions kept data in ~/.vscode-mobile (not on a mounted volume)
if [ -d "$HOME/.vscode-mobile" ] && [ ! -d "$DATA/vscode" ]; then
  cp -a "$HOME/.vscode-mobile/." "$DATA/"; rm -f "$DATA/vscode-mobile.pid"
  if pgrep -f "$HOME/.vscode-mobile/" >/dev/null 2>&1; then
    info "copied your settings & extensions from ~/.vscode-mobile"
    warn "an old VS Code Mobile is still using ~/.vscode-mobile — after stopping it, delete it: rm -rf ~/.vscode-mobile"
  else
    rm -rf "$HOME/.vscode-mobile"; info "moved your settings & extensions from ~/.vscode-mobile"
  fi
fi
info "data:    $DATA"
case ":$PATH:" in *":$BIN:"*) ;; *) warn "$BIN is not on your PATH. Add: export PATH=\"$BIN:\$PATH\"" ;; esac

# ---------------------------------------------------------------- start
PORT="${VSCODE_MOBILE_PORT:-41739}"
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; }
if [ "$NO_START" != 1 ]; then
  step "Starting"
  if port_busy; then
    warn "port $PORT is already in use — probably a VS Code Mobile started with 'npm start'."
    warn "Stop that one (Ctrl+C in its terminal), then run: vscode-mobile start"
  else
    "$BIN/vscode-mobile" start | sed 's/^/  /' || warn "could not start — see: vscode-mobile logs"
  fi
fi

echo
echo "${B}Done.${N} Next steps:"
echo "  vscode-mobile status            where to open it"
echo "  vscode-mobile traefik <domain>  HTTPS + login through Traefik"
echo "  vscode-mobile autostart         start it automatically with the container"
echo "  Uninstall any time from VS Code Mobile: menu (☰) → Uninstall…"
echo "  vscode-mobile help              everything else"
[ "$was_running" = 1 ] && [ "$NO_START" = 1 ] && warn "VS Code Mobile was stopped for the update; start it: vscode-mobile start"
exit 0
