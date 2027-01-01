/*
 * Patches the editor's webview frame (pre/index.html) for Thumbcode:
 *
 * 1. Same-host webviews. Webviews (Markdown preview, extension panels...)
 *    load from Thumbcode itself instead of Microsoft's CDN (*.vscode-cdn.net).
 *    Stock editor only accepts a frame whose hostname is a hash of the
 *    editor's origin; we add code-server's exception: a frame on the same host
 *    as the editor is accepted too.
 *
 * 2. Classic service worker. The editor registers the webview worker with
 *    { type: 'module' }, and browsers fetch module service workers WITHOUT
 *    cookies. Behind a login proxy (Tinyauth, Authelia, oauth2-proxy...) that
 *    request is redirected to the sign-in page and the webview fails with
 *    "The script resource is behind a redirect". The worker has no imports,
 *    so registering it as a classic script (which sends cookies) works.
 *
 * The frame's inline script is protected by a CSP hash, so it is recomputed.
 * Idempotent: safe to run on every start; each change has its own marker.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// done: how an editor that already does it (code-server) looks.
const PATCHES = [
  {
    done: 'if (parent.hostname === hostname) {',
    mark: '/* thumbcode: same-host webviews */',
    anchor: 'const hostname = location.hostname;',
    apply: (s, p) => s.replace(p.anchor, `${p.anchor}\n\t\t\t\t${p.mark}\n` +
      '\t\t\t\tif (parentOrigin && new URL(parentOrigin).hostname === hostname) { return start(parentOrigin); }'),
  },
  {
    done: 'navigator.serviceWorker.register(swPath)',
    mark: '/* thumbcode: classic service worker */',
    anchor: "navigator.serviceWorker.register(swPath, { type: 'module' })",
    apply: (s, p) => s.replace(p.anchor, `${p.mark} navigator.serviceWorker.register(swPath)`),
  },
];

function patchWebview(editorDir) {
  const file = path.join(editorDir, 'out/vs/workbench/contrib/webview/browser/pre/index.html');
  if (!fs.existsSync(file)) return { ok: false, reason: 'webview index.html not found' };
  let html = fs.readFileSync(file, 'utf8');
  const todo = PATCHES.filter((p) => !html.includes(p.mark) && !html.includes(p.done));
  if (!todo.length) return { ok: true, already: true };

  // Find the inline script covered by the CSP hash before changing anything.
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
  const hashOf = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('base64');
  const csp = /script-src 'sha256-([A-Za-z0-9+/=]+)'/.exec(html);
  if (!csp) return { ok: false, reason: 'no script hash in webview CSP' };
  const target = scripts.find((m) => hashOf(m[1]) === csp[1]);
  if (!target) return { ok: false, reason: 'CSP hash does not match the webview script' };

  let script = target[1];
  const skipped = [];
  for (const p of todo) {
    if (script.split(p.anchor).length !== 2) { skipped.push(p.mark); continue; }
    script = p.apply(script, p);
  }
  if (script === target[1]) return { ok: false, reason: 'unexpected webview page layout' };
  html = html.replace(target[1], script).replace(`'sha256-${csp[1]}'`, `'sha256-${hashOf(script)}'`);
  fs.writeFileSync(file, html);
  return skipped.length ? { ok: false, reason: 'not applied: ' + skipped.join(', ') } : { ok: true, already: false };
}

module.exports = { patchWebview };

if (require.main === module) {
  const r = patchWebview(process.argv[2] || path.join(__dirname, '..', 'vendor', 'openvscode-server'));
  console.log(r.ok ? (r.already ? 'webview patch already applied' : 'webview patch applied') : 'webview patch skipped: ' + r.reason);
}
