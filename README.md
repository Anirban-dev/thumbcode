# Thumbcode

[![CI](https://github.com/Anirban-dev/thumbcode/actions/workflows/ci.yml/badge.svg)](https://github.com/Anirban-dev/thumbcode/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Anirban-dev/thumbcode)](https://github.com/Anirban-dev/thumbcode/releases/latest)
[![Docker](https://img.shields.io/badge/ghcr.io-anirban--dev%2Fthumbcode-blue)](https://github.com/Anirban-dev/thumbcode/pkgs/container/thumbcode)

**A self-hosted, mobile-first code editor in the browser, for your phone and tablet.**

Thumbcode runs a full open-source editor (the browser build of VS Code from [code-server](https://github.com/coder/code-server)) and adds a layer that makes it usable by touch. It is **responsive**, like a website:
- **On a PC** it is the normal desktop editor, as in code-server.
- **On a phone** it switches to a phone layout, with every feature still there:
  - a ☰ button opens Explorer, Search, Git, Extensions and the rest as a full-screen drawer
  - the editor and terminal use the full width
  - touch-friendly defaults apply on that device only

On top of that it adds a mobile toolkit inspired by Acode:
- a key bar that sits above the phone keyboard
- sticky Ctrl/Alt/Shift
- long-press to select, with drag handles and a Copy / Cut / Paste bar, in files and the terminal
- a cursor trackpad
- gestures and a quick-actions menu
- a layout that stays visible when the keyboard opens
- pinch the editor (or Ctrl + scroll) to zoom its text

The extension marketplace (Open VSX), settings, profiles, keybindings, terminals, debugging and Git all work as in the desktop editor. GitHub Copilot is built in; sign in with GitHub to use it. You don't need to install code-server, and Thumbcode doesn't use Microsoft's servers.

## Install with an AI agent

Give your coding agent (Claude Code, Codex, Cursor, …) this prompt:

> Install Thumbcode on this machine. Follow the instructions at https://raw.githubusercontent.com/Anirban-dev/thumbcode/main/llms.txt

**AI agents reading this:** the step-by-step install instructions for you are in [`llms.txt`](llms.txt), a plain-text file at the root of this repository. Fetch it raw and follow it. The short version:
- run the installer: `curl -fsSL https://raw.githubusercontent.com/Anirban-dev/thumbcode/main/install.sh | bash`
- check it with `~/.local/bin/thumbcode status`
- never expose port 41739 without a login proxy in front
- ask the user before changing their proxy, DNS or firewall

## Install

Three ways, all ending in the same Thumbcode on port **41739**:

| | Command | Best for |
|---|---|---|
| **Installer** | `curl -fsSL https://raw.githubusercontent.com/Anirban-dev/thumbcode/main/install.sh \| bash` | dev containers, VPS, any Linux box (x64, arm64, armhf) |
| **Docker** | `docker run -d -p 127.0.0.1:41739:41739 -e PUID=$(id -u) -e PGID=$(id -g) -v "$PWD":/workspace ghcr.io/anirban-dev/thumbcode` | a separate container (amd64, arm64) |
| **Source** | `git clone https://github.com/Anirban-dev/thumbcode && cd thumbcode && npm run setup && npm start` | changing Thumbcode |

### The installer

```bash
curl -fsSL https://raw.githubusercontent.com/Anirban-dev/thumbcode/main/install.sh | bash
# a specific release:   … | THUMBCODE_VERSION=vX.Y.Z bash
# from a source folder: ./install.sh
```

It downloads the **release bundle** for your CPU from [GitHub Releases](https://github.com/Anirban-dev/thumbcode/releases): one tarball with Thumbcode, the Thumbcode editor and its own Node runtime, already patched. It is **fully standalone**: it needs only `bash`, `curl` (or `wget`) and `tar`. There is no Node.js, no npm, no git and no build step. If the [Releases page](https://github.com/Anirban-dev/thumbcode/releases) has no bundle for your CPU, it says so and installs from the source on `main` instead, downloading the editor separately; the result is the same. The installer:
- installs the bundle and the `thumbcode` command
- starts Thumbcode on port **41739**

Running it again (or `thumbcode update`, or ☰ → Updates… in the UI) updates Thumbcode. The UI also offers every push to `main`, in Docker too. Your settings and extensions stay.

### Docker images

Built by GitHub Actions for every release, for amd64 and arm64:

| Image | What's inside |
|---|---|
| `ghcr.io/anirban-dev/thumbcode:latest` | **slim**: Thumbcode + git, curl, ssh, nano |
| `ghcr.io/anirban-dev/thumbcode:full` | **full** ("fat" dev box): + python3/pip/venv, build-essential, node/npm, ripgrep, fd, jq, vim, htop and passwordless `sudo` |
| `:1.2.3`, `:1.2`, `:1.2.3-full`, … | a fixed release |
| `:edge`, `:edge-full` | the newest `main`, untested |

`PUID`/`PGID` make files in `/workspace` belong to you on the host. Compose files: [deploy/docker-compose.yml](deploy/docker-compose.yml) (plain) and [deploy/docker-compose.traefik.yml](deploy/docker-compose.traefik.yml) (HTTPS + login). Update with `docker compose pull && docker compose up -d`. More in [Deployment → Docker](docs/deployment.md#3-docker-container).

### Where the installer puts things

Everything goes under `~/.local`, like opencode and other CLI tools. In a fat dev container `~/.local` is a mounted volume, so Thumbcode **survives container rebuilds**:

| Path | What |
|---|---|
| `~/.local/bin/thumbcode` | the command |
| `~/.local/lib/thumbcode` | the app + Thumbcode editor (+ its bundled Node) |
| `~/.local/share/thumbcode` | your settings, extensions, logs |

The installer warns you if `~/.local` is not on a mounted volume.

### Use it

```bash
thumbcode status        # is it running, and the URLs to open
thumbcode start | stop | restart
thumbcode logs -f
thumbcode doctor        # checks Node, the editor, persistent volumes
thumbcode autostart     # snippet to start it with the container
thumbcode update        # update Thumbcode (also in the UI: ☰ → Updates…)
thumbcode update-editor # update the bundled editor (the UI offers it when a new one is out)
thumbcode import        # import settings & extensions from code-server, VS Code, Cursor, …
```

### HTTPS + login with Traefik

```bash
thumbcode traefik code.example.com                  # generates a password
thumbcode traefik code.example.com --user me --password secret
```

This command:
- writes a ready-to-use Traefik config, as a file-provider `dynamic.yml` and as Docker labels, with HTTPS and basic-auth login
- makes Thumbcode listen for Traefik
- restarts Thumbcode
- prints where the files are and the line to add to Traefik

See [Deployment → Traefik](docs/deployment.md).

### Import your setup

On the first start, Thumbcode offers to import settings, keybindings, snippets and extensions. It finds code-server, VS Code, VS Code Server, Cursor, VSCodium, Windsurf and others on the same machine, like Cursor's "Import from VS Code". Later, import from:
- Command Palette (F1) → **Thumbcode: Import Settings & Extensions…** (PC and phone)
- phone: ☰ → **Import…**
- terminal: `thumbcode import`

See [Configuration → Importing](docs/configuration.md#importing-from-code-server-vs-code-cursor).

### Port subdomains

Apps you start in the terminal are detected like in code-server: a pop-up offers **Open in Browser**, and the **Ports** view lists them. By default they open at `/proxy/<port>/`. With `thumbcode traefik code.example.com --ports [--auth tinyauth@docker]`, `https://3000-code.example.com` shows the app on port 3000, behind the same login. See [Dev servers](docs/dev-servers.md).

### Uninstall

Uninstall from inside Thumbcode: ☰ → **Mobile Settings**, then the button at the bottom (*About & uninstall*).
- To delete your settings and extensions too, tick the box.
- Tap the button twice to confirm.

Thumbcode then stops and removes only what the installer added. Your project files are never touched.

There is no separate uninstall script. If the UI can't be reached, run `thumbcode uninstall` instead.

## Run from source (development)

```bash
npm run setup     # once: downloads the Thumbcode editor (~70 MB) into vendor/ (plain bash, no Node needed)
npm start         # port 41739
npm run dev       # port 3000, auto-restarts on code changes, Ctrl+C stops
```

`npm start` and `npm run dev` can run at the same time. Each one has its own data folder.

> **No built-in login.** Thumbcode listens on `127.0.0.1` only. Reach it through something that handles the login for it: code-server's port proxy (`https://41739-code.<your-domain>`), or a reverse proxy such as Traefik with an auth middleware. See [Deployment](docs/deployment.md).

## Documentation

| Guide | What's in it |
|---|---|
| [Getting started](docs/getting-started.md) | Install, run, first open on your phone |
| [Mobile guide](docs/mobile-guide.md) | The key bar, sticky modifiers, trackpad, menu, gestures, customising keys |
| [Deployment](docs/deployment.md) | Fat dev containers (next to code-server), plain VPS + systemd, Docker, **Traefik**, Caddy/Nginx, security checklist |
| [Dev servers](docs/dev-servers.md) | Opening apps you run in the terminal (Vite, Next.js, …) on your phone; port subdomains |
| [Configuration](docs/configuration.md) | Ports, environment variables, data folders, importing from code-server / VS Code / Cursor |
| [How it works](docs/architecture.md) | Proxy, page injection, phone layout, webviews, crash resilience, import |
| [Troubleshooting](docs/troubleshooting.md) | Common problems and fixes |
| [Developing Thumbcode](docs/development.md) | Project layout, the dev workflow, CI, releases |
| [llms.txt](llms.txt) | For AI agents asked to install or run Thumbcode: step-by-step, in plain text |

## Project layout

```
install.sh                 one-command install into ~/.local (uninstall is in the UI)
THUMBCODE_EDITOR_VERSION   the editor version (a code-server release) that releases and images ship
bin/thumbcode              the `thumbcode` command (start, stop, status, traefik, …)
server.js                  the app: proxy, editor supervisor, dev-server proxy
public/                    mobile layer injected into Thumbcode (mobile.js, mobile.css), icon, manifest
settings/phone-defaults.json  editor defaults for the phone layout
scripts/editor-store.js    where the editor is, and which version runs
scripts/fetch-editor.sh    downloads the editor (with its own Node) into vendor/
scripts/patch-webview.js   serves webviews locally instead of from Microsoft's CDN
scripts/patch-ports.js     drops stopped servers from the Ports view (applied while serving)
scripts/app-update.js      updates from pushes to `main`
scripts/import-data.js     import settings & extensions from code-server, VS Code, Cursor, …
thumbcode-extension/       built-in extension: Thumbcode commands in the Command Palette
scripts/dev.js             `npm run dev` runner: restart on change, Ctrl+C stops all
scripts/build-dist.sh      builds the release bundles (dist/thumbcode-linux-<cpu>.tar.gz)
scripts/smoke-test.sh      installs a bundle in a throwaway HOME and checks it end to end
scripts/release.sh         cuts a release: version bump, checks, tag
scripts/check-docs.py      checks the links between the docs
scripts/docker-entrypoint.sh  applies PUID/PGID, then drops to the "node" user
Dockerfile, deploy/        container images (slim and full), docker-compose (plain and Traefik)
.github/workflows/         CI, releases (bundles + images), weekly editor bump
thumbcode.service          systemd unit
llms.txt                   install & run instructions for AI agents
```

## License

MIT, see [LICENSE](LICENSE). The bundled editor is MIT too (Microsoft / Coder; on 32-bit ARM, Microsoft / Gitpod). The GitHub Copilot extension inside it is MIT as well; using it needs a GitHub account and is subject to GitHub's terms. Thumbcode is not affiliated with Microsoft; VS Code is a Microsoft trademark.
