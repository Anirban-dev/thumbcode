# Working on Thumbcode (instructions for coding agents)

Read [docs/development.md](docs/development.md) before changing code: it has the code map, the rules that keep things working, and how to test. To *install* Thumbcode for someone, follow [llms.txt](llms.txt) instead. This page is about versions and updates.

## A push to `main` is an update for running copies

Every running Thumbcode compares its files with the newest commit on `main` every 30 minutes and offers it to the user (banner, ☰ → Updates…). There is no release step in between, so:

- **Never push something half-finished to `main`.** Use a branch for that.
- **Only commit or push when the user says so.** Finish the change, say what is ready, and wait.
- **The first line of the last commit message is shown in the app** as the description of the update. Write it for a user: "Fix the keyboard closing in the terminal", not "fix stuff" or "wip".
- An update is offered only if it changes `server.js`, `package.json`, `public/`, `settings/`, `scripts/`, `thumbcode-extension/` or `THUMBCODE_EDITOR_VERSION` (`APP_PATHS` in `scripts/app-update.js`). A new top-level file the app needs must be added there, to `FILES=` in `install.sh`, and to the `COPY` lines in the `Dockerfile`.

## Bump the version with every app change

The version is `"version"` in `package.json` (X.Y.Z); the app shows it next to the update. Change it in the same commit as the app change, once per push, and keep both `version` fields in `package-lock.json` equal:

| Change | Bump | Example |
|---|---|---|
| Bug fix, small tweak | Z | 1.1.0 → 1.1.1 |
| New feature or setting | Y | 1.1.1 → 1.2.0 |
| Users must do something (a setting renamed, data moved) | X | 1.2.0 → 2.0.0 |
| Docs, CI or Dockerfile only | none | |

`THUMBCODE_EDITOR_VERSION` is a different thing: the bundled editor (a code-server release, `v4.x.y`). Change it only to ship another editor: running copies with an older one download it with the push, so test with it first.

## What a push can't deliver

- **The webview patch for an editor that is already installed** where the app's folder is read-only and has its own editor: that needs a new image. Tell the user when a change needs one.
- **The part that starts updates:** the top of `server.js` (up to `PUSHED`) and `current()` in `scripts/app-update.js` run from the *installed* copy, which may be older than the push. Keep these working with each other across versions: the `<data>/app/current.json` fields, `THUMBCODE_BASE_DIR`, `THUMBCODE_TRIAL`, and the `/__thumbcode/health` answer.

## Before saying it is ready

1. Syntax: `vendor/openvscode-server/node --check` on every changed JS file, `bash -n` on shell files, `python3 scripts/check-docs.py` after editing docs.
2. Start a throwaway copy on a spare port and try the change ([how](docs/development.md#how-to-test-a-change-do-all-that-apply)). A version that doesn't start is refused by the updater, but one that starts and misbehaves is not.
3. After changing `install.sh`, `bin/thumbcode` or the updater: `scripts/smoke-test.sh`.
4. Update `docs/` for anything a user can see.

## Releases

A release is separate and optional: new bundles and Docker images, including the editor. Cut one only when the user asks: `scripts/release.sh X.Y.Z` (it sets the version, commits and tags; pushing the tag publishes it). See [CI and releases](docs/development.md#ci-and-releases).
