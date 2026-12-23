# Troubleshooting

### `port 41739 is already in use` (or 3000 with `npm run dev`)

VS Code Mobile is already running. Find it and stop it:

```bash
pgrep -af "server.js"          # or: ss -ltnp | grep 41739
kill <pid>                     # stops VS Code and its terminals too
```

### `VS Code server not installed. Run: ./install.sh (or: npm run setup)`

`vendor/` is missing (it isn't committed to git). Installed copy: `vscode-mobile update-vscode`. Source checkout: `npm run setup`.

### Page shows "Starting VS Code…" forever

The internal server can't start. Run with `VSCODE_MOBILE_DEBUG=1 npm start` to see its output. Common causes:
- an unsupported CPU (only Linux x64/arm64/armhf)
- a broken download: fix it with `npm run update-vscode`

### Started from a code-server terminal and it stops when the terminal closes

That's expected: closing a terminal sends SIGHUP, and VS Code Mobile shuts down cleanly. To keep it running, use `setsid npm start > ~/.local/share/vscode-mobile/vscode-mobile.log 2>&1 < /dev/null &`, tmux, or start it from the container entrypoint ([deployment](deployment.md#start-it-automatically-with-the-container)). `nohup` does **not** help.

### `https://41739-code.<domain>` shows code-server's login or a 502

- Log in to code-server first, in the same browser.
- A 502 means nothing is listening on 41739. Is VS Code Mobile running, *inside the same container* as code-server?

### Traefik returns 404 for every route

Look at Traefik's log. If it says `client version 1.24 is too old`, your Traefik is older than v3.6 and doesn't work with Docker Engine 29+. Use `traefik:v3.6` or newer.

Otherwise check:
- `traefik.enable=true`
- that `traefik.docker.network` names a network both containers share
- that the `Host()` rule matches the hostname you open

### `EACCES: permission denied` when saving (Docker)

The container user doesn't own your bind-mounted files. Start it with your ids (no rebuild needed):

```bash
docker run … -e PUID=$(id -u) -e PGID=$(id -g) … ghcr.io/anirban-dev/vs-code-mobile
# compose: set PUID / PGID in deploy/.env, then docker compose up -d
```

Without PUID/PGID the entrypoint uses the owner of `/workspace`, so this mostly happens when `/workspace` itself is owned by root but the files inside aren't.

### Container restarts with `EACCES … /home/node/.vscode-mobile/connection-token`

You're on an image built before the entrypoint fix. Pull the current image (`docker compose pull && docker compose up -d`). The current entrypoint fixes the data volume's ownership automatically.

### The key bar doesn't appear

- By default it shows only **while the phone keyboard is open**. Tap the small ⌨ button (always in the bottom-right corner) to bring up the keyboard, and the bar comes with it.
- On a desktop, to keep it on screen: ☰ → Mobile Settings → Show key bar → *Always*.
- If you turned it off, ☰ → Key Bar turns it back on.

### Ctrl + letter types the letter instead of running the shortcut

Word-suggesting keyboards (Gboard, SwiftKey) send letters as "composition", which is hard to intercept. Fixes:
1. Make sure the phone layout is on: ☰ → Mobile Settings → Layout → Automatic or Always phone. It sets `editor.editContext: false`. Also check that your own `settings.json` doesn't set `editor.editContext` to `true`.
2. Use the dedicated keys (Save, Find, //, ⌘P) or the ☰ menu.
3. Turn off word suggestions for the browser in your keyboard's settings.

### Paste says "Clipboard blocked"

Clipboard reading needs HTTPS (or `localhost`) and your permission. Allow clipboard access for the site in the browser's site settings.

### The keyboard covers the editor (iPhone)

Safari doesn't support `interactive-widget`. VS Code Mobile falls back to tracking the visual viewport. If something is still covered, rotate the phone or tap ⌨ twice to re-sync. Using Add to Home Screen also helps.

### `Error loading webview: … Could not register service worker … The script resource is behind a redirect`

VS Code registers each webview's service worker as a *module* worker, and browsers fetch module service workers **without cookies**. A login proxy in front of VS Code Mobile (Tinyauth, Authelia, oauth2-proxy, Cloudflare Access, …) therefore sees a signed-out request and redirects it to its sign-in page, which browsers refuse for service workers.

VS Code Mobile fixes this itself: `scripts/patch-webview.js` makes the webview register the worker as a classic script, which does send cookies. It serves webviews from a fresh `/__webview-2/…` URL, so browsers don't keep the old cached copy. Restart VS Code Mobile (`vscode-mobile restart`) and reload the page once.

If you still see the error, your login has probably expired. VS Code Mobile then shows **"Your login has expired… Sign in again"**; tap it.

### An extension panel is empty on the phone but fine on the PC

Panels such as Claude Code's are webviews drawn in a separate layer over the side bar. The phone drawers used to cover that layer. VS Code Mobile now raises such layers above the open drawer. Reload the page to get this fix. If a panel is still empty, open it once on a wider screen or in the editor area (drag its tab there) and report which extension it is.

### Webviews (Markdown preview, extension panels) are blank

- Use HTTPS or `localhost`. Webviews need a secure context (`crypto.subtle`, service workers).
- Run `npm run update-vscode` to re-download and re-patch.
- Look for the log line `webviews will use the Microsoft CDN: …`. It means the patch couldn't be applied to that VS Code version; webviews then load from `vscode-cdn.net`, which needs internet access.

### An extension isn't in the marketplace

VS Code Mobile uses [Open VSX](https://open-vsx.org). Microsoft-only extensions (Pylance, C# Dev Kit, Live Share, Remote-*) aren't published there. Use the open alternatives (e.g. BasedPyright for Python), or download a `.vsix` and use *Extensions → ⋯ → Install from VSIX…* (check the extension's license first).

### The import prompt never appeared, or I skipped it

It is shown once, and only when another editor's data is found. Import any time:
- Command Palette (F1) → **VS Code Mobile: Import Settings & Extensions…**
- phone: ☰ → **Import…**
- open `/__vscode-mobile/import`
- terminal: `vscode-mobile import`

If your editor wasn't found, give its folder, for example `vscode-mobile import ~/.local/share/code-server`.

### An imported extension is missing

The import log names each extension it couldn't bring over. Usually the extension needs a newer VS Code than the bundled one, and Open VSX has no older compatible version. Check for a newer VS Code (Command Palette → *VS Code Mobile: Check for Updates…*). openvscode-server releases follow VS Code's by a few weeks, so it may not be out yet. You can also install an older `.vsix` of the extension by hand. Reload the window after importing.

### `https://3000-mobile.example.com` doesn't reach my app

- VS Code Mobile needs `VSCODE_MOBILE_PROXY_DOMAIN`: check `vscode-mobile config` (it lists the settings) or the startup log line `port subdomains: …`.
- Your proxy must route that hostname to VS Code Mobile. `vscode-mobile traefik <domain> --ports` writes a wildcard router.
- HTTPS for wildcard names needs a wildcard certificate (DNS challenge).
- Inside a fat container, `3000-code.<domain>` addresses go through **code-server's** proxy, not VS Code Mobile's. That's fine too.

### "Do you trust the authors of the files in this folder?" every time

Trust is stored per browser. Tap *Yes* once per device, or tick "Trust the authors of all files in the parent folder" for your projects folder.

### Update problems

- **"could not check: …" in Mobile Settings → Updates.** VS Code Mobile can't reach `api.github.com` (offline, or behind a firewall). Updating by hand needs the same access: `vscode-mobile update-vscode`.
- **After an update the page says it lost the connection.** Reload it. The banner "VS Code was updated… Reload" does the same.
- **An update broke something.** Pin the previous version and reinstall it: `vscode-mobile config vscode_version v1.xx.x && vscode-mobile update-vscode && vscode-mobile restart`. Its number is in the log, `vscode-mobile logs`.
- **No update banner.** It shows once per version. Check by hand in ☰ → Updates…, or check whether `VSCODE_MOBILE_UPDATE_CHECK=0` or `VSCODE_MOBILE_VSCODE_VERSION` is set.

### The installer says "release not found" or falls back to the source

`install.sh` downloads the release bundle for your CPU from GitHub Releases. If no release exists yet, or GitHub can't be reached, it warns and installs from the source instead (git clone or a GitHub tarball, then downloads VS Code itself). With `VSCODE_MOBILE_VERSION=vX.Y.Z` it stops instead, because you asked for that release. Check the tag on the [releases page](https://github.com/Anirban-dev/vs-code-mobile/releases), or install from a downloaded bundle: `VSCODE_MOBILE_SOURCE=./vs-code-mobile-linux-arm64.tar.gz bash install.sh`.

### A Docker image doesn't exist for my CPU

Images are built for amd64 and arm64. On 32-bit ARM (armhf), use the installer, which has an armhf bundle, or build the image yourself: `docker build -t vscode-mobile .`.
