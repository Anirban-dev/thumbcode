# Getting started

## Requirements

- Linux on x64, arm64 or armhf
- `bash`, `curl` (or `wget`) and `tar`. That's all: VS Code Mobile runs on the Node runtime that ships inside the VS Code server, so you don't need Node.js. Running from source with `npm start` / `npm run dev` does use your own Node 18+.
- About 300 MB of disk space for the VS Code server, plus your extensions

VS Code Mobile has no npm dependencies, so `npm install` isn't needed.

## 1. Install

**Easiest: the installer.** It downloads the release bundle for your CPU (VS Code Mobile + VS Code server + its Node, ready to run), installs it into `~/.local`, adds the `vscode-mobile` command and starts VS Code Mobile on port 41739:

```bash
curl -fsSL https://raw.githubusercontent.com/Anirban-dev/vs-code-mobile/main/install.sh | bash
vscode-mobile status        # the URLs to open
```

Pin a release with `VSCODE_MOBILE_VERSION=v1.0.0`. To uninstall, open the VS Code Mobile menu (☰) and tap **Uninstall…**.

**Docker:** `docker run -d -p 127.0.0.1:41739:41739 -e PUID=$(id -u) -e PGID=$(id -g) -v "$PWD":/workspace ghcr.io/anirban-dev/vs-code-mobile` (or `:full` for a dev box with python, build tools, node/npm and sudo). See [Deployment → Docker](deployment.md#3-docker-container).

**From source** (to change VS Code Mobile; the rest of this page):

```bash
git clone https://github.com/Anirban-dev/vs-code-mobile.git    # or copy the folder
cd vscode-mobile
npm run setup
```

`npm run setup` downloads openvscode-server for your CPU (the newest one; releases use the version in `VSCODE_VERSION`) into `vendor/openvscode-server`. It also patches it so webviews are served locally. To pin a version:

```bash
VSCODE_MOBILE_VSCODE_VERSION=v1.109.5 npm run setup
```

To update later, run `npm run update-vscode`.

## 2. Run

| Command | Port | Data folder | Use it for |
|---|---|---|---|
| `npm start` | **41739** | `~/.local/share/vscode-mobile` | Your everyday editor |
| `npm run dev` | **3000** | `~/.local/share/vscode-mobile-dev` | Working on VS Code Mobile itself. It restarts when you edit `server.js`. |

Both can run at the same time. They don't share settings or extensions, so experimenting in dev never touches your real setup.

You'll see output like:

```
VS Code Mobile on http://127.0.0.1:41739
data: /home/you/.local/share/vscode-mobile
VS Code server ready (internal 127.0.0.1:38211)
```

When it's ready, it prints where to open it:

```
  VS Code Mobile ready

  ➜  Local:  http://127.0.0.1:41739/
  ➜  Phone:  https://41739-code.example.com/      (shown when started inside code-server)

  Press Ctrl+C to stop
```

Stop it with **Ctrl+C**. That also stops VS Code, its terminals and extension hosts.

## 3. Open it on your phone

VS Code Mobile has no login of its own and only listens on `127.0.0.1`. Pick how to reach it:

- **Running inside a code-server workspace?** Open `https://41739-code.<your-domain>` (or `https://3000-code.<your-domain>` for dev). code-server checks your password first. Details: [deployment → fat dev container](deployment.md#1-inside-a-fat-dev-container-next-to-code-server).
- **Your own server or container?** Put Traefik, Caddy or Nginx with a login in front. See [deployment](deployment.md).
- **Quick test from a laptop:** `ssh -L 41739:127.0.0.1:41739 you@server`, then open `http://localhost:41739`.

The first visit opens your home folder (set another with `VSCODE_MOBILE_FOLDER`). After that, VS Code Mobile reopens the last folder you used.

## 4. First-time setup on the phone

1. VS Code asks **"Do you trust the authors of the files in this folder?"** Tap *Yes* for your own projects.
2. If code-server, VS Code, Cursor or another editor is on the same machine, VS Code Mobile offers to **import** its settings and extensions. Pick one and tap **Import**, or choose **Don't ask again**. You can do it later from the Command Palette (F1 → *VS Code Mobile: Import…*) or ☰ → **Import…**. See [importing](configuration.md#importing-from-code-server-vs-code-cursor).
3. Nothing to configure. On a phone, VS Code Mobile switches to the **phone layout** by itself:
   - a ☰ drawer for Explorer, Search, Git and Extensions
   - no minimap, word wrap, larger scrollbars, autosave
   - a mode that works better with phone keyboards

   On a PC or a wide tablet you get the normal VS Code. These are per-device defaults: your `settings.json` still wins and isn't changed.
4. Install it as an app (PWA), on the phone and the PC:
   - **Android (Chrome, Brave, Edge):** browser menu → **Install app** (or **Add to Home screen**).
   - **iPhone / iPad (Safari):** Share → **Add to Home Screen**.
   - **PC (Chrome, Edge, Brave):** the install icon at the right end of the address bar, or menu → **Install VS Code Mobile…**.

   It then opens in its own window, with the VS Code Mobile name and icon and no browser bar. This needs HTTPS, which you get through Traefik. It also works behind a login proxy (Tinyauth, Authelia…): the app manifest is requested with your login cookie.

Next: the [mobile guide](mobile-guide.md).
