#!/usr/bin/env node
/*
 * `npm run dev`: runs Thumbcode in dev mode (port 3000, ~/.thumbcode-dev)
 * and restarts it when its code changes, like nodemon / vite.
 *
 *   Ctrl+C        stop everything (Thumbcode, its editor, its terminals)
 *   rs + Enter    restart by hand
 *
 * Changes to public/ and settings/ need no restart (just reload the page).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
// Folders, not files: an editor that saves by replacing the file (write a
// copy, rename it over) ends a watch on the file itself after one change.
const WATCH = [{ dir: ROOT, only: /^server\.js$/ }, { dir: path.join(ROOT, 'scripts'), only: /\.(js|sh)$/ }];
const c = { dim: (s) => `\x1b[2m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m` };
const say = (msg) => console.log(c.cyan('[dev]'), msg);

let child = null;
let restarting = false;
let quitting = false;

function start() {
  child = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--dev'], {
    stdio: 'inherit',
    env: { ...process.env, THUMBCODE_DEV: '1' },
  });
  child.on('exit', (code, sig) => {
    child = null;
    if (quitting) process.exit(0);
    if (restarting) { restarting = false; start(); return; }
    say(c.yellow(`Thumbcode exited (${sig || code}). Waiting for changes; type "rs" + Enter to restart.`));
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
for (const { dir, only } of WATCH) {
  fs.watch(dir, { recursive: false }, (ev, file) => {
    if (!file || !only.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(() => restart(`${path.relative(ROOT, path.join(dir, file))} changed`), 150);
  });
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { if (d.trim() === 'rs') restart('manual'); });
process.stdin.unref?.();

// Ctrl+C: the terminal sends SIGINT to us and to Thumbcode; Thumbcode stops
// Thumbcode and exits, then we exit. A second Ctrl+C forces it.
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
