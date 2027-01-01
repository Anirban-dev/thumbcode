# Getting started

## Requirements

- Linux on x64, arm64 or armhf
- `bash`, `curl` (or `wget`) and `tar`. That's all: Thumbcode runs on the Node runtime that ships inside the Thumbcode editor, so you don't need Node.js. Running from source with `npm start` / `npm run dev` does use your own Node 18+.
- About 300 MB of disk space for the Thumbcode editor, plus your extensions

Thumbcode has no npm dependencies, so `npm install` isn't needed.

## 1. Install

**Easiest: the installer.** It downloads the release bundle for your CPU (Thumbcode + Thumbcode editor + its Node, ready to run), installs it into `~/.local`, adds the `thumbcode` command and starts Thumbcode on port 41739. If there is no release bundle for your CPU, it installs from the source on `main` and downloads the editor separately:

```bash
curl -fsSL https://raw.githubusercontent.com/Anirban-dev/thumbcode/main/install.sh | bash
thumbcode status        # the URLs to open
```

Pin a release with `THUMBCODE_VERSION=vX.Y.Z` (it must be on the [Releases page](https://github.com/Anirban-dev/thumbcode/releases); there is no fallback for a pinned version). To uninstall, open ☰ → **Mobile Settings** and use the button at the bottom (*About & uninstall*).

**Docker:** `docker run -d -p 127.0.0.1:41739:41739 -e PUID=$(id -u) -e PGID=$(id -g) -v "$PWD":/workspace ghcr.io/anirban-dev/thumbcode` (or `:full` for a dev box with python, build tools, node/npm and sudo). See [Deployment → Docker](deployment.md#3-docker-container).

**From source** (to change Thumbcode; the rest of this page):

```bash
git clone https://github.com/Anirban-dev/thumbcode.git    # or copy the folder
cd thumbcode
npm run setup
```

`npm run setup` downloads the editor for your CPU (the newest one; releases use the version in `THUMBCODE_EDITOR_VERSION`) into `vendor/openvscode-server`. It also patches it so webviews are served locally. To pin a version:

```bash
THUMBCODE_EDITOR_VERSION=v4.151.0 npm run setup
```

To update later, run `npm run update-editor`.

## 2. Run

| Command | Port | Data folder | Use it for |
|---|---|---|---|
| `npm start` | **41739** | `~/.local/share/thumbcode` | Your everyday editor |
| `npm run dev` | **3000** | `~/.local/share/thumbcode-dev` | Working on Thumbcode itself. It restarts when you edit `server.js`. |

Both can run at the same time. They don't share settings or extensions, so experimenting in dev never touches your real setup.

You'll see output like:

```
Thumbcode on http://127.0.0.1:41739
data: /home/you/.local/share/thumbcode
Thumbcode editor ready (internal 127.0.0.1:38211)
```

When it's ready, it prints where to open it (`curl http://127.0.0.1:41739/__thumbcode/health` then answers `{"ok":true,"editor":"ready",…}`):

```
  Thumbcode ready

  ➜  Local:  http://127.0.0.1:41739/
  ➜  Phone:  https://41739-code.example.com/      (shown when started inside code-server)

  Press Ctrl+C to stop
```

Stop it with **Ctrl+C**. That also stops the editor, its terminals and extension hosts.

## 3. Open it on your phone

Thumbcode has no login of its own and only listens on `127.0.0.1`. Pick how to reach it:

- **Running inside a code-server workspace?** Open `https://41739-code.<your-domain>` (or `https://3000-code.<your-domain>` for dev). code-server checks your password first. Details: [deployment → fat dev container](deployment.md#1-inside-a-fat-dev-container-next-to-code-server).
- **Your own server or container?** Put Traefik, Caddy or Nginx with a login in front. See [deployment](deployment.md).
- **Quick test from a laptop:** `ssh -L 41739:127.0.0.1:41739 you@server`, then open `http://localhost:41739`.

The first visit opens your home folder (set another with `THUMBCODE_FOLDER`). After that, Thumbcode reopens the last folder you used.

## 4. First-time setup on the phone

1. A bar at the top says **Restricted Mode**, and opening a terminal asks **"Do you trust the authors of the files in this folder?"** For your own projects, tap *Trust Folder & Continue* there, or *Manage* → *Trust* in the bar.
2. If code-server, VS Code, Cursor or another editor is on the same machine, Thumbcode offers to **import** its settings and extensions. Pick one and tap **Import**, or choose **Don't ask again**. You can do it later from the Command Palette (F1 → *Thumbcode: Import…*) or ☰ → **Import…**. See [importing](configuration.md#importing-from-code-server-vs-code-cursor).
3. Nothing to configure. On a phone, Thumbcode switches to the **phone layout** by itself:
   - a ☰ drawer for Explorer, Search, Git and Extensions
   - no minimap, word wrap, larger scrollbars, autosave
   - a mode that works better with phone keyboards

   On a PC or a wide tablet you get the normal Thumbcode. These are per-device defaults: your `settings.json` still wins and isn't changed.
4. Install it as an app (PWA), on the phone and the PC:
   - **Android (Chrome, Brave, Edge):** browser menu → **Install app** (or **Add to Home screen**).
   - **iPhone / iPad (Safari):** Share → **Add to Home Screen**.
   - **PC (Chrome, Edge, Brave):** the install icon at the right end of the address bar, or menu → **Install Thumbcode…**.

   It then opens in its own window, with the Thumbcode name and icon and no browser bar. This needs HTTPS, which you get through Traefik. It also works behind a login proxy (Tinyauth, Authelia…): the app manifest is requested with your login cookie.

## Common problems

- **`port 41739 is already in use`** (or 3000 with `npm run dev`): Thumbcode is already running. See [troubleshooting](troubleshooting.md).
- **`thumbcode: command not found`:** `~/.local/bin` is not on your `PATH`. Use `~/.local/bin/thumbcode`, or add the folder.
- **`Thumbcode editor missing`:** the editor download didn't finish. Run `thumbcode update-editor` (from source: `npm run setup`).
- **The installer says `release … not found`:** that version has no bundle on the Releases page. Leave `THUMBCODE_VERSION` out.

More in [troubleshooting](troubleshooting.md). Next: the [mobile guide](mobile-guide.md).
