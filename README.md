# VS Code Mobile

[![CI](https://github.com/Anirban-dev/vs-code-mobile/actions/workflows/ci.yml/badge.svg)](https://github.com/Anirban-dev/vs-code-mobile/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Anirban-dev/vs-code-mobile)](https://github.com/Anirban-dev/vs-code-mobile/releases/latest)
[![Docker](https://img.shields.io/badge/ghcr.io-anirban--dev%2Fvs--code--mobile-blue)](https://github.com/Anirban-dev/vs-code-mobile/pkgs/container/vs-code-mobile)

**A standalone, mobile-first VS Code for your phone and tablet.**

VS Code Mobile runs the full open-source VS Code ([openvscode-server](https://github.com/gitpod-io/openvscode-server)) in your browser. It is **responsive**, like a website:
- **On a PC** it is exactly the normal VS Code, the same as code-server.
- **On a phone** it switches to a phone-optimised VS Code, with every feature still there:
  - a ☰ button opens Explorer, Search, Git, Extensions and the rest as a full-screen drawer
  - the editor and terminal use the full width
  - touch-friendly defaults apply on that device only

On top of that it adds a mobile toolkit inspired by Acode:
- a key bar that sits above the phone keyboard
- sticky Ctrl/Alt/Shift
- a cursor trackpad
- gestures and a quick-actions menu
- a layout that stays visible when the keyboard opens
- pinch the editor (or Ctrl + scroll) to zoom its text

The extension marketplace (Open VSX), settings, profiles, keybindings, terminals, debugging and Git all work as in normal VS Code. VS Code Mobile does not need code-server or Microsoft's servers.

## Install with an AI agent

Give your coding agent (Claude Code, Codex, Cursor, …) this prompt:

> Install VS Code Mobile on this machine. Follow the instructions at https://raw.githubusercontent.com/Anirban-dev/vs-code-mobile/main/llms.txt

**AI agents reading this:** the step-by-step install instructions for you are in [`llms.txt`](llms.txt), a plain-text file at the root of this repository. Fetch it raw and follow it. The short version:
- run the installer: `curl -fsSL https://raw.githubusercontent.com/Anirban-dev/vs-code-mobile/main/install.sh | bash`
- check it with `~/.local/bin/vscode-mobile status`
- never expose port 41739 without a login proxy in front
- ask the user before changing their proxy, DNS or firewall

## Install

Three ways, all ending in the same VS Code Mobile on port **41739**:

| | Command | Best for |
|---|---|---|
| **Installer** | `curl -fsSL https://raw.githubusercontent.com/Anirban-dev/vs-code-mobile/main/install.sh \| bash` | dev containers, VPS, any Linux box (x64, arm64, armhf) |
| **Docker** | `docker run -d -p 127.0.0.1:41739:41739 -e PUID=$(id -u) -e PGID=$(id -g) -v "$PWD":/workspace ghcr.io/anirban-dev/vs-code-mobile` | a separate container (amd64, arm64) |
| **Source** | `git clone https://github.com/Anirban-dev/vs-code-mobile && cd vscode-mobile && npm run setup && npm start` | changing VS Code Mobile |

### The installer

```bash
curl -fsSL https://raw.githubusercontent.com/Anirban-dev/vs-code-mobile/main/install.sh | bash
# a specific release:   … | VSCODE_MOBILE_VERSION=v1.0.0 bash
# from a source folder: ./install.sh
```

It downloads the **release bundle** for your CPU from [GitHub Releases](https://github.com/Anirban-dev/vs-code-mobile/releases): one tarball with VS Code Mobile, the VS Code server and its own Node runtime, already patched. It is **fully standalone**: it needs only `bash`, `curl` (or `wget`) and `tar`. There is no Node.js, no npm, no git and no build step. The installer:
- installs the bundle and the `vscode-mobile` command
- starts VS Code Mobile on port **41739**

Running it again (or `vscode-mobile update`, or ☰ → Updates… in the UI) updates VS Code Mobile. Your settings and extensions stay.

### Docker images

Built by GitHub Actions for every release, for amd64 and arm64:

| Image | What's inside |
|---|---|
| `ghcr.io/anirban-dev/vs-code-mobile:latest` | **slim**: VS Code + git, curl, ssh, nano |
| `ghcr.io/anirban-dev/vs-code-mobile:full` | **full** ("fat" dev box): + python3/pip/venv, build-essential, node/npm, ripgrep, fd, jq, vim, htop and passwordless `sudo` |
| `:1.2.3`, `:1.2`, `:1.2.3-full`, … | a fixed release |
| `:edge`, `:edge-full` | the newest `main`, untested |

`PUID`/`PGID` make files in `/workspace` belong to you on the host. Compose files: [deploy/docker-compose.yml](deploy/docker-compose.yml) (plain) and [deploy/docker-compose.traefik.yml](deploy/docker-compose.traefik.yml) (HTTPS + login). Update with `docker compose pull && docker compose up -d`. More in [Deployment → Docker](docs/deployment.md#3-docker-container).

### Where the installer puts things

Everything goes under `~/.local`, like opencode and other CLI tools. In a fat dev container `~/.local` is a mounted volume, so VS Code Mobile **survives container rebuilds**:

| Path | What |
|---|---|
| `~/.local/bin/vscode-mobile` | the command |
| `~/.local/lib/vscode-mobile` | the app + VS Code server (+ its bundled Node) |
| `~/.local/share/vscode-mobile` | your settings, extensions, logs |

The installer warns you if `~/.local` is not on a mounted volume.

### Use it

```bash
vscode-mobile status        # is it running, and the URLs to open
vscode-mobile start | stop | restart
vscode-mobile logs -f
vscode-mobile doctor        # checks Node, VS Code, persistent volumes
vscode-mobile autostart     # snippet to start it with the container
vscode-mobile update        # update VS Code Mobile (also in the UI: ☰ → Updates…)
vscode-mobile update-vscode # update the bundled VS Code (the UI offers it when a new one is out)
vscode-mobile import        # import settings & extensions from code-server, VS Code, Cursor, …
```

### HTTPS + login with Traefik

```bash
vscode-mobile traefik code.example.com                  # generates a password
vscode-mobile traefik code.example.com --user me --password secret
```

This command:
- writes a ready-to-use Traefik config, as a file-provider `dynamic.yml` and as Docker labels, with HTTPS and basic-auth login
- makes VS Code Mobile listen for Traefik
- restarts VS Code Mobile
- prints where the files are and the line to add to Traefik

See [Deployment → Traefik](docs/deployment.md).

### Import your setup

On the first start, VS Code Mobile offers to import settings, keybindings, snippets and extensions. It finds code-server, VS Code, VS Code Server, Cursor, VSCodium, Windsurf and others on the same machine, like Cursor's "Import from VS Code". Later, import from:
- Command Palette (F1) → **VS Code Mobile: Import Settings & Extensions…** (PC and phone)
- phone: ☰ → **Import…**
- terminal: `vscode-mobile import`

See [Configuration → Importing](docs/configuration.md#importing-from-code-server-vs-code-cursor).

### Port subdomains

Apps you start in the terminal are detected like in code-server: a pop-up offers **Open in Browser**, and the **Ports** view lists them. By default they open at `/proxy/<port>/`. With `vscode-mobile traefik code.example.com --ports [--auth tinyauth@docker]`, `https://3000-code.example.com` shows the app on port 3000, behind the same login. See [Dev servers](docs/dev-servers.md).

### Uninstall

Uninstall from inside VS Code Mobile: open the menu (☰) and tap **Uninstall…** It's also at the bottom of **Mobile Settings**.
- To delete your settings and extensions too, tick the box.
- Tap the button twice to confirm.

VS Code Mobile then stops and removes only what the installer added. Your project files are never touched.

There is no separate uninstall script. If the UI can't be reached, run `vscode-mobile uninstall` instead.

## Run from source (development)

```bash
npm run setup     # once: downloads the VS Code server (~70 MB) into vendor/ (plain bash, no Node needed)
npm start         # port 41739
npm run dev       # port 3000, auto-restarts on code changes, Ctrl+C stops
```

`npm start` and `npm run dev` can run at the same time. Each one has its own data folder.

> **No built-in login.** VS Code Mobile listens on `127.0.0.1` only. Reach it through something that handles the login for it: code-server's port proxy (`https://41739-code.<your-domain>`), or a reverse proxy such as Traefik with an auth middleware. See [Deployment](docs/deployment.md).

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
| [Developing VS Code Mobile](docs/development.md) | Project layout, the dev workflow, CI, releases |
| [llms.txt](llms.txt) | For AI agents asked to install or run VS Code Mobile: step-by-step, in plain text |

## Project layout

```
install.sh                 one-command install into ~/.local (uninstall is in the UI)
VSCODE_VERSION             the VS Code (openvscode-server) version releases and images ship
bin/vscode-mobile             the `vscode-mobile` command (start, stop, status, traefik, …)
server.js                  the app: proxy, VS Code supervisor, dev-server proxy
public/                    mobile layer injected into VS Code (mobile.js, mobile.css), icon, manifest
settings/phone-defaults.json  VS Code defaults for the phone layout
scripts/fetch-vscode.sh    downloads openvscode-server (with its own Node) into vendor/
scripts/patch-webview.js   serves webviews locally instead of from Microsoft's CDN
scripts/import-data.js     import settings & extensions from code-server, VS Code, Cursor, …
vscode-extension/          built-in extension: VS Code Mobile commands in the Command Palette
scripts/dev.js             `npm run dev` runner: restart on change, Ctrl+C stops all
scripts/build-dist.sh      builds the release bundles (dist/vs-code-mobile-linux-<cpu>.tar.gz)
scripts/smoke-test.sh      installs a bundle in a throwaway HOME and checks it end to end
scripts/release.sh         cuts a release: version bump, checks, tag
scripts/check-docs.py      checks the links between the docs
scripts/docker-entrypoint.sh  applies PUID/PGID, then drops to the "node" user
Dockerfile, deploy/        container images (slim and full), docker-compose (plain and Traefik)
.github/workflows/         CI, releases (bundles + images), weekly VS Code bump
vscode-mobile.service         systemd unit
llms.txt                   install & run instructions for AI agents
```

## License

VS Code Mobile's own code: MIT. openvscode-server: MIT (Gitpod / Microsoft).
