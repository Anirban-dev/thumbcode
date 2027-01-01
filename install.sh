#!/usr/bin/env bash
# Thumbcode installer — mobile-first Thumbcode.
#
#   From a checkout:   ./install.sh                 install or update
#                      ./install.sh --no-start      install, don't start
#
#   Uninstall: in Thumbcode open the menu (☰) → Uninstall…  (or: thumbcode uninstall)
#   Remote:            curl -fsSL https://raw.githubusercontent.com/Anirban-dev/thumbcode/main/install.sh | bash
#                      Downloads the latest release bundle for this CPU (editor included).
#                      A specific release: curl … | THUMBCODE_VERSION=v1.2.0 bash
#
# Installs everything under ~/.local, like opencode and other CLI tools, so it
# survives rebuilds of a fat dev container where ~/.local is a mounted volume:
#   ~/.local/lib/thumbcode      app + bundled Thumbcode editor (VS Code from code-server)
#   ~/.local/share/thumbcode    your settings, extensions, logs
#   ~/.local/bin/thumbcode      the command
#
# Fully standalone: needs only bash, curl (or wget) and tar. No Node.js, npm or
# build step; Thumbcode runs on the Node runtime bundled inside the Thumbcode editor.
#
# Options (env vars):
#   THUMBCODE_VERSION  release to install, e.g. v1.2.0 (default: the latest release)
#   THUMBCODE_SOURCE   install from elsewhere instead of a release: a local folder,
#                   a git URL or a .tar.gz URL ("release" = the default)
#   THUMBCODE_REPO     git URL for remote installs (default: github.com/Anirban-dev/thumbcode)
#   THUMBCODE_BRANCH   branch to install when git is missing (default: main)
#   THUMBCODE_PREFIX   install prefix (default ~/.local)
#   THUMBCODE_NO_START=1  don't start it after installing
#   THUMBCODE_NO_EDITOR=1  for container images: leave the editor out; Thumbcode
#                   downloads it into its data folder on the first start, where
#                   it can also update it
set -euo pipefail

NO_START="${THUMBCODE_NO_START:-0}"
for a in "$@"; do
  case "$a" in
    --no-start) NO_START=1 ;;
    --uninstall|uninstall)
      exec "${THUMBCODE_PREFIX:-$HOME/.local}/bin/thumbcode" uninstall ;;
    -h|--help) sed -n '2,34p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $a (try --help)"; exit 1 ;;
  esac
done

THUMBCODE_GITHUB="${THUMBCODE_GITHUB:-Anirban-dev/thumbcode}"   # GitHub owner/repo of releases
THUMBCODE_REPO="${THUMBCODE_REPO:-https://github.com/$THUMBCODE_GITHUB.git}"
PREFIX="${THUMBCODE_PREFIX:-$HOME/.local}"
APP="$PREFIX/lib/thumbcode"
BIN="$PREFIX/bin"
DATA="${THUMBCODE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/thumbcode}"

if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; D=$'\e[2m'; N=$'\e[0m'; else B= G= Y= R= D= N=; fi
step() { echo; echo "${B}==>${N} ${B}$*${N}"; }
info() { echo "  ${G}✓${N} $*"; }
warn() { echo "  ${Y}!${N} $*"; }
die()  { echo "  ${R}✗${N} $*" >&2; exit 1; }
fetch() { if command -v curl >/dev/null; then curl -fsSL "$1"; else wget -qO- "$1"; fi; }

echo "${B}Thumbcode installer${N} ${D}— mobile-first Thumbcode${N}"

# ---------------------------------------------------------------- platform
[ "$(uname -s)" = Linux ] || die "Linux only (the bundled editor is a Linux build)"
case "$(uname -m)" in
  x86_64|amd64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; armv7*) ARCH=armhf ;;
  *) die "unsupported CPU: $(uname -m) (Thumbcode editor builds: x64, arm64, armhf)" ;;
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
  warn "Mount a volume at ~/.local (or set THUMBCODE_PREFIX to a mounted folder)."
fi

# ---------------------------------------------------------------- source
step "Getting Thumbcode"
SRC="${THUMBCODE_SOURCE:-}"
if [ -z "$SRC" ]; then
  here="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" 2>/dev/null && pwd || true)"
  if [ -n "$here" ] && [ -f "$here/server.js" ] && [ -f "$here/bin/thumbcode" ]; then SRC="$here"
  else SRC=release; fi
fi

STAGE="$APP.new"
rm -rf "$STAGE"; mkdir -p "$STAGE"
# on any failure: give the old install its editor back and drop the half-built copy
cleanup() { [ -d "$STAGE/vendor" ] && [ -d "$APP" ] && [ ! -d "$APP/vendor" ] && mv "$STAGE/vendor" "$APP/vendor"; rm -rf "$STAGE" "$STAGE.git" "$STAGE.tgz"; }
trap 'cleanup; echo "  ${R}✗${N} install failed — nothing was changed" >&2' ERR
# Top-level paths an installed copy has (scripts/build-dist.sh reads this line too).
FILES="server.js package.json THUMBCODE_EDITOR_VERSION install.sh bin public settings scripts docs deploy Dockerfile .dockerignore thumbcode.service README.md LICENSE llms.txt thumbcode-extension"
# The release bundle: everything, editor included, for this CPU.
if [ "$SRC" = release ]; then
  if [ -n "${THUMBCODE_VERSION:-}" ]; then url="https://github.com/$THUMBCODE_GITHUB/releases/download/v${THUMBCODE_VERSION#v}/thumbcode-linux-$ARCH.tar.gz"
  else url="https://github.com/$THUMBCODE_GITHUB/releases/latest/download/thumbcode-linux-$ARCH.tar.gz"; fi
  if fetch "$url" > "$STAGE.tgz" 2>/dev/null && tar -tzf "$STAGE.tgz" thumbcode/server.js >/dev/null 2>&1; then
    tar -xzf "$STAGE.tgz" -C "$STAGE" --strip-components=1; rm -f "$STAGE.tgz"
    info "downloaded $url"
  else
    rm -f "$STAGE.tgz"
    [ -z "${THUMBCODE_VERSION:-}" ] || die "release $THUMBCODE_VERSION not found for linux-$ARCH ($url)"
    warn "no release bundle found; installing from the source instead ($THUMBCODE_REPO)"
    SRC="$THUMBCODE_REPO"
  fi
fi
if [ "$SRC" = release ]; then :
elif [ -d "$SRC" ]; then
  SRC="$(cd "$SRC" && pwd)"
  [ "$SRC" = "$APP" ] && die "can't install from the installed copy itself; use thumbcode update"
  for f in $FILES; do [ -e "$SRC/$f" ] && cp -a "$SRC/$f" "$STAGE/"; done
  info "copied from $SRC"
fi
# No git? GitHub also serves each branch as a tarball (only bash, curl and tar needed).
if [ ! -d "$SRC" ] && ! command -v git >/dev/null && [[ "$SRC" =~ ^https://github\.com/([^/]+)/([^/]+)$ ]]; then
  SRC="https://codeload.github.com/${BASH_REMATCH[1]}/${BASH_REMATCH[2]%.git}/tar.gz/refs/heads/${THUMBCODE_BRANCH:-main}"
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
[ -f "$STAGE/server.js" ] || die "source does not look like Thumbcode (no server.js)"
chmod +x "$STAGE/bin/thumbcode" "$STAGE/install.sh" "$STAGE/scripts/"*.sh 2>/dev/null || true

# ---------------------------------------------------------------- Thumbcode editor
step "Thumbcode editor (with its own Node runtime)"
ver_of() { sed 's/^v//' "$1/.thumbcode-version" 2>/dev/null || true; }
newer() { [ -n "$1" ] && [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -1)" = "$1" ]; }
if [ "${THUMBCODE_NO_EDITOR:-0}" = 1 ]; then
  bash "$STAGE/scripts/fetch-editor.sh" "$STAGE/vendor/openvscode-server" --node-only | sed 's/^/  /'
elif [ -d "$STAGE/vendor/openvscode-server" ]; then
  # A bundle brings its editor; keep the installed one only if it's newer
  # (updated from the UI since), so an update never downgrades the editor.
  have="$(ver_of "$APP/vendor/openvscode-server")" got="$(ver_of "$STAGE/vendor/openvscode-server")"
  if newer "$have" "$got"; then
    rm -rf "$STAGE/vendor"; mv "$APP/vendor" "$STAGE/vendor"; info "keeping your newer editor $have"
    cp -r "$STAGE/thumbcode-extension" "$STAGE/vendor/openvscode-server/extensions/thumbcode.new" 2>/dev/null \
      && rm -rf "$STAGE/vendor/openvscode-server/extensions/thumbcode" \
      && mv "$STAGE/vendor/openvscode-server/extensions/thumbcode.new" "$STAGE/vendor/openvscode-server/extensions/thumbcode" || true
  else info "editor $got (from the bundle)"; fi
else
  if [ -d "$APP/vendor/openvscode-server" ]; then
    mv "$APP/vendor" "$STAGE/vendor"; info "keeping the installed copy"
  elif [ -d "$SRC/vendor/openvscode-server" ] && [ -d "$SRC" ]; then
    cp -a "$SRC/vendor" "$STAGE/vendor"; info "copied from $SRC/vendor"
  fi
  bash "$STAGE/scripts/fetch-editor.sh" "$STAGE/vendor/openvscode-server" | sed 's/^/  /'
fi

# ---------------------------------------------------------------- swap in
step "Installing into $APP"
was_running=0
if [ -x "$BIN/thumbcode" ] && "$BIN/thumbcode" status 2>/dev/null | grep -q "running (pid"; then
  was_running=1; "$BIN/thumbcode" stop | sed 's/^/  /'
fi
echo "$SRC" > "$STAGE/.thumbcode-source"
trap - ERR
rm -rf "$APP.old"; [ -d "$APP" ] && mv "$APP" "$APP.old"
mv "$STAGE" "$APP"; rm -rf "$APP.old"
ln -sfn "$APP/bin/thumbcode" "$BIN/thumbcode"
info "app:     $APP"
info "command: $BIN/thumbcode"

mkdir -p "$DATA"; chmod 700 "$DATA"
# older versions kept data in ~/.thumbcode (not on a mounted volume)
if [ -d "$HOME/.thumbcode" ] && [ ! -d "$DATA/editor" ]; then
  cp -a "$HOME/.thumbcode/." "$DATA/"; rm -f "$DATA/thumbcode.pid"
  if pgrep -f "$HOME/.thumbcode/" >/dev/null 2>&1; then
    info "copied your settings & extensions from ~/.thumbcode"
    warn "an old Thumbcode is still using ~/.thumbcode — after stopping it, delete it: rm -rf ~/.thumbcode"
  else
    rm -rf "$HOME/.thumbcode"; info "moved your settings & extensions from ~/.thumbcode"
  fi
fi
info "data:    $DATA"
case ":$PATH:" in *":$BIN:"*) ;; *) warn "$BIN is not on your PATH. Add: export PATH=\"$BIN:\$PATH\"" ;; esac

# ---------------------------------------------------------------- start
PORT="${THUMBCODE_PORT:-41739}"
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; }
if [ "$NO_START" != 1 ]; then
  step "Starting"
  if port_busy; then
    warn "port $PORT is already in use — probably a Thumbcode started with 'npm start'."
    warn "Stop that one (Ctrl+C in its terminal), then run: thumbcode start"
  else
    "$BIN/thumbcode" start | sed 's/^/  /' || warn "could not start — see: thumbcode logs"
  fi
fi

echo
echo "${B}Done.${N} Next steps:"
echo "  thumbcode status            where to open it"
echo "  thumbcode traefik <domain>  HTTPS + login through Traefik"
echo "  thumbcode autostart         start it automatically with the container"
echo "  Uninstall any time from Thumbcode: menu (☰) → Uninstall…"
echo "  thumbcode help              everything else"
[ "$was_running" = 1 ] && [ "$NO_START" = 1 ] && warn "Thumbcode was stopped for the update; start it: thumbcode start"
exit 0
