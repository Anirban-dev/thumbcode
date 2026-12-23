#!/usr/bin/env node
/*
 * `npm run dev`: runs VS Code Mobile in dev mode (port 3000, ~/.vscode-mobile-dev)
 * and restarts it when its code changes, like nodemon / vite.
 *
 *   Ctrl+C        stop everything (VS Code Mobile, VS Code, its terminals)
 *   rs + Enter    restart by hand
 *
 * Changes to public/ and settings/ need no restart (just reload the page).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WATCH = [path.join(ROOT, 'server.js'), path.join(ROOT, 'scripts')];
const c = { dim: (s) => `\x1b[2m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m` };
const say = (msg) => console.log(c.cyan('[dev]'), msg);

let child = null;
let restarting = false;
let quitting = false;

function start() {
  child = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--dev'], {
    stdio: 'inherit',
    env: { ...process.env, VSCODE_MOBILE_DEV: '1' },
  });
  child.on('exit', (code, sig) => {
    child = null;
    if (quitting) process.exit(0);
    if (restarting) { restarting = false; start(); return; }
    say(c.yellow(`VS Code Mobile exited (${sig || code}). Waiting for changes; type "rs" + Enter to restart.`));
  });
}

function restart(why) {
  if (quitting) return;
  say(`${why} → restarting…`);
  if (!child) { start(); return; }
  restarting = true;
  child.kill('SIGTERM');
}

let timer = null;
for (const target of WATCH) {
  fs.watch(target, { recursive: false }, (ev, file) => {
    if (!file || !/\.(js|sh)$/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(() => restart(`${path.relative(ROOT, path.join(fs.statSync(target).isDirectory() ? target : ROOT, file))} changed`), 150);
  });
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { if (d.trim() === 'rs') restart('manual'); });
process.stdin.unref?.();

// Ctrl+C: the terminal sends SIGINT to us and to VS Code Mobile; VS Code Mobile stops
// VS Code and exits, then we exit. A second Ctrl+C forces it.
function quit() {
  if (quitting) {
    if (child) child.kill('SIGKILL');
    process.exit(130);
  }
  quitting = true;
  say(c.dim('stopping… (Ctrl+C again to force)'));
  if (!child) process.exit(0);
  child.kill('SIGTERM');
}
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
process.on('SIGHUP', quit);

start();
