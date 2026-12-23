'use strict';
// Import settings, keybindings, snippets and extensions from another editor on
// this machine (code-server, VS Code / VS Code Server, Cursor, VSCodium, …),
// like Cursor's "Import from VS Code". Used by server.js (the first-start
// prompt and Import… in the menu) and by `vscode-mobile import`.
//
// Nothing is ever changed in the source. In VS Code Mobile's own data:
// - settings: keys from the source are added; a key you already set here is
//   kept. The old file is saved as settings.json.vscode-mobile-bak.
// - keybindings: entries not already present are appended (backup the same way).
// - snippets, user tasks.json, mcp.json, prompts: files you don't have are copied.
// - extensions: each one is copied if it runs here (same CPU/OS build, needs
//   this VS Code version or older); otherwise the right build is installed from
//   the extension marketplace (Open VSX). Ones already installed are skipped.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const home = os.homedir();
const xdgData = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
const macSupport = path.join(home, 'Library', 'Application Support');

/* ---------------- JSON with comments ---------------- */

// settings.json & co. allow comments and trailing commas.
function parseJsonc(text) {
  let out = '', i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1); i = j + 1;
    } else if (c === '/' && d === '/') {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && d === '*') {
      i = text.indexOf('*/', i + 2); i = i < 0 ? n : i + 2;
    } else { out += c; i++; }
  }
  out = out.replace(/,(\s*[}\]])/g, '$1');
  return out.trim() ? JSON.parse(out) : undefined;
}
function readJsonc(file) {
  try { return parseJsonc(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return undefined; }
}
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.vscode-mobile-tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
function backup(file) {
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.vscode-mobile-bak');
}

/* ---------------- where other editors keep their data ---------------- */

// code-server's own config may move its folders.
function codeServerDirs() {
  let userData = path.join(xdgData, 'code-server'), ext = '';
  try {
    const y = fs.readFileSync(path.join(xdgConfig, 'code-server', 'config.yaml'), 'utf8');
    const get = (k) => { const m = new RegExp(`^${k}:\\s*["']?([^"'\\n#]+?)["']?\\s*$`, 'm').exec(y); return m && m[1].replace(/^~(?=\/)/, home); };
    userData = get('user-data-dir') || userData;
    ext = get('extensions-dir') || '';
  } catch { /* no config */ }
  return { user: path.join(userData, 'User'), ext: ext || path.join(userData, 'extensions') };
}

// [id, name, User dir, extensions dir]; the first that exist are shown.
function candidates(ownDataDir) {
  const cs = codeServerDirs();
  const list = [
    ['code-server', 'code-server', cs.user, cs.ext],
    ['vscode', 'VS Code', path.join(xdgConfig, 'Code', 'User'), path.join(home, '.vscode', 'extensions')],
    ['vscode-mac', 'VS Code', path.join(macSupport, 'Code', 'User'), path.join(home, '.vscode', 'extensions')],
    ['vscode-server', 'VS Code Server (Remote-SSH / Tunnels)', path.join(home, '.vscode-server', 'data', 'User'), path.join(home, '.vscode-server', 'extensions')],
    ['vscode-insiders', 'VS Code Insiders', path.join(xdgConfig, 'Code - Insiders', 'User'), path.join(home, '.vscode-insiders', 'extensions')],
    ['vscodium', 'VSCodium', path.join(xdgConfig, 'VSCodium', 'User'), path.join(home, '.vscode-oss', 'extensions')],
    ['cursor', 'Cursor', path.join(xdgConfig, 'Cursor', 'User'), path.join(home, '.cursor', 'extensions')],
    ['cursor-mac', 'Cursor', path.join(macSupport, 'Cursor', 'User'), path.join(home, '.cursor', 'extensions')],
    ['cursor-server', 'Cursor Server', path.join(home, '.cursor-server', 'data', 'User'), path.join(home, '.cursor-server', 'extensions')],
    ['windsurf', 'Windsurf', path.join(xdgConfig, 'Windsurf', 'User'), path.join(home, '.windsurf', 'extensions')],
    ['windsurf-server', 'Windsurf Server', path.join(home, '.windsurf-server', 'data', 'User'), path.join(home, '.windsurf-server', 'extensions')],
    ['openvscode-server', 'OpenVSCode Server', path.join(home, '.openvscode-server', 'data', 'User'), path.join(home, '.openvscode-server', 'extensions')],
  ];
  // The other VS Code Mobile (npm start vs npm run dev keep separate data).
  for (const other of ['vscode-mobile', 'vscode-mobile-dev']) {
    const d = path.join(xdgData, other);
    if (path.resolve(d) !== path.resolve(ownDataDir)) {
      list.push([other, other === 'vscode-mobile' ? 'VS Code Mobile' : 'VS Code Mobile (dev)', path.join(d, 'vscode', 'data', 'User'), path.join(d, 'extensions')]);
    }
  }
  return list;
}

// A folder the user typed: a data folder (has User/), a User folder, or an
// extensions folder.
function fromPath(p) {
  p = path.resolve(String(p).replace(/^~(?=\/|$)/, home));
  const has = (...x) => fs.existsSync(path.join(p, ...x));
  if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) throw new Error(`folder not found: ${p}`);
  if (has('User')) return ['path', p, path.join(p, 'User'), has('extensions') ? path.join(p, 'extensions') : ''];
  if (has('data', 'User')) return ['path', p, path.join(p, 'data', 'User'), has('extensions') ? path.join(p, 'extensions') : ''];
  if (has('settings.json') || has('keybindings.json') || has('snippets')) return ['path', p, p, ''];
  if (has('extensions.json') || fs.readdirSync(p).some((d) => /^[\w-]+\.[\w-]+-\d/.test(d))) return ['path', p, '', p];
  throw new Error(`no editor data found in ${p}`);
}

/* ---------------- what a source has ---------------- */

function cmpVersion(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0), pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

// Installed extensions of a folder: from its extensions.json if there is one
// (VS Code's list of what's installed), else from the folders themselves.
function listExtensions(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const byId = new Map();
  const add = (id, version, folder, meta) => {
    id = String(id).toLowerCase();
    const pj = readJsonc(path.join(folder, 'package.json'));
    if (!pj) return;
    const prev = byId.get(id);
    if (prev && cmpVersion(prev.version, version) >= 0) return;
    byId.set(id, { id, version, folder, meta: meta || {}, engine: (pj.engines && pj.engines.vscode) || '*', name: pj.displayName || pj.name || id });
  };
  const index = readJsonc(path.join(dir, 'extensions.json'));
  if (Array.isArray(index)) {
    for (const e of index) {
      const rel = e.relativeLocation || (e.location && path.basename(e.location.path || e.location.fsPath || ''));
      const folder = rel ? path.join(dir, rel) : '';
      if (e.identifier && folder && fs.existsSync(folder)) add(e.identifier.id, e.version, folder, e.metadata);
    }
  } else {
    for (const d of fs.readdirSync(dir)) {
      const pj = readJsonc(path.join(dir, d, 'package.json'));
      if (pj && pj.publisher && pj.name) add(`${pj.publisher}.${pj.name}`, pj.version, path.join(dir, d), pj.__metadata);
    }
  }
  return [...byId.values()];
}

function countJson(file, kind) {
  const v = readJsonc(file);
  if (kind === 'object') return v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).length : 0;
  return Array.isArray(v) ? v.length : 0;
}
function listFiles(dir, re) {
  try { return fs.readdirSync(dir).filter((f) => re.test(f) && fs.statSync(path.join(dir, f)).isFile()); } catch { return []; }
}

const EXTRA_FILES = ['tasks.json', 'mcp.json'];

function describe([id, name, user, ext]) {
  const machine = user ? path.join(path.dirname(user), 'Machine', 'settings.json') : '';
  const s = {
    id, name, user, ext,
    settings: user ? countJson(path.join(user, 'settings.json'), 'object') + countJson(machine, 'object') : 0,
    keybindings: user ? countJson(path.join(user, 'keybindings.json'), 'array') : 0,
    snippets: user ? listFiles(path.join(user, 'snippets'), /\.(json|code-snippets)$/).length : 0,
    other: user ? EXTRA_FILES.filter((f) => fs.existsSync(path.join(user, f))).length + listFiles(path.join(user, 'prompts'), /./).length : 0,
    extensions: listExtensions(ext).map((e) => ({ id: e.id, name: e.name, version: e.version })),
  };
  s.empty = !s.settings && !s.keybindings && !s.snippets && !s.other && !s.extensions.length;
  return s;
}

function findSources(ownDataDir) {
  const seen = new Set(), out = [];
  for (const c of candidates(ownDataDir)) {
    const key = c[2] + '|' + c[3];
    if (seen.has(key) || !(fs.existsSync(c[2]) || fs.existsSync(c[3]))) continue;
    seen.add(key);
    try { const s = describe(c); if (!s.empty) out.push(s); } catch { /* unreadable */ }
  }
  return out;
}

function resolveSource(ownDataDir, src) {
  if (src && /[/~\\]/.test(src)) return describe(fromPath(src));
  const s = findSources(ownDataDir).find((x) => x.id === src);
  if (!s) throw new Error(`no data found for "${src}"`);
  return s;
}

/* ---------------- import ---------------- */

function targetPlatform() {
  const arch = { arm: 'armhf', x64: 'x64', arm64: 'arm64' }[process.arch] || process.arch;
  return `${process.platform === 'win32' ? 'win32' : process.platform}-${arch}`;
}

// Will a copied extension run here? Same build (universal or ours) and an
// engine requirement this VS Code meets.
function runsHere(e, vscodeVersion) {
  const tp = e.meta.targetPlatform;
  if (tp && !['universal', 'undefined', 'web', targetPlatform()].includes(tp)) return 'built for ' + tp;
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(e.engine);
  if (m && e.engine.trim() !== '*' && cmpVersion(m[0], vscodeVersion) > 0) return `needs VS Code ${m[0]}`;
  return '';
}

function mergeSettings(src, dstFile, log) {
  const machine = path.join(path.dirname(src.user), 'Machine', 'settings.json');
  const theirs = Object.assign({}, readJsonc(machine) || {}, readJsonc(path.join(src.user, 'settings.json')) || {});
  if (!Object.keys(theirs).length) return;
  const mineRaw = fs.existsSync(dstFile) ? fs.readFileSync(dstFile, 'utf8') : '';
  const mine = mineRaw.trim() ? readJsonc(dstFile) : {};
  if (mine === undefined) { log(`settings: skipped, could not read ${dstFile}`); return; }
  // Settings that only make sense where they came from.
  const skip = /^(remote\.|security\.workspace\.trust\.|update\.|telemetry\.|extensions\.gallery)/;
  let added = 0, kept = 0;
  for (const [k, v] of Object.entries(theirs)) {
    if (skip.test(k)) continue;
    if (k in mine) { kept++; continue; }
    mine[k] = v; added++;
  }
  if (!added) { log(`settings: nothing new (${kept} already set here)`); return; }
  backup(dstFile);
  writeAtomic(dstFile, JSON.stringify(mine, null, 2) + '\n');
  log(`settings: added ${added}` + (kept ? `, kept your own value for ${kept}` : ''));
}

function mergeKeybindings(src, dstFile, log) {
  const theirs = readJsonc(path.join(src.user, 'keybindings.json'));
  if (!Array.isArray(theirs) || !theirs.length) return;
  const mine = fs.existsSync(dstFile) ? readJsonc(dstFile) : [];
  if (mine !== undefined && !Array.isArray(mine)) { log('keybindings: skipped, could not read yours'); return; }
  const list = mine || [];
  const key = (b) => JSON.stringify([b.key, b.command, b.when || '', b.args === undefined ? null : b.args]);
  const have = new Set(list.map(key));
  const add = theirs.filter((b) => b && b.key && !have.has(key(b)));
  if (!add.length) { log('keybindings: nothing new'); return; }
  backup(dstFile);
  writeAtomic(dstFile, JSON.stringify(list.concat(add), null, 2) + '\n');
  log(`keybindings: added ${add.length}`);
}

function copyMissing(src, dst, files, what, log) {
  let n = 0;
  for (const f of files) {
    const to = path.join(dst, f);
    if (fs.existsSync(to)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(src, f), to); n++;
  }
  if (n) log(`${what}: copied ${n}`);
}

function runInstall(vscodeBin, args, onLine) {
  return new Promise((resolve) => {
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^(VSCODE_|CODE_SERVER_|ELECTRON_)/.test(k)) env[k] = v;
    const p = spawn(vscodeBin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const take = (b) => { out += b; };
    p.stdout.on('data', take); p.stderr.on('data', take);
    const timer = setTimeout(() => p.kill('SIGKILL'), 10 * 60_000);
    p.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, out: e.message }); });
    p.on('close', (code) => { clearTimeout(timer); out.split('\n').filter(Boolean).forEach(onLine); resolve({ ok: code === 0, out }); });
  });
}

async function importExtensions(src, opts, log) {
  const theirs = listExtensions(src.ext);
  if (!theirs.length) return;
  const mine = new Map(listExtensions(opts.extensionsDir).map((e) => [e.id, e]));
  const indexFile = path.join(opts.extensionsDir, 'extensions.json');
  const fromStore = [];
  let copied = 0, skipped = 0;
  for (const e of theirs) {
    const have = mine.get(e.id);
    if (have && cmpVersion(have.version, e.version) >= 0) { skipped++; continue; }
    const why = runsHere(e, opts.vscodeVersion);
    if (why) { fromStore.push([e, why]); continue; }
    const rel = path.basename(e.folder);
    const to = path.join(opts.extensionsDir, rel);
    try {
      if (!fs.existsSync(to)) {
        fs.mkdirSync(opts.extensionsDir, { recursive: true });
        const tmp = to + '.vscode-mobile-tmp';
        fs.rmSync(tmp, { recursive: true, force: true });
        await fs.promises.cp(e.folder, tmp, { recursive: true, verbatimSymlinks: true });
        fs.renameSync(tmp, to);
      }
      // Register it in VS Code's list of installed extensions; without an
      // entry there VS Code ignores (and later deletes) the folder.
      const index = (fs.existsSync(indexFile) && readJsonc(indexFile)) || [];
      const meta = Object.assign({}, e.meta, { installedTimestamp: Date.now() });
      delete meta.id; delete meta.publisherId; // marketplace ids from another marketplace
      const entry = { identifier: { id: e.id }, version: e.version, location: { $mid: 1, path: to, scheme: 'file' }, relativeLocation: rel, metadata: meta };
      const next = index.filter((x) => !(x.identifier && String(x.identifier.id).toLowerCase() === e.id));
      next.push(entry);
      writeAtomic(indexFile, JSON.stringify(next));
      copied++;
      log(`extension ${e.id} ${e.version}: copied`);
    } catch (err) {
      fromStore.push([e, 'copy failed: ' + err.message]);
    }
  }
  let installed = 0;
  const failed = [];
  for (const [e, why] of fromStore) {
    log(`extension ${e.id}: ${why}, installing from the marketplace…`);
    const r = await runInstall(opts.vscodeBin, ['--server-data-dir', opts.serverDataDir, '--extensions-dir', opts.extensionsDir, '--install-extension', e.id], () => {});
    const msg = (r.out.split('\n').map((l) => l.trim()).filter((l) => /success|already|not found|error|fail|incompatible/i.test(l)).pop() || '').slice(0, 200);
    log(`extension ${e.id}: ${r.ok ? 'installed' : 'not installed'}${msg ? ' (' + msg + ')' : ''}`);
    if (r.ok) installed++; else failed.push(e.id);
  }
  log(`extensions: ${copied} copied, ${installed} installed from the marketplace, ${skipped} already here` +
    (failed.length ? `; not available for this VS Code: ${failed.join(', ')}` : ''));
}

// opts: { userDir, extensionsDir, serverDataDir, vscodeBin, vscodeVersion,
//         settings, keybindings, snippets, extensions } (booleans: what to import)
async function runImport(src, opts, log = console.log) {
  log(`Importing from ${src.name}`);
  const want = (k) => opts[k] !== false;
  if (src.user && fs.existsSync(src.user)) {
    if (want('settings')) mergeSettings(src, path.join(opts.userDir, 'settings.json'), log);
    if (want('keybindings')) mergeKeybindings(src, path.join(opts.userDir, 'keybindings.json'), log);
    if (want('snippets')) {
      copyMissing(path.join(src.user, 'snippets'), path.join(opts.userDir, 'snippets'), listFiles(path.join(src.user, 'snippets'), /\.(json|code-snippets)$/), 'snippets', log);
      copyMissing(src.user, opts.userDir, EXTRA_FILES.filter((f) => fs.existsSync(path.join(src.user, f))), 'tasks.json / mcp.json', log);
      copyMissing(path.join(src.user, 'prompts'), path.join(opts.userDir, 'prompts'), listFiles(path.join(src.user, 'prompts'), /./), 'prompts', log);
    }
  }
  if (want('extensions') && src.ext) await importExtensions(src, opts, log);
  log('Done. Reload the window to use everything.');
}

module.exports = { findSources, resolveSource, runImport, parseJsonc };
