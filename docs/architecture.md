# How it works

```
                        ┌──────────────────────── VS Code Mobile (server.js) ──────────────────────────┐
browser ──HTTP/WS──►    │ /__vscode-mobile/*        mobile layer files, health, settings API              │
 (phone)   :41739       │ /proxy/<port>/*    ──► 127.0.0.1:<port>   (your dev servers)              │
                        │ everything else    ──► openvscode-server on 127.0.0.1:<random>            │
                        │                        + secret token, + mobile layer injected in the page│
                        └───────────────────────────────────────────────────────────────────────────┘
```

## The pieces

**openvscode-server** is the open-source VS Code server, built by Gitpod from Microsoft's VS Code repository. `npm run setup` downloads it into `vendor/`. VS Code Mobile starts it as a child process on a random localhost port and checks that it's ready. If it crashes, VS Code Mobile restarts it, waiting a little longer each time. When VS Code Mobile stops (Ctrl+C, SIGTERM, terminal closed), it stops the server's whole process group, which includes extension hosts and terminals.

**Connection token.** The internal VS Code server requires a secret token. VS Code Mobile adds it to every request as a cookie on the way in, so the browser never sees it, and no other local process can use the internal port.

**Reverse proxy.** `server.js` forwards HTTP and WebSocket traffic. For the VS Code page itself (the "workbench" HTML), it:

1. adds `interactive-widget=resizes-content` and `viewport-fit=cover` to the viewport tag, so the phone keyboard resizes the page instead of covering it;
2. sets `webviewEndpoint` so webviews load from VS Code Mobile, not Microsoft's CDN (see below);
3. adds `mobile.css`, `mobile.js` and the app manifest.

**Same-origin protection.** WebSocket upgrades and non-GET requests whose `Origin` doesn't match the host are refused. That stops other websites in the same browser from driving your editor or terminals. There is no login. Authentication is the job of the proxy in front (see [deployment](deployment.md)).

## The mobile layer (`public/mobile.js`)

It's loaded synchronously in `<head>`, before VS Code starts.

- **Viewport fitting.** VS Code sizes itself from `window.innerHeight` (and `visualViewport.height` on iOS). The script redefines these getters to subtract the key bar's height, then fires a `resize` event. VS Code's own layout then leaves room for the bar, and nothing gets cut off. When the keyboard opens, the bar follows the visual viewport.
- **Key synthesis.** Bar keys dispatch `KeyboardEvent`s with the correct `key`, `code` and `keyCode` to the focused element. VS Code's keybinding system and the terminal (xterm.js) handle them like real keys. Text is inserted with `execCommand('insertText')`, or through `EditContext` when the editor uses it, so auto-closing brackets and undo behave normally.
- **Sticky modifiers** catch the next `beforeinput` (phone keyboard) or `keydown` (hardware keyboard) and turn it into a key combination.
- **Commands without a shortcut** (Zen mode, Font ±…) are run by opening the command palette and typing the command's English title.
- **Focus is preserved.** Taps on the bar call `preventDefault()` on `mousedown`, so the editor keeps focus and the phone keyboard stays open.
- **Theme.** Colours are read from VS Code's CSS variables, so the bar matches any theme.

## Webviews

VS Code renders webviews (Markdown preview, extension panels) in an iframe that, by default, loads from `https://<hash>.vscode-cdn.net` for origin isolation. VS Code Mobile serves them itself instead:

- `scripts/patch-webview.js` adds the same exception code-server uses to `pre/index.html`: a frame on the same host as the editor is accepted. It recomputes the page's CSP script hash so the patched script is still allowed. It runs at setup and on every start, and does nothing if already applied.
- The page's `webviewEndpoint` is set to the local `…/out/vs/workbench/contrib/webview/browser/pre` path. `mobile.js` turns it into an absolute URL, because VS Code derives the expected message origin from it.

The trade-off, as with code-server: webviews share the editor's origin instead of each getting their own subdomain.

## Dev-server proxy

`/proxy/<port>/x` → `127.0.0.1:<port>/x`, and `/absproxy/<port>/x` keeps the prefix. `Host` and `Origin` are rewritten to `localhost:<port>`, so dev servers with host checks accept the requests. `Location` redirects are kept inside the prefix. See [dev servers](dev-servers.md).

## Webviews behind a login

Each webview frame registers a service worker (`…/webview/browser/pre/service-worker.js?v=N&…`). Stock VS Code registers it with `{ type: 'module' }`, and browsers fetch module service workers without cookies, so a login proxy redirects that request to its sign-in page and the webview fails. VS Code Mobile fixes this in three places:

- `scripts/patch-webview.js` changes the frame to register a classic worker. The script has no imports, and classic worker fetches carry cookies. The frame's CSP hash is recomputed.
- VS Code serves its static files with a one-year cache, so `mobile.js` points `webviewEndpoint` at `/__webview-2/<original path>`. `server.js` (`WEBVIEW_ALIAS`) maps that back to the original path and serves it with `no-cache`. Bump the number whenever the patch changes.
- `mobile.js` also registers the same worker from the main page at startup. The server passes the version `N` in `data-sw-version`; it is read from the bundled VS Code.

## Phone drawers

On phones the editor is the home screen. VS Code's side bar (Explorer, Search, Git…) is the left drawer, opened with ☰ or a swipe from the left edge. The secondary side bar (Chat / agents) is the right drawer, opened with a swipe from the right edge. VS Code's own layout toggles (left side bar, panel, right side bar) stay in the title bar on phones (`workbench.layoutControl.type: toggles` in the phone defaults); a toggle that opens one drawer closes the other. Both are drawn full-screen between the title bar and status bar. VS Code keeps its view switcher (activity bar location `top`) in the side bar header; on phones `mobile.css` draws that header as a 48px icon column on the drawer's left, like desktop's activity bar. It exists only while the drawer is open, so the editor keeps the full width. VS Code still decides how many icons fit by adding up their widths as if they were a row, and hides the rest behind "…". So each slot measures 2px wide and the 40px tile overflows it: every view always fits, and the column scrolls instead. `setDrawer('left' | 'right' | null)` keeps only one open. In its first seconds the page closes both, because VS Code restores them and opens Chat by default; this stops as soon as you tap ☰ or a title-bar button.

## Webviews in the drawers

Many extension panels (Claude Code and others) are *webview views*. VS Code doesn't put a webview inside its view. It keeps the page in a separate layer, a direct child of `.monaco-workbench`, and moves that layer over the view's slot. On phones the drawers are raised above the editor (`z-index: 40`), which also put them above that layer, so those panels looked empty while desktop was fine. `raiseDrawerWebviews()` gives a layer that sits exactly over a slot inside an open drawer `z-index: 41`. It runs when layers are added or moved, when drawers open or close, and once a second. Editor webviews (Markdown preview…) stay below, so an open drawer still covers them.

## Markdown preview in the same tab

The built-in extension (`vscode-extension/`) adds *Preview in This Tab* / *Show Source in This Tab* to the editor title:
- **When it shows.** Only while `vscodeMobile.markdownPreviewInSameTab` is on, which is the default on every device. `Ctrl+Shift+V` is bound to it as well. The markdown extension binds the same key to *Open Preview* and wins the tie, so `setupMarkdownKey()` in `mobile.js` catches the key first and presses the visible button. Inside the preview the key never reaches the page, because the webview frame treats Ctrl+(Shift+)V as paste.
- **How it switches.** It reopens the file with the markdown extension's own preview editor (`vscode.markdown.preview.editor`, through `vscode.openWith`) in the same group, then closes the old tab. A tab with unsaved changes isn't closed.
- **Hidden buttons.** While the button is shown, `mobile.css` hides VS Code's *Open Preview to the Side* and *Show Source*, which would open a second editor. With the setting off, VS Code's buttons come back.

## One editor group on phones

On phones `mergeSplits()` watches the editor part. Whenever there is more than one editor group, it runs VS Code's **View: Join All Editor Groups** through the palette, so the split's editors become tabs in one group. While it runs, `html.pk-quiet` makes the palette invisible. If the palette is already open for you, it waits until you close it. `mobile.css` hides the split buttons in the editor title bar, and the ☰ menu leaves out Split Editor.

## Installable app (PWA)

`server.js` removes VS Code's own manifest link from the workbench page and adds VS Code Mobile's: `public/manifest.webmanifest`, linked with `crossorigin="use-credentials"` so it also loads behind a login proxy. Its icons are PNG (192, 512 and a maskable 512) plus the SVG. Current Chrome-based browsers need no service worker to install a page, so VS Code Mobile doesn't register one at the root; the only service workers are VS Code's webview workers.

## Keyboard lock inside webviews

The keyboard lock sets `inputmode="none"` on text fields. Webviews (Claude Code's chat box, other extension panels) are pages of their own inside frames. They're served from VS Code Mobile's address, so they're same-origin, and `guardFrames()` adds the lock's listeners to every frame document once a second. While the keyboard is locked closed, a field touched inside a webview gets `inputmode="none"` before it receives focus. Unlocking restores every field it changed. `deepActive()` follows focus into frames, so ⌨ also works for a field inside a webview.

## Popup close button

On touch screens, `setupPopupClose()` watches the page for VS Code popups: quick input, context menus, suggestions, parameter hints and hovers (`POPUPS` in `mobile.js`). It shows one ✕ (`#pk-popclose`) just outside the newest popup's top-right corner, or below the popup when there's no room above. Tapping it sends Esc to the element focused inside the popup, which is how VS Code closes all of them; the ✕ keeps focus where it was.

## Workbench shortcuts

VS Code Mobile runs VS Code commands by sending their keyboard shortcuts. Normally the key goes to the focused element, but workbench-wide toggles (☰ / Ctrl+B for the side bar) use `wbCombo()`, which sends the key to the status bar instead. Otherwise a focused terminal or text box would take the key; Ctrl+B in a terminal goes to the shell. Focus stays where it was.

## Keyboard detection

The key bar shows only while the on-screen keyboard is up. The page's viewport tag asks the browser to shrink the page above the keyboard (`interactive-widget=resizes-content`; Chrome, Brave, Edge, Firefox). So the key bar, at the bottom of the page, sits right on the keyboard and no keyboard size has to be computed. The keyboard counts as open when a text field has focus and the visible height dropped by more than 150 px. With nothing focused it is certainly closed, and the full height is measured again. iOS Safari doesn't shrink the page; there the bar is lifted by the gap between the layout and the visible viewport. (The VirtualKeyboard API's overlay mode is not used: Brave reports keyboard sizes that don't match the screen, which left a blank band.)

## Responsive layout

Wide screens get the normal desktop VS Code, untouched. On a narrow screen, `mobile.js` switches to the phone layout before VS Code starts. A narrow screen means at most 760 px wide, or a touch screen at most 500 px tall, such as a phone in landscape. The switch has two parts:

- **VS Code defaults, per device.** The server puts [settings/phone-defaults.json](../settings/phone-defaults.json) on the `mobile.js` script tag (`data-phone-defaults`). `mobile.js` adds them to the workbench's `configurationDefaults` in the page config, and VS Code registers them as default values. User settings still override them. Nothing is written to `settings.json`, so other devices are unaffected.
- **The drawer.** The `pk-phone` class on `<html>` turns the primary and secondary side bars into full-screen overlays between the title bar and the status bar. VS Code still renders and lays out what's inside them. Tapping ☰ toggles the side bar (Ctrl+B). When a tap in the side bar changes the window title, meaning a file was opened, the drawer closes.

The class follows the screen width live (rotation, split screen, resizing a window). Because VS Code's defaults only apply at startup, a banner offers a reload when the screen crosses the breakpoint.

## Staying up mid-session

These choices follow what code-server does (`src/node/wrapper.ts`, `routes/index.ts`, `proxy.ts`), and go a little further. VS Code runs as a separate process, so a crash there doesn't take VS Code Mobile down.
- **Restarts.** VS Code is restarted when it exits, with a backoff of 1s, 2s, 4s … up to 30s. Open tabs reconnect by themselves.
- **Watchdog.** Every 30s the server asks VS Code for `/version`. After 3 misses in a row, a hung process is killed and restarted. code-server has no equivalent.
- **Failed start.** If VS Code doesn't become ready, it is killed so the restart logic takes over.
- **Errors don't exit.** An uncaught error in `server.js` is logged and the server keeps running, as code-server's `uncaughtException` handler does.
- **Bad requests.**
  - A malformed URL gets 400.
  - A broken upstream response gets 502.
  - A client that disconnects mid-download closes the upstream request too.
  - Proxied WebSockets use TCP keep-alive, so idle terminals survive NAT and proxy timeouts.
  - `requestTimeout` is off, so long downloads and uploads aren't cut.

What code-server has that VS Code Mobile doesn't, on purpose:
- **Login.** Tinyauth, Authelia or basic auth in Traefik does it.
- **Heartbeat file and `--idle-timeout`.**
- **Update check.**
- **Ports view display address.** The Ports view shows the forwarded address, not the proxy URL; `localhost` links are rewritten as described in [dev servers](dev-servers.md#c-vs-code-mobiles-own-port-subdomains).

## Ports view and port detection

openvscode-server shows the **Ports** view and auto-detects ports only when the page passes VS Code a `tunnelProvider`. Its options come from the page as JSON, so plain settings can't carry it; code-server builds it into its patched VS Code. `mobile.js` adds it when `workbench.js` parses the configuration JSON: `JSON.parse` is wrapped once, then restored. Two functions are added:
- **`tunnelProvider.tunnelFactory`** "forwards" a port by returning VS Code Mobile's proxy URL for it as the local address: `https://3000-<proxy domain>/`, or `<page origin>/proxy/3000/`. The proxy already exists, so nothing is opened.
- **`resolveExternalUri`** maps `http://localhost:<port>/…` to the same URL for `vscode.env.asExternalUri`, which Live Server, Jupyter and others use. URLs on VS Code Mobile's own host are left alone.

VS Code then does the rest itself:
- it detects servers started in its terminals, from the process list
- it shows "Your application running on port N is available" with **Open in Browser**
- it lists them in the Ports view (Add Port, open, stop forwarding)

## Port subdomains

`VSCODE_MOBILE_PROXY_DOMAIN` works like code-server's `--proxy-domain`. A request whose `Host` matches `{{port}}-…` is proxied to `127.0.0.1:<port>`, with the path unchanged, before any other routing. `proxyTemplate()` passes the template to `mobile.js` (`data-proxy-template`), which rewrites `localhost:<port>` links and `window.open` calls. code-server does this inside its patched VS Code (`proxyEndpointTemplate`); openvscode-server has no such hook.

## Import

`scripts/import-data.js` finds other editors' data folders and imports from them. Endpoints:
- `GET /__vscode-mobile/api/import` lists the sources, plus `offer` (true until an import is done or skipped)
- `POST /__vscode-mobile/api/import` starts a background job, polled at `api/import/status`
- `POST api/import/skip` stops the first-start prompt

Copied extensions are added to VS Code's `extensions/extensions.json`; without an entry there, VS Code ignores the folder. Extensions that won't run here (another CPU or OS build, or an `engines.vscode` newer than the bundled VS Code) are installed with `openvscode-server --install-extension`, which picks a compatible build from Open VSX. `server.js --import` is the same code for `vscode-mobile import`.

The Command Palette entry comes from a built-in extension in `vscode-extension/`:
- **Install:** on every start, `installBuiltinExtension()` copies it into the bundled VS Code's `extensions/vscode-mobile`. It can't be uninstalled, isn't in the user's extension list, and comes back after `npm run update-vscode`.
- **How it works:** the extension runs on the server and calls the same `/__vscode-mobile/api/import` endpoints. VS Code Mobile gives it its address in `VSCODE_MOBILE_INTERNAL_URL`. The UI is native Quick Picks, a progress notification and an output channel.

## Updates

The VS Code server is openvscode-server in `vendor/openvscode-server`, downloaded by `scripts/fetch-vscode.sh`, which stages, patches and swaps the folder.

`server.js` side:
- **Daily check.** It asks GitHub for the latest openvscode-server release and the latest VS Code Mobile release (`VSCODE_MOBILE_GITHUB`, default `Anirban-dev/vs-code-mobile`; a 404 means none published yet), then caches both in `state.json`. `api/update` reports `appLatest` / `appAvailable` next to the VS Code fields.
- **`updateVSCode()`.** It runs the fetch script, then restarts VS Code.
- **Version watch.** A 10-second check compares `.vscode-mobile-version` with the version VS Code was started on, and restarts VS Code when they differ. This catches updates from the CLI and from the other instance sharing the checkout.
- **Auto-update.** It runs the fetch script in `main()` before `startVSCode()`.
- **VS Code Mobile updates.** `updateApp()` starts `vscode-mobile update` detached, so it outlives the server it replaces. Its output goes to `<data>/update.log`. `vscode-mobile update` runs a temporary copy of `install.sh` with the saved source (normally `release`: the newest release bundle, which brings its own tested VS Code).

Endpoints:
- `GET /__vscode-mobile/api/update` returns the status, the current job and its log.
- `POST api/update/check` checks now.
- `POST api/update {"target":"vscode"|"vscode-mobile"}` starts an update.
- `POST api/update/auto {"on":bool}` turns auto-update on or off.

`/__vscode-mobile/health` reports the running VS Code version. `mobile.js` polls it and offers a reload when it changes.

## Releases and images

A release is the tag `vX.Y.Z` (see [development](development.md#ci-and-releases)). `.github/workflows/release.yml` turns it into:
- **Bundles**, from `scripts/build-dist.sh`: `vs-code-mobile-linux-{x64,arm64,armhf}.tar.gz`, each one `vscode-mobile/` folder with the app files (the `FILES` list in `install.sh`) and a patched `vendor/openvscode-server` of the version in `VSCODE_VERSION`, with the built-in extension in place. `install.sh` downloads `releases/latest/download/…` and installs it as is; if the bundle's VS Code is older than the one already installed, the newer one is kept.
- **Images**, from the multi-stage `Dockerfile`: `base` (Debian slim + VS Code + app) → `full` (dev toolbox, sudo) and `slim` (default). Both for amd64 and arm64 on GHCR. At start, `scripts/docker-entrypoint.sh` applies `PUID`/`PGID` (or the owner of `/workspace`), fixes ownership of home and data, then drops to `node` with `setpriv`. `VSCODE_MOBILE_UPDATE_VIA` makes the UI show the pull command instead of Update buttons.

## Editor zoom

`setupEditorZoom()` in `mobile.js`. It is on unless `cfg.editorZoom` is false (Mobile Settings, or ☰ → Editor Zoom).
- **Zoom.** It uses VS Code's own editor font zoom commands (`editor.action.fontZoomIn` / `Out` / `Reset`). The built-in extension binds them to Ctrl+Alt+Shift+9 / 8 / 0, and the page sends those keys to the status bar (`wbCombo`). Nothing is scaled with CSS, so VS Code's layout stays correct. `editor.mouseWheelZoom` stays off: the page decides what zooms.
- **Only on the editor.** A pinch or a Ctrl+wheel counts only when its target is inside `.part.editor .monaco-editor` *and* all its points are inside that element's rectangle. VS Code keeps overlays inside the editor element that can cover the status bar.
- **Touch pinch.** Its moves are stopped before VS Code sees them, because VS Code would scroll with two fingers. The number of steps is `round(ln(distance ratio) / ln(1.1))`.
- **Detached targets.** Zooming makes VS Code redraw its lines, which can detach the element the touch started on, and touch events keep going to that element. So the listeners are also added to that element, and a `WeakSet` makes sure each event is handled once.
- **Stale pinches.** A pinch remembers its finger IDs, so a stale pinch whose touchend got lost ends as soon as other fingers touch.
- **Touchpad and mouse.** A touchpad pinch arrives as Ctrl+wheel with small or fractional deltas and is scaled smoothly. A mouse sends whole notches and gets one step per notch.

## Install info and uninstall API

`GET /__vscode-mobile/api/about` returns the versions, paths and whether this is an installed copy. `POST /__vscode-mobile/api/uninstall {"purge": bool}` removes an installed copy and then exits; the menu's Uninstall… item calls it. Like every write, it requires the `x-vscode-mobile: 1` header and a same-origin request. A source checkout refuses it with 409.
