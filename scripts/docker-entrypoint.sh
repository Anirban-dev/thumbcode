#!/bin/sh
# Container entrypoint (runs as root, then drops to the "node" user).
#
# 1. PUID / PGID: give "node" the uid/gid that owns your project files on the
#    host, so files in /workspace stay editable from both sides. If they are
#    not set, the owner of /workspace is used (when it isn't root).
# 2. Fix ownership of the home folder and the data volume (they may have been
#    created by an older image or with a different PUID).
set -e
DATA="${VSCODE_MOBILE_DATA_DIR:-/home/node/.vscode-mobile}"

if [ "$(id -u)" = 0 ]; then
  ws_uid="$(stat -c %u /workspace 2>/dev/null || echo 0)"
  ws_gid="$(stat -c %g /workspace 2>/dev/null || echo 0)"
  if [ -z "${PUID:-}" ] && [ "$ws_uid" != 0 ]; then PUID="$ws_uid"; fi
  if [ -z "${PGID:-}" ] && [ "$ws_gid" != 0 ]; then PGID="$ws_gid"; fi
  if [ -n "${PGID:-}" ] && [ "$PGID" != "$(id -g node)" ]; then
    echo "vscode-mobile: node gid -> $PGID"
    groupmod -o -g "$PGID" node
  fi
  if [ -n "${PUID:-}" ] && [ "$PUID" != "$(id -u node)" ]; then
    echo "vscode-mobile: node uid -> $PUID"
    usermod -o -u "$PUID" node
  fi

  mkdir -p "$DATA"
  for d in /home/node "$DATA"; do
    if [ "$(stat -c %u:%g "$d")" != "$(id -u node):$(id -g node)" ]; then
      echo "vscode-mobile: fixing ownership of $d"
      chown -R node:node "$d"
    fi
  done
  # An empty /workspace volume created by Docker belongs to root.
  if [ "$ws_uid" = 0 ] && [ -z "$(ls -A /workspace 2>/dev/null)" ]; then
    chown node:node /workspace 2>/dev/null || true
  fi

  export HOME=/home/node USER=node
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi

# Started with --user: run as that user, nothing to fix.
exec "$@"
