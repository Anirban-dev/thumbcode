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
 * The files on disk stay as they are. Short names in workbench.js change with
 * every editor version, so the patterns capture them. It's all or nothing: if
 * either place isn't found exactly once, the file is served unpatched.
 */
'use strict';

const MARK = '/* thumbcode: stopped ports */';
const ID = '([\\w$]+)';

const PATCHES = [
  { near: '.tunnelModel.forwarded.entries())', // the process detector's "the list of listening ports changed" handler
    re: new RegExp(`if\\(this\\.${ID}\\)\\{${ID}=new Map;for\\(const ${ID} of this\\.remoteExplorerService\\.tunnelModel\\.forwarded\\.entries\\(\\)\\)` +
      `\\3\\[1\\]\\.source\\.source===${ID}\\.Auto&&\\2\\.set\\(\\3\\[0\\],\\3\\[1\\]\\)\\}else \\2=new Map\\(this\\.${ID}\\.entries\\(\\)\\);` +
      `(for\\(const [\\w$]+ of [\\w$]+\\)\\{const ${ID}=[^{}]{1,200}"string"\\?this\\.\\5\\.delete\\(\\7\\):)([\\w$]+=\\{host:[\\w$.]+,port:[\\w$.]+\\})` +
      `(,await this\\.remoteExplorerService\\.close\\([^{}]{1,200}:this\\.${ID}\\.delete\\(\\7\\)\\})`, 'g'),
    to: (m, hybrid, map, it, src, own, head, key, assign, tail, initial) =>
      `${MARK}${map}=new Map;for(const ${it} of this.remoteExplorerService.tunnelModel.forwarded.entries())` +
      `${it}[1].source.source===${src}.Auto&&${map}.set(${it}[0],${it}[1]);if(!this.${hybrid})for(const ${it} of this.${own})${map}.set(${it},${it});` +
      `${head}(this.${initial}.delete(${key}),${assign})${tail}`,
  },
  { near: 'async restoreForwarded(){', // the end of the first TunnelModel.restoreForwarded()
    re: new RegExp(`(${ID}\\.Extension&&![\\w$]+&&this\\.[\\w$]+\\.set\\([^{};]{1,100}\\)\\}\\}\\}if\\(this\\.[\\w$]+=!0,this\\.[\\w$]+\\.fire\\(\\),!this\\.[\\w$]+\\)\\{)`, 'g'),
    to: (m, head, src) => `${head}${MARK}(async()=>{const old=new Set(this.forwarded.keys());` +
      'this.candidatesOrUndefined||await new Promise(ok=>{const l=this.onCandidatesChanged(()=>{l.dispose();ok()})});' +
      `for(const[k,p]of[...this.forwarded])old.has(k)&&p.source.source===${src}.Auto&&!p.hasRunningProcess&&await this.close(p.remoteHost,p.remotePort,"AutoForwardEnd")` +
      '})().catch(()=>{});',
  },
];

// js: workbench.js as a string. Returns the patched text, or null.
function patchPorts(js) {
  for (const p of PATCHES) {
    // Only look around a fixed name: a pattern over all 13 MB takes half a second.
    const at = js.indexOf(p.near);
    if (at < 0 || js.indexOf(p.near, at + 1) >= 0) return null;
    const from = Math.max(0, at - 500);
    const part = js.slice(from, at + 2500);
    if ([...part.matchAll(p.re)].length !== 1) return null;
    js = js.slice(0, from) + part.replace(p.re, p.to) + js.slice(at + 2500);
  }
  return js;
}

module.exports = { patchPorts };
