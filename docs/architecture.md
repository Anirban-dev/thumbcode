# How it works

```
                        ┌──────────────────────── Thumbcode (server.js) ──────────────────────────┐
browser ──HTTP/WS──►    │ /__thumbcode/*        mobile layer files, health, settings API              │
 (phone)   :41739       │ /proxy/<port>/*    ──► 127.0.0.1:<port>   (your dev servers)              │
                        │ everything else    ──► the editor on 127.0.0.1:<random>                   │
                        │                        + secret token, + mobile layer injected in the page│
                        └───────────────────────────────────────────────────────────────────────────┘
```

## The pieces

**The editor** is Microsoft's open-source VS Code server as built by [code-server](https://github.com/coder/code-server), which follows each VS Code release within days or weeks. `npm run setup` downloads code-server's release and keeps two parts of it in `vendor/openvscode-server`: `lib/vscode` (the editor, with GitHub Copilot as a built-in extension) and its Node. code-server's own web server, login page and proxy are not used. 32-bit ARM has no such build and gets Gitpod's openvscode-server 1.109.5, the engine Thumbcode used before; that is where the folder's name comes from, and installed copies look for it there. `server.js`, `mobile.js` and both patches work with either one. Thumbcode starts the editor as a child process on a random localhost port and checks that it's ready. If it crashes, Thumbcode restarts it, waiting a little longer each time. When Thumbcode stops (Ctrl+C, SIGTERM, terminal closed), it stops the server's whole process group, which includes extension hosts and terminals.

**Connection token.** The internal Thumbcode editor requires a secret token. Thumbcode adds it to every request as a cookie on the way in, so the browser never sees it, and no other local process can use the internal port.

**Reverse proxy.** `server.js` forwards HTTP and WebSocket traffic. For the Thumbcode page itself (the "workbench" HTML), it:

1. adds `interactive-widget=resizes-content` and `viewport-fit=cover` to the viewport tag, so the phone keyboard resizes the page instead of covering it;
2. sets `webviewEndpoint` so webviews load from Thumbcode, not Microsoft's CDN (see below);
3. adds `mobile.css`, `mobile.js` and the app manifest.

**Same-origin protection.** WebSocket upgrades and non-GET requests whose `Origin` doesn't match the host are refused. That stops other websites in the same browser from driving your editor or terminals. There is no login. Authentication is the job of the proxy in front (see [deployment](deployment.md)).

## The mobile layer (`public/mobile.js`)

It's loaded synchronously in `<head>`, before Thumbcode starts.

- **Viewport fitting.** Thumbcode sizes itself from `window.innerHeight` (and `visualViewport.height` on iOS). The script redefines these getters to subtract the key bar's height, then fires a `resize` event. Thumbcode's own layout then leaves room for the bar, and nothing gets cut off. When the keyboard opens, the bar follows the visual viewport.
- **Key synthesis.** Bar keys dispatch `KeyboardEvent`s with the correct `key`, `code` and `keyCode` to the focused element. Thumbcode's keybinding system and the terminal (xterm.js) handle them like real keys. Text is inserted with `execCommand('insertText')`, or through `EditContext` when the editor uses it, so auto-closing brackets and undo behave normally.
- **Sticky modifiers** catch the next `beforeinput` (phone keyboard) or `keydown` (hardware keyboard) and turn it into a key combination.
- **Commands without a shortcut** (Zen mode, Font ±…) are run by opening the command palette and typing the command's English title.
- **Focus is preserved.** Taps on the bar call `preventDefault()` on `mousedown`, so the editor keeps focus and the phone keyboard stays open.
- **Theme.** Colours are read from Thumbcode's CSS variables, so the bar matches any theme.

## Webviews

The editor renders webviews (Markdown preview, extension panels) in an iframe that, by default, loads from `https://<hash>.vscode-cdn.net` for origin isolation. Thumbcode serves them itself instead:

- `scripts/patch-webview.js` adds the same exception code-server uses to `pre/index.html`: a frame on the same host as the editor is accepted. It recomputes the page's CSP script hash so the patched script is still allowed. It runs at setup and on every start, and does nothing if already applied.
- The page's `webviewEndpoint` is set to the local `…/out/vs/workbench/contrib/webview/browser/pre` path. `mobile.js` turns it into an absolute URL, because the editor derives the expected message origin from it.

The trade-off, as with code-server: webviews share the editor's origin instead of each getting their own subdomain.

## Dev-server proxy

`/proxy/<port>/x` → `127.0.0.1:<port>/x`, and `/absproxy/<port>/x` keeps the prefix. `Host` and `Origin` are rewritten to `localhost:<port>`, so dev servers with host checks accept the requests. `Location` redirects are kept inside the prefix. See [dev servers](dev-servers.md).

## Webviews behind a login

Each webview frame registers a service worker (`…/webview/browser/pre/service-worker.js?v=N&…`). Stock editor registers it with `{ type: 'module' }`, and browsers fetch module service workers without cookies, so a login proxy redirects that request to its sign-in page and the webview fails. Thumbcode fixes this in three places:

- `scripts/patch-webview.js` changes the frame to register a classic worker. The script has no imports, and classic worker fetches carry cookies. The frame's CSP hash is recomputed.
- The editor serves its static files with a one-year cache, so `mobile.js` points `webviewEndpoint` at `/__webview-2/<original path>`. `server.js` (`WEBVIEW_ALIAS`) maps that back to the original path and serves it with `no-cache`. Bump the number whenever the patch changes.
- `mobile.js` also registers the same worker from the main page at startup. The server passes the version `N` in `data-sw-version`; it is read from the bundled editor.

## Phone drawers

On phones the editor is the home screen. Thumbcode's side bar (Explorer, Search, Git…) is the left drawer, opened with ☰ or a swipe from the left edge. The secondary side bar (Chat / agents) is the right drawer, opened with a swipe from the right edge. Thumbcode's own layout toggles (left side bar, panel, right side bar) stay in the title bar on phones (`workbench.layoutControl.type: toggles` in the phone defaults); a toggle that opens one drawer closes the other. Both are drawn full-screen between the title bar and status bar. Thumbcode keeps its view switcher (activity bar location `top`) in the side bar header; on phones `mobile.css` draws that header as a 48px icon column on the drawer's left, like desktop's activity bar. It exists only while the drawer is open, so the editor keeps the full width. The editor still decides how many icons fit by adding up their widths as if they were a row, and hides the rest behind "…". So each slot measures 2px wide and the 40px tile overflows it: every view always fits, and the column scrolls instead. `setDrawer('left' | 'right' | null)` keeps only one open. In its first seconds the page closes both, because the editor restores them and opens Chat by default; this stops as soon as you tap ☰ or a title-bar button.

## Webviews in the drawers

Many extension panels (Claude Code and others) are *webview views*. Thumbcode doesn't put a webview inside its view. It keeps the page in a separate layer, a direct child of `.monaco-workbench`, and moves that layer over the view's slot. On phones the drawers are raised above the editor (`z-index: 40`), which also put them above that layer, so those panels looked empty while desktop was fine. `raiseDrawerWebviews()` gives a layer that sits exactly over a slot inside an open drawer `z-index: 41`. It runs when layers are added or moved, when drawers open or close, and once a second. Editor webviews (Markdown preview…) stay below, so an open drawer still covers them. Newer editors (1.151, not 1.109) wrap each layer in one more element with `clip-path`, placed with CSS anchors: the wrapper is what gets raised, and `mobile.css` makes it `position: fixed`, because an absolute element can't be anchored to a view inside a fixed drawer (it ends up 0×0 and clips the whole panel away).

## Markdown preview in the same tab

The built-in extension (`thumbcode-extension/`) adds *Preview in This Tab* / *Show Source in This Tab* to the editor title:
- **When it shows.** Only while `thumbcode.markdownPreviewInSameTab` is on, which is the default on every device. `Ctrl+Shift+V` is bound to it as well. The markdown extension binds the same key to *Open Preview* and wins the tie, so `setupMarkdownKey()` in `mobile.js` catches the key first and presses the visible button. Inside the preview the key never reaches the page, because the webview frame treats Ctrl+(Shift+)V as paste.
- **How it switches.** It reopens the file with the markdown extension's own preview editor (`vscode.markdown.preview.editor`, through `vscode.openWith`) in the same group, then closes the old tab. A tab with unsaved changes isn't closed.
- **Hidden buttons.** While the button is shown, `mobile.css` hides Thumbcode's *Open Preview to the Side* and *Show Source*, which would open a second editor. With the setting off, Thumbcode's buttons come back.

## One editor group on phones

On phones `mergeSplits()` watches the editor part. Whenever there is more than one editor group, it runs Thumbcode's **View: Join All Editor Groups** through the palette, so the split's editors become tabs in one group. While it runs, `html.pk-quiet` makes the palette invisible. If the palette is already open for you, it waits until you close it. `mobile.css` hides the split buttons in the editor title bar, and the ☰ menu leaves out Split Editor.

## Installable app (PWA)

`server.js` removes the editor's own manifest link from the workbench page and adds Thumbcode's: `public/manifest.webmanifest`, linked with `crossorigin="use-credentials"` so it also loads behind a login proxy. Its icons are PNG (192, 512 and a maskable 512) plus the SVG. Current Chrome-based browsers need no service worker to install a page, so Thumbcode doesn't register one at the root; the only service workers are the editor's webview workers.

## Keyboard lock inside webviews

The keyboard lock sets `inputmode="none"` on text fields. Webviews (Claude Code's chat box, other extension panels) are pages of their own inside frames. They're served from Thumbcode's address, so they're same-origin, and `guardFrames()` adds the lock's listeners to every frame document once a second. While the keyboard is locked closed, a field touched inside a webview gets `inputmode="none"` before it receives focus. Unlocking restores every field it changed. `deepActive()` follows focus into frames, so ⌨ also works for a field inside a webview.

## Popup close button

On touch screens, `setupPopupClose()` watches the page for Thumbcode popups: quick input, context menus, suggestions, parameter hints and hovers (`POPUPS` in `mobile.js`). It shows one ✕ (`#pk-popclose`) just outside the newest popup's top-right corner, or below the popup when there's no room above. Tapping it sends Esc to the element focused inside the popup, which is how Thumbcode closes all of them; the ✕ keeps focus where it was.

## Workbench shortcuts

Thumbcode runs editor commands by sending their keyboard shortcuts. Normally the key goes to the focused element, but workbench-wide toggles (☰ / Ctrl+B for the side bar) use `wbCombo()`, which sends the key to the status bar instead. Otherwise a focused terminal or text box would take the key; Ctrl+B in a terminal goes to the shell. Focus stays where it was.

## Keyboard detection

The key bar shows only while the on-screen keyboard is up. The page's viewport tag asks the browser to shrink the page above the keyboard (`interactive-widget=resizes-content`; Chrome, Brave, Edge, Firefox). So the key bar, at the bottom of the page, sits right on the keyboard and no keyboard size has to be computed. The keyboard counts as open when a text field has focus and the visible height dropped by more than 150 px (or 30% of the full height, if that is less: a phone on its side). The field may be inside a webview: `deepActive()` looks into its frame. With nothing focused it is certainly closed, and the full height is measured again. When the phone is turned with the keyboard up, the new full height is worked out from the screen's. A check every 0.7 s catches changes no event told about. iOS Safari doesn't shrink the page; there the bar is lifted by the gap between the layout and the visible viewport. (The VirtualKeyboard API's overlay mode is not used: Brave reports keyboard sizes that don't match the screen, which left a blank band.)

## Touch selection and the clipboard

The editor and the terminal draw their own text, so the phone's own selection doesn't work there. `setupSelect()` takes over a long-press and draws the handles and the bar. The word is selected while the finger is still down (`holdText()`, from the hold timer in `setupScroll()`). Android also sends a `contextmenu` event in the middle of a long-press; `onLongPressMenu()` stops it, or the editor's menu would open with a Copy that has nothing selected yet. The selected text is kept (`sel.text`), so Copy still works if a terminal program redraws the screen first. Headless browsers don't send that `contextmenu`: a test has to dispatch it itself, about 500 ms after `touchstart`.

- **Selecting** is done with mouse events, which both understand. In the terminal, Shift is added when a program uses the mouse itself.
- **Focus never moves.** If the keyboard is closed, `quiet()` marks the field with `inputmode="none"` before it gets focus; `loud()` undoes that on a real tap or ⌨.
- **Reading the selection:** `selectedText()` sends the editor or terminal a `copy` event that has its own clipboard.
- **Pasting** sends a `paste` event. The terminal handles it without calling `preventDefault()`, so its text must not be inserted again.
- **Ctrl + C, X and V from the key bar** can't be sent as keys: the browser ignores keys that come from a script. `sendShortcut()` does the copying and pasting itself.

## Focus in side panels

Thumbcode shows a side panel without moving focus, so typing would go on in the file. `setupPanelFocus()` watches the workbench's classes (`nosidebar`, `noauxiliarybar`) and clicks on the view icons. It then focuses the panel's text box (`panelField()`, which also looks into webviews) or blurs the editor. An extension's panel takes a moment to load, so it keeps trying for 3 s, until you click somewhere. Panels that open without a tap, click or key press are left alone.

## Responsive layout

Wide screens get the normal desktop Thumbcode, untouched. On a narrow screen, `mobile.js` switches to the phone layout before Thumbcode starts. A narrow screen means at most 760 px wide, or a touch screen at most 500 px tall, such as a phone in landscape. The switch has two parts:

- **Thumbcode defaults, per device.** The server puts [settings/phone-defaults.json](../settings/phone-defaults.json) on the `mobile.js` script tag (`data-phone-defaults`). `mobile.js` adds them to the workbench's `configurationDefaults` in the page config, and Thumbcode registers them as default values. User settings still override them. Nothing is written to `settings.json`, so other devices are unaffected.
- **The drawer.** The `pk-phone` class on `<html>` turns the primary and secondary side bars into full-screen overlays between the title bar and the status bar. Thumbcode still renders and lays out what's inside them. Tapping ☰ toggles the side bar (Ctrl+B). When a tap in the side bar changes the window title, meaning a file was opened, the drawer closes.

The class follows the screen width live (rotation, split screen, resizing a window). Because Thumbcode's defaults only apply at startup, a banner offers a reload when the screen crosses the breakpoint.

## Staying up mid-session

These choices follow what code-server does (`src/node/wrapper.ts`, `routes/index.ts`, `proxy.ts`), and go a little further. The editor runs as a separate process, so a crash there doesn't take Thumbcode down.
- **Restarts.** The editor is restarted when it exits, with a backoff of 1s, 2s, 4s … up to 30s. Open tabs reconnect by themselves.
- **Watchdog.** Every 30s the server asks the editor for `/version`. After 3 misses in a row, a hung process is killed and restarted. code-server has no equivalent.
- **Failed start.** If the editor doesn't become ready, it is killed so the restart logic takes over.
- **Errors don't exit.** An uncaught error in `server.js` is logged and the server keeps running, as code-server's `uncaughtException` handler does.
- **Bad requests.**
  - A malformed URL gets 400.
  - A broken upstream response gets 502.
  - A client that disconnects mid-download closes the upstream request too.
  - Proxied WebSockets use TCP keep-alive, so idle terminals survive NAT and proxy timeouts.
  - `requestTimeout` is off, so long downloads and uploads aren't cut.

What code-server has that Thumbcode doesn't, on purpose:
- **Login.** Tinyauth, Authelia or basic auth in Traefik does it.
- **Heartbeat file and `--idle-timeout`.**
- **Update check.**
- **Ports view display address.** The Ports view shows the forwarded address, not the proxy URL; `localhost` links are rewritten as described in [dev servers](dev-servers.md#c-thumbcodes-own-port-subdomains).

## Ports view and port detection

The editor shows the **Ports** view and auto-detects ports only when the page passes it a `tunnelProvider`. Its options come from the page as JSON, so plain settings can't carry it. code-server's build has one of its own for its `/proxy/<port>/` paths, which doesn't know Thumbcode's port subdomains; `patch-ports.js` makes it keep ours. `mobile.js` adds it when `workbench.js` parses the configuration JSON: `JSON.parse` is wrapped once, then restored. Two functions are added:
- **`tunnelProvider.tunnelFactory`** "forwards" a port by returning Thumbcode's proxy URL for it as the local address: `https://3000-<proxy domain>/`, or `<page origin>/proxy/3000/`. The proxy already exists, so nothing is opened.
- **`resolveExternalUri`** maps `http://localhost:<port>/…` to the same URL for `vscode.env.asExternalUri`, which Live Server, Jupyter and others use. URLs on Thumbcode's own host are left alone.

Thumbcode then does the rest itself:
- it detects servers started in its terminals, from the process list
- it shows "Your application running on port N is available" with **Open in Browser**
- it lists them in the Ports view (Add Port, open, stop forwarding)

**Stopped ports.** The editor saves forwarded ports in the browser and restores them on every page load, but it only removes a port by itself if it was detected since that load. After a reload, or when a server stopped while the page was closed, dead rows stayed. No embedder option or command can fix that, so `scripts/patch-ports.js` changes two places in `workbench.js`: a stopped server removes restored auto-forwarded rows too, and after the restore the first port scan removes auto-forwarded rows with nothing listening. Rows added by hand or by extensions are left alone.
- `serveWorkbench()` in `server.js` applies it while serving the file; nothing changes on disk.
- The page requests the file with `?thumbcode=<N>` (`WORKBENCH_PATCH`), because browsers keep it for a year.
- If an editor update changes that code, the file is served as it is and the log says `ports patch skipped`.

## Port subdomains

`THUMBCODE_PROXY_DOMAIN` works like code-server's `--proxy-domain`. A request whose `Host` matches `{{port}}-…` is proxied to `127.0.0.1:<port>`, with the path unchanged, before any other routing. `proxyTemplate()` passes the template to `mobile.js` (`data-proxy-template`), which rewrites `localhost:<port>` links and `window.open` calls. code-server does this inside its patched editor (`proxyEndpointTemplate`); openvscode-server has no such hook.

## Import

`scripts/import-data.js` finds other editors' data folders and imports from them. Endpoints:
- `GET /__thumbcode/api/import` lists the sources, plus `offer` (true until an import is done or skipped)
- `POST /__thumbcode/api/import` starts a background job, polled at `api/import/status`
- `POST api/import/skip` stops the first-start prompt

Copied extensions are added to Thumbcode's `extensions/extensions.json`; without an entry there, Thumbcode ignores the folder. Extensions that won't run here (another CPU or OS build, or an `engines.vscode` newer than the bundled editor) are installed with `openvscode-server --install-extension`, which picks a compatible build from Open VSX. `server.js --import` is the same code for `thumbcode import`.

The Command Palette entry comes from a built-in extension in `thumbcode-extension/`:
- **Install:** on every start, `installBuiltinExtension()` copies it into the bundled editor's `extensions/thumbcode`. It can't be uninstalled, isn't in the user's extension list, and comes back after `npm run update-editor`.
- **How it works:** the extension runs on the server and calls the same `/__thumbcode/api/import` endpoints. Thumbcode gives it its address in `THUMBCODE_INTERNAL_URL`. The UI is native Quick Picks, a progress notification and an output channel.

## Editor page details

What `server.js` does for code-server's build of the editor, besides the proxying:
- **Page configuration.** Its addresses are relative, so the webview address is made absolute. The options for code-server's own server (its update check, logout, service worker, proxy template, telemetry) are removed, and the product name is set to Thumbcode.
- **`POST /mint-key`.** The editor encrypts saved logins (GitHub, Copilot) in the browser with a key that is half from the server. Thumbcode keeps that half in `<data>/web-key` (0600) and gives it only to its own page. Deleting the file signs every browser out.
- **Compression.** The editor's server sends its files uncompressed, and `workbench.js` alone is about 26 MB. Thumbcode gzips scripts, styles, JSON, SVG and wasm; `workbench.js` is patched and compressed once, when the editor is ready, and kept in memory.

## Updates

The editor is in `vendor/openvscode-server`, or in `<data>/engine/v<version>` when the app's folder is read-only or has no editor (Docker). `scripts/editor-store.js` decides and picks the version to run; `scripts/fetch-editor.sh` downloads one: it stages, patches and moves the folder. `prepareEditor()` runs before the editor starts and gets the version in `THUMBCODE_EDITOR_VERSION` if there is none or an older one. Once an editor in the data folder is ready, `prune()` deletes the others; one that fails to start three times is remembered in `state.json` (`badEditor`) and the previous one is used.

`server.js` side:
- **Daily check.** It asks GitHub for the latest code-server release (on 32-bit ARM: openvscode-server) and the latest Thumbcode release (`THUMBCODE_GITHUB`, default `Anirban-dev/thumbcode`; a 404 means none published yet), then caches both in `state.json`. `api/update` reports `appLatest` / `appAvailable` next to the editor fields (`current` / `latest`).
- **`updateEditor()`.** It runs the fetch script, then restarts the editor.
- **Version watch.** A 10-second check compares `.thumbcode-version` with the version the editor was started on, and restarts the editor when they differ. This catches updates from the CLI and from the other instance sharing the checkout.
- **Auto-update.** `prepareEditor()` also looks for the newest version.
- **Thumbcode updates.** `updateApp()` starts `thumbcode update` detached, so it outlives the server it replaces. Its output goes to `<data>/update.log`. `thumbcode update` runs a temporary copy of `install.sh` with the saved source (normally `release`: the newest release bundle, which brings its own tested editor).
- **Push updates** (`scripts/app-update.js`). `check()` compares the git blob hash of every app file (`APP_PATHS`) with the branch's tree on GitHub, so no commit needs to be recorded at install time. `install()` unpacks the commit into `<data>/app/<commit>`, starts it once on a spare port (`trial()`), and writes `current.json`. At start, the installed `server.js` (`BASE_DIR`) finds that file and loads the pushed `server.js` in the same process; the editor is the same one, or a newer one that the push asks for. `current.json` holds a hash of the base's files, so a new image or reinstall wins. `restartSelf()` uses `process.execve`, which keeps the pid, so pid files, containers and systemd don't notice.

Endpoints:
- `GET /__thumbcode/api/update` returns the status, the current job and its log.
- `POST api/update/check` checks now.
- `POST api/update {"target":"editor"|"thumbcode"|"push"|"installed"}` starts an update (`push`: the newest push; `installed`: back to the installed copy).
- `POST api/update/auto {"on":bool}` turns auto-update on or off.

`/__thumbcode/health` reports the running editor version and pushed commit (`app`). `mobile.js` polls it and offers a reload when it changes.

## Page title

The browser tab shows the open folder's name. `mobile.js` sets a default for the editor's `window.title` setting (`${dirty}${rootName}`; on phones the file name follows, because the drawer closes when the title changes). A `window.title` in your settings wins.

In an installed app (PWA), Chrome and Edge build the window and taskbar title themselves: with one window they ignore the page title and show only the app's name, unless the page has `<meta name="application-title">`. `syncTitle()` keeps that tag equal to the title, which gives "Thumbcode - folder". The "Thumbcode - " part comes from the browser and can't be removed by the page.

## Releases and images

A release is the tag `vX.Y.Z` (see [development](development.md#ci-and-releases)). `.github/workflows/release.yml` turns it into:
- **Bundles**, from `scripts/build-dist.sh`: `thumbcode-linux-{x64,arm64,armhf}.tar.gz`, each one `thumbcode/` folder with the app files (the `FILES` list in `install.sh`) and a patched `vendor/openvscode-server` of the version in `THUMBCODE_EDITOR_VERSION`, with the built-in extension in place. `install.sh` downloads `releases/latest/download/…` and installs it as is; if the bundle's editor is older than the one already installed, the newer one is kept.
- **Images**, from the multi-stage `Dockerfile`: `base` (Debian slim + Thumbcode + app) → `full` (dev toolbox, sudo) and `slim` (default). Both for amd64 and arm64 on GHCR. At start, `scripts/docker-entrypoint.sh` applies `PUID`/`PGID` (or the owner of `/workspace`), fixes ownership of home and data, then drops to `node` with `setpriv`. `THUMBCODE_UPDATE_VIA` makes the UI show the pull command instead of Update buttons.

## Scroll speed

`setupScroll()` in `mobile.js`. The editor doesn't scroll natively: it turns touches into `-monaco-gesturechange` events (`-xterm-gesturechange` in the terminal) that move the page 1:1, and its own flick stops after a fraction of a second.
- **Scaling.** A capture listener on `window` changes the `translationX/Y` of those events before the editor reads them. Only whole pixels are sent and the rest is carried over, because the editor cuts scroll positions to whole pixels.
- **Glide.** The editor's own flick events (no `pageX`) are swallowed and replaced by an exponential slowdown.
- **Removed lines.** Faster than the finger, the touched line soon leaves the screen and is removed from the page. Its touch events then no longer reach the document. So `touchmove` is also listened to on the element itself, and once it has been removed Thumbcode sends the scroll events for the rest of that touch.
- **Two fingers.** `setupEditorZoom()` decides once per pinch whether the fingers scroll or zoom.
- **Wheel.** The deltas of the `wheel` event are overridden on the event object. Alt + wheel stays the editor's own fast scrolling; only the difference to 5× is added.

## Phone top bar

`tidyTopBar()` in `mobile.js` puts the class `tc-off` on the buttons that aren't wanted. `fileButtons()` decides what counts as a file's button and `KEEP_LABEL` / `KEEP_ICON` which ones stay by default. `cfg.topShow` / `cfg.topHide` hold what you changed in Mobile Settings.

## Editor zoom

`setupEditorZoom()` in `mobile.js`. It is on unless `cfg.editorZoom` is false (Mobile Settings, or ☰ → Editor Zoom).
- **Zoom.** It uses Thumbcode's own editor font zoom commands (`editor.action.fontZoomIn` / `Out` / `Reset`). The built-in extension binds them to Ctrl+Alt+Shift+9 / 8 / 0, and the page sends those keys to the status bar (`wbCombo`). Nothing is scaled with CSS, so Thumbcode's layout stays correct. `editor.mouseWheelZoom` stays off: the page decides what zooms.
- **Only on the editor.** A pinch or a Ctrl+wheel counts only when its target is inside `.part.editor .monaco-editor` *and* all its points are inside that element's rectangle. Thumbcode keeps overlays inside the editor element that can cover the status bar.
- **Touch pinch.** Its moves are stopped before Thumbcode sees them, because Thumbcode would scroll with two fingers. The number of steps is `round(ln(distance ratio) / ln(1.1))`.
- **Detached targets.** Zooming makes Thumbcode redraw its lines, which can detach the element the touch started on, and touch events keep going to that element. So the listeners are also added to that element, and a `WeakSet` makes sure each event is handled once.
- **Stale pinches.** A pinch remembers its finger IDs, so a stale pinch whose touchend got lost ends as soon as other fingers touch.
- **Touchpad and mouse.** A touchpad pinch arrives as Ctrl+wheel with small or fractional deltas and is scaled smoothly. A mouse sends whole notches and gets one step per notch.

## Install info and uninstall API

`GET /__thumbcode/api/about` returns the versions, paths and whether this is an installed copy. `POST /__thumbcode/api/uninstall {"purge": bool}` removes an installed copy and then exits; the button in Mobile Settings → About & uninstall calls it. Like every write, it requires the `x-thumbcode: 1` header and a same-origin request. A source checkout refuses it with 409.
