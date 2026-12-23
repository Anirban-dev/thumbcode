# Configuration

VS Code Mobile needs no configuration. Everything below is optional and set through environment variables.

## Ports

| Command | Port | Data folder |
|---|---|---|
| `npm start` | **41739** | `~/.local/share/vscode-mobile` |
| `npm run dev` | **3000** | `~/.local/share/vscode-mobile-dev` |

41739 was picked because no common tool uses it. The two instances use separate data folders, so they can run at the same time.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `VSCODE_MOBILE_HOST` | `127.0.0.1` | Address to listen on. Use `0.0.0.0` only when an authenticating proxy in another container must reach it (the Docker image sets this). |
| `VSCODE_MOBILE_FOLDER` | home folder | Folder opened on the very first visit. Later visits reopen the last folder you used. |
| `VSCODE_MOBILE_DATA_DIR` | `~/.local/share/vscode-mobile` (`~/.local/share/vscode-mobile-dev` in dev) | Where settings, extensions and state are stored |
| `VSCODE_MOBILE_PUBLIC_URL` | – | Public URL, e.g. `https://code.example.com`. Used to give terminal tools an absolute `VSCODE_PROXY_URI`. |
| `VSCODE_MOBILE_PROXY_DOMAIN` | – | Port subdomains, like code-server's `--proxy-domain`. With `{{port}}-mobile.example.com`, `https://3000-mobile.example.com` shows the app on port 3000. A plain domain (`example.com`) means `{{port}}.example.com`. Several are allowed, separated by commas. Set it with `vscode-mobile config proxy_domain …` or `vscode-mobile traefik <domain> --ports`. See [dev servers](dev-servers.md#c-vs-code-mobiles-own-port-subdomains). |
| `VSCODE_MOBILE_VSCODE_VERSION` | latest | For `npm run setup`: install a specific openvscode-server release, e.g. `v1.109.5` |
| `VSCODE_MOBILE_AUTO_UPDATE` | – (off; the UI switch decides) | `1`: update VS Code whenever VS Code Mobile starts. `0`: never. See [Updating](#updating). |
| `VSCODE_MOBILE_UPDATE_CHECK` | `1` | `0` turns off the daily check for a new VS Code and a new VS Code Mobile release |
| `VSCODE_MOBILE_GITHUB` | `Anirban-dev/vs-code-mobile` | GitHub repo (owner/name) that releases come from: used by the installer and the update check. For forks. |
| `VSCODE_MOBILE_VERSION` | latest release | For `install.sh`: install that release, e.g. `v1.0.0` |
| `VSCODE_MOBILE_UPDATE_VIA` | – (set in the Docker image) | Text shown instead of the Update buttons, for copies that can't update themselves |
| `VSCODE_MOBILE_DEBUG` | – | `1` prints all VS Code server output |
| `VSCODE_MOBILE_PORT` | – | Overrides the port. Meant for tests; normally leave it unset. |
| `VSCODE_MOBILE_DEV` | – | `1` is the same as `--dev` |

Examples:

```bash
VSCODE_MOBILE_FOLDER=~/codes npm start
VSCODE_MOBILE_DEBUG=1 npm run dev
```

## Data folder layout

```
~/.local/share/vscode-mobile/
├── vscode/                    VS Code server data
│   └── data/User/
│       ├── settings.json      your settings (Ctrl+, → "Open Settings (JSON)")
│       ├── keybindings.json
│       ├── snippets/
│       └── profiles/          VS Code profiles
├── extensions/                installed extensions
├── state.json                 last opened folder
└── connection-token           secret between VS Code Mobile and its VS Code server (never sent to the browser)
```

To back up or move VS Code Mobile, copy this folder.

### Importing from code-server, VS Code, Cursor…

On the first start, VS Code Mobile looks for other editors on the same machine and offers to import from them, like Cursor's "Import from VS Code". It looks for:
- code-server, including a `user-data-dir` / `extensions-dir` set in its `config.yaml`
- VS Code and VS Code Insiders
- VS Code Server (Remote-SSH, Tunnels)
- VSCodium
- Cursor and Cursor Server
- Windsurf
- OpenVSCode Server
- the other VS Code Mobile (`npm start` and `npm run dev` keep separate data)

It asks once. Later, import from:
- **anywhere (PC or phone):** Command Palette (F1 or Ctrl+Shift+P), type *import*, then **VS Code Mobile: Import Settings & Extensions from VS Code, code-server, Cursor…**. Pick the editor (or *Another folder…*) and what to import. Progress shows in a notification, the details in the *VS Code Mobile Import* output.
- **phone:** ☰ → **Import…** (also in Mobile Settings)
- **direct link:** `https://<your VS Code Mobile>/__vscode-mobile/import` opens the import dialog
- **terminal:** `vscode-mobile import` lists what it found; `vscode-mobile import code-server` imports from it; `--only settings,extensions` limits what is imported

To import from a folder it didn't find, use **Another folder…** in the dialog, or give the path: `vscode-mobile import ~/backup/code-server`.

What it does (the other editor is never changed):

| What | How |
|---|---|
| Settings (`settings.json`, plus `Machine/settings.json` of server editors) | Adds the keys you don't have here. Your own value wins. Settings tied to the other install (`remote.*`, `update.*`, `telemetry.*`, workspace trust) are skipped. The old file is kept as `settings.json.vscode-mobile-bak`. |
| Keybindings | Adds entries you don't have (backup the same way) |
| Snippets, user `tasks.json`, `mcp.json`, `prompts/` | Copies files you don't have |
| Extensions | Copies each extension that runs here: same CPU and OS build (or universal), and not newer than this VS Code needs. Others get the right build from [Open VSX](https://open-vsx.org). Ones already installed are skipped. The log names any extension that isn't on Open VSX for this VS Code version. |

Reload the window afterwards. Not imported:
- extension logins and state (`globalStorage`): these are tied to the other install
- profiles: use **Profiles → Export** there and **Profiles → Import** here

## Mobile layer settings

Key layout, key size, haptics, gestures and when the bar shows are stored **in each browser** (localStorage), so a phone and a tablet can have different layouts. Change them under ☰ → Mobile Settings.

The **layout** follows the screen width. Choose Automatic, Always phone or Always desktop under ☰ → Mobile Settings → Layout.

The VS Code defaults used in the phone layout live in [settings/phone-defaults.json](../settings/phone-defaults.json). They:
- are passed to VS Code as *defaults*, only on phone-sized screens and only for that page load
- don't change your `settings.json`
- don't affect your PC
- are overridden by anything you set yourself

Edit that file to change the phone layout's defaults.

## Updating

VS Code Mobile runs **openvscode-server**, Gitpod's open-source build of the VS Code server, downloaded from [its GitHub releases](https://github.com/gitpod-io/openvscode-server/releases). It isn't a library or a fork; it runs unmodified apart from the webview patch. It lives in `vendor/openvscode-server/` (installed: `~/.local/lib/vscode-mobile/vendor/openvscode-server/`), and its version is in `.vscode-mobile-version` there. Its releases follow VS Code's by a few weeks, so the newest VS Code may not be available yet.

| What | Automatic? | How |
|---|---|---|
| **VS Code** (Docker: pull the new image; see [deployment](deployment.md#3-docker-container)) | Checked once a day. Updated **only when you choose**, or on every VS Code Mobile start if you turn automatic updates on. | UI: a banner when a new version is out; Mobile Settings → **Updates** (☰ → **Updates…**); Command Palette → **VS Code Mobile: Check for Updates…**. Terminal: `vscode-mobile update-vscode`, or `npm run update-vscode` in a checkout. |
| **VS Code Mobile itself** | Checked once a day against [the releases](https://github.com/Anirban-dev/vs-code-mobile/releases) (a banner says when one is out). Updated only when you choose. | Mobile Settings → Updates → **Update VS Code Mobile to X.Y.Z**, Command Palette → *Check for Updates…*, or `vscode-mobile update`. It re-runs the installer the same way it was installed (normally: the newest release bundle, which also brings the VS Code version it was tested with) and keeps your data. In a checkout: `git pull`. Docker: `docker compose pull && docker compose up -d`. |
| **Extensions** | Yes, VS Code's own auto-update from Open VSX | The Extensions view |

What an update does:
- **Download.** It downloads into a staging folder, applies the webview patch, and swaps the folder in.
- **Restart.** It restarts the VS Code server, so terminals restart too. Open pages keep unsaved changes and show "Reload to use it".
- **Other copies.** Another VS Code Mobile using the same folder (`npm start` and `npm run dev` in one checkout) notices the new version within 10 seconds and restarts too.
- **Failures.** If GitHub can't be reached, the current version stays.

Settings:

| Setting | Effect |
|---|---|
| Mobile Settings → Updates → *Update VS Code automatically when VS Code Mobile starts* | Updates before the editor opens, so no session is interrupted. Same as `VSCODE_MOBILE_AUTO_UPDATE=1`. |
| `VSCODE_MOBILE_AUTO_UPDATE=1` / `0` | Forces automatic updates on or off. The UI switch is then locked. Set it with `vscode-mobile config auto_update 1`. |
| `VSCODE_MOBILE_UPDATE_CHECK=0` | No daily check, and no banner. It is the only request VS Code Mobile makes on its own: two anonymous GETs to `api.github.com` (the newest openvscode-server and the newest VS Code Mobile release). |
| `VSCODE_MOBILE_VSCODE_VERSION=v1.xx.x` | Pins VS Code to that version: no update offers, and `update-vscode` installs exactly that version |
