#!/usr/bin/env bash
# Cuts a Thumbcode release: sets the version in package.json, runs the
# quick checks, commits and tags vX.Y.Z. Pushing the tag starts
# .github/workflows/release.yml, which builds the bundles and the Docker
# images and publishes the GitHub Release.
#
#   scripts/release.sh 1.2.0            # commit + tag locally, print the push command
#   scripts/release.sh 1.2.0 --push     # ...and push the commit and the tag
#   scripts/release.sh 1.3.0-rc.1       # a pre-release (no :latest image)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

v="${1:-}"; v="${v#v}"
[[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || { echo "usage: scripts/release.sh X.Y.Z [--push]" >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "commit or stash your changes first" >&2; exit 1; }
git rev-parse -q --verify "refs/tags/v$v" >/dev/null && { echo "tag v$v already exists" >&2; exit 1; }

node=node; command -v node >/dev/null || node=vendor/openvscode-server/node
for f in server.js scripts/*.js public/*.js thumbcode-extension/*.js; do "$node" --check "$f"; done
for f in install.sh bin/thumbcode scripts/*.sh; do bash -n "$f"; done
python3 scripts/check-docs.py

sed -i -E "0,/\"version\": *\"[^\"]*\"/s//\"version\": \"$v\"/" package.json
grep -q "\"version\": \"$v\"" package.json || { echo "could not set the version in package.json" >&2; exit 1; }
git add package.json
git diff --cached --quiet || git commit -m "Release v$v"   # (already at v$v: tag as is)
git tag -a "v$v" -m "Thumbcode v$v (Thumbcode editor $(cat THUMBCODE_EDITOR_VERSION))"
echo "Tagged v$v (Thumbcode editor $(cat THUMBCODE_EDITOR_VERSION))."
if [ "${2:-}" = --push ]; then
  git push origin HEAD "v$v"
  echo "Pushed. Watch it: https://github.com/$(git remote get-url origin | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')/actions"
else
  echo "Publish it with:  git push origin HEAD v$v"
fi
