'use strict';
/*
 * Where the editor lives, and which one to run.
 *
 * - In the app's own folder (<base>/vendor/openvscode-server), when it is there
 *   and this user can write to it: a normal install or a checkout. Updates
 *   replace it in place.
 * - Otherwise in the data folder, <data>/engine/v<version>: a Docker image, or
 *   an install owned by root. Such a base needs only the Node to start with
 *   (`fetch-editor.sh --node-only`); the editor is downloaded on the first
 *   start. Each version has its own folder, so an update never touches the one
 *   in use; the others are deleted once the new one has started. If the base
 *   does have an editor, the newest of them all runs.
 */
const fs = require('fs');
const path = require('path');

const plain = (v) => String(v || '').replace(/^openvscode-server-/, '').replace(/^v/, '').trim();
function newer(a, b) { // is version a newer than b?
  const pa = plain(a).split('.').map(Number), pb = plain(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
const versionIn = (dir) => { try { return fs.readFileSync(path.join(dir, '.thumbcode-version'), 'utf8').trim(); } catch { return ''; } };
const binIn = (dir) => path.join(dir, 'bin', 'openvscode-server');
const writable = (p) => { try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; } };

module.exports = function editorStore({ base, dataDir, trial }) {
  const bundled = path.join(base, 'vendor', 'openvscode-server');
  const hasBundled = fs.existsSync(binIn(bundled));
  const inPlace = fs.existsSync(path.join(base, '.git')) || (hasBundled && writable(bundled) && writable(path.dirname(bundled)));
  // A push is tried out with an empty data folder, <data>/app/trial (see
  // app-update.js); it runs on the real folder's editor.
  const root = path.join(trial ? path.resolve(dataDir, '..', '..') : dataDir, 'engine');
  const downloaded = () => { try { return fs.readdirSync(root).map((n) => path.join(root, n)).filter((d) => /^v\d+\.\d+\.\d+$/.test(path.basename(d)) && fs.existsSync(binIn(d)) && versionIn(d)); } catch { return []; } };

  return {
    inPlace, root,
    // The editor to run: { dir, version }; version '' if there is none yet.
    // `exact`: this version if it's there. `skip`: one that failed to start.
    pick({ exact = '', skip = '' } = {}) {
      const all = (inPlace ? [bundled] : [...(hasBundled ? [bundled] : []), ...downloaded()])
        .map((dir) => ({ dir, version: versionIn(dir) })).filter((e) => e.version && (inPlace || e.version !== skip));
      const best = all.reduce((a, b) => (!a || newer(b.version, a.version) ? b : a), null);
      return (exact && all.find((e) => plain(e.version) === plain(exact))) || best || { dir: bundled, version: '' };
    },
    // Where to put a download of this version.
    target: (version) => (inPlace ? bundled : path.join(root, 'v' + plain(version))),
    // Delete every downloaded editor but the one in use (and broken downloads).
    prune(dir) {
      if (inPlace) return;
      let names = []; try { names = fs.readdirSync(root); } catch { return; }
      for (const n of names) if (path.join(root, n) !== dir) fs.rmSync(path.join(root, n), { recursive: true, force: true });
      if (dir === bundled) fs.rmSync(root, { recursive: true, force: true });
    },
  };
};
Object.assign(module.exports, { newer, plain, binIn });
