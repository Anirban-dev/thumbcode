'use strict';
// Thumbcode's built-in extension. server.js copies it into the bundled
// editor's extensions/ folder on every start, so it can't be uninstalled and
// survives `npm run update-editor`.
//
// - Markdown "Preview in This Tab" / "Show Source in This Tab" buttons in the
//   editor title (thumbcode.markdownPreviewInSameTab, on by default on phones)
// Command Palette commands (they work on PCs too, which have no ☰ menu):
// - "Thumbcode: Import Settings & Extensions from VS Code, code-server, Cursor…"
// - "Thumbcode: Check for Updates…"
// Both drive Thumbcode's own API (scripts/import-data.js, the updater in
// server.js), the same as the dialogs in the web page.

const vscode = require('vscode');

// Thumbcode passes its own address in the environment (see startEditor).
const BASE = (process.env.THUMBCODE_INTERNAL_URL || '').replace(/\/$/, '') + '/__thumbcode/';

async function api(p, body) {
  const r = await fetch(BASE + p, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-thumbcode': '1' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `${r.status} ${r.statusText}`);
  return j;
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function summary(s) {
  return [s.settings && plural(s.settings, 'setting'), s.keybindings && plural(s.keybindings, 'keybinding'),
    s.snippets && plural(s.snippets, 'snippet file'), s.extensions.length && plural(s.extensions.length, 'extension')]
    .filter(Boolean).join(' · ') || 'nothing to import';
}

async function pickSource() {
  const { sources = [] } = await api('api/import');
  const items = sources.map((s) => ({ label: s.name, description: summary(s), detail: s.user || s.ext, source: s, value: s.id }));
  items.push({ label: '$(folder) Another folder…', description: 'a data, User or extensions folder', value: '' });
  const pick = await vscode.window.showQuickPick(items, {
    title: 'Import into Thumbcode: from which editor?',
    placeHolder: sources.length ? 'The other editor is not changed' : 'No other editor found on this machine. Pick "Another folder…"',
    ignoreFocusOut: true,
  });
  if (!pick) return null;
  if (pick.value) return pick.source;
  const folder = await vscode.window.showInputBox({
    title: 'Import into Thumbcode: folder', prompt: 'e.g. ~/.local/share/code-server or ~/.vscode-server', ignoreFocusOut: true,
  });
  if (!folder) return null;
  const r = await api('api/import?path=' + encodeURIComponent(folder.trim()));
  return Object.assign(r.sources[0], { id: folder.trim() });
}

async function runImport(output) {
  const src = await pickSource();
  if (!src) return;
  const kinds = [
    ['settings', 'Settings', 'keys you already set here keep your value'],
    ['keybindings', 'Keybindings', ''],
    ['snippets', 'Snippets, user tasks, MCP servers & prompts', ''],
    ['extensions', 'Extensions', 'copied, or the right build from Open VSX'],
  ];
  const what = await vscode.window.showQuickPick(kinds.map(([k, label, d]) => ({ label, description: d, k, picked: true })), {
    title: `Import from ${src.name}: what?`, canPickMany: true, ignoreFocusOut: true,
  });
  if (!what || !what.length) return;
  const body = { source: src.id };
  for (const [k] of kinds) body[k] = what.some((w) => w.k === k);

  await api('api/import', body);
  output.clear(); output.show(true);
  let job = {};
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Importing from ${src.name}` }, async (progress) => {
    let shown = 0;
    for (;;) {
      await new Promise((r) => setTimeout(r, 700));
      try { job = await api('api/import/status'); } catch { continue; }
      const log = job.log || [];
      for (; shown < log.length; shown++) output.appendLine(log[shown]);
      if (log.length) progress.report({ message: log[log.length - 1].slice(0, 80) });
      if (!job.running) break;
    }
  });
  const ext = (job.log || []).filter((l) => /^extensions:/.test(l)).pop();
  const msg = job.error ? `Import failed: ${job.error}` : `Imported from ${src.name}.${ext ? ' ' + ext.replace(/^extensions: /, 'Extensions: ') + '.' : ''} Reload to use everything.`;
  const act = await (job.error ? vscode.window.showErrorMessage : vscode.window.showInformationMessage)(msg, 'Reload Window', 'Show Log');
  if (act === 'Reload Window') vscode.commands.executeCommand('workbench.action.reloadWindow');
  if (act === 'Show Log') output.show();
}

async function checkForUpdates(output) {
  const u = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Thumbcode: checking for updates…' }, () => api('api/update/check', {}));
  const pcNote = u.appAvailable ? ` Thumbcode ${u.appLatest} is out (you have ${u.appVersion}).` : '';
  const push = u.push || {};
  if (push.available || (u.updateVia && push.current)) {
    const UPDATE = 'Update Thumbcode', BACK = 'Back to the Installed Version';
    const act = await vscode.window.showInformationMessage(
      push.available ? `A Thumbcode update is on GitHub: “${push.message}”. Updating restarts Thumbcode; terminals restart.` : `Thumbcode ${u.appVersion} (${push.current.slice(0, 7)}) is up to date.`,
      ...(push.available ? [UPDATE] : []), ...(push.current ? [BACK] : []));
    if (act) await runUpdate(act === UPDATE ? 'push' : 'installed', output);
    return;
  }
  if (u.updateVia) {
    vscode.window.showInformationMessage((u.available
      ? `Thumbcode editor ${u.latest} is available (you have ${u.current}).`
      : `Thumbcode editor ${u.current} is up to date.`) + pcNote + ` Updates come with ${u.updateVia}.`);
    return;
  }
  const items = [];
  if (u.installed && u.appAvailable) items.push(`Update Thumbcode to ${u.appLatest}`);
  if (u.available) items.push(`Update Thumbcode editor to ${u.latest}`);
  if (u.installed && !u.appAvailable) items.push('Reinstall Thumbcode');
  items.push(u.autoUpdate ? 'Turn Off Automatic Updates' : 'Update Automatically on Start');
  const msg = (u.pinned ? `Thumbcode editor ${u.current} is pinned (THUMBCODE_EDITOR_VERSION).`
    : u.available ? `Thumbcode editor ${u.latest} is available (you have ${u.current}). Updating restarts Thumbcode; terminals restart.`
      : u.error ? `Could not check for updates: ${u.error}` : `Thumbcode editor ${u.current} is up to date.`) + pcNote;
  const act = await vscode.window.showInformationMessage(msg, ...items);
  if (!act) return;
  if (act.startsWith('Turn Off') || act.startsWith('Update Automatically')) {
    const r = await api('api/update/auto', { on: !u.autoUpdate });
    vscode.window.showInformationMessage(r.autoUpdate ? 'The Thumbcode editor now updates itself when Thumbcode starts.' : 'Automatic updates are off.');
    return;
  }
  await runUpdate(act.includes('editor') ? 'editor' : 'thumbcode', output);
}

async function runUpdate(target, output) {
  await api('api/update', { target });
  output.clear(); output.show(true);
  // The editor (this extension host too) restarts during the update; the page
  // then reconnects and offers a reload, so just stream the log until then.
  let shown = 0;
  for (let i = 0; i < 900; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    let s; try { s = await api('api/update'); } catch { continue; }
    const log = (s.job && s.job.log) || [];
    for (; shown < log.length; shown++) output.appendLine(log[shown]);
    if (!s.job || !s.job.running) {
      if (s.job && !s.job.ok) vscode.window.showErrorMessage('Thumbcode: the update did not finish. See the "Thumbcode" output.');
      return;
    }
  }
}

// Markdown: switch the current tab between source and preview, in place.
// The preview is the editor's own (the markdown extension's custom editor), so
// scrolling sync, links and the security settings all work as usual.
const MD_PREVIEW = 'vscode.markdown.preview.editor';
async function markdownInPlace(toPreview) {
  const group = vscode.window.tabGroups.activeTabGroup;
  const tab = group.activeTab;
  const uri = tab && tab.input && tab.input.uri;
  if (!uri) return;
  const col = group.viewColumn;
  await vscode.commands.executeCommand('vscode.openWith', uri, toPreview ? MD_PREVIEW : 'default', { viewColumn: col, preview: tab.isPreview });
  // The other view of the same file opened beside it: close the old one, so
  // it looks like the tab changed. Unsaved text stays open rather than
  // asking to save.
  const g = vscode.window.tabGroups.all.find((x) => x.viewColumn === col) || group;
  const old = g.tabs.find((t) => t.input && t.input.uri && t.input.uri.toString() === uri.toString() &&
    (toPreview ? t.input instanceof vscode.TabInputText : (t.input instanceof vscode.TabInputCustom && t.input.viewType === MD_PREVIEW)));
  if (old && !old.isDirty && !old.isActive) await vscode.window.tabGroups.close(old, true);
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('thumbcode.markdownPreview', () => markdownInPlace(true)),
    vscode.commands.registerCommand('thumbcode.markdownSource', () => markdownInPlace(false)));
  const output = vscode.window.createOutputChannel('Thumbcode Import');
  const updOut = vscode.window.createOutputChannel('Thumbcode');
  context.subscriptions.push(updOut, vscode.commands.registerCommand('thumbcode.update', async () => {
    if (!process.env.THUMBCODE_INTERNAL_URL) return vscode.window.showErrorMessage('Thumbcode: this Thumbcode editor was not started by Thumbcode.');
    try { await checkForUpdates(updOut); } catch (e) { vscode.window.showErrorMessage('Thumbcode update: ' + e.message); }
  }));
  context.subscriptions.push(output, vscode.commands.registerCommand('thumbcode.import', async () => {
    if (!process.env.THUMBCODE_INTERNAL_URL) {
      vscode.window.showErrorMessage('Thumbcode: this Thumbcode editor was not started by Thumbcode.');
      return;
    }
    try { await runImport(output); } catch (e) { vscode.window.showErrorMessage('Thumbcode import: ' + e.message); }
  }));
}

module.exports = { activate, deactivate() {} };
