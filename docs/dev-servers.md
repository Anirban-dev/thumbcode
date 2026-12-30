# Dev servers

**Short version.**
- **Detection.** Start your app in Thumbcode's terminal. Thumbcode notices the port and pops up *"Your application running on port 3000 is available"*. **Open in Browser** opens it through Thumbcode. The **Ports** view (Command Palette → *Ports: Focus on Ports View*, or the panel's PORTS tab) lists every forwarded port with its address. You can add one by hand with **Add Port**.
- **Default address.** Out of the box that address is `https://<Thumbcode>/proxy/3000/`, which needs no setup. With port subdomains configured (option C), it's `https://3000-<domain>/`.
- **Login.** Everything stays behind the same login as the editor.

You start a web app in Thumbcode's terminal (`npm run dev`, `python -m http.server` and so on) and want to open it on your phone. There are two ways.

## A. Thumbcode's built-in proxy (works everywhere)

Any port on the server is available under Thumbcode's own address, behind the same login:

| URL | Forwards to | Use when |
|---|---|---|
| `/proxy/<port>/…` | `http://127.0.0.1:<port>/…` (prefix removed) | Most apps |
| `/absproxy/<port>/…` | `http://127.0.0.1:<port>/absproxy/<port>/…` (prefix kept) | Apps configured with a base path |

Examples:

```
https://41739-code.example.com/proxy/5173/      ← Vite on 5173, via code-server's route
https://code.example.com/proxy/8000/            ← Python on 8000, via Traefik
```

What Thumbcode does for you:

- **WebSockets** work, so hot reload / HMR does too.
- **Redirects** from the app (`Location: /login`) are kept inside `/proxy/<port>/`.
- **Host and Origin** are rewritten to `localhost:<port>`, so dev servers that only trust localhost (Vite, webpack-dev-server, Next.js) accept the requests.
- Tools in the terminal see `VSCODE_PROXY_URI=./proxy/{{port}}/` (an absolute URL if you set `THUMBCODE_PUBLIC_URL`). Jupyter and some extensions use it to build correct links.

### Apps that use absolute paths

An app that loads `/assets/app.js` would request it from Thumbcode's root, not from `/proxy/5173/`. Either set the app's base path and use `/absproxy/`:

| Tool | Setting |
|---|---|
| Vite | `vite --base /absproxy/5173/` |
| Next.js | `basePath: '/absproxy/3001'` in `next.config.js` |
| Create React App | `PUBLIC_URL=/absproxy/3001` |
| Angular | `ng serve --serve-path /absproxy/4200/` |

…or use option B, which gives the app its own hostname.

## The Ports view

This works the way it does in code-server and Codespaces:

| What | How |
|---|---|
| **Detection** | Thumbcode watches processes started in its terminals. When one starts listening on a port, the port is "forwarded" and a notification offers **Open in Browser**. Turn it off with `"remote.autoForwardPorts": false`. |
| **Stopped servers** | When a server stops, its auto-forwarded row disappears within a few seconds. If it stopped while the page was closed, the row goes away shortly after you open the page. Ports you added with **Add Port** stay until you remove them. |
| **Ports view** | Each row shows the port, its address (the proxy URL), the process, and whether it was auto-forwarded. Use **Add Port** for servers started elsewhere, the globe icon to open one, and ✕ to stop showing it. |
| **What "forwarding" means here** | Nothing is opened or exposed. The address is Thumbcode's proxy for that port, which works for any local port at any time, forwarded or not. |
| **Extensions** | Extensions that ask Thumbcode for an openable URL (`asExternalUri`: Live Server, Jupyter, …) get the same proxy URL. `localhost:<port>` links clicked in the editor are rewritten too. |

## B. code-server's port subdomains (fat dev container)

If Thumbcode runs next to code-server with `--proxy-domain '{{port}}-code.example.com'`, *every* local port already has its own subdomain, behind code-server's login:

```
https://5173-code.example.com/
```

Apps that use absolute paths work without any base path. code-server's port proxy doesn't care which editor started the server, so this works for apps started in Thumbcode too.

Without code-server, use option C.

**Tip for fat containers.** You can make Thumbcode's Ports view and links use code-server's existing subdomains, which already have DNS, a certificate and your login:

```bash
thumbcode config proxy_domain '{{port}}-code.example.com' && thumbcode restart
```

The Ports view then shows `https://3000-code.example.com/`, served by code-server's proxy. You need no new Traefik routes.

## C. Thumbcode's own port subdomains

Thumbcode can do the same itself:

```bash
thumbcode config proxy_domain '{{port}}-mobile.example.com' && thumbcode restart
# or, generating the Traefik route too:
thumbcode traefik mobile.example.com --ports
```

Then `https://3000-mobile.example.com/` is the app on port 3000, with WebSockets. Things to know:
- **Login.** Thumbcode has no login of its own, so the subdomains are protected exactly as well as the Traefik router that serves them.
  - `thumbcode traefik … --ports` puts the same login middleware on both routers: the generated basic auth, or your own with `--auth`.
  - With **Tinyauth** (or Authelia, Authentik): `thumbcode traefik mobile.example.com --ports --auth tinyauth@docker`. Use the name of your middleware.
  - Tinyauth's session cookie is set for the parent domain, so one login covers `mobile.example.com` and every `3000-mobile.example.com`, as long as they share that parent.
  - If you write the router yourself, give it the same middleware. A router without one would make every port public.
- **Wildcard routing.** Your proxy must send `*-mobile.example.com` (or `*.example.com`) to Thumbcode. `thumbcode traefik --ports` writes a `HostRegexp` router for that.
- **Wildcard certificate.** HTTPS for those names needs a wildcard certificate, which needs a DNS-challenge resolver in Traefik.
- **Format.** `{{port}}.example.com` works too, and so does a plain `example.com`, which means the same thing.
- **Blocked ports.** Thumbcode's own port and its internal editor port are refused.

With a proxy domain set:
- terminal tools get `VSCODE_PROXY_URI=https://{{port}}-mobile.example.com/`
- `localhost:<port>` and `127.0.0.1:<port>` links opened from the editor (an extension's "Open in browser", a link in the terminal) go to that port's subdomain
- without a proxy domain, those links go to `/proxy/<port>/`

## DevTools for a forwarded website

Forwarded websites get a small draggable 🐞 button that opens a console, element inspector and network log in the page (see [DevTools for forwarded websites](mobile-guide.md#devtools-for-forwarded-websites)). Thumbcode adds `<script src="/__thumbcode_devtools/loader.js">` to their HTML pages; the editor never gets it. To turn it off for one website, open `<website>/__thumbcode_devtools/off` (or use the button in DevTools' Thumbcode tab); `…/on` turns it back on. That is stored in a cookie (`thumbcode_devtools=0`) on the website's address.

## Which address should the dev server listen on?

- `127.0.0.1` (the default for most tools) works for option A, and for option B in a fat container.
- `0.0.0.0` is only needed when something in *another* container (e.g. Traefik) must reach the port directly.

Ports that can't be proxied: Thumbcode's own port, and its internal editor port.
