# Developing VS Code Mobile

This page is for anyone changing VS Code Mobile's code, people and AI coding agents alike. It covers the workflow, the code map, the rules that keep things working, and how to test. To *install or run* VS Code Mobile, see [getting started](getting-started.md); agents installing it should follow [`llms.txt`](../llms.txt).

## Workflow

```bash
npm run setup     # once
npm run dev       # port 3000, data in ~/.local/share/vscode-mobile-dev
```

- **`server.js` / `scripts/*.js`:** `npm run dev` (via `scripts/dev.js`) restarts VS Code Mobile, and with it its VS Code server, whenever you save. Reload the page afterwards. Type `rs` + Enter to restart by hand.
- **Ctrl+C** stops everything: VS Code Mobile, its VS Code server, extension hosts and terminals. Press it twice to force.
- **`public/mobile.js` / `public/mobile.css`:** read from disk on every request. Just reload the page; no restart needed.
- **`settings/phone-defaults.json`:** read on every page load; reload the page.

Your everyday instance (`npm start`, port 41739, `~/.local/share/vscode-mobile`) keeps running alongside it, untouched.

Open the dev instance on your phone at `https://3000-code.<domain>` (code-server route) or `http://localhost:3000` (SSH tunnel).

## Debugging in the browser

`mobile.js` exposes a small API for the browser console:

```js
__vscode-mobile.sendKey({ key: 'p', ctrl: true })   // synthesize a key combination
__vscode-mobile.insertText('hello')                 // type text into the focused editor/terminal
__vscode-mobile.combo('mod+shift+p')                // "mod" = Ctrl (Cmd with Mac keybindings)
__vscode-mobile.runPalette('View: Toggle Zen Mode') // run a command by its palette title
__vscode-mobile.openMenu(); __vscode-mobile.openSettings(); __vscode-mobile.openImport()
__vscode-mobile.config, __vscode-mobile.keyboardOpen, __vscode-mobile.reserved
```

To try a change without touching your running instances, start a throwaway copy on another port: `VSCODE_MOBILE_PORT=3121 VSCODE_MOBILE_DATA_DIR=$(mktemp -d) node server.js` (details in [how to test a change](#how-to-test-a-change-do-all-that-apply)).

To test the phone layout on a desktop, use Chrome DevTools device mode (Ctrl+Shift+M) and pick a phone. Touch detection then turns the key bar on.

## Adding a key

Add an entry to `KEYS` in `public/mobile.js`:

```js
mykey: { label: 'Fmt', title: 'Format document', combo: 'mod+shift+i' },  // shortcut
// or: { key: 'F5' }                         a single key
// or: { text: '=> ' }                       insert text
// or: { run: () => runPalette('Git: Pull') } any action
```

Then use `mykey` in a row via ☰ → Mobile Settings.

## Updating VS Code

`npm run update-vscode` downloads the newest openvscode-server into your checkout and re-applies the webview patch. Releases and Docker images don't use "the newest": they ship the version in [`VSCODE_VERSION`](../VSCODE_VERSION). A weekly workflow opens a PR that bumps it after a smoke test passes ([below](#ci-and-releases)); to bump by hand, edit the file and run `scripts/smoke-test.sh`. If VS Code changes the webview page, the patch reports `skipped` and VS Code Mobile logs `webview patch incomplete`. Update `scripts/patch-webview.js` when that happens, and bump the `/__webview-N` number in `public/mobile.js` so browsers fetch the newly patched page.

## Code map

| Path | What it is |
|---|---|
| `server.js` | Everything server-side. Main sections: <br>• config (env vars) <br>• `startVSCode()`, the supervisor: restart with backoff, watchdog, failed-start kill <br>• `injectWorkbench()`: script/CSS/manifest tags into the VS Code page <br>• `/__vscode-mobile/*` static files and `api/*` JSON (`handleApi`) <br>• `route()`: VS Code, `/proxy/<port>`, `/absproxy/<port>`, port subdomains (`domainPort`), `/__webview-N/` alias <br>• `proxyHttp()` and the upgrade handler (WebSockets) <br>• `originOk()`: same-origin check for writes and WebSockets <br>• CLI modes `--import`, `--uninstall` |
| `public/mobile.js` | The whole mobile layer, one IIFE. Sections (search the banners): <br>• keys (`KEYS`) and key bar; ⌨ button (`buildFab`, `makeDraggable`, `placeKbFab`) <br>• keyboard lock (`setupKbLock`, `guardFrames`) <br>• phone layout (`setupPhone`, `setDrawer`, `raiseDrawerWebviews`, `mergeSplits`) <br>• ☰ menu (`MENU`, `openMenu`); settings panel (`openSettings`, `loadAbout`) <br>• import dialog (`offerImport`, `openImport`); popup ✕ (`setupPopupClose`) <br>• `localhost` link rewrite (`setupLocalhostLinks`); Ctrl+Shift+V same-tab Markdown preview (`setupMarkdownKey`); webview worker (`setupWebviewWorker`) <br>• top of file: edits VS Code's web config before it starts (webview endpoint, phone defaults, and the Ports `tunnelProvider` / `resolveExternalUri`, added by wrapping `JSON.parse` once) <br>• `boot()` wires everything; `window.__vscodeMobile` is a debug API |
| `public/mobile.css` | Styles. Phone-only rules are under `html.pk-phone`. |
| `public/manifest.webmanifest`, `icon*.png`, `icon.svg` | PWA |
| `settings/phone-defaults.json` | VS Code setting defaults applied only on phones (never written to the user's `settings.json`) |
| `scripts/import-data.js` | Finds other editors' data and imports settings, keybindings, snippets and extensions |
| `vscode-extension/` | Built-in VS Code extension (plain JS, no build): Command Palette commands (`VS Code Mobile: Import…`, `VS Code Mobile: Check for Updates…`) and the Markdown same-tab preview button (setting `vscodeMobile.markdownPreviewInSameTab`, on by default; off restores VS Code's side preview). It calls `/__vscode-mobile/api/*` at `VSCODE_MOBILE_INTERNAL_URL`. `server.js` (`installBuiltinExtension`) copies it into `vendor/openvscode-server/extensions/vscode-mobile` on every start. |
| `scripts/patch-webview.js` | Idempotent patch of VS Code's webview page: same-host frames, classic service worker, CSP hash |
| `scripts/fetch-vscode.sh` | Downloads openvscode-server for this CPU |
| `scripts/dev.js` | `npm run dev` runner |
| `scripts/docker-entrypoint.sh`, `Dockerfile`, `deploy/` | Container |
| `bin/vscode-mobile` | The installed CLI (bash): start/stop/status/logs/config/traefik/import/uninstall/update/doctor |
| `install.sh` | Installer. Its `FILES=` list says which top-level paths ship; update it and the `Dockerfile` `COPY` lines when you add one. |
| `docs/` | User docs. [architecture.md](architecture.md) explains *why* things are done the way they are. Read it before changing the phone layout, webviews or the proxy. |


## Rules (things that break if ignored)

1. **Don't touch the user's running instances.**
   - Never stop or restart code-server, or anything you didn't start. In a fat container code-server is often the main process, and killing it kills the container.
   - The user may have `npm start` (41739) and `npm run dev` (3000) running: test on **another port** (below). Stop only the processes you started, by PID.
2. **No dependencies and no build step.** Plain CommonJS for Node 22 (the bundled one) and plain browser JS: no TypeScript, no bundler, no npm packages.
3. **Webview patch changes need a cache bump.** VS Code serves static files with a one-year cache. If you change `scripts/patch-webview.js`, bump `/__webview-N` in `public/mobile.js`; `WEBVIEW_ALIAS` in `server.js` accepts any N.
4. **Writes need the API header.** New `/__vscode-mobile/api/*` endpoints must keep the existing check: non-GET requests need `x-vscode-mobile: 1` and a same-origin request.
5. **The phone and the PC are different.**
   - Phone-only behaviour is gated by `isPhone()` / `html.pk-phone` (narrow screen) or by `IS_TOUCH` / `kbButtonWanted()`.
   - The PC must stay stock VS Code: no ☰ button, no ⌨ button, split editors allowed.
6. **Don't patch VS Code's source.** openvscode-server is unmodified apart from `patch-webview.js`. Fix things from `mobile.js` and CSS, which is how every phone fix is done; this keeps `npm run update-vscode` working.
7. **Keep fixes generic.** When an extension misbehaves on phones (e.g. an empty webview panel), fix the mechanism for all extensions, not that one.
8. **Update the docs.** A user-visible change goes into the right file in `docs/`, the README if it is a headline feature, and `llms.txt` if it changes how VS Code Mobile is installed or run.

## How to test a change (do all that apply)

**1. Syntax:**

```bash
N=vendor/openvscode-server/node
for f in server.js public/mobile.js scripts/*.js vscode-extension/extension.js; do $N --check "$f"; done
bash -n bin/vscode-mobile install.sh
```

**2. A throwaway instance on a spare port with its own data:**

```bash
S=$(mktemp -d)
(VSCODE_MOBILE_PORT=3121 VSCODE_MOBILE_DATA_DIR=$S/data VSCODE_MOBILE_FOLDER=$S \
  exec setsid vendor/openvscode-server/node server.js > $S/log 2>&1 < /dev/null &)
sleep 6
curl -s http://127.0.0.1:3121/__vscode-mobile/health        # {"ok":true,...}
# ... test ...
# Stop it: find its PID by VSCODE_MOBILE_PORT=3121 in /proc/<pid>/environ, then kill -TERM <pid>. Don't use pkill.
rm -rf "$S"
```

The test instance's PID is the `server.js` process whose `/proc/<pid>/environ` contains `VSCODE_MOBILE_PORT=3121`.

**3. Proxy and port-subdomain checks** need no DNS: send a `Host` header, e.g.

```bash
curl -H 'Host: 3199-mobile.test' http://127.0.0.1:3121/
```

with `VSCODE_MOBILE_PROXY_DOMAIN='{{port}}-mobile.test'` and a small server on 3199.

**4. UI changes:** drive the page with Playwright, if available, in phone emulation (`devices['Pixel 7']`) **and** at a desktop viewport.
- The first load shows VS Code's "Do you trust the authors…" dialog: click "Yes, I trust".
- On a fresh data folder the import dialog appears too: close it, or POST `/__vscode-mobile/api/import/skip` with the `x-vscode-mobile: 1` header.
- Take screenshots and check for `pageerror` events.

**5. The browser console API:** `__vscode-mobile.openMenu()`, `__vscode-mobile.openSettings()`, `__vscode-mobile.openImport()`, `__vscode-mobile.sendKey({key:'p',ctrl:true})`, `__vscode-mobile.runPalette('View: Toggle Zen Mode')`, `__vscode-mobile.phone`.

## Common tasks

| Task | Where |
|---|---|
| Add a key-bar key | `KEYS` in `public/mobile.js` ([below](#adding-a-key)) |
| Add a ☰ menu item | `MENU` in `public/mobile.js` |
| Change a phone-only VS Code default | `settings/phone-defaults.json` |
| Add an environment variable | top of `server.js`; document it in [configuration.md](configuration.md); if users should set it, `bin/vscode-mobile config` already accepts any `VSCODE_MOBILE_*` key |
| Add an editor to the importer | `candidates()` in `scripts/import-data.js` |
| Add an API endpoint | `handleApi()` in `server.js` |
| Add a Command Palette command | `vscode-extension/package.json` (`contributes.commands`) and `extension.js`; do server work through an API endpoint |
| Update VS Code | `npm run update-vscode`. If the log says `webview patch incomplete`, update `scripts/patch-webview.js` and bump `/__webview-N`. Ship it: bump `VSCODE_VERSION`. |
| Add a file that installed copies need | `FILES=` in `install.sh` (the release bundle uses the same list) |
| Add a tool to the full Docker image | the `full` stage in `Dockerfile` |
| Cut a release | `scripts/release.sh X.Y.Z --push` ([below](#ci-and-releases)) |


## Testing updates and uninstall safely

`vendor/openvscode-server` is shared by every VS Code Mobile started from the same checkout. **Never test an update or uninstall against it.**
1. Copy the repo into a scratch `<tmp>/lib/vscode-mobile`.
2. Add a `.vscode-mobile-source` file to the copy. It then counts as an installed copy, so `api/about` reports `installed: true` and uninstall works.
3. Write an older version (e.g. `v1.100.0`) into its `vendor/openvscode-server/.vscode-mobile-version`. The update check then offers the current release.
4. Run it on a spare port, as above.

## CI and releases

Everything is in `.github/workflows/`:

| Workflow | When | What |
|---|---|---|
| `ci.yml` | every push and pull request | syntax of all JS and shell files, JSON files, `VSCODE_VERSION` format, docs links (`scripts/check-docs.py`), compose files; builds an x64 bundle and runs `scripts/smoke-test.sh` on it; builds both Docker images, starts each and checks health, PUID file ownership and (full) the toolbox. Pushes to `main` also publish `:edge` and `:edge-full` (amd64 + arm64). |
| `release.yml` | a pushed tag `vX.Y.Z` | checks the tag equals `package.json`'s version; builds bundles for x64, arm64 and armhf; smoke-tests x64; publishes a GitHub Release with the bundles, `SHA256SUMS` and `install.sh`; pushes `ghcr.io/anirban-dev/vs-code-mobile:{latest,X.Y.Z,X.Y}` and `:{full,X.Y.Z-full,X.Y-full}` for amd64 + arm64. A tag with `-` (`v1.2.0-rc.1`) is a pre-release and doesn't move `latest`/`full`. Re-run for an existing tag from the Actions tab (input `tag`). |
| `vscode-bump.yml` | Mondays, or by hand | if openvscode-server has a newer release than `VSCODE_VERSION`, builds and smoke-tests a bundle with it, then opens a PR bumping the file. PRs opened with the default token don't trigger CI; add a `BUMP_TOKEN` secret (a PAT with `repo` scope) if you want CI to run on them. |
| `dependabot.yml` | monthly | keeps the actions' versions current |

**Release bundles.** `scripts/build-dist.sh [x64 arm64 armhf]` writes `dist/vs-code-mobile-linux-<cpu>.tar.gz` and `dist/SHA256SUMS`. Each tarball holds one `vscode-mobile/` folder: the `FILES` list from `install.sh` plus `vendor/openvscode-server` (patched, built-in extension in place). Building for another CPU works; the webview patch then runs with the `node` on PATH. `install.sh` downloads `releases/latest/download/vs-code-mobile-linux-<cpu>.tar.gz` (or `VSCODE_MOBILE_VERSION`'s) and falls back to the source when there's no release.

**Smoke test.** `scripts/smoke-test.sh [bundle]` (default: builds one for this CPU) installs the bundle into a throwaway `HOME` on port 3125 with `install.sh`, then checks health, the page injection, `api/about`, `api/update`, the `x-vscode-mobile` header guard, the port proxy, `vscode-mobile import` and `status`, uninstalls, and fails if anything is left running. It never touches your `~/.local` or running instances. Run it before every release and after changing `install.sh`, `bin/vscode-mobile` or `build-dist.sh`.

**Cutting a release:**

```bash
scripts/release.sh 1.2.0            # checks, sets package.json to 1.2.0, commits, tags v1.2.0
git push origin HEAD v1.2.0         # or pass --push above; release.yml does the rest
```

Then watch the Actions tab. When it's green, installed copies see "VS Code Mobile 1.2.0 is available" within a day, and `docker compose pull` gets the new images.

**First time on a new repo:** Actions must be allowed to write packages (Settings → Actions → General → Workflow permissions: *Read and write*). After the first image push, make the package public (Packages → vscode-mobile → Package settings → Change visibility) so `docker pull` works without logging in.

