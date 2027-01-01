#!/usr/bin/env bash
# End-to-end check of a release bundle, as a user gets it: install.sh installs
# the bundle into a throwaway HOME, Thumbcode starts on a spare port, the
# editor page, the API and the CLI answer, then `thumbcode uninstall` removes
# it. Your own ~/.local and running instances are never touched.
#
#   scripts/smoke-test.sh [bundle.tar.gz]     # default: builds one for this CPU
#   THUMBCODE_PORT=3125 scripts/smoke-test.sh    # port to use (default 3125)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
case "$(uname -m)" in x86_64|amd64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; *) ARCH=armhf ;; esac
BUNDLE="${1:-}"
if [ -z "$BUNDLE" ]; then
  bash "$ROOT/scripts/build-dist.sh" "$ARCH"
  BUNDLE="$ROOT/dist/thumbcode-linux-$ARCH.tar.gz"
fi
BUNDLE="$(cd "$(dirname "$BUNDLE")" && pwd)/$(basename "$BUNDLE")"
PORT="${THUMBCODE_PORT:-3125}"
T="$(mktemp -d)"
H="$T/home"; mkdir -p "$H"
run() { env -i HOME="$H" PATH="$H/.local/bin:/usr/bin:/bin" THUMBCODE_PORT="$PORT" THUMBCODE_UPDATE_CHECK=0 "$@"; }
pc() { run "$H/.local/bin/thumbcode" "$@"; }
stop_it() {  # by its pid file, so a failed test never leaves it running
  local f="$H/.local/share/thumbcode/thumbcode.pid"
  [ -f "$f" ] && kill -TERM "$(cat "$f")" 2>/dev/null || true
  sleep 1
}
fail() {
  echo "FAIL: $*" >&2
  tail -n 30 "$H/.local/share/thumbcode/thumbcode.log" >&2 2>/dev/null || true
  stop_it; rm -rf "$T"; exit 1
}
has() { grep -q -- "$2" <<<"$1"; }   # (no pipes: grep -q + pipefail can fail on SIGPIPE)
get() { curl -fsS "http://127.0.0.1:$PORT$1" 2>/dev/null || true; }
ok() { echo "  ok: $*"; }

echo "==> install $BUNDLE into $H"
run THUMBCODE_SOURCE="$BUNDLE" THUMBCODE_NO_START=1 bash "$ROOT/install.sh" > "$T/install.log" 2>&1 || { cat "$T/install.log"; fail "install.sh"; }
[ -x "$H/.local/bin/thumbcode" ] || fail "thumbcode command missing"
[ -x "$H/.local/lib/thumbcode/vendor/openvscode-server/node" ] || fail "bundled Thumbcode editor missing"
[ -f "$H/.local/lib/thumbcode/vendor/openvscode-server/extensions/thumbcode/package.json" ] || fail "built-in extension missing"
ok "installed"

echo "==> start on port $PORT"
pc start > "$T/start.log" 2>&1 || { cat "$T/start.log"; fail "thumbcode start"; }
for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$PORT/__thumbcode/health" >/dev/null 2>&1 && break; sleep 1; done
has "$(get /__thumbcode/health)" '"ok":true' || fail "health"
ok "health"
page="$(curl -fsSL "http://127.0.0.1:$PORT/" -H 'accept: text/html')" || fail "editor page"
has "$page" '/__thumbcode/mobile.js' || fail "mobile layer not injected"
ok "editor page with mobile layer"
wb="$(printf '%s' "$page" | grep -o '/[^"]*/workbench\.js?thumbcode=[0-9]*' | head -1)"
[ -n "$wb" ] || fail "editor script not requested through the ports patch"
if curl -fsS "http://127.0.0.1:$PORT$wb" | grep -c 'thumbcode: stopped ports' >/dev/null; then ok "ports patch applied"
else echo "  WARNING: scripts/patch-ports.js no longer matches this editor (stopped ports stay in the Ports view)"; fi
has "$(get /__thumbcode/api/about)" '"installed":true' || fail "api/about"
ok "api/about reports an installed copy"
has "$(get /__thumbcode/api/update)" '"current":"' || fail "api/update"
ok "api/update"
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$PORT/__thumbcode/api/uninstall")"
[ "$code" = 403 ] || fail "write without x-thumbcode header should be refused (got $code)"
ok "writes need the x-thumbcode header"
python3 -m http.server 3126 --bind 127.0.0.1 >/dev/null 2>&1 & app=$!
sleep 1
has "$(get /proxy/3126/)" "Directory listing" || { kill $app; fail "port proxy"; }
kill $app
ok "port proxy /proxy/<port>/"
pc import > /dev/null || fail "thumbcode import (list)"
ok "thumbcode import"
has "$(pc status 2>&1)" "running (pid" || fail "status"
ok "thumbcode status"

echo "==> uninstall"
pc stop > /dev/null 2>&1 || stop_it
run bash -c "yes n | '$H/.local/bin/thumbcode' uninstall" > "$T/uninstall.log" 2>&1 || { cat "$T/uninstall.log"; fail "uninstall"; }
[ ! -e "$H/.local/lib/thumbcode" ] && [ ! -e "$H/.local/bin/thumbcode" ] || fail "files left after uninstall"
sleep 1
if pgrep -f "$H/.local/lib/thumbcode" >/dev/null; then
  pkill -TERM -f "$H/.local/lib/thumbcode" || true   # only this test's own processes
  fail "Thumbcode still running after stop + uninstall"
fi
ok "uninstalled, nothing left running"

echo "==> read-only install without an editor, as in a container image"
run THUMBCODE_SOURCE="$BUNDLE" THUMBCODE_NO_START=1 THUMBCODE_NO_EDITOR=1 bash "$ROOT/install.sh" > "$T/install.log" 2>&1 || { cat "$T/install.log"; fail "install.sh, no editor"; }
L="$H/.local/lib/thumbcode"
[ "$(ls "$L/vendor/openvscode-server")" = node ] || fail "only node should be installed"
chmod -R a-w "$L"
pc start > "$T/start.log" 2>&1 || { chmod -R u+w "$L"; cat "$T/start.log"; fail "start without an editor"; }
for _ in $(seq 1 120); do has "$(get /__thumbcode/health)" '"ok":true' && break; sleep 1; done
chmod -R u+w "$L"
has "$(get /__thumbcode/health)" '"ok":true' || fail "the editor did not come up from the data folder"
ls -d "$H/.local/share/thumbcode/engine/v"* >/dev/null || fail "no editor in the data folder"
ok "editor downloaded into the data folder and running"
pc stop > /dev/null 2>&1 || stop_it
rm -rf "$T"
echo "PASS"
