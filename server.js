#!/usr/bin/env node
/*
 * Thumbcode — a standalone, mobile-first code editor in the browser (built on VS Code).
 *
 * One process, one port (41739 for `npm start`, 3000 for `npm run dev`):
 *   - starts and supervises its own editor (VS Code from Coder's code-server
 *     releases; downloaded by scripts/fetch-editor.sh)
 *   - injects the mobile toolkit (extra-keys bar, sticky modifiers, trackpad,
 *     gestures, quick actions) into the editor page
 *   - proxies dev servers: /proxy/<port>/ and /absproxy/<port>/
 *
 * Thumbcode has no login of its own. It listens on 127.0.0.1 by default, so
 * it is only reachable through something that does the login for it: the
 * code-server port proxy (https://41739-code.<domain>), or a reverse proxy
 * such as Traefik with an auth middleware. See docs/.
 *
 * Zero npm dependencies. Runs on the Node bundled with the editor.
 */
'use strict';

const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { patchWebview } = require('./scripts/patch-webview');
const { patchPorts } = require('./scripts/patch-ports');
const importer = require('./scripts/import-data');
const editorStore = require('./scripts/editor-store');
const appUpdate = require('./scripts/app-update');

/* ------------------------------------------------------------------ */
/* Configuration                                                        */
/* ------------------------------------------------------------------ */

// `npm start` -> 41739 (a port nothing else uses), `npm run dev` -> 3000.
// Dev mode has its own data folder so both can run side by side.
const DEV = process.argv.includes('--dev') || process.env.THUMBCODE_DEV === '1';
// Started from a terminal inside another Thumbcode (it sets
// THUMBCODE_INTERNAL_URL for its terminals)? Then the THUMBCODE_* settings
// here are that instance's, inherited: its data folder, its address. A dev
// copy must not use them, or two Thumbcode editors share one data folder and
// both break ("WebSocket close with status code 1006").
const INHERITED = !!process.env.THUMBCODE_INTERNAL_URL;
if (INHERITED && DEV) {
  for (const k of ['THUMBCODE_DATA_DIR', 'THUMBCODE_HOST', 'THUMBCODE_PORT', 'THUMBCODE_PUBLIC_URL', 'THUMBCODE_PROXY_DOMAIN', 'THUMBCODE_UPDATE_VIA']) delete process.env[k];
}
delete process.env.THUMBCODE_INTERNAL_URL; // set again below for our own Thumbcode
const START_PORT = 41739;
const DEV_PORT = 3000;
const PORT = Number(process.env.THUMBCODE_PORT) || (DEV ? DEV_PORT : START_PORT);
const HOST = process.env.THUMBCODE_HOST || '127.0.0.1';
// XDG data dir (~/.local/share/...), the same place opencode & co. keep state;
// in fat dev containers ~/.local is usually a persistent mount.
const DATA_DIR = process.env.THUMBCODE_DATA_DIR ||
  path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), DEV ? 'thumbcode-dev' : 'thumbcode');

// Updates from GitHub pushes (scripts/app-update.js): the installed copy runs
// the pushed one from the data folder, if there is one. BASE_DIR is always the
// installed copy: it has the bundled editor. THUMBCODE_UPDATE_BRANCH=off turns
// this off, also as the way back if a push ever breaks Thumbcode.
const BASE_DIR = process.env.THUMBCODE_BASE_DIR || __dirname;
delete process.env.THUMBCODE_BASE_DIR;
const UPDATE_BRANCH = process.env.THUMBCODE_UPDATE_BRANCH || 'main';
const PUSH_BLOCKER = UPDATE_BRANCH === 'off' ? 'turned off (THUMBCODE_UPDATE_BRANCH=off)'
  : DEV || fs.existsSync(path.join(BASE_DIR, '.git')) ? 'this copy runs from a source folder: update it with git pull, then restart'
    : typeof process.execve !== 'function' ? 'update the editor first (its Node is too old)' : '';
const PUSHED = PUSH_BLOCKER || process.env.THUMBCODE_TRIAL ? null : appUpdate.current(BASE_DIR, DATA_DIR);
if (PUSHED && require.main === module && BASE_DIR === __dirname && !process.argv.some((a) => a === '--import' || a === '--uninstall')) {
  try {
    process.env.THUMBCODE_BASE_DIR = BASE_DIR;
    require('module')._load(path.join(PUSHED.dir, 'server.js'), null, true); // as the main module, same process
    return;
  } catch (e) {
    console.error(`Thumbcode: the update ${PUSHED.commit.slice(0, 7)} does not load; running the installed version.`, e);
    delete process.env.THUMBCODE_BASE_DIR;
  }
}

const DEFAULT_FOLDER = process.env.THUMBCODE_FOLDER || os.homedir();
const PUBLIC_URL = (process.env.THUMBCODE_PUBLIC_URL || '').replace(/\/+$/, '');
// Port subdomains, like code-server's --proxy-domain: with
// THUMBCODE_PROXY_DOMAIN="{{port}}-mobile.example.com", https://3000-mobile.example.com
// shows the app on port 3000. A plain domain ("example.com") means
// {{port}}.example.com. Several, comma-separated. {{host}} matches any host.
const PROXY_DOMAINS = (process.env.THUMBCODE_PROXY_DOMAIN || '').split(',').map((d) => d.trim()).filter(Boolean)
  .map((d) => (d.includes('{{port}}') ? d : `{{port}}.${d}`));
const PROXY_DOMAIN_RES = PROXY_DOMAINS.map((d) => new RegExp('^' + d.split('{{port}}').map((part) => part
  .split('{{host}}').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')).join('(\\d{1,5})') + '$', 'i'));

// The editor: in the app's folder, or in the data folder when that one is
// read-only (Docker). useEditor() selects it; see scripts/editor-store.js.
const store = editorStore({ base: BASE_DIR, dataDir: DATA_DIR, trial: !!process.env.THUMBCODE_TRIAL });
let EDITOR_DIR = '', EDITOR_BIN = '', WORKBENCH_JS = '';
const SERVER_DATA_DIR = path.join(DATA_DIR, 'editor');
const EXTENSIONS_DIR = path.join(DATA_DIR, 'extensions');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const TOKEN_FILE = path.join(DATA_DIR, 'connection-token');

const PUBLIC_DIR = path.join(__dirname, 'public');
// Thumbcode defaults used only on phones (narrow screens); see public/mobile.js.
const PHONE_DEFAULTS_FILE = path.join(__dirname, 'settings', 'phone-defaults.json');
const MARKER = '/__thumbcode/';

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

const log = (...a) => console.log(new Date().toISOString(), ...a);

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
// Older versions kept the editor's data in <data>/vscode; move it once.
try {
  const legacy = path.join(DATA_DIR, 'vscode');
  if (!fs.existsSync(SERVER_DATA_DIR) && fs.existsSync(legacy)) fs.renameSync(legacy, SERVER_DATA_DIR);
} catch { /* keep the old folder; the editor starts with fresh data */ }

let state = (() => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } })();
// The editor version this Thumbcode was tested with: the least it runs on. So
// an update of Thumbcode also brings a newer editor when it needs one.
// THUMBCODE_EDITOR_VERSION (env) pins another one. 32-bit ARM has no build of
// it and keeps the one it has (see scripts/fetch-editor.sh).
const PINNED = process.env.THUMBCODE_EDITOR_VERSION || '';
const WANTED = PINNED || (() => {
  if (process.arch === 'arm') return '';
  try { return fs.readFileSync(path.join(__dirname, 'THUMBCODE_EDITOR_VERSION'), 'utf8').trim(); } catch { return ''; }
})();
function useEditor() {
  const e = store.pick({ exact: PINNED, skip: state.badEditor });
  EDITOR_DIR = e.dir;
  EDITOR_BIN = editorStore.binIn(e.dir);
  WORKBENCH_JS = path.join(e.dir, 'out', 'vs', 'code', 'browser', 'workbench', 'workbench.js');
  return e;
}
useEditor();
const saveState = () => {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 }); } catch (e) { log('could not save state:', e.message); }
};

/* ------------------------------------------------------------------ */
/* The Thumbcode editor child process                                     */
/* ------------------------------------------------------------------ */

// Secret shared only between Thumbcode and its Thumbcode editor; the browser
// never sees it. It stops other local processes from using the internal port.
const token = (() => {
  try { const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); if (t) return t; } catch { /* new */ }
  const t = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
  return t;
})();

let editorPort = 0;
let editorReady = false;
let child = null;
let stopping = false;
let restarts = 0;
let bannerShown = false;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

function waitReady(port, timeoutMs = 60_000) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const tryOnce = () => {
      const r = http.get({ host: '127.0.0.1', port, path: '/version' }, (res) => { res.resume(); resolve(true); });
      r.on('error', () => {
        if (Date.now() - t0 > timeoutMs || !child) resolve(false);
        else setTimeout(tryOnce, 300);
      });
    };
    tryOnce();
  });
}

// Thumbcode's own commands (Command Palette → "Thumbcode: Import…") come
// from a tiny extension. It goes into the bundled editor's built-in
// extensions, refreshed on every start: it can't be uninstalled by accident,
// isn't in the user's extension list, and survives `npm run update-editor`.
function installBuiltinExtension() {
  const src = path.join(__dirname, 'thumbcode-extension');
  const dst = path.join(EDITOR_DIR, 'extensions', 'thumbcode');
  try {
    if (!fs.existsSync(src) || !fs.existsSync(path.dirname(dst))) return;
    const same = (f) => { try { return fs.readFileSync(path.join(src, f)).equals(fs.readFileSync(path.join(dst, f))); } catch { return false; } };
    if (fs.readdirSync(src).every(same)) return;
    fs.rmSync(dst, { recursive: true, force: true });
    // (not cpSync: it also copies the modes, and files of a read-only install
    // could then never be replaced or deleted)
    fs.mkdirSync(dst);
    for (const f of fs.readdirSync(src)) fs.writeFileSync(path.join(dst, f), fs.readFileSync(path.join(src, f)));
  } catch (e) { log('could not install the Thumbcode extension:', e.message); }
}

async function startEditor() {
  useEditor();
  if (!process.env.THUMBCODE_TRIAL) installBuiltinExtension(); // (a trial must not touch the shared editor)
  runningVersion = editorVersionOnDisk();
  swVersionCache = null; // re-read from this Thumbcode
  const patched = process.env.THUMBCODE_TRIAL ? { ok: true } : patchWebview(EDITOR_DIR);
  if (!patched.ok) log('webview patch incomplete:', patched.reason);
  editorPort = await freePort();
  editorReady = false;
  // Started from a Thumbcode/code-server terminal? Don't let its IPC env leak in.
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!/^(VSCODE_|CODE_SERVER_|ELECTRON_)/.test(k)) env[k] = v;
  }
  // Tools in the terminal (Jupyter, some extensions) use this to build URLs
  // for dev servers, the same convention code-server uses.
  env.VSCODE_PROXY_URI = PROXY_DOMAINS[0] && !PROXY_DOMAINS[0].includes('{{host}}')
    ? `${PUBLIC_URL.startsWith('http://') ? 'http' : 'https'}://${PROXY_DOMAINS[0]}/`
    : PUBLIC_URL ? `${PUBLIC_URL}/proxy/{{port}}/` : './proxy/{{port}}/';
  // For the built-in extension (thumbcode-extension/), which calls our API.
  env.THUMBCODE_INTERNAL_URL = `http://${/^(0\.0\.0\.0|::|)$/.test(HOST) ? '127.0.0.1' : HOST.includes(':') ? `[${HOST}]` : HOST}:${PORT}`;
  fs.mkdirSync(SERVER_DATA_DIR, { recursive: true });
  fs.mkdirSync(EXTENSIONS_DIR, { recursive: true });
  child = spawn(EDITOR_BIN, [
    '--host', '127.0.0.1',
    '--port', String(editorPort),
    '--connection-token-file', TOKEN_FILE,
    '--server-data-dir', SERVER_DATA_DIR,
    '--extensions-dir', EXTENSIONS_DIR,
    '--telemetry-level', 'off',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true }); // own process group

  const out = (buf) => buf.toString().split('\n').filter(Boolean).forEach((l) => {
    if (process.env.THUMBCODE_DEBUG || /error|fail/i.test(l)) log('[editor]', l);
  });
  child.stdout.on('data', out);
  child.stderr.on('data', out);
  child.on('exit', (code, sig) => {
    child = null;
    editorReady = false;
    if (stopping) return;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(restarts++, 5));
    log(`Thumbcode editor exited (${sig || code}); restarting in ${delay / 1000}s`);
    // A newly downloaded editor that never came up: back to the one before it.
    if (!me.wasReady && restarts >= 3 && !store.inPlace && !process.env.THUMBCODE_TRIAL && !state.badEditor && store.pick({ skip: me.version }).version) {
      log(`Editor ${me.version} does not start; going back to the previous one`);
      state.badEditor = me.version; saveState(); restarts = 0;
    }
    setTimeout(startEditor, delay);
  });

  const me = child;
  me.version = runningVersion;
  if (await waitReady(editorPort)) {
    if (child !== me) return; // it already exited and was restarted
    editorReady = me.wasReady = true;
    restarts = 0;
    if (!process.env.THUMBCODE_TRIAL && !downloading) try { store.prune(EDITOR_DIR); } catch (e) { log('could not delete an old editor:', e.message); }
    log(`Thumbcode editor ready (internal 127.0.0.1:${editorPort})`);
    loadWorkbench().catch(() => {}); // ready before the first page asks
    if (!bannerShown) { bannerShown = true; printBanner(); }
  } else if (child === me && !stopping) {
    // Didn't come up within a minute: kill it, the exit handler starts a new one.
    log('Thumbcode editor did not start in time; restarting it');
    killEditor('SIGKILL');
  }
}

// The editor folder was updated (Update button, `thumbcode update-editor`,
// or the other Thumbcode sharing this checkout): the running server's files
// are gone, so restart it on the new version. Open tabs then offer a reload.
let runningVersion = '';
function editorVersionOnDisk() {
  try { return fs.readFileSync(path.join(EDITOR_DIR, '.thumbcode-version'), 'utf8').trim(); } catch { return ''; }
}
setInterval(() => {
  if (!child || stopping || (updateJob && updateJob.running)) return;
  const now = store.inPlace ? editorVersionOnDisk() : store.pick({ exact: PINNED, skip: state.badEditor }).version;
  if (runningVersion && now && now !== runningVersion) {
    log(`The editor was updated (${runningVersion} → ${now}); restarting it`);
    runningVersion = now;
    restarts = 0;
    killEditor('SIGTERM');
  }
}, 10_000).unref();

// Watchdog: a Thumbcode editor that is still running but no longer answers
// (deadlock, out of memory, a stuck disk) is restarted, instead of leaving the
// editor hanging. Only after 3 failed checks in a row (about 1.5 minutes), so a
// busy moment never costs you your terminals.
let watchdogFails = 0;
setInterval(() => {
  if (!child || !editorReady || stopping) { watchdogFails = 0; return; }
  const me = child;
  const r = http.get({ host: '127.0.0.1', port: editorPort, path: '/version', timeout: 10_000 }, (res) => { res.resume(); watchdogFails = 0; });
  const fail = () => {
    if (child !== me) return;
    if (++watchdogFails >= 3) { log('Thumbcode editor stopped answering; restarting it'); watchdogFails = 0; killEditor('SIGKILL'); }
  };
  r.on('timeout', () => r.destroy(new Error('timeout')));
  r.on('error', fail);
}, 30_000).unref();

// The launcher is a shell script; signal the whole process group so the Thumbcode
// server, extension hosts and terminals all stop with us.
function killEditor(sig = 'SIGTERM') {
  if (!child || !child.pid) return;
  try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* gone */ } }
}
process.on('exit', () => killEditor('SIGKILL'));
// A bug in one request must not end everyone's session (the editor, terminals,
// unsaved work): log it and keep serving, as code-server does.
process.on('uncaughtException', (e) => { log('uncaught error (Thumbcode keeps running):', e && e.stack || e); });
process.on('unhandledRejection', (e) => { log('unhandled rejection (Thumbcode keeps running):', e && e.stack || e); });

// Where to open it. Started from a code-server terminal, VSCODE_PROXY_URI holds
// the port-proxy template (https://{{port}}-code.example.com/).
function printBanner() {
  const bold = (t) => `\x1b[1m${t}\x1b[0m`;
  const green = (t) => `\x1b[32m${t}\x1b[0m`;
  const lines = [`  ${green('➜')}  Local:  http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/`];
  const tpl = process.env.VSCODE_PROXY_URI;
  if (PUBLIC_URL) lines.push(`  ${green('➜')}  Public: ${PUBLIC_URL}/`);
  else if (tpl && /^https?:\/\//.test(tpl) && tpl.includes('{{port}}')) {
    lines.push(`  ${green('➜')}  Phone:  ${bold(tpl.replace('{{port}}', PORT))}`);
  }
  console.log(`\n  ${bold('Thumbcode' + (DEV ? ' (dev)' : ''))} ready\n\n${lines.join('\n')}\n\n  Press Ctrl+C to stop\n`);
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  log('stopping…');
  killEditor('SIGTERM');
  setTimeout(() => process.exit(0), 1500).unref();
  server.close(() => setTimeout(() => process.exit(0), 300));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown); // terminal closed

/* ------------------------------------------------------------------ */
/* HTML                                                                 */
/* ------------------------------------------------------------------ */

function injectWorkbench(html) {
  if (!html.includes('vscode-workbench-web-configuration') || html.includes('__thumbcode/mobile.js')) return html;
  html = html.replace(/<meta name="viewport" content="([^"]*)"/, (m, c) => {
    let content = c;
    if (!/interactive-widget/.test(content)) content += ', interactive-widget=resizes-content';
    if (!/viewport-fit/.test(content)) content += ', viewport-fit=cover';
    return `<meta name="viewport" content="${content}"`;
  });
  // Installable app (PWA): Thumbcode's own manifest and icons. The browser only
  // uses the first manifest link, so the editor's is removed. (Ours is fetched with
  // cookies, so it also works behind a login proxy.)
  html = html.replace(/<link rel="manifest"[^>]*>\s*/g, '').replace(/<link rel="apple-touch-icon"[^>]*>\s*/g, '');
  // Serve webviews from Thumbcode itself instead of Microsoft's CDN.
  const base = /href="([^"]*)\/out\/vs\/code\/browser\/workbench\/workbench\.css"/.exec(html);
  if (base) {
    html = html.replace(/(<meta id="vscode-workbench-web-configuration" data-settings=")([^"]*)(")/, (m, a, data, z) => {
      try {
        const decode = (t) => t.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
        const encode = (t) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const cfg = JSON.parse(decode(data));
        if (!cfg.webviewEndpoint) cfg.webviewEndpoint = `${base[1]}/out/vs/workbench/contrib/webview/browser/pre`;
        if (!/^(\/|https?:)/.test(cfg.webviewEndpoint)) cfg.webviewEndpoint = '/' + cfg.webviewEndpoint.replace(/^\.\//, '');
        // What belongs to the code-server program, which isn't used here: its
        // update check, service worker, telemetry, welcome page and name.
        const product = cfg.productConfiguration;
        if (product && product.codeServerVersion) {
          for (const k of ['updateEndpoint', 'logoutEndpoint', 'serviceWorker', 'proxyEndpointTemplate', 'telemetryEndpoint']) delete product[k];
          Object.assign(product, { nameShort: 'Thumbcode', nameLong: 'Thumbcode', enableTelemetry: false });
          cfg.isEnabledCoderGettingStarted = false;
        }
        return a + encode(JSON.stringify(cfg)) + z;
      } catch { return m; }
    });
  }
  // The editor's main script gets a small patch on the way (see serveWorkbench).
  html = html.replace(/(<script\b[^>]*\bsrc="[^"?]*\/out\/vs\/code\/browser\/workbench\/workbench\.js)"/, `$1?thumbcode=${WORKBENCH_PATCH}"`);
  // Synchronous and in <head> on purpose: it patches the viewport size getters
  // before the workbench measures the window.
  const tags =
    '<meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes">' +
    '<meta name="apple-mobile-web-app-title" content="Thumbcode">' +
    '<link rel="manifest" href="/__thumbcode/manifest.webmanifest" crossorigin="use-credentials">' +
    '<link rel="apple-touch-icon" href="/__thumbcode/icon-192.png">' +
    '<link rel="stylesheet" href="/__thumbcode/mobile.css">' +
    // Phone defaults ride along as a data attribute (no inline script needed).
    `<script src="/__thumbcode/mobile.js"${DEV ? ' data-trace="1"' : ''} data-sw-version="${webviewWorkerVersion()}" data-proxy-template="${proxyTemplate()}" data-phone-defaults="${JSON.stringify(readPhoneDefaults()).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></script>`;
  return html.replace('</head>', tags + '</head>');
}

// Where localhost:<port> links should go: the port subdomain if set, else /proxy/<port>/.
const proxyTemplate = () => (PROXY_DOMAINS[0] && !PROXY_DOMAINS[0].includes('{{host}}') ? `//${PROXY_DOMAINS[0]}/` : '/proxy/{{port}}/');

function startingPage() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="2">
<title>Thumbcode: starting</title>
<style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;
background:#1e1e1e;color:#ddd;font:16px system-ui,-apple-system,Roboto,sans-serif;text-align:center}
b{font-size:22px}p{opacity:.7}</style></head>
<body><div>${downloading ? `<b>Downloading the editor (${downloading})…</b><p>About 200 MB, only this once. This page reloads by itself.</p>`
    : noEditor ? '<b>The editor could not be downloaded</b><p>Thumbcode needs to reach github.com once. It keeps trying; this page reloads by itself.</p>'
      : '<b>Starting Thumbcode…</b><p>This page reloads by itself.</p>'}</div></body></html>`;
}

/* ------------------------------------------------------------------ */
/* Phone defaults                                                      */
/* ------------------------------------------------------------------ */

// The webview service-worker version Thumbcode expects (the `v=` in
// service-worker.js?v=N). mobile.js registers that worker from the main page;
// see "Webviews behind a login" in docs/architecture.md.
let swVersionCache = null;
function webviewWorkerVersion() {
  if (swVersionCache !== null) return swVersionCache;
  swVersionCache = '';
  try {
    const js = fs.readFileSync(WORKBENCH_JS, 'utf8');
    const i = js.indexOf('swVersion:String(this.');
    if (i > 0) {
      const field = /swVersion:String\(this\.(\w+)\)/.exec(js.slice(i, i + 80))[1];
      const m = new RegExp(`this\\.${field}=(\\d+)`).exec(js.slice(Math.max(0, i - 20000), i));
      if (m) swVersionCache = m[1];
    }
  } catch { /* not critical: mobile.js also learns it from the first webview */ }
  return swVersionCache;
}

const readPhoneDefaults = () => { try { return JSON.parse(fs.readFileSync(PHONE_DEFAULTS_FILE, 'utf8')); } catch { return {}; } };

/* ------------------------------------------------------------------ */
/* Thumbcode endpoints                                                 */
/* ------------------------------------------------------------------ */

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'content-type': type, 'content-length': buf.length, 'cache-control': 'no-store', ...extra });
  res.end(buf);
}
const redirect = (res, to) => { res.writeHead(302, { location: to, 'cache-control': 'no-store' }); res.end(); };

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/* ------------------------------------------------------------------ */
/* Install info + uninstall (Settings → Uninstall in the UI)           */
/* ------------------------------------------------------------------ */

// install.sh puts the app in <prefix>/lib/thumbcode and the command in
// <prefix>/bin/thumbcode. A plain checkout (npm start) is not "installed".
function installInfo() {
  const app = fs.realpathSync(BASE_DIR);
  const lib = path.dirname(app);
  const installed = path.basename(app) === 'thumbcode' && path.basename(lib) === 'lib' &&
    fs.existsSync(path.join(app, '.thumbcode-source'));
  let version = '', editor = '';
  try { version = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version; } catch {}
  try { editor = fs.readFileSync(path.join(EDITOR_DIR, '.thumbcode-version'), 'utf8').trim(); } catch {}
  return { installed, app, prefix: path.dirname(lib), data: DATA_DIR, version, editor };
}

// Removes exactly what install.sh created. purge also removes settings,
// extensions and logs. (Node is bundled inside the app, so it goes with it.)
function uninstallFiles(purge) {
  const info = installInfo();
  if (!info.installed) throw new Error(`not an installed copy (${info.app}); running from source, just delete the folder`);
  const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
  const inside = (p, dir) => { const r = real(p); return !!r && !!dir && r.startsWith(dir + path.sep); };
  const rm = (p) => { fs.rmSync(p, { recursive: true, force: true }); removed.push(p); };
  const removed = [];
  const binDir = path.join(info.prefix, 'bin');

  const cmd = path.join(binDir, 'thumbcode');
  if (inside(cmd, info.app)) rm(cmd);

  for (const d of [info.app + '.new', info.app + '.old', info.app]) if (fs.existsSync(d)) rm(d);
  if (purge) { if (fs.existsSync(DATA_DIR)) rm(DATA_DIR); } else for (const f of ['thumbcode.pid', 'app', 'engine']) fs.rmSync(path.join(DATA_DIR, f), { recursive: true, force: true });
  return { removed, kept: purge ? null : DATA_DIR };
}

// Same-origin check for WebSockets and writes, so other websites open in the
// same browser cannot drive the editor or its terminals.
function originOk(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  // The public host (from the proxy in front) or the host the request was
  // sent to. Both count: a port proxy (another Thumbcode's 3000-… address,
  // for one) rewrites Origin and Host to localhost but keeps X-Forwarded-Host.
  const first = (v) => String(v || '').split(',')[0].trim().toLowerCase();
  let o;
  try { o = new URL(origin).host.toLowerCase(); } catch { return false; }
  return o === first(req.headers['x-forwarded-host']) || o === first(req.headers.host);
}

async function handleApi(req, res, sub) {
  // Opt-in keyboard trace from a phone (page opened with #tctrace): lines go
  // to kbtrace.log in the data folder, for debugging the on-screen keyboard.
  if (sub === 'trace' && req.method === 'POST') {
    if (!originOk(req)) return send(res, 403, { error: 'cross-origin' });
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; if (body.length > 256 * 1024) req.destroy(); });
    req.on('end', () => {
      const file = path.join(DATA_DIR, 'kbtrace.log');
      let size = 0; try { size = fs.statSync(file).size; } catch { /* new */ }
      if (size < 5 * 1024 * 1024) fs.appendFile(file, body.replace(/\r/g, '') + '\n', () => {});
      send(res, 204, '');
    });
    return;
  }
  if (sub === 'health') {
    return send(res, editorReady ? 200 : 503, { ok: editorReady, editor: editorReady ? 'ready' : downloading ? 'downloading' : 'starting', version: runningVersion, app: RUNNING_COMMIT });
  }

  // Link that opens the import dialog (PCs have no ☰ menu).
  if (sub === 'import') {
    return send(res, 200, '<!DOCTYPE html><meta charset="utf-8"><title>Thumbcode</title><script>sessionStorage.setItem("thumbcode-import","1");location.replace("/")</script>', 'text/html; charset=utf-8');
  }

  if (!sub.startsWith('api/')) {
    const file = path.normalize(path.join(PUBLIC_DIR, sub));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, { error: 'not found' });
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, { error: 'not found' });
      send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream', { 'cache-control': 'no-cache' });
    });
    return;
  }

  if (req.method !== 'GET' && (req.headers['x-thumbcode'] !== '1' || !originOk(req))) {
    return send(res, 403, { error: 'forbidden (cross-origin or missing x-thumbcode header)' });
  }
  try {
    if (sub === 'api/about') return send(res, 200, Object.assign(installInfo(), { update: updateInfo() }));
    if (sub === 'api/uninstall' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      if (!installInfo().installed) return send(res, 409, { error: 'running from a source folder (npm start); stop it and delete the folder to remove it' });
      stopping = true;
      killEditor('SIGTERM');
      let out;
      try { out = uninstallFiles(!!body.purge); } catch (e) { stopping = false; startEditor(); throw e; }
      log('uninstalled; exiting');
      send(res, 200, out);
      setTimeout(() => process.exit(0), 500);
      return;
    }
    if (sub === 'api/update' && req.method === 'GET') return send(res, 200, updateInfo());
    if (sub === 'api/update/check' && req.method === 'POST') { await checkUpdate(); return send(res, 200, updateInfo()); }
    if (sub === 'api/update/auto' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      state.autoUpdate = !!body.on; saveState();
      return send(res, 200, updateInfo());
    }
    if (sub === 'api/update' && req.method === 'POST') {
      if (updateJob && updateJob.running) return send(res, 409, { error: 'an update is already running' });
      const body = JSON.parse((await readBody(req)) || '{}');
      if (body.target === 'push' || body.target === 'installed') {
        if (PUSH_BLOCKER) return send(res, 409, { error: PUSH_BLOCKER });
        updateFromPush(body.target);
        return send(res, 202, updateInfo());
      }
      if (body.target === 'thumbcode') {
        if (releaseBlocker()) return send(res, 409, { error: 'update with ' + releaseBlocker() });
        updateApp();
      } else updateEditor();
      return send(res, 202, updateInfo());
    }
    if (sub === 'api/import' && req.method === 'GET') {
      const q = new URL(req.url, 'http://x').searchParams.get('path');
      if (q) return send(res, 200, { sources: [importer.resolveSource(DATA_DIR, q)] });
      const sources = importer.findSources(DATA_DIR);
      return send(res, 200, { offer: !state.importPrompt && sources.length > 0, sources, job: importJob });
    }
    // "New Folder" in the Open Folder box (mobile.js). The editor's own box
    // can only pick folders that exist.
    if (sub === 'api/mkdir' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const dir = String(body.path || '').trim().replace(/^~(?=\/|$)/, os.homedir());
      if (!path.isAbsolute(dir) || dir.includes('\0')) return send(res, 400, { error: 'type a full path, starting with / or ~' });
      try {
        // One level at a time: Node's own { recursive: true } never returns
        // for some places (/proc/x), which would freeze the whole server.
        const todo = [];
        let at = path.resolve(dir);
        while (!fs.existsSync(at)) { todo.unshift(at); at = path.dirname(at); }
        if (!fs.statSync(at).isDirectory()) throw Object.assign(new Error('not a folder'), { code: todo.length ? 'ENOTDIR' : 'EEXIST' });
        for (const d of todo) fs.mkdirSync(d);
        return send(res, 200, { path: path.resolve(dir), created: todo.length > 0 });
      } catch (e) {
        const why = { EACCES: 'you have no permission there', EPERM: 'you have no permission there', EROFS: 'that disk is read-only', EEXIST: 'a file with that name exists', ENOTDIR: 'part of the path is a file', ENAMETOOLONG: 'the name is too long', ENOSPC: 'the disk is full', ENOENT: 'folders can\'t be created there' }[e.code];
        return send(res, 409, { error: why || e.message });
      }
    }
    if (sub === 'api/import/status') return send(res, 200, importJob || {});
    if (sub === 'api/import/skip' && req.method === 'POST') {
      state.importPrompt = 'skipped'; saveState();
      return send(res, 200, { ok: true });
    }
    if (sub === 'api/import' && req.method === 'POST') {
      if (importJob && importJob.running) return send(res, 409, { error: 'an import is already running' });
      const body = JSON.parse((await readBody(req)) || '{}');
      const src = importer.resolveSource(DATA_DIR, String(body.source || ''));
      startImport(src, body);
      return send(res, 202, importJob);
    }
    return send(res, 404, { error: 'unknown endpoint' });
  } catch (e) {
    return send(res, 500, { error: e.message });
  }
}

/* ------------------------------------------------------------------ */
/* Updates: the bundled editor (checked daily) and Thumbcode itself       */
/* ------------------------------------------------------------------ */

// THUMBCODE_UPDATE_CHECK=0 turns the daily check off. THUMBCODE_AUTO_UPDATE=1 (or
// the switch in Mobile Settings) updates the editor whenever Thumbcode starts,
// before the editor opens, so no session is interrupted.
const UPDATE_CHECK = process.env.THUMBCODE_UPDATE_CHECK !== '0';
const autoUpdateOn = () => (process.env.THUMBCODE_AUTO_UPDATE ? process.env.THUMBCODE_AUTO_UPDATE === '1' : !!state.autoUpdate);
let updateJob = null;
const saved = state.update || {};
let updateCheck = { latest: saved.latest || '', appLatest: saved.appLatest || '', appUrl: saved.appUrl || '', checkedAt: saved.checkedAt || 0, error: '' };
// Where Thumbcode releases are published (owner/repo on GitHub).
const THUMBCODE_GITHUB = process.env.THUMBCODE_GITHUB || 'Anirban-dev/thumbcode';

// 32-bit ARM has no code-server build and stays on the last openvscode-server
// (see scripts/fetch-editor.sh).
const EDITOR_REPO = process.arch === 'arm' ? 'gitpod-io/openvscode-server' : 'coder/code-server';

const { newer, plain: plainVersion } = editorStore;

async function latestRelease(repo) {
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'Thumbcode' }, signal: AbortSignal.timeout(15_000),
  });
  if (r.status === 404) return null; // no release published yet
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${repo}`);
  return r.json();
}

// One check covers both: the newest editor and the
// newest Thumbcode release (which also brings the editor it was tested with).
async function checkUpdate() {
  const [vs, pc] = await Promise.allSettled([latestRelease(EDITOR_REPO), latestRelease(THUMBCODE_GITHUB), checkPush()]);
  const errors = [];
  if (vs.status === 'fulfilled' && vs.value) updateCheck.latest = plainVersion(vs.value.tag_name);
  else if (vs.status === 'rejected') errors.push(vs.reason.message);
  if (pc.status === 'fulfilled') {
    updateCheck.appLatest = pc.value ? plainVersion(pc.value.tag_name) : '';
    updateCheck.appUrl = pc.value ? pc.value.html_url : '';
  } else errors.push(pc.reason.message);
  updateCheck.checkedAt = Date.now();
  updateCheck.error = errors.join('; ');
  state.update = { ...state.update, latest: updateCheck.latest, appLatest: updateCheck.appLatest, appUrl: updateCheck.appUrl, checkedAt: updateCheck.checkedAt };
  saveState();
  return updateCheck;
}

// The newest push to GitHub (THUMBCODE_UPDATE_BRANCH), compared file by file
// with the running copy. `against` ties the saved result to that copy.
const RUNNING_COMMIT = PUSHED && __dirname !== BASE_DIR ? PUSHED.commit : '';
const RUNNING_FILES = PUSH_BLOCKER ? '' : appUpdate.fingerprint(__dirname);
let push = saved.push && saved.push.against === RUNNING_FILES ? saved.push : { checkedAt: 0 };
async function checkPush() {
  if (PUSH_BLOCKER) return;
  try { push = { ...await appUpdate.check(THUMBCODE_GITHUB, UPDATE_BRANCH, __dirname), against: RUNNING_FILES }; } catch (e) { push.error = e.message; }
  push.checkedAt = Date.now();
  state.update = { ...state.update, push };
  saveState();
}
function pushInfo() {
  return {
    blocker: PUSH_BLOCKER, branch: UPDATE_BRANCH, repo: THUMBCODE_GITHUB,
    current: RUNNING_COMMIT, currentMessage: RUNNING_COMMIT ? PUSHED.message : '',
    available: !PUSH_BLOCKER && push.changed > 0,
    commit: push.commit || '', message: push.message || '', date: push.date || '', version: push.version || '',
    checkedAt: push.checkedAt, error: push.error || '',
  };
}

// target "push": install the newest push. "installed": back to the installed copy.
async function updateFromPush(target) {
  const job = updateJob = { target, running: true, ok: false, log: [] };
  const add = (l) => { job.log.push(l); log(`[update] ${l}`); };
  try {
    if (target === 'push') {
      await checkPush();
      if (push.error) throw new Error(push.error);
      if (!push.changed) { add('Already up to date.'); job.ok = true; job.running = false; return; }
      const dir = await appUpdate.install({ repo: THUMBCODE_GITHUB, push, base: BASE_DIR, running: __dirname, dataDir: DATA_DIR, log: add });
      state.update = { ...state.update, push: { ...push, changed: 0, against: appUpdate.fingerprint(dir) } }; // up to date after the restart
      saveState();
    } else appUpdate.reset(DATA_DIR);
    add('Restarting Thumbcode…');
    await new Promise((r) => setTimeout(r, 2000)); // pages fetch this log line first
    await restartSelf();
  } catch (e) {
    add('Update failed, nothing was changed: ' + e.message);
    job.running = false;
  }
}

// Replaces this process with a fresh one: same pid, arguments and environment,
// so it works the same under `thumbcode start`, a container and systemd.
async function restartSelf() {
  stopping = true;
  const me = child;
  if (me) {
    const gone = new Promise((r) => me.once('exit', r));
    killEditor('SIGTERM');
    await Promise.race([gone, new Promise((r) => setTimeout(r, 4000))]);
    try { process.kill(-me.pid, 'SIGKILL'); } catch { /* all gone */ }
  }
  process.execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], process.env);
}

// Can this process replace the installed Thumbcode with a new release? Not in
// the Docker image (releases come with a new image) or in a read-only install.
// Then the UI says how instead of offering it. (Pushes and the editor go to the
// data folder there, so those always work.)
function releaseBlocker() {
  if (process.env.THUMBCODE_UPDATE_VIA) return process.env.THUMBCODE_UPDATE_VIA;
  try { fs.accessSync(BASE_DIR, fs.constants.W_OK); fs.accessSync(path.dirname(BASE_DIR), fs.constants.W_OK); return ''; }
  catch { return `make ${BASE_DIR} writable for this user, or update as its owner`; }
}

function updateInfo() {
  const current = plainVersion(editorVersionOnDisk());
  const info = installInfo();
  return {
    current, latest: updateCheck.latest, checkedAt: updateCheck.checkedAt, error: updateCheck.error,
    available: !PINNED && !!updateCheck.latest && newer(updateCheck.latest, current),
    pinned: PINNED, autoUpdate: autoUpdateOn(), releaseVia: releaseBlocker(), autoUpdateFromEnv: !!process.env.THUMBCODE_AUTO_UPDATE, checks: UPDATE_CHECK,
    installed: info.installed, appVersion: info.version,
    appLatest: updateCheck.appLatest, appUrl: updateCheck.appUrl,
    appAvailable: !!updateCheck.appLatest && newer(updateCheck.appLatest, info.version),
    push: pushInfo(),
    job: updateJob && { target: updateJob.target, running: updateJob.running, ok: updateJob.ok, log: updateJob.log.slice(-200) },
  };
}

function runJob(target, cmd, args, opts = {}) {
  const job = updateJob = { target, running: true, ok: false, log: [] };
  const add = (l) => { job.log.push(l); log(`[update] ${l}`); };
  return new Promise((resolve) => {
    let p;
    try { p = spawn(cmd, args, Object.assign({ stdio: ['ignore', 'pipe', 'pipe'] }, opts)); } catch (e) { add(e.message); job.running = false; return resolve(false); }
    const take = (b) => b.toString().split('\n').map((l) => l.trim()).filter(Boolean).forEach(add);
    p.stdout && p.stdout.on('data', take); p.stderr && p.stderr.on('data', take);
    const timer = setTimeout(() => { add('took too long; stopped'); p.kill('SIGKILL'); }, 15 * 60_000);
    p.on('error', (e) => add(e.message));
    p.on('close', (code) => { clearTimeout(timer); job.ok = code === 0; job.running = false; resolve(job.ok); });
  });
}

// Downloads an editor version: into a staging folder, patched, then moved to
// its place. Resolves to whether it worked.
let downloading = '', noEditor = false; // (shown on the starting page)
async function downloadEditor(version) {
  downloading = plainVersion(version);
  fs.mkdirSync(path.dirname(store.target(version)), { recursive: true });
  const ok = await runJob('editor', 'bash', [path.join(__dirname, 'scripts', 'fetch-editor.sh'), store.target(version)],
    { env: { ...process.env, THUMBCODE_EDITOR_VERSION: 'v' + plainVersion(version) } });
  downloading = '';
  if (ok && state.badEditor) { delete state.badEditor; saveState(); } // asked for again: give it another try
  return ok;
}

// The newest editor, now. Then the editor restarts on it; open tabs reconnect
// and offer a reload.
async function updateEditor() {
  const job = updateJob = { target: 'editor', running: true, ok: false, log: ['Checking for the newest editor…'] };
  await checkUpdate();
  const before = editorVersionOnDisk();
  if (!updateCheck.latest || !newer(updateCheck.latest, before)) {
    job.log.push(updateCheck.latest ? 'Already up to date.' : 'Could not check: ' + updateCheck.error);
    job.ok = !!updateCheck.latest; job.running = false;
    return;
  }
  if (await downloadEditor(updateCheck.latest)) {
    const { version } = useEditor();
    updateJob.log.push(`Restarting the editor on ${version}…`);
    runningVersion = version; restarts = 0;
    killEditor('SIGTERM'); // the exit handler starts the new one
  }
}

// Before the editor starts: get the version this Thumbcode needs, if it isn't
// there, and the newest one with automatic updates on. Without a connection an
// editor that is there is used; with none at all, this keeps trying.
async function prepareEditor() {
  for (;;) {
    const have = useEditor().version;
    let want = PINNED ? (plainVersion(PINNED) !== plainVersion(have) ? PINNED : '')
      : !have || newer(WANTED, have) ? WANTED : '';
    if (want && !PINNED && have && state.badEditor && plainVersion(state.badEditor) === plainVersion(want)) want = '';
    if (!PINNED && (autoUpdateOn() || (!have && !want))) {
      log('checking for a newer editor…');
      await checkUpdate();
      if (updateCheck.latest && newer(updateCheck.latest, want || have) && plainVersion(state.badEditor) !== updateCheck.latest) want = updateCheck.latest;
    }
    if (!want && have) return;
    if (want) {
      log(`getting editor ${plainVersion(want)}${have ? ` (have ${plainVersion(have)})` : ''}…`);
      const ok = await downloadEditor(want);
      updateJob = null;
      noEditor = !ok && !have;
      if (ok || have) return;
    }
    noEditor = true;
    log('no editor yet; trying again in 20 seconds');
    await new Promise((r) => setTimeout(r, 20_000));
  }
}

// An installed copy re-runs its installer (`thumbcode update`), which stops
// Thumbcode, replaces it and starts it again. It runs detached, so it
// outlives this process; its output goes to <data>/update.log.
function updateApp() {
  const info = installInfo();
  if (!info.installed) {
    updateJob = { target: 'thumbcode', running: false, ok: false, log: ['Running from a source folder: update it with git pull (or copy the new files), then restart.'] };
    return;
  }
  const logFile = path.join(DATA_DIR, 'update.log');
  const fd = fs.openSync(logFile, 'w');
  const p = spawn('bash', [path.join(info.app, 'bin', 'thumbcode'), 'update'], { detached: true, stdio: ['ignore', fd, fd] });
  p.unref(); fs.closeSync(fd);
  updateJob = { target: 'thumbcode', running: true, ok: false, log: [`Updating Thumbcode (log: ${logFile}). It restarts by itself; this page reconnects.`] };
}

if (require.main === module && !process.argv.some((a) => a === '--import' || a === '--uninstall' || a === '--update-editor') && UPDATE_CHECK) {
  const due = () => Date.now() - updateCheck.checkedAt > 24 * 3600_000;
  setTimeout(() => { if (due()) checkUpdate(); }, 60_000).unref();
  setInterval(() => { if (due()) checkUpdate(); }, 3600_000).unref();
  // Pushes: every half hour, and soon after a start.
  const pushDue = () => { if (!PUSH_BLOCKER && Date.now() - push.checkedAt > 29 * 60_000) checkPush(); };
  setTimeout(pushDue, 10_000).unref();
  setInterval(pushDue, 30 * 60_000).unref();
}

/* ------------------------------------------------------------------ */
/* Import from code-server / VS Code / Cursor … (scripts/import-data.js) */
/* ------------------------------------------------------------------ */

let importJob = null;
function importOptions(what = {}) {
  let editorVersion = '0.0.0';
  try { editorVersion = JSON.parse(fs.readFileSync(path.join(EDITOR_DIR, 'product.json'), 'utf8')).version; } catch {}
  return {
    userDir: path.join(SERVER_DATA_DIR, 'data', 'User'),
    extensionsDir: EXTENSIONS_DIR, serverDataDir: SERVER_DATA_DIR,
    editorBin: EDITOR_BIN, editorVersion,
    settings: what.settings, keybindings: what.keybindings, snippets: what.snippets, extensions: what.extensions,
  };
}
function startImport(src, what) {
  const job = importJob = { running: true, source: src.name, log: [], error: null };
  const add = (l) => { job.log.push(l); if (job.log.length > 500) job.log.shift(); log('[import]', l); };
  importer.runImport(src, importOptions(what), add)
    .then(() => { state.importPrompt = 'done'; saveState(); })
    .catch((e) => { job.error = e.message; add('Failed: ' + e.message); })
    .finally(() => { job.running = false; });
}

/* ------------------------------------------------------------------ */
/* Routing: the editor or a dev server                                    */
/* ------------------------------------------------------------------ */

// /proxy/<port>/x    -> 127.0.0.1:<port>/x                 (prefix removed)
// /absproxy/<port>/x -> 127.0.0.1:<port>/absproxy/<port>/x (prefix kept, for
//                       apps configured with that base path)
// Anything else      -> the internal Thumbcode editor.
// Webview frames are served under /__webview-<N>/<original path> (see
// mobile.js). Thumbcode sends its static files with a one-year cache, so a
// browser would keep using an unpatched webview page; the alias gives the
// patched page a fresh URL and serves it uncached. Bump N when the patch in
// scripts/patch-webview.js changes.
const WEBVIEW_ALIAS = /^\/__webview-\d+(\/[^?#]*\/webview\/browser\/pre\/.*)$/;

// The editor's main script, with scripts/patch-ports.js applied on the way to
// the browser (nothing changes on disk). The page asks for it with
// ?thumbcode=<N>: browsers keep this file for a year, so bump WORKBENCH_PATCH
// when that patch changes. Returns false to serve the editor's own file.
const WORKBENCH_PATCH = 2;
const WORKBENCH_RE = /^\/[^?#]*\/out\/vs\/code\/browser\/workbench\/workbench\.js\?thumbcode=\d+$/;
// It is big (26 MB), so it's compressed, once per editor version.
let workbench = null; // { key, ready: a promise of the gzipped script }
function loadWorkbench() {
  const st = fs.statSync(WORKBENCH_JS);
  const key = `${st.mtimeMs}-${st.size}`;
  if (workbench && workbench.key === key) return workbench.ready;
  const ready = (async () => {
    // latin1 keeps every byte as it is; the patterns are plain ASCII.
    const { js, skipped } = patchPorts(await fs.promises.readFile(WORKBENCH_JS, 'latin1'));
    if (skipped.length) log(`ports patch skipped (${skipped.join(', ')}): this editor version is different`);
    const gz = await new Promise((ok, no) => zlib.gzip(Buffer.from(js, 'latin1'), { level: 6 }, (e, b) => (e ? no(e) : ok(b))));
    return gz;
  })();
  ready.catch(() => { workbench = null; });
  workbench = { key, ready };
  return ready;
}
const takesGzip = (req) => /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
async function serveWorkbench(req, res) {
  if (req.method !== 'GET' || !WORKBENCH_RE.test(req.url || '')) return false;
  let gz;
  try { gz = await loadWorkbench(); } catch (e) { log('ports patch failed:', e.message); return false; }
  const headers = { 'cache-control': 'public, max-age=31536000', vary: 'accept-encoding' };
  if (takesGzip(req)) send(res, 200, gz, 'text/javascript', { ...headers, 'content-encoding': 'gzip' });
  else send(res, 200, zlib.gunzipSync(gz), 'text/javascript', headers);
  return true;
}

// The editor encrypts the logins it keeps in the browser (GitHub, …) with a
// key of which half is kept here. Without it they'd be lost on every reload.
function mintKey() {
  const file = path.join(DATA_DIR, 'web-key');
  try { const k = fs.readFileSync(file); if (k.length === 32) return k; } catch { /* new */ }
  const k = crypto.randomBytes(32);
  fs.writeFileSync(file, k, { mode: 0o600 });
  return k;
}

// The port from a port subdomain (THUMBCODE_PROXY_DOMAIN), if the request is for one.
function domainPort(req) {
  if (!PROXY_DOMAIN_RES.length) return 0;
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  for (const re of PROXY_DOMAIN_RES) { const m = re.exec(host); if (m) return Number(m[1]); }
  return 0;
}

function route(req) {
  const dp = domainPort(req);
  if (dp) {
    if (dp < 1 || dp > 65535 || dp === PORT || dp === editorPort) return { error: 403 };
    return { kind: 'dev', port: dp, path: req.url || '/', domain: true };
  }
  const w = WEBVIEW_ALIAS.exec(req.url || '');
  if (w) return { kind: 'editor', port: editorPort, path: w[1], noCache: true };
  const m = /^\/(proxy|absproxy)\/(\d{1,5})(\/.*|\?.*|$)/.exec(req.url || '');
  if (m) {
    const port = Number(m[2]);
    if (port < 1 || port > 65535 || port === PORT || port === editorPort) return { error: 403 };
    if (!m[3].startsWith('/') && m[1] === 'proxy') return { redirectTo: `/proxy/${port}/${m[3]}` };
    return { kind: 'dev', port, path: m[1] === 'proxy' ? m[3] : req.url };
  }
  return { kind: 'editor', port: editorPort, path: req.url };
}

function forwardHeaders(req, target) {
  const headers = { ...req.headers };
  const remote = req.socket.remoteAddress || '';
  headers['x-forwarded-for'] = headers['x-forwarded-for'] ? `${headers['x-forwarded-for']}, ${remote}` : remote;
  if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = req.socket.encrypted ? 'https' : 'http';
  if (!headers['x-forwarded-host'] && headers.host) headers['x-forwarded-host'] = headers.host;
  if (target.kind === 'editor') {
    // The Thumbcode editor only accepts requests carrying the token.
    const cookies = String(headers.cookie || '').split(';').map((s) => s.trim())
      .filter((s) => s && !s.startsWith('vscode-tkn='));
    cookies.push(`vscode-tkn=${token}`);
    headers.cookie = cookies.join('; ');
  } else {
    // Dev servers (Vite, webpack, Next...) only trust localhost hosts/origins.
    headers.host = `localhost:${target.port}`;
    if (headers.origin) headers.origin = `http://localhost:${target.port}`;
  }
  return headers;
}

/* DevTools for forwarded websites (phones have no browser DevTools).
   Their HTML pages get one small script (public/devtools-loader.js): it
   shows a draggable 🐞 button that loads Eruda (a console,
   element inspector and network viewer inside the page) when tapped. "Hide
   on this website" sets a cookie on that website's address; then its pages
   pass through untouched (…/__thumbcode_devtools/on shows it again). The
   editor itself never gets any of it. */
const DEVTOOLS_RE = /^(\/proxy\/\d{1,5})?\/__thumbcode_devtools\/([\w.-]+)$/;
const DEVTOOLS_COOKIE = 'thumbcode_devtools';
const DEVTOOLS_FILES = { 'eruda.js': 'vendor/eruda.js', 'loader.js': 'devtools-loader.js' };
function devtoolsRoute(req, res, url, prefix, name) {
  if (DEVTOOLS_FILES[name]) {
    let body;
    try { body = fs.readFileSync(path.join(PUBLIC_DIR, DEVTOOLS_FILES[name])); } catch { return send(res, 404, 'not found', 'text/plain'); }
    return send(res, 200, body, MIME['.js'], { 'cache-control': 'no-cache' });
  }
  if (name === 'on' || name === 'off') {
    const back = url.searchParams.get('back') || '';
    const to = back.startsWith('/') && !back.startsWith('//') ? back : prefix + '/';
    const cookiePath = prefix ? prefix + '/' : '/';
    const cookie = name === 'off'
      ? `${DEVTOOLS_COOKIE}=0; Path=${cookiePath}; Max-Age=31536000; SameSite=Lax`
      : `${DEVTOOLS_COOKIE}=; Path=${cookiePath}; Max-Age=0; SameSite=Lax`;
    res.writeHead(302, { location: to, 'set-cookie': cookie, 'cache-control': 'no-store' });
    return res.end();
  }
  return send(res, 404, 'not found', 'text/plain');
}
function wantsDevtools(req, target) {
  return target.kind === 'dev' && req.method === 'GET' && /text\/html/.test(req.headers.accept || '') &&
    !new RegExp(`(?:^|;\\s*)${DEVTOOLS_COOKIE}=0(?:;|$)`).test(String(req.headers.cookie || ''));
}
function injectDevtools(html) {
  if (html.includes('/__thumbcode_devtools/loader.js')) return html;
  const tag = '<script src="/__thumbcode_devtools/loader.js"></script>';
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  return tag + html;
}

function proxyHttp(req, res, target) {
  const headers = forwardHeaders(req, target);
  const maybePage = target.kind === 'editor' && req.method === 'GET' && /text\/html/.test(req.headers.accept || '');
  const devtools = wantsDevtools(req, target);
  if (maybePage || devtools) headers['accept-encoding'] = 'identity'; // we edit the HTML

  const upstream = http.request({
    host: '127.0.0.1', port: target.port, method: req.method, path: target.path, headers,
  }, (up) => {
    // The upstream answer can break off midway (the editor restarting, a dev
    // server crashing): drop this response only, never the whole server.
    up.on('error', () => res.destroy());
    const type = up.headers['content-type'] || '';
    const enc = up.headers['content-encoding'];
    if ((maybePage || devtools) && up.statusCode === 200 && type.includes('text/html') && (!enc || enc === 'identity')) {
      const chunks = [];
      up.on('data', (c) => chunks.push(c));
      up.on('end', () => {
        let html = Buffer.concat(chunks).toString('utf8');
        if (devtools) html = injectDevtools(html);
        else try { html = injectWorkbench(html); } catch (e) { log('could not add the mobile layer:', e.message); }
        const out = Buffer.from(html);
        const h = { ...up.headers, 'content-length': out.length };
        delete h['transfer-encoding'];
        delete h.etag;
        res.writeHead(up.statusCode, up.statusMessage, h);
        res.end(out);
      });
      return;
    }
    const h = { ...up.headers };
    if (target.noCache) { h['cache-control'] = 'no-cache'; }
    // Keep dev-server redirects inside /proxy/<port>/.
    if (target.kind === 'dev' && h.location && req.url.startsWith('/proxy/') && h.location.startsWith('/') && !h.location.startsWith('//')) {
      h.location = `/proxy/${target.port}${h.location}`;
    }
    // The editor sends its files as they are: compress the big text ones.
    if (target.kind === 'editor' && req.method === 'GET' && up.statusCode === 200 && !enc && takesGzip(req) && /\/static\//.test(target.path) &&
      /javascript|css|json|svg|wasm/.test(type) && !(Number(h['content-length']) < 4096)) {
      const out = { ...h, 'content-encoding': 'gzip', vary: 'accept-encoding' };
      delete out['content-length']; delete out.etag;
      res.writeHead(200, up.statusMessage, out);
      const gz = zlib.createGzip({ level: 5 });
      gz.on('error', () => res.destroy());
      up.pipe(gz).pipe(res);
      return;
    }
    try { res.writeHead(up.statusCode, up.statusMessage, h); } catch (e) {
      // a header Node refuses to forward (some dev servers send invalid ones)
      up.resume();
      return send(res, 502, `Thumbcode: invalid response from port ${target.port} (${e.message})`, 'text/plain');
    }
    up.pipe(res);
  });
  // The browser gave up (tab closed, phone asleep): stop the upstream request too.
  res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
  upstream.on('error', (e) => {
    if (res.headersSent) return res.destroy();
    if (target.kind === 'dev') {
      return send(res, 502, `Thumbcode: nothing is listening on port ${target.port} (${e.code || e.message}).\n` +
        `Start your dev server on 127.0.0.1:${target.port} or 0.0.0.0:${target.port}.\n`, 'text/plain; charset=utf-8');
    }
    if (maybePage) send(res, 503, startingPage(), 'text/html; charset=utf-8');
    else send(res, 502, `Thumbcode: editor unavailable (${e.message})`, 'text/plain');
  });
  req.pipe(upstream);
}

function proxyUpgrade(req, socket, head) {
  // A refused websocket shows in the browser only as "status code 1006", so
  // say why here.
  const reject = (code, msg, why) => {
    log(`websocket refused (${code}): ${why}`);
    socket.end(`HTTP/1.1 ${code} ${msg}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
  };
  if (!originOk(req)) return reject(403, 'Forbidden', `origin ${req.headers.origin} is not ${req.headers['x-forwarded-host'] || req.headers.host}`);
  const target = route(req);
  if (target.error || target.redirectTo) return reject(403, 'Forbidden', `no route for ${req.url}`);
  if (target.kind === 'editor' && !editorReady) return reject(503, 'Service Unavailable', 'Thumbcode editor still starting');
  const up = net.connect(target.port, '127.0.0.1', () => {
    let raw = `${req.method} ${target.path} HTTP/1.1\r\n`;
    for (const [k, v] of Object.entries(forwardHeaders(req, target))) {
      for (const val of Array.isArray(v) ? v : [v]) raw += `${k}: ${val}\r\n`;
    }
    up.write(raw + '\r\n');
    if (head && head.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.setNoDelay(true);
  socket.setNoDelay(true);
  // TCP keepalive: phone networks and NAT boxes drop silent connections; this
  // keeps editor and terminal sockets alive between bursts of activity.
  up.setKeepAlive(true, 30_000);
  socket.setKeepAlive(true, 30_000);
  const kill = () => { up.destroy(); socket.destroy(); };
  up.on('error', kill);
  socket.on('error', kill);
  up.on('close', () => socket.destroy());
  socket.on('close', () => up.destroy());
}

/* ------------------------------------------------------------------ */

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url || '/', 'http://x'); } catch { return send(res, 400, 'Bad request', 'text/plain'); }

  // DevTools (Eruda) for forwarded apps; answered on every host, a port
  // address (3000-…) included, before anything is forwarded.
  const dt = DEVTOOLS_RE.exec(url.pathname);
  if (dt && req.method === 'GET') return devtoolsRoute(req, res, url, dt[1] || '', dt[2]);

  // Port subdomain (3000-mobile.example.com): the whole site is that app.
  if (domainPort(req)) {
    const t = route(req);
    if (t.error) return send(res, t.error, 'Forbidden port', 'text/plain');
    return proxyHttp(req, res, t);
  }

  if (url.pathname.startsWith(MARKER)) {
    let sub;
    try { sub = decodeURIComponent(url.pathname.slice(MARKER.length)); } catch { return send(res, 400, { error: 'bad path' }); }
    handleApi(req, res, sub).catch((e) => { if (!res.headersSent) send(res, 500, { error: e.message }); else res.destroy(); });
    return;
  }
  if (!/^(GET|HEAD|OPTIONS)$/.test(req.method) && !originOk(req)) {
    return send(res, 403, 'Thumbcode: cross-origin request refused', 'text/plain');
  }

  const target = route(req);
  if (target.error) return send(res, target.error, 'Forbidden port', 'text/plain');
  if (target.redirectTo) return redirect(res, target.redirectTo);
  if (target.kind === 'dev') return proxyHttp(req, res, target);

  // Open the last folder (or the default one) instead of an empty window.
  if (url.pathname === '/' && req.method === 'GET') {
    const folder = url.searchParams.get('folder');
    if (!folder && !url.searchParams.has('workspace') && !url.searchParams.has('ew')) {
      const dest = state.lastFolder && fs.existsSync(state.lastFolder) ? state.lastFolder : DEFAULT_FOLDER;
      return redirect(res, '/?folder=' + encodeURIComponent(dest));
    }
    if (folder && folder !== state.lastFolder) { state.lastFolder = folder; saveState(); }
  }

  if (!editorReady) {
    if (req.method === 'GET' && /text\/html/.test(req.headers.accept || '')) return send(res, 503, startingPage(), 'text/html; charset=utf-8');
    return send(res, 503, { error: 'Thumbcode editor is starting' });
  }
  if (url.pathname === '/mint-key' && req.method === 'POST') return send(res, 200, mintKey(), 'application/octet-stream');
  serveWorkbench(req, res).then((done) => { if (!done) proxyHttp(req, res, target); }).catch(() => res.destroy());
});
server.on('upgrade', (req, socket, head) => {
  try { proxyUpgrade(req, socket, head); } catch (e) { log('websocket error:', e.message); socket.destroy(); }
});
server.keepAliveTimeout = 65_000;
// Node cuts any request after 5 minutes by default; uploads, downloads and long
// polling through the editor or the port proxy may take longer.
server.requestTimeout = 0;
server.headersTimeout = 60_000;
// Malformed requests and resets from the network: answer or drop that one connection.
server.on('clientError', (err, socket) => {
  if (socket.writable && err.code !== 'ECONNRESET') socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  else socket.destroy();
});

/* ------------------------------------------------------------------ */

// One Thumbcode per data folder: a second Thumbcode editor on the same
// folder and connection token breaks the first one's connections.
const LOCK_FILE = path.join(DATA_DIR, 'thumbcode.lock');
function takeDataLock() {
  try {
    const other = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
    if (other.pid && other.pid !== process.pid) {
      let alive = false;
      try { process.kill(other.pid, 0); alive = true; } catch (e) { alive = e.code === 'EPERM'; }
      if (alive && /server\.js/.test((() => { try { return fs.readFileSync(`/proc/${other.pid}/cmdline`, 'utf8'); } catch { return 'server.js'; } })())) {
        console.error(`Thumbcode: the data folder ${DATA_DIR} is in use by another Thumbcode (pid ${other.pid}, port ${other.port}).` +
          (DEV ? '' : ' Stop that one, or give this one its own folder with THUMBCODE_DATA_DIR.'));
        process.exit(1);
      }
    }
  } catch { /* no lock, or unreadable: take it */ }
  fs.writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, port: PORT }));
  const release = () => { try { if (JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')).pid === process.pid) fs.unlinkSync(LOCK_FILE); } catch { /* ignore */ } };
  process.on('exit', release);
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  takeDataLock();
  if (INHERITED && DEV) log('started inside another Thumbcode: its THUMBCODE_* settings are ignored for this dev copy');
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1') {
    log(`NOTE: listening on ${HOST}. Thumbcode has no login: make sure only an authenticating proxy can reach port ${PORT}.`);
  }
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`Thumbcode: port ${PORT} is already in use (is ${DEV ? 'the dev instance' : 'Thumbcode'} already running?)`);
      process.exit(1);
    }
    console.error('Thumbcode: cannot listen:', e.message);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    log(`Thumbcode${DEV ? ' [dev]' : ''} on http://${HOST}:${PORT}`);
    log(`data: ${DATA_DIR}`);
    if (PROXY_DOMAINS.length) log(`port subdomains: ${PROXY_DOMAINS.join(', ')}`);
  });
  // (a trial must not change the shared editor: it runs on the one in use)
  if (!process.env.THUMBCODE_TRIAL) await prepareEditor();
  await startEditor();
}

if (require.main === module) {
  if (process.argv.includes('--import')) {
    // thumbcode import [source|folder] [--only settings,keybindings,snippets,extensions]
    const args = process.argv.slice(process.argv.indexOf('--import') + 1);
    const only = args.includes('--only') ? String(args[args.indexOf('--only') + 1] || '').split(',') : null;
    const what = only ? Object.fromEntries(['settings', 'keybindings', 'snippets', 'extensions'].map((k) => [k, only.includes(k)])) : {};
    const name = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--only');
    if (!name) {
      const found = importer.findSources(DATA_DIR);
      if (!found.length) console.log('No other editor data found. Give a folder: thumbcode import ~/path/to/data');
      for (const f of found) {
        console.log(`  ${f.id.padEnd(18)} ${f.name}: ${f.settings} settings, ${f.keybindings} keybindings, ${f.snippets} snippet files, ${f.extensions.length} extensions`);
        console.log(`  ${''.padEnd(18)} ${f.user || f.ext}`);
      }
      if (found.length) console.log('\nImport with: thumbcode import <name>   (then reload the Thumbcode tab)');
    } else {
      let src;
      try { src = importer.resolveSource(DATA_DIR, name); } catch (e) { console.error('Thumbcode: ' + e.message); process.exit(1); }
      importer.runImport(src, importOptions(what), (l) => console.log('  ' + l))
        .then(() => { state.importPrompt = 'done'; saveState(); })
        .catch((e) => { console.error('Thumbcode: ' + e.message); process.exit(1); });
    }
  } else if (process.argv.includes('--uninstall')) {
    // used by `thumbcode uninstall` when the UI isn't reachable
    try {
      const { removed, kept } = uninstallFiles(process.argv.includes('--purge'));
      for (const p of removed) console.log('  removed ' + p);
      if (kept) console.log('  kept your settings & extensions in ' + kept);
      console.log('Thumbcode is uninstalled.');
    } catch (e) { console.error('Thumbcode: ' + e.message); process.exit(1); }
  } else if (process.argv.includes('--update-editor')) {
    // thumbcode update-editor, for an editor in the data folder
    checkUpdate().then(async () => {
      if (!updateCheck.latest) throw new Error('could not check: ' + updateCheck.error);
      if (!newer(updateCheck.latest, useEditor().version)) return console.log(`The editor is up to date (${updateCheck.latest}).`);
      if (!await downloadEditor(updateCheck.latest)) process.exitCode = 1;
    }).catch((e) => { console.error('Thumbcode: ' + e.message); process.exitCode = 1; });
  } else main();
}

module.exports = { injectWorkbench };
