# Deployment

Thumbcode is one Node process. It listens on **41739** (`npm start`) or **3000** (`npm run dev`) and starts its own Thumbcode editor on a random internal port that only it can use.

> **Thumbcode has no login.** Anyone who can reach its port gets an editor *and a shell*. That's why it binds to `127.0.0.1` by default. Every setup below puts something with a login in front of it.

Pick the section that matches your server:

1. [Inside a fat dev container, next to code-server](#1-inside-a-fat-dev-container-next-to-code-server). This is the default route.
2. [Plain VPS with systemd](#2-plain-vps-with-systemd)
3. [Docker container](#3-docker-container)
4. [Docker Compose + Traefik (HTTPS + login)](#4-docker-compose--traefik-https--login)
5. [Traefik in front of a fat dev container](#5-traefik-in-front-of-a-fat-dev-container)
6. [Caddy or Nginx](#6-caddy-or-nginx)
7. [Security checklist](#7-security-checklist)

---

## 1. Inside a fat dev container, next to code-server

A "fat" dev container is one workspace container that runs everything: code-server as the main process, SSH, sometimes an inner Docker daemon, and your projects on a bind mount. Thumbcode fits in without any changes to code-server.

### The default route: code-server's port proxy

If code-server runs with `--proxy-domain '{{port}}-code.example.com'`, it already forwards any local port to a subdomain, **behind its own password**:

| Instance | URL |
|---|---|
| `npm start` | `https://41739-code.example.com/` |
| `npm run dev` | `https://3000-code.example.com/` |

```
phone ──HTTPS──► your reverse proxy ──► code-server :8080 ──(login check)──► Thumbcode :41739
                                         (container port)                   (127.0.0.1 only)
```

You don't need to configure anything else. Install it from a code-server terminal:

```bash
./install.sh          # in the Thumbcode folder (or the curl one-liner from the README)
```

The installer puts everything in `~/.local`, which is a mounted volume in a fat container, so a rebuild doesn't lose it. It then starts Thumbcode in the background and prints the phone URL. Closing the terminal doesn't stop it. code-server's **Ports** panel picks it up automatically.

```bash
thumbcode status     # running? which URL?
thumbcode stop | start | restart
thumbcode doctor     # is everything on a persistent volume?
# uninstall: ☰ → Mobile Settings → About & uninstall
```

> Running from source instead (`npm start`)? A process started in a terminal stops when that terminal closes. Use `setsid npm start > /tmp/thumbcode.log 2>&1 < /dev/null &`. `nohup` won't keep it alive, because Thumbcode handles SIGHUP.

### Start it automatically with the container

Run `thumbcode autostart`. It prints the exact lines for your user and paths. code-server is usually the container's main process (the entrypoint `exec`s it). Start Thumbcode in the background just before that line, as the same user, inside a restart loop:

```bash
# ---- Thumbcode (mobile Thumbcode) on 127.0.0.1:41739, as dev
mkdir -p "$HOME_DIR/.local/state"
setpriv --reuid="$DEV_UID" --regid="$DEV_GID" --init-groups \
    env HOME="$HOME_DIR" USER=dev LOGNAME=dev SHELL=/bin/bash PATH="$HOME_DIR/.local/bin:$PATH" \
    sh -c 'while true; do thumbcode run; echo "thumbcode exited, restarting in 3s"; sleep 3; done' \
    >> "$HOME_DIR/.local/state/thumbcode.log" 2>&1 &

# ---- then hand the container to code-server, as before
exec setpriv --reuid="$DEV_UID" ... /usr/bin/code-server ...
```

Notes:

- `thumbcode` must be on `PATH`. The example adds `~/.local/bin`, where the installer puts it. Node is not needed: `thumbcode` uses the one bundled with the editor.
- Run `./install.sh` once beforehand, as that user. Everything lands on the `~/.local` mount, so it survives container rebuilds.
- Nothing needs publishing. Port 41739 stays private to the container and is reached through code-server's port proxy.
- Thumbcode's data (`~/.local/share/thumbcode`) should be on a persistent volume too, or your extensions are lost on rebuild.

### Running Thumbcode as a container *inside* the fat container

If the fat container has its own Docker daemon (sysbox / Docker-in-Docker), you can run the [Docker image](#3-docker-container) there instead:

```bash
docker run -d --name thumbcode --restart unless-stopped \
  -p 127.0.0.1:41739:41739 \
  -v thumbcode-data:/home/node/.thumbcode \
  -e PUID=$(id -u) -e PGID=$(id -g) \
  -v ~/codes:/workspace \
  ghcr.io/anirban-dev/thumbcode:full     # or :latest for the slim image
```

`127.0.0.1:41739` inside the fat container is exactly what code-server's port proxy reaches, so `https://41739-code.example.com` still works. Start it with `-e PUID=$(id -u) -e PGID=$(id -g)` so it can edit your files (see [permissions](#file-permissions-puid--pgid)).

---

## 2. Plain VPS with systemd

```bash
./install.sh --no-start      # as the user that should run it; no Node.js needed
```

Edit `thumbcode.service` (set `User=` and the path to `thumbcode`), then:

```bash
sudo cp thumbcode.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now thumbcode
journalctl -u thumbcode -f        # logs
```

It listens on `127.0.0.1:41739`. Put [Caddy/Nginx](#6-caddy-or-nginx) or [Traefik](#4-docker-compose--traefik-https--login) with a login in front.

---

## 3. Docker container

Prebuilt images are published to GitHub Container Registry by GitHub Actions for every release, for **amd64 and arm64**. Inside the container, Thumbcode listens on `0.0.0.0:41739`.

| Image | What's inside |
|---|---|
| `ghcr.io/anirban-dev/thumbcode:latest` | **slim** (Debian slim): editor + git, curl, bash, ssh, nano, unzip |
| `ghcr.io/anirban-dev/thumbcode:full` | **full**, a "fat" dev box: slim + python3/pip/venv, build-essential, pkg-config, node/npm, ripgrep, fd, jq, zip, wget, vim, htop, tree, ping/dig, UTF-8 locale and passwordless `sudo` (so `sudo apt-get install …` works) |
| `:X.Y.Z` / `:X.Y` | a fixed slim release; `:X.Y.Z-full` / `:X.Y-full` for full |
| `:edge` / `:edge-full` | built from every push to `main`; untested, for trying fixes |

```bash
docker run -d --name thumbcode --restart unless-stopped \
  -p 127.0.0.1:41739:41739 \
  -e PUID=$(id -u) -e PGID=$(id -g) \
  -v thumbcode-data:/home/node/.thumbcode \
  -v "$PWD/workspace":/workspace \
  ghcr.io/anirban-dev/thumbcode:latest        # or :full
```

Or with compose: [deploy/docker-compose.yml](../deploy/docker-compose.yml) (publishes on `127.0.0.1` only). Set `THUMBCODE_TAG=full` in `.env` for the full image, `PUID`/`PGID` for file ownership.

| Path in container | What |
|---|---|
| `/workspace` | Your projects. This is the folder opened by default. |
| `/home/node/.thumbcode` | Settings, extensions and state. Keep it on a volume. |

It also has a health check: `GET /__thumbcode/health` → `{"ok":true,"editor":"ready"}`.

**What's inside.** The image holds only what runs, never the docs, `install.sh` or the `thumbcode` command:
- Thumbcode's runtime files in `/opt/thumbcode`: `server.js`, `package.json`, `scripts/`, `public/`, `settings/`, `thumbcode-extension/`
- Node, to start Thumbcode with

The editor is not in the image. It is downloaded into the data volume on the first start (about 200 MB from GitHub, 580 MB unpacked), so there is one copy and it can be updated from the UI. See [where the editor is](configuration.md#where-the-editor-is).

**Build it yourself** (no registry needed):

```bash
docker build -t thumbcode .                       # slim (the default target)
docker build --target full -t thumbcode:full .    # full
# pin the editor: run it with -e THUMBCODE_EDITOR_VERSION=v4.151.0
```

In compose, swap `image:` for the commented `build:` line. To add more tools, extend an image:

```dockerfile
FROM ghcr.io/anirban-dev/thumbcode:latest
USER root
RUN apt-get update && apt-get install -y golang && rm -rf /var/lib/apt/lists/*
# the entrypoint drops back to the "node" user by itself
```

**Updating.**
- **How:** pull the new image and recreate the container. Your settings, extensions and the editor are on the volume, so they stay.

  ```bash
  docker compose pull && docker compose up -d       # with deploy/docker-compose.yml
  # or: docker pull ghcr.io/anirban-dev/thumbcode && docker rm -f thumbcode && docker run … (as above)
  ```
- **What the UI does:** ☰ → **Updates…** can update the editor and install the newest push of Thumbcode itself, both into the data volume ([how](configuration.md#updates-from-pushes)). Releases come with the image: for those the UI says when one is out and shows this command.
- **Pin a version** (`:1.2.3`) if you want to choose when to update.
- **Extensions** update themselves as usual.

**Importing and other commands.** The `thumbcode` command isn't in the image. Use the UI (the first-start prompt, Command Palette → *Thumbcode: Import…*), or run the same code with `docker exec`. Use `-u node`, so files keep the right owner:

```bash
docker exec -u node thumbcode /opt/thumbcode/vendor/openvscode-server/node /opt/thumbcode/server.js --import          # list
docker exec -u node thumbcode /opt/thumbcode/vendor/openvscode-server/node /opt/thumbcode/server.js --import code-server
```

The editor to import from must be visible inside the container. Mount its data folder, e.g. `-v ~/.local/share/code-server:/home/node/.local/share/code-server:ro`.

### File permissions (PUID / PGID)

The container runs as user `node`. Its uid/gid must match the owner of your bind-mounted projects, or saving fails with `EACCES: permission denied`. When the container starts, the entrypoint:
- sets `node`'s uid/gid from `-e PUID=… -e PGID=…`
- if those aren't set, takes them from the owner of `/workspace` (when that isn't root)
- fixes ownership of `/home/node` and the data volume, so changing PUID later, or reusing an old volume, is safe

The old build-time way (`--build-arg PUID=… --build-arg PGID=…`) still works.

---

## 4. Docker Compose + Traefik (HTTPS + login)

[deploy/docker-compose.traefik.yml](../deploy/docker-compose.traefik.yml) is a complete stack:
- Traefik v3.6 with automatic Let's Encrypt certificates
- a redirect from HTTP to HTTPS
- a basic-auth login
- Thumbcode with **no published ports**: only Traefik can reach it, over a private network

```
phone ──HTTPS──► Traefik :443 ──(basic auth)──► thumbcode:41739 (internal network only)
```

Steps:

```bash
cd deploy
cp .env.example .env
```

Fill in `.env`:

```ini
DOMAIN=code.example.com
ACME_EMAIL=you@example.com
THUMBCODE_BASIC_AUTH=you:$$2y$$05$$...     # see below
PUID=1000                               # `id -u` of the owner of ./workspace
PGID=1000
THUMBCODE_TAG=latest                       # or full, or a fixed release like 1.2.3
```

Create the login hash. Every `$` must be doubled in `.env`/compose files:

```bash
htpasswd -nbB you 'a-long-random-password' | sed 's/\$/$$/g'
# no htpasswd? docker run --rm httpd:alpine htpasswd -nbB you 'pass'
```

Start it:

```bash
docker compose -f docker-compose.traefik.yml up -d
# update later: docker compose -f docker-compose.traefik.yml pull && docker compose -f docker-compose.traefik.yml up -d
```

Then open `https://code.example.com`, log in once, and add it to your home screen.

### The labels, explained

```yaml
labels:
  - traefik.enable=true
  - traefik.docker.network=web                                   # network Traefik uses to reach it
  - traefik.http.routers.thumbcode.rule=Host(`${DOMAIN}`)
  - traefik.http.routers.thumbcode.entrypoints=websecure        # :443
  - traefik.http.routers.thumbcode.tls.certresolver=le          # Let's Encrypt
  - traefik.http.routers.thumbcode.middlewares=thumbcode-auth,thumbcode-headers
  - traefik.http.services.thumbcode.loadbalancer.server.port=41739
  - traefik.http.middlewares.thumbcode-auth.basicauth.users=${THUMBCODE_BASIC_AUTH}
  - traefik.http.middlewares.thumbcode-headers.headers.stsSeconds=31536000
```

- **WebSockets** (the editor, terminals, live reload) pass through Traefik without extra configuration.
- **Use Traefik v3.6 or newer.** Docker Engine 29+ dropped the old API that earlier Traefik versions use. Older Traefik logs `client version 1.24 is too old` and every route returns 404.

### Already running Traefik?

Only add the `thumbcode` service. Join your existing Traefik network, keep the labels, and change `entrypoints` and `certresolver` to the names your Traefik uses.

### Better login options

Basic auth is simple and works on every phone browser. For single sign-on, swap the middleware for a forward-auth service:

```yaml
  - traefik.http.routers.thumbcode.middlewares=authelia@docker
  # or oauth2-proxy / Authentik / Tinyauth
```

Add Traefik IP allow-lists (`ipallowlist`) or a VPN (Tailscale/WireGuard) for extra safety.

### Dev servers through Traefik

Apps you run in Thumbcode's terminal are available under the same domain and login, at `https://code.example.com/proxy/5173/`. See [dev servers](dev-servers.md). For a dev server that needs its own hostname, add a second router:

```yaml
  - traefik.http.routers.thumbcode-5173.rule=Host(`5173.${DOMAIN}`)
  - traefik.http.routers.thumbcode-5173.entrypoints=websecure
  - traefik.http.routers.thumbcode-5173.tls.certresolver=le
  - traefik.http.routers.thumbcode-5173.middlewares=thumbcode-auth
  - traefik.http.routers.thumbcode-5173.service=thumbcode-5173
  - traefik.http.services.thumbcode-5173.loadbalancer.server.port=5173
```

(The dev server must then listen on `0.0.0.0`.)

---

## 5. Traefik in front of a fat dev container

If your fat container already sits behind Traefik on the host, there are two options.

**Shortcut:** `thumbcode traefik mobile.example.com` does option B for you. It:
- generates the login (or takes `--user`/`--password`)
- writes both a Traefik file-provider config (`~/.local/share/thumbcode/traefik/dynamic.yml`) and the Docker labels
- prints the host-side path of that file
- makes Thumbcode listen on `0.0.0.0`, sets its public URL, and restarts it

Add `--auth <middleware>` to use a login you already have in Traefik (Tinyauth, Authelia, Authentik, e.g. `--auth tinyauth@docker`) instead of a generated password. Add `--ports` to also route port subdomains (`3000-mobile.example.com` → the app on port 3000). It also sets `THUMBCODE_PROXY_DOMAIN`, and its certificate needs a DNS-challenge resolver; see [dev servers](dev-servers.md#c-thumbcodes-own-port-subdomains).

Point Traefik's file provider at that file, or paste the labels and run `docker compose up -d` on the host. The upstream defaults to `http://<container-hostname>:41739`; change it with `--upstream`. To undo it: `thumbcode config host 127.0.0.1 && thumbcode config public_url '' && thumbcode config proxy_domain '' && thumbcode restart`.

**Option A (simplest): keep the default route.** Traefik already routes `code.example.com` and `*-code.example.com` to code-server. code-server's port proxy forwards `41739-code.example.com` to Thumbcode. You don't need new labels.

**Option B: a dedicated hostname for Thumbcode.** Run Thumbcode in the fat container with `THUMBCODE_HOST=0.0.0.0` so Traefik can reach it over the Docker network, then add labels to the **fat container's** service:

```yaml
services:
  workspace:                      # your fat dev container
    # ...existing config...
    environment:
      - THUMBCODE_HOST=0.0.0.0       # read by Thumbcode when the entrypoint starts it
    labels:
      # existing code-server router stays as is
      - traefik.http.routers.thumbcode.rule=Host(`mobile.example.com`)
      - traefik.http.routers.thumbcode.entrypoints=websecure
      - traefik.http.routers.thumbcode.tls.certresolver=le
      - traefik.http.routers.thumbcode.middlewares=thumbcode-auth
      - traefik.http.routers.thumbcode.service=thumbcode
      - traefik.http.services.thumbcode.loadbalancer.server.port=41739
      - traefik.http.middlewares.thumbcode-auth.basicauth.users=${THUMBCODE_BASIC_AUTH}
```

When a container has more than one router, each router must name its `service=` explicitly, as above.

> With `THUMBCODE_HOST=0.0.0.0`, port 41739 is open to every container on that Docker network. Don't also publish it with `ports:`. Let only Traefik, with its login, reach it.

---

## 6. Caddy or Nginx

Thumbcode on the same machine, at `127.0.0.1:41739`.

**Caddy** (automatic HTTPS):

```caddy
code.example.com {
    basic_auth {
        you $2a$14$...   # caddy hash-password
    }
    reverse_proxy 127.0.0.1:41739
}
```

**Nginx:**

```nginx
server {
    listen 443 ssl http2;
    server_name code.example.com;
    # ssl_certificate ... (certbot)

    auth_basic "Thumbcode";
    auth_basic_user_file /etc/nginx/thumbcode.htpasswd;

    location / {
        proxy_pass http://127.0.0.1:41739;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;       # WebSockets
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1d;                        # keep terminals alive
        client_max_body_size 0;                       # large file uploads
    }
}
```

---

## 7. Security checklist

- [ ] Thumbcode's port is **not** reachable without a login. Check from another network: `curl -I http://your-server:41739` must fail.
- [ ] HTTPS in front. It's also required for clipboard paste and installing as an app.
- [ ] A strong password, or SSO (Authelia, oauth2-proxy, Authentik).
- [ ] Data folder and projects on persistent volumes.
- [ ] Container runs as non-root (the image does) with the right PUID/PGID.
- [ ] Optional: IP allow-list or VPN-only access.

Built in, Thumbcode also:
- refuses WebSockets and form posts coming from other websites (same-origin check)
- protects its internal editor port with a secret token
- never exposes that token to the browser
