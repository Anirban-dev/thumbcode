# Configuration

Thumbcode needs no configuration. Everything below is optional and set through environment variables.

## Ports

| Command | Port | Data folder |
|---|---|---|
| `npm start` | **41739** | `~/.local/share/thumbcode` |
| `npm run dev` | **3000** | `~/.local/share/thumbcode-dev` |

41739 was picked because no common tool uses it. The two instances use separate data folders, so they can run at the same time.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `THUMBCODE_HOST` | `127.0.0.1` | Address to listen on. Use `0.0.0.0` only when an authenticating proxy in another container must reach it (the Docker image sets this). |
| `THUMBCODE_FOLDER` | home folder | Folder opened on the very first visit. Later visits reopen the last folder you used. |
| `THUMBCODE_DATA_DIR` | `~/.local/share/thumbcode` (`~/.local/share/thumbcode-dev` in dev) | Where settings, extensions and state are stored |
| `THUMBCODE_PUBLIC_URL` | – | Public URL, e.g. `https://code.example.com`. Used to give terminal tools an absolute `VSCODE_PROXY_URI`. |
| `THUMBCODE_PROXY_DOMAIN` | – | Port subdomains, like code-server's `--proxy-domain`. With `{{port}}-mobile.example.com`, `https://3000-mobile.example.com` shows the app on port 3000. A plain domain (`example.com`) means `{{port}}.example.com`. Several are allowed, separated by commas. Set it with `thumbcode config proxy_domain …` or `thumbcode traefik <domain> --ports`. See [dev servers](dev-servers.md#c-thumbcodes-own-port-subdomains). |
| `THUMBCODE_EDITOR_VERSION` | latest | For `npm run setup`: install a specific editor: a [code-server release](https://github.com/coder/code-server/releases), e.g. `v4.151.0`. A `v1.x.y` version installs that openvscode-server release instead. |
| `THUMBCODE_AUTO_UPDATE` | – (off; the UI switch decides) | `1`: update the editor whenever Thumbcode starts. `0`: never. See [Updating](#updating). |
| `THUMBCODE_UPDATE_CHECK` | `1` | `0` turns off the checks for a new editor, a new Thumbcode release and new pushes |
| `THUMBCODE_UPDATE_BRANCH` | `main` | Branch whose pushes the UI offers as updates. `off`: no push updates, and an installed push is ignored (the way back if one breaks Thumbcode). See [Updating](#updating). |
| `THUMBCODE_GITHUB` | `Anirban-dev/thumbcode` | GitHub repo (owner/name) that releases and pushes come from: used by the installer and the update check. For forks. |
| `THUMBCODE_VERSION` | latest release | For `install.sh`: install that release, `vX.Y.Z`. It must have a bundle on the Releases page. |
| `THUMBCODE_SOURCE` | `release` (or the checkout `install.sh` is run from) | For `install.sh`: install from a local folder, a downloaded bundle, a git URL or a `.tar.gz` URL instead |
| `THUMBCODE_PREFIX` | `~/.local` | For `install.sh`: where to install |
| `THUMBCODE_NO_EDITOR` | `0` | For `install.sh`, in container images: `1` leaves the editor out. Thumbcode downloads it into its data folder on the first start ([why](#where-the-editor-is)). |
| `THUMBCODE_NO_START` | `0` | For `install.sh`: `1` installs without starting (same as `--no-start`) |
| `THUMBCODE_UPDATE_VIA` | – (set in the Docker image) | Text shown instead of the Update button for Thumbcode releases, for copies whose files can't be replaced. Pushes and the editor still update from the UI there. |
| `THUMBCODE_DEBUG` | – | `1` prints all Thumbcode editor output |
| `THUMBCODE_PORT` | – | Overrides the port. Meant for tests; normally leave it unset. |
| `THUMBCODE_DEV` | – | `1` is the same as `--dev` |

Examples:

```bash
THUMBCODE_FOLDER=~/codes npm start
THUMBCODE_DEBUG=1 npm run dev
```

## Data folder layout

```
~/.local/share/thumbcode/
├── editor/                    Thumbcode editor data
│   └── data/User/
│       ├── settings.json      your settings (Ctrl+, → "Open Settings (JSON)")
│       ├── keybindings.json
│       ├── snippets/
│       └── profiles/          Thumbcode profiles
├── extensions/                installed extensions
├── state.json                 last opened folder
├── web-key                    half of the key that encrypts saved logins in the browser (deleting it signs you out)
└── connection-token           secret between Thumbcode and its Thumbcode editor (never sent to the browser)
```

To back up or move Thumbcode, copy this folder.

### Importing from code-server, VS Code, Cursor…

On the first start, Thumbcode looks for other editors on the same machine and offers to import from them, like Cursor's "Import from VS Code". It looks for:
- code-server, including a `user-data-dir` / `extensions-dir` set in its `config.yaml`
- VS Code and VS Code Insiders
- VS Code Server (Remote-SSH, Tunnels)
- VSCodium
- Cursor and Cursor Server
- Windsurf
- OpenVSCode Server
- the other Thumbcode (`npm start` and `npm run dev` keep separate data)

It asks once. Later, import from:
- **anywhere (PC or phone):** Command Palette (F1 or Ctrl+Shift+P), type *import*, then **Thumbcode: Import Settings & Extensions from VS Code, code-server, Cursor…**. Pick the editor (or *Another folder…*) and what to import. Progress shows in a notification, the details in the *Thumbcode Import* output.
- **phone:** ☰ → **Import…** (also in Mobile Settings)
- **direct link:** `https://<your Thumbcode>/__thumbcode/import` opens the import dialog
- **terminal:** `thumbcode import` lists what it found; `thumbcode import code-server` imports from it; `--only settings,extensions` limits what is imported

To import from a folder it didn't find, use **Another folder…** in the dialog, or give the path: `thumbcode import ~/backup/code-server`.

What it does (the other editor is never changed):

| What | How |
|---|---|
| Settings (`settings.json`, plus `Machine/settings.json` of server editors) | Adds the keys you don't have here. Your own value wins. Settings tied to the other install (`remote.*`, `update.*`, `telemetry.*`, workspace trust) are skipped. The old file is kept as `settings.json.thumbcode-bak`. |
| Keybindings | Adds entries you don't have (backup the same way) |
| Snippets, user `tasks.json`, `mcp.json`, `prompts/` | Copies files you don't have |
| Extensions | Copies each extension that runs here: same CPU and OS build (or universal), and not newer than this editor needs. Others get the right build from [Open VSX](https://open-vsx.org). Ones already installed are skipped. The log names any extension that isn't on Open VSX for this editor version. |

Reload the window afterwards. Not imported:
- extension logins and state (`globalStorage`): these are tied to the other install
- profiles: use **Profiles → Export** there and **Profiles → Import** here

## Mobile layer settings

Key layout, key size, haptics, gestures and when the bar shows are stored **in each browser** (localStorage), so a phone and a tablet can have different layouts. Change them under ☰ → Mobile Settings.

The **layout** follows the screen width. Choose Automatic, Always phone or Always desktop under ☰ → Mobile Settings → Layout.

The editor defaults used in the phone layout live in [settings/phone-defaults.json](../settings/phone-defaults.json). They:
- are passed to the editor as *defaults*, only on phone-sized screens and only for that page load
- don't change your `settings.json`
- don't affect your PC
- are overridden by anything you set yourself

Edit that file to change the phone layout's defaults.

## Updating

Thumbcode runs the open-source VS Code editor as built by **code-server**, downloaded from [its GitHub releases](https://github.com/coder/code-server/releases). code-server 4.151.0 contains VS Code 1.151.0: the last two numbers match. (On 32-bit ARM, which code-server has no build for, it stays on Gitpod's openvscode-server 1.109.5.) It isn't a library or a fork; it runs unmodified apart from two small patches: webviews are served locally (`scripts/patch-webview.js`), and stopped servers leave the Ports view (`scripts/patch-ports.js`, applied while serving, not on disk). Its releases follow VS Code's by days to a few weeks, so the newest editor version may not be available yet.

| What | Automatic? | How |
|---|---|---|
| **Thumbcode editor** (every kind of install, Docker included) | Checked once a day. Updated when you choose, on every Thumbcode start if you turn automatic updates on, or together with a Thumbcode update that needs a newer one. | UI: a banner when a new version is out; Mobile Settings → **Updates** (☰ → **Updates…**); Command Palette → **Thumbcode: Check for Updates…**. Terminal: `thumbcode update-editor`, or `npm run update-editor` in a checkout. |
| **Thumbcode itself, from pushes** (every kind of install, Docker included; not a git checkout) | Checked every 30 minutes against the `main` branch. Installed only when you choose. | The banner, ☰ → **Updates…** → **Update Thumbcode**, or Command Palette → *Check for Updates…*. See [below](#updates-from-pushes). |
| **Thumbcode itself, from releases** | Checked once a day against [the releases](https://github.com/Anirban-dev/thumbcode/releases) (a banner says when one is out). Updated only when you choose. | Mobile Settings → Updates → **Update Thumbcode to X.Y.Z**, Command Palette → *Check for Updates…*, or `thumbcode update`. It re-runs the installer the same way it was installed (normally: the newest release bundle, which also brings the editor version it was tested with) and keeps your data. In a checkout: `git pull`. Docker: `docker compose pull && docker compose up -d`. |
| **Extensions** | Yes, the editor's own auto-update from Open VSX | The Extensions view |

### Updates from pushes

Every push to `main` that changes the app is offered as an update; no release is needed. Pushes that only touch docs, CI or the Dockerfile are not.

- **Where it goes.** Into `<data folder>/app/<commit>/`. The installed copy stays as it is, so this also works in a Docker image, and the update survives a container rebuild when the data folder is on a volume.
- **Tested first.** The new version is started once on a spare port with an empty data folder. If it doesn't come up, nothing changes and the log says why.
- **Restart.** Thumbcode restarts in place (same process ID); terminals restart too. Then reload the page.
- **Going back.** **Back to the installed version** in the same panel. If the UI doesn't open any more: start Thumbcode with `THUMBCODE_UPDATE_BRANCH=off`, or delete `<data folder>/app`.
- **A newer install wins.** After a reinstall or a new image with other files, the pushed copy is dropped.
- **The editor comes along.** Each version of Thumbcode names the editor it was tested with (`THUMBCODE_EDITOR_VERSION`). If yours is older, it is downloaded when Thumbcode restarts; the page shows "Downloading the editor…" meanwhile. A newer one is kept.

### Where the editor is

There is one copy, in one of two places:

| Install | Place |
|---|---|
| `install.sh` in your home folder, or a checkout | `vendor/openvscode-server/` in the app's folder (`~/.local/lib/thumbcode/`) |
| The app's folder is read-only for Thumbcode: the Docker image, or an install owned by root | `<data folder>/engine/v<version>/` |

In the second case the editor is on the data volume, so it survives a new container. The image needs only Node to start with; the editor is downloaded on the first start (about 200 MB, 580 MB unpacked), which needs a connection to GitHub. After an update the previous version is deleted once the new one has started; if the new one doesn't start, Thumbcode goes back to the previous one.

To build your own image this way, install with `THUMBCODE_NO_EDITOR=1`:

```dockerfile
RUN curl -fsSL https://raw.githubusercontent.com/Anirban-dev/thumbcode/main/install.sh \
  | THUMBCODE_PREFIX=/opt/thumbcode THUMBCODE_NO_EDITOR=1 THUMBCODE_NO_START=1 bash
```

An image that does contain an editor works too: the newest of the two runs, and a download that isn't newer is deleted.

### Editor and release updates

What an update does:
- **Download.** It downloads into a staging folder, applies the webview patch, and moves it into [its place](#where-the-editor-is).
- **Restart.** It restarts the Thumbcode editor, so terminals restart too. Open pages keep unsaved changes and show "Reload to use it".
- **Other copies.** Another Thumbcode using the same folder (`npm start` and `npm run dev` in one checkout) notices the new version within 10 seconds and restarts too.
- **Failures.** If GitHub can't be reached, the current version stays.

Settings:

| Setting | Effect |
|---|---|
| Mobile Settings → Updates → *Update the editor automatically when Thumbcode starts* | Updates before the editor opens, so no session is interrupted. Same as `THUMBCODE_AUTO_UPDATE=1`. |
| `THUMBCODE_AUTO_UPDATE=1` / `0` | Forces automatic updates on or off. The UI switch is then locked. Set it with `thumbcode config auto_update 1`. |
| `THUMBCODE_UPDATE_CHECK=0` | No daily check, and no banner. The checks are the only requests Thumbcode makes on its own: anonymous GETs to GitHub (the newest code-server, the newest Thumbcode release, the newest push). |
| `THUMBCODE_EDITOR_VERSION=v1.xx.x` | Pins the editor to that version: no update offers, and `update-editor` installs exactly that version |
