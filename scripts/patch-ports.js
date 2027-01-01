/*
 * Patches the editor's workbench.js, on its way to the browser, so that the
 * Ports view forgets auto-forwarded ports whose server has stopped.
 *
 * The editor saves the forwarded ports in the browser and restores them on
 * every page load, but it only removes a port by itself if it was detected
 * since that load. So after a reload (phones do that a lot), or when a server
 * stopped while the page was closed, the row stayed forever. Two changes:
 *
 * 1. When a server stops, every auto-forwarded port counts, restored ones
 *    too. (The port is also dropped from the "was already running at load"
 *    list, so it is detected again if its server comes back.)
 * 2. After the restore, once the first port scan is in, auto-forwarded ports
 *    with nothing listening are removed.
 *
 * Ports added by hand (Add Port) or by extensions are never touched.
 *
 * 3. The page's own port addresses. code-server's page gives the editor a
 *    tunnel provider that only knows localhost:<port>; ours (mobile.js), which
 *    knows Thumbcode's proxy and port subdomains, wins if the page has one.
 *
 * The files on disk stay as they are. Short names in workbench.js change with
 * every editor version, so the patterns capture them. A change
 * whose place isn't found exactly once is left out (1 and 2 only go together).
 */
'use strict';

const MARK = '/* thumbcode: stopped ports */';
const MARK_URLS = '/* thumbcode: port addresses */';
const ID = '([\\w$]+)';

const PATCHES = [
  { near: '.tunnelModel.forwarded.entries())', // the process detector's "the list of listening ports changed" handler
    re: new RegExp(`if\\(this\\.${ID}\\)\\{${ID}=new Map;for\\((?:const|let) ${ID} of this\\.remoteExplorerService\\.tunnelModel\\.forwarded\\.entries\\(\\)\\)` +
      `\\3\\[1\\]\\.source\\.source===(1|[\\w$]+\\.Auto)&&\\2\\.set\\(\\3\\[0\\],\\3\\[1\\]\\)\\}else \\2=new Map\\(this\\.${ID}\\.entries\\(\\)\\);` +
      `(for\\((?:const|let) [\\w$]+ of [\\w$]+\\)\\{(?:const|let) ${ID}=[^{}]{1,200}"string"\\?this\\.\\5\\.delete\\(\\7\\):)([\\w$]+=\\{host:[\\w$.]+,port:[\\w$.]+\\})` +
      `(,await this\\.remoteExplorerService\\.close\\([^{}]{1,200}:this\\.${ID}\\.delete\\(\\7\\)\\})`, 'g'),
    to: (m, hybrid, map, it, src, own, head, key, assign, tail, initial) =>
      `${MARK}${map}=new Map;for(const ${it} of this.remoteExplorerService.tunnelModel.forwarded.entries())` +
      `${it}[1].source.source===${src}&&${map}.set(${it}[0],${it}[1]);if(!this.${hybrid})for(const ${it} of this.${own})${map}.set(${it},${it});` +
      `${head}(this.${initial}.delete(${key}),${assign})${tail}`,
  },
  { near: 'async restoreForwarded(){', // the end of the first TunnelModel.restoreForwarded()
    re: new RegExp(`((?:${ID}\\.Extension|===2)&&![\\w$]+&&this\\.[\\w$]+\\.set\\([^{};]{1,100}\\)\\}\\}\\}if\\(this\\.[\\w$]+=!0,this\\.[\\w$]+\\.fire\\(\\),!this\\.[\\w$]+\\)\\{)`, 'g'),
    to: (m, head, src) => `${head}${MARK}(async()=>{const old=new Set(this.forwarded.keys());` +
      'this.candidatesOrUndefined||await new Promise(ok=>{const l=this.onCandidatesChanged(()=>{l.dispose();ok()})});' +
      `for(const[k,p]of[...this.forwarded])old.has(k)&&p.source.source===${src ? src + '.Auto' : 1}&&!p.hasRunningProcess&&await this.close(p.remoteHost,p.remotePort,"AutoForwardEnd")` +
      '})().catch(()=>{});',
  },
];

const URLS = new RegExp(`secretStorageProvider:${ID}\\.remoteStorageEnabled\\|\\|`, 'g');

// js: workbench.js as a string. Returns { js, skipped }: the patched text, and
// what could not be applied.
function patchPorts(js) {
  const skipped = [];
  let out = js;
  for (const p of PATCHES) {
    // Only look around a fixed name: a pattern over all 26 MB takes half a second.
    const at = out.indexOf(p.near);
    const from = Math.max(0, at - 500);
    const part = at < 0 ? '' : out.slice(from, at + 2500);
    if (at < 0 || out.indexOf(p.near, at + 1) >= 0 || [...part.matchAll(p.re)].length !== 1) { skipped.push('stopped ports'); out = js; break; }
    out = out.slice(0, from) + part.replace(p.re, p.to) + out.slice(at + 2500);
  }
  if (out.includes('tunnelProvider:{tunnelFactory:')) {
    const at = out.lastIndexOf('tunnelProvider:{tunnelFactory:');
    const part = out.slice(at, at + 1000);
    if ([...part.matchAll(URLS)].length === 1) {
      out = out.slice(0, at) + part.replace(URLS, (m, conf) => `${MARK_URLS}...(${conf}.tunnelProvider&&{tunnelProvider:${conf}.tunnelProvider,resolveExternalUri:${conf}.resolveExternalUri}),${m}`) + out.slice(at + 1000);
    } else skipped.push('port addresses');
  }
  return { js: out, skipped };
}

module.exports = { patchPorts };
