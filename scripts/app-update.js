'use strict';
/*
 * Updates of Thumbcode itself from pushes to GitHub (no release needed).
 *
 * The installed copy (the "base": ~/.local/lib/thumbcode, or a folder inside a
 * Docker image) is never changed, so this also works where it is read-only. A
 * push is unpacked into <data>/app/<commit>/, started once on a spare port as a
 * test, and only then made current (<data>/app/current.json). When the base's
 * server.js starts it finds that file and runs the pushed copy instead, with
 * the editor scripts/editor-store.js finds. A new image or a reinstall with other files wins
 * again: current.json remembers which base it was made for.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

// What a running Thumbcode uses. A push that only touches other files (docs,
// CI, the Dockerfile) is not offered as an update.
const BASE_PATHS = ['server.js', 'package.json', 'public', 'settings', 'scripts', 'thumbcode-extension'];
const APP_PATHS = [...BASE_PATHS, 'THUMBCODE_EDITOR_VERSION'];
const isAppFile = (f) => APP_PATHS.some((p) => f === p || f.startsWith(p + '/'));
const SHA = /^[0-9a-f]{40}$/;

// The hash git (and GitHub's API) uses for a file's content, so a folder can
// be compared with a commit without downloading it.
const blobHash = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

function appFiles(dir, paths = APP_PATHS) {
  const out = new Map();
  const add = (rel) => {
    const file = path.join(dir, rel);
    let st; try { st = fs.statSync(file); } catch { return; }
    if (st.isDirectory()) for (const n of fs.readdirSync(file).sort()) add(`${rel}/${n}`);
    else out.set(rel, blobHash(fs.readFileSync(file)));
  };
  paths.forEach(add);
  return out;
}
// Identifies a copy. The installed copy and a pushed one compute it for the same
// folder (current.json), each with its own code: never change what it covers.
const fingerprint = (dir) => blobHash(Buffer.from([...appFiles(dir, BASE_PATHS)].join('\n')));

const appDir = (dataDir) => path.join(dataDir, 'app');
const currentFile = (dataDir) => path.join(appDir(dataDir), 'current.json');

// The pushed copy to run instead of `base`, or null.
function current(base, dataDir) {
  let cur;
  try { cur = JSON.parse(fs.readFileSync(currentFile(dataDir), 'utf8')); } catch { return null; }
  const dir = path.join(appDir(dataDir), String(cur.commit));
  if (!SHA.test(cur.commit) || !fs.existsSync(path.join(dir, 'server.js'))) return null;
  if (cur.base !== fingerprint(base)) return null;
  return { ...cur, dir };
}

async function get(url, accept) {
  const r = await fetch(url, { headers: { accept, 'user-agent': 'Thumbcode' }, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${new URL(url).pathname}`);
  return r;
}
const api = async (repo, p) => (await get(`https://api.github.com/repos/${repo}/${p}`, 'application/vnd.github+json')).json();

// The newest commit of the branch, and how many app files differ from `dir`.
async function check(repo, branch, dir) {
  const c = await api(repo, `commits/${encodeURIComponent(branch)}`);
  const tree = await api(repo, `git/trees/${c.commit.tree.sha}?recursive=1`);
  const have = appFiles(dir);
  const changed = tree.tree.filter((f) => f.type === 'blob' && isAppFile(f.path) && have.get(f.path) !== f.sha).length;
  let version = '';
  if (changed) {
    try { version = (await (await get(`https://raw.githubusercontent.com/${repo}/${c.sha}/package.json`, '*/*')).json()).version || ''; } catch { /* shown without it */ }
  }
  return { commit: c.sha, message: c.commit.message.split('\n')[0], date: c.commit.committer.date, version, changed };
}

const run = (cmd, args) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (b) => { err += b; });
  p.on('error', reject);
  p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd}: ${err.trim() || 'exit ' + code}`))));
});
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().on('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Starts the new copy with an empty data folder on a spare port: it must bring
// up the editor and serve its page. Throws with the end of its log if not.
async function trial(dir, base, dataDir) {
  const port = await freePort();
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(THUMBCODE_|VSCODE_)/.test(k)) env[k] = v;
  Object.assign(env, {
    THUMBCODE_TRIAL: '1', THUMBCODE_BASE_DIR: base, THUMBCODE_DATA_DIR: dataDir, THUMBCODE_FOLDER: dir,
    THUMBCODE_HOST: '127.0.0.1', THUMBCODE_PORT: String(port), THUMBCODE_UPDATE_CHECK: '0',
  });
  const p = spawn(process.execPath, [...process.execArgv, path.join(dir, 'server.js')], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', gone = false;
  const take = (b) => { out = (out + b).slice(-4000); };
  p.stdout.on('data', take); p.stderr.on('data', take);
  const closed = new Promise((resolve) => { p.on('error', (e) => { take(e.message); gone = true; resolve(); }); p.on('exit', () => { gone = true; resolve(); }); });
  let ok = false;
  try {
    for (const end = Date.now() + 90_000; !ok && !gone && Date.now() < end;) {
      await sleep(500);
      try {
        const h = await fetch(`http://127.0.0.1:${port}/__thumbcode/health`, { signal: AbortSignal.timeout(5000) });
        if (!h.ok) continue;
        const page = await (await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(10_000) })).text();
        ok = page.includes('/__thumbcode/mobile.js');
        if (!ok) { take('the editor page came without the mobile layer'); break; }
      } catch { /* not up yet */ }
    }
  } finally {
    if (!gone) { p.kill('SIGTERM'); await Promise.race([closed, sleep(8000)]); if (!gone) p.kill('SIGKILL'); }
  }
  if (!ok) throw new Error(`the new version does not start:\n${out.trim().split('\n').slice(-12).join('\n')}`);
}

// Downloads, tests and selects a commit (as returned by check()). The caller restarts.
async function install({ repo, push, base, running, dataDir, log }) {
  if (!SHA.test(push.commit)) throw new Error('bad commit');
  const root = appDir(dataDir);
  const dir = path.join(root, push.commit), stage = dir + '.new', tgz = dir + '.tgz', trialData = path.join(root, 'trial');
  const clean = () => [stage, tgz, trialData].forEach((f) => fs.rmSync(f, { recursive: true, force: true, maxRetries: 3 }));
  fs.mkdirSync(root, { recursive: true });
  clean();
  try {
    log(`Downloading ${push.commit.slice(0, 7)} (${push.message})…`);
    const r = await get(`https://codeload.github.com/${repo}/tar.gz/${push.commit}`, '*/*');
    fs.writeFileSync(tgz, Buffer.from(await r.arrayBuffer()));
    fs.mkdirSync(stage);
    await run('tar', ['-xzf', tgz, '-C', stage, '--strip-components=1']);
    if (!fs.existsSync(path.join(stage, 'server.js'))) throw new Error('the download has no server.js');
    log('Testing it on a spare port…');
    await trial(stage, base, trialData);
    if (dir !== running) { fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(stage, dir); }
    const { commit, message, date } = push;
    fs.writeFileSync(currentFile(dataDir) + '.tmp', JSON.stringify({ commit, message, date, base: fingerprint(base) }, null, 2) + '\n');
    fs.renameSync(currentFile(dataDir) + '.tmp', currentFile(dataDir));
    // older pushes, but not the one still running
    for (const n of fs.readdirSync(root)) if (SHA.test(n) && n !== commit && path.join(root, n) !== running) fs.rmSync(path.join(root, n), { recursive: true, force: true });
    return dir;
  } finally { clean(); }
}

// Back to the base copy (after a restart).
const reset = (dataDir) => fs.rmSync(currentFile(dataDir), { force: true });

module.exports = { current, check, install, reset, fingerprint };
