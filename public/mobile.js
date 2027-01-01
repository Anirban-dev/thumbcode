/*
 * Thumbcode mobile layer — injected into the Thumbcode workbench page.
 * Loaded synchronously in <head>, before Thumbcode measures the window.
 */
(function () {
  'use strict';
  if (window.__thumbcode) return;

  const SCRIPT = document.currentScript;

  /* Responsive layout: wide screens get the normal desktop Thumbcode, untouched.
   * Narrow screens (phones, or a phone in landscape) get the phone layout:
   * phone-friendly Thumbcode defaults for this page load only (your own
   * settings.json still wins, and the PC is not affected) plus the drawer UI
   * below. Mobile settings can force either layout. */
  const LAYOUT_KEY = 'thumbcode.layout'; // auto | phone | desktop
  const PHONE_MQ = matchMedia('(max-width: 760px), (max-height: 500px) and (pointer: coarse)');
  const layoutPref = () => localStorage.getItem(LAYOUT_KEY) || 'auto';
  const wantPhone = () => layoutPref() === 'phone' || (layoutPref() === 'auto' && PHONE_MQ.matches);
  const PHONE_AT_LOAD = wantPhone();
  document.documentElement.classList.toggle('pk-phone', PHONE_AT_LOAD);

  // The folder's name from the address until the editor sets the title. An
  // installed app (PWA) gets it from <meta name="application-title"> instead:
  // Chrome and Edge ignore the page title of an app with a single window and
  // show "<app name> - <application-title>" in the title bar and taskbar.
  const NO_FOLDER_TITLES = ['OpenVSCode Server', 'code-server']; // the editor's title when nothing is open
  function syncTitle() {
    if (NO_FOLDER_TITLES.includes(document.title)) document.title = 'Thumbcode';
    let m = document.querySelector('meta[name="application-title"]');
    if (!m) { m = document.createElement('meta'); m.name = 'application-title'; document.head.append(m); }
    const t = document.title === 'Thumbcode' ? '' : document.title;
    if (m.content !== t) m.content = t;
  }
  {
    const q = new URLSearchParams(location.search);
    const open = (q.get('folder') || q.get('workspace') || '').replace(/\/+$/, '');
    document.title = open.split('/').pop().replace(/\.code-workspace$/, '') || 'Thumbcode';
    syncTitle();
    new MutationObserver(syncTitle).observe(document.head, { childList: true, characterData: true, subtree: true });
  }

  let WEBVIEW_PRE = ''; // .../webview/browser/pre/ (absolute), for the worker below
  try {
    const meta = document.getElementById('vscode-workbench-web-configuration');
    const conf = JSON.parse(meta.getAttribute('data-settings'));
    // Webviews are served by Thumbcode itself; Thumbcode needs that endpoint as an
    // absolute URL (it derives the expected message origin from it).
    if (conf.webviewEndpoint && conf.webviewEndpoint.startsWith('/')) {
      // /__webview-3/ is a fresh, uncached URL for the patched webview page
      // (Thumbcode caches the original for a year). See WEBVIEW_ALIAS in server.js.
      conf.webviewEndpoint = location.origin + '/__webview-3' + conf.webviewEndpoint;
    }
    if (conf.webviewEndpoint && conf.webviewEndpoint.startsWith(location.origin)) WEBVIEW_PRE = conf.webviewEndpoint.replace(/\/?$/, '/');
    // The page title (browser tab, taskbar) is the open folder's name; your own
    // "window.title" setting wins. Phones also get the file name: the drawer
    // closes when the title changes (see setupPhone).
    const phone = PHONE_AT_LOAD ? JSON.parse((SCRIPT && SCRIPT.dataset.phoneDefaults) || '{}') : {};
    conf.configurationDefaults = Object.assign({
      'window.title': PHONE_AT_LOAD ? '${rootName}${separator}${activeEditorShort}' : '${dirty}${rootName}',
    }, phone, conf.configurationDefaults);
    const confText = JSON.stringify(conf);
    meta.setAttribute('data-settings', confText);
    // Ports, like code-server: Thumbcode detects servers started in the terminal
    // and shows them in the Ports view ("Your application running on port
    // 3000 is available"), but only when the page gives it a tunnel provider.
    // Ours "forwards" a port by pointing at Thumbcode's proxy for it. The
    // options are JSON in the page, and these are functions, so they are added
    // when workbench.js parses that JSON (once, then JSON.parse is restored).
    const portUrl = (port) => new URL(((SCRIPT && SCRIPT.dataset.proxyTemplate) || '/proxy/{{port}}/').replace('{{port}}', port), location.href).href;
    const tunnelProvider = {
      tunnelFactory: async (opts) => ({
        remoteAddress: opts.remoteAddress,
        localAddress: portUrl(opts.remoteAddress.port),
        privacy: 'private',
        protocol: opts.protocol || 'http',
        onDidDispose: () => ({ dispose() {} }),
        dispose() {},
      }),
      features: { elevation: false, public: false, privacyOptions: [] },
    };
    // Extensions asking for a URL a browser can open (vscode.env.asExternalUri:
    // Live Server, Jupyter, …) get the proxy URL for localhost ports.
    const resolveExternalUri = async (uri) => {
      const m = /^(https?):\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/.exec(uri.toString(true));
      // not Thumbcode's own address (Thumbcode also passes the forwarded URLs here)
      if (!m || m[2] === location.hostname || `${m[2]}:${m[3]}` === location.host) return uri;
      const x = new URL(portUrl(m[3]).replace(/\/$/, '') + (m[4] || '/') + (m[5] || '') + (m[6] || ''));
      return uri.with({ scheme: x.protocol.slice(0, -1), authority: x.host, path: x.pathname, query: x.search.slice(1), fragment: x.hash.slice(1) });
    };
    const realParse = JSON.parse;
    JSON.parse = function (text, ...rest) {
      const v = realParse.call(this, text, ...rest);
      if (text === confText && v && typeof v === 'object') {
        JSON.parse = realParse;
        v.tunnelProvider = tunnelProvider;
        v.resolveExternalUri = resolveExternalUri;
      }
      return v;
    };
  } catch { /* not the workbench page */ }

  const SRC = (SCRIPT && SCRIPT.src) || '';
  const BASE = SRC ? SRC.replace(/mobile\.js(\?.*)?$/, '') : '/__thumbcode/';
  // Thumbcode picks Mac keybindings only when the UA says "Macintosh" (iPad desktop mode).
  const IS_MAC = /Macintosh/.test(navigator.userAgent);
  const IS_TOUCH = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

  // Opt-in keyboard trace, for debugging the on-screen keyboard on a real
  // phone: open the page with #tctrace (stop: #tctrace=0). Taps, focus moves,
  // keyboard height and lock actions go to kbtrace.log in the data folder.
  const TRACE = (() => {
    try {
      if (/tctrace=0/.test(location.hash)) localStorage.removeItem('thumbcode.trace');
      else if (/tctrace/.test(location.hash)) localStorage.setItem('thumbcode.trace', '1');
      // The dev copy (npm run dev) always traces, unless turned off with #tctrace=0.
      if (SCRIPT && SCRIPT.dataset.trace === '1' && !/tctrace=0/.test(location.hash)) return true;
      return localStorage.getItem('thumbcode.trace') === '1';
    } catch { return false; }
  })();
  const traceBuf = [];
  const traceT0 = Date.now();
  const tlbl = (e) => {
    if (!e) return '-';
    if (e === document.body) return 'body';
    const c = typeof e.className === 'string' ? e.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return ((e.id ? '#' + e.id : '') + (c ? '.' + c : '') || e.tagName || '?').slice(0, 48);
  };
  function trace(...a) {
    if (!TRACE) return;
    const line = ((Date.now() - traceT0) / 1000).toFixed(3) + ' ' + a.join(' ');
    traceBuf.push(line);
  }
  if (TRACE) {
    trace('START', new Date().toISOString(), navigator.userAgent, 'EditContext:' + ('EditContext' in window));
    const flush = () => {
      if (!traceBuf.length) return;
      const body = traceBuf.splice(0).join('\n');
      fetch(BASE + 'trace', { method: 'POST', body, keepalive: true }).catch(() => {});
    };
    setInterval(flush, 1000);
    addEventListener('pagehide', flush);
  }

  /* ================================================================ */
  /* Config                                                            */
  /* ================================================================ */

  const DEFAULTS = {
    barMode: 'keyboard', // keyboard (only while the phone keyboard is open) | touch | always | off
    // One row, no scrolling: only keys a phone keyboard (Gboard) doesn't have.
    rows: [(IS_MAC ? 'esc tab ctrl cmd alt shift' : 'esc tab ctrl alt shift') + ' undo home left down up right end'],
    arrows: false, // the separate 2-row arrow cluster (arrows are in the row now)
    keyHeight: 32,
    haptics: true,
    editorZoom: true, // pinch / Ctrl + wheel on the editor zooms its text
    zoomLevel: 0, // the editor's text zoom (steps of 10%), restored on load
    gestures: true,
    repeat: true,
    scrollSpeed: 1.5, // touch: how far the page moves for each px of the finger
    scrollGlide: 'normal', // how far a flick rolls on: off | short | normal | long
    wheelSpeed: 1, // mouse wheel and touchpad
    scrollFast: 5, // two fingers / Alt + wheel: times the normal speed
    scrollPrecise: 0.25, // hold, then drag / Ctrl+Alt + wheel: times the normal speed
    topShow: [], // phone top bar: buttons you put on it, …
    topHide: [], // … took off it, …
    topSeen: {}, // … and file buttons seen so far (name: on it by default?)
  };
  const STORE_KEY = 'thumbcode.config.v1';
  let cfg = load();

  function load() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { /* reset */ }
    // v3: on phones/tablets the key bar shows only while the keyboard is open
    if (!saved.v3) { if (saved.barMode === 'touch' || (IS_TOUCH && saved.barMode === 'always')) saved.barMode = 'keyboard'; saved.v3 = true; }
    // v4: the bar no longer shows without the keyboard (the usual reason to
    // switch it off), so switch it back on once.
    if (!saved.v4) { if (IS_TOUCH && saved.barMode === 'off') saved.barMode = 'keyboard'; saved.v4 = true; }
    // v5: a smaller one-row bar. Untouched old defaults move to the new ones;
    // rows you edited yourself stay.
    if (!saved.v5) {
      const OLD = [
        ['esc tab ctrl alt shift undo redo copy paste find palette menu', 'esc tab ctrl cmd alt shift undo redo copy paste find palette menu'],
        'kbd pad { } ( ) [ ] ; = " \' < > / \\ | & ! : , . _ - + * # $ % ` ~ ^ @ ? bksp enter',
      ];
      const r = saved.rows;
      if (!r || (r.length === 2 && OLD[0].includes(r[0]) && r[1] === OLD[1])) { delete saved.rows; delete saved.arrows; }
      if (saved.keyHeight === 40) delete saved.keyHeight;
      saved.v5 = true;
    }
    // v8: ☰ is in the status bar for good; undo, home and end take its place.
    // Rows you edited yourself only lose the ☰.
    if (!saved.v8) {
      if (saved.rows) {
        const old = /^esc tab ctrl (cmd )?alt shift (undo copy paste )?left down up right( menu)?$/;
        if (saved.rows.length === 1 && old.test(saved.rows[0])) delete saved.rows;
        else saved.rows = saved.rows.map((r) => r.split(/\s+/).filter((t) => t && t !== 'menu').join(' ')).filter(Boolean);
        if (saved.rows && !saved.rows.length) delete saved.rows;
      }
      saved.v8 = true;
    }
    return Object.assign({}, DEFAULTS, saved);
  }
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(cfg)); }

  /* ================================================================ */
  /* Viewport: keep Thumbcode above the key bar and the soft keyboard    */
  /* ================================================================ */

  let reserved = 0; // px at the bottom taken by the key bar
  const ihDesc = Object.getOwnPropertyDescriptor(window, 'innerHeight') ||
    Object.getOwnPropertyDescriptor(Window.prototype, 'innerHeight');
  const vv = window.visualViewport;
  const vvDesc = vv && Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height');

  const realInnerHeight = () => (ihDesc && ihDesc.get ? ihDesc.get.call(window) : document.documentElement.clientHeight);
  const realVVHeight = () => (vvDesc ? vvDesc.get.call(vv) : realInnerHeight());

  try {
    Object.defineProperty(window, 'innerHeight', {
      configurable: true, enumerable: true,
      get() { return Math.max(120, realInnerHeight() - reserved); },
    });
  } catch (e) { console.warn('[thumbcode] cannot patch innerHeight', e); }
  if (vv && vvDesc) {
    // iOS: Thumbcode sizes the workbench from visualViewport.
    try {
      Object.defineProperty(vv, 'height', {
        configurable: true, enumerable: true,
        get() { return Math.max(120, realVVHeight() - reserved); },
      });
    } catch (e) { console.warn('[thumbcode] cannot patch visualViewport', e); }
  }

  let ownResize = false;
  function relayout() {
    ownResize = true;
    window.dispatchEvent(new Event('resize'));
    ownResize = false;
  }

  // VS Code's menu bar (File/Edit… at the top of the Files drawer on phones)
  // closes its open menu on every window resize. Opening it takes focus from
  // the text field, the phone keyboard slides down, the page resizes, and the
  // menu shut as soon as it opened. VS Code already skips that on iPhones; this
  // does the same on every touch screen, for that one listener only: the
  // layout still gets every resize. (mobile.js runs before VS Code, so its
  // listener can be recognised as it's added: a short resize handler that
  // blurs the menu bar unless pointer events are on.)
  if (IS_TOUCH) {
    const wrapped = new WeakMap();
    const isMenubarClose = (fn) => {
      if (typeof fn !== 'function') return false;
      const src = Function.prototype.toString.call(fn);
      return src.length < 160 && src.includes('pointerEvents') && src.includes('.blur()');
    };
    const origAdd = window.addEventListener;
    const origRemove = window.removeEventListener;
    window.addEventListener = function (type, fn, opts) {
      if (type === 'resize' && isMenubarClose(fn)) {
        if (!wrapped.has(fn)) {
          wrapped.set(fn, function (e) {
            if (document.querySelector('.menubar-menu-button.open')) { trace('menu bar kept open on resize'); return; }
            return fn.call(this, e);
          });
        }
        return origAdd.call(this, type, wrapped.get(fn), opts);
      }
      return origAdd.call(this, type, fn, opts);
    };
    window.removeEventListener = function (type, fn, opts) {
      return origRemove.call(this, type, (type === 'resize' && wrapped.get(fn)) || fn, opts);
    };
  }

  let baseline = realVVHeight();
  let noFieldSince = 0;
  let lastOrientation = screen.orientation ? screen.orientation.type : window.orientation;
  // The page asks the browser to shrink itself above the on-screen keyboard
  // (interactive-widget=resizes-content, set by server.js), so the key bar,
  // sitting at the bottom of the page, lands right on top of the keyboard.
  // (The VirtualKeyboard API's overlay mode is NOT used: Brave reports keyboard
  // numbers that don't match the screen, which left a blank band.)
  // The phone keyboard can only be up while a text field has focus. With no
  // field focused it is certainly down, so re-measure the full height then.
  // (A stale full height, e.g. measured while the address bar was hidden,
  // would otherwise look like an open keyboard.)
  // The focused field can also be inside a webview (Claude Code's chat box):
  // look into the frame, or the open keyboard would count as the full height,
  // and the key bar would stay away until the keyboard closes.
  let lastScreenH = screen.height;
  // A drop in height bigger than this is the keyboard. (Less with the phone on
  // its side, where the keyboard is low.)
  const kbMin = (full) => Math.min(150, full * 0.3);
  function keyboardOpen() {
    const o = screen.orientation ? screen.orientation.type : window.orientation;
    const h = realVVHeight();
    if (o !== lastOrientation) {
      // Turned, maybe with the keyboard up: the full height is the new screen
      // height less what the browser took before (address bar, system bars).
      lastOrientation = o;
      baseline = screen.height !== lastScreenH ? Math.max(h, screen.height - Math.max(0, lastScreenH - baseline)) : h;
      lastScreenH = screen.height;
      noFieldSince = 0;
    }
    const el = deepActive();
    if (IS_TOUCH && el && el.tagName === 'IFRAME') return baseline - h > kbMin(baseline); // another site's page: can't tell
    if (!IS_TOUCH || !isEditable(el) || (inOwnUi(el) && el !== catcher)) {
      // But the keyboard takes a moment to slide away (and with the lock
      // open it stays): a keyboard-sized drop only counts as the new full
      // height once no field has had focus for a while. Small changes (the
      // address bar) count at once.
      const now = Date.now();
      if (!noFieldSince) noFieldSince = now;
      if (h >= baseline - kbMin(baseline) || now - noFieldSince > 1500) baseline = h;
      return false;
    }
    noFieldSince = 0;
    if (h > baseline) baseline = h;
    return baseline - h > kbMin(baseline);
  }

  /* ================================================================ */
  /* Key synthesis                                                     */
  /* ================================================================ */

  const OWN = new WeakSet(); // events we created; our interceptors ignore them
  const SPECIAL = {
    Escape: ['Escape', 27], Tab: ['Tab', 9], Enter: ['Enter', 13], Backspace: ['Backspace', 8],
    Delete: ['Delete', 46], ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38],
    ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40], Home: ['Home', 36], End: ['End', 35],
    PageUp: ['PageUp', 33], PageDown: ['PageDown', 34], Insert: ['Insert', 45], ' ': ['Space', 32],
  };
  for (let i = 1; i <= 12; i++) SPECIAL['F' + i] = ['F' + i, 111 + i];
  const PUNCT = {
    '`': ['Backquote', 192, '~'], '-': ['Minus', 189, '_'], '=': ['Equal', 187, '+'],
    '[': ['BracketLeft', 219, '{'], ']': ['BracketRight', 221, '}'], '\\': ['Backslash', 220, '|'],
    ';': ['Semicolon', 186, ':'], "'": ['Quote', 222, '"'], ',': ['Comma', 188, '<'],
    '.': ['Period', 190, '>'], '/': ['Slash', 191, '?'],
  };
  const SHIFTED = {};
  for (const [base, [, , up]] of Object.entries(PUNCT)) SHIFTED[up] = base;
  ')!@#$%^&*('.split('').forEach((c, i) => { SHIFTED[c] = String(i); });

  // -> { key, code, keyCode, shift }
  function keyInfo(key) {
    if (SPECIAL[key]) return { key, code: SPECIAL[key][0], keyCode: SPECIAL[key][1], shift: false };
    if (/^[a-z]$/i.test(key)) {
      const up = key.toUpperCase();
      return { key, code: 'Key' + up, keyCode: up.charCodeAt(0), shift: key !== key.toLowerCase() };
    }
    if (/^[0-9]$/.test(key)) return { key, code: 'Digit' + key, keyCode: 48 + Number(key), shift: false };
    if (PUNCT[key]) return { key, code: PUNCT[key][0], keyCode: PUNCT[key][1], shift: false };
    if (SHIFTED[key] !== undefined) {
      const b = keyInfo(SHIFTED[key]);
      return { key, code: b.code, keyCode: b.keyCode, shift: true };
    }
    return { key, code: '', keyCode: 0, shift: false };
  }

  function makeKeyEvent(type, init, keyCode) {
    const e = new KeyboardEvent(type, init);
    try {
      Object.defineProperty(e, 'keyCode', { get: () => keyCode });
      Object.defineProperty(e, 'which', { get: () => keyCode });
    } catch { /* ignore */ }
    OWN.add(e);
    return e;
  }

  // Where keys and text go: the focused element, also inside a webview. With
  // nothing focused (or one of our own buttons), the field you were last in.
  function target() {
    const el = deepActive();
    if (el && el !== document.body && !inOwnUi(el)) return el;
    return (lastEditable && lastEditable.isConnected && lastEditable) || document.body;
  }

  // spec: { key, ctrl, alt, shift, meta }. Returns true if someone handled it.
  function sendKey(spec, to) {
    const info = keyInfo(spec.key);
    const shift = !!(spec.shift || info.shift);
    let key = info.key;
    if (/^[a-z]$/i.test(key)) key = shift ? key.toUpperCase() : key.toLowerCase();
    const init = {
      key, code: info.code, bubbles: true, cancelable: true, composed: true, view: window,
      ctrlKey: !!spec.ctrl, altKey: !!spec.alt, shiftKey: shift, metaKey: !!spec.meta,
    };
    const el = to || target();
    const down = makeKeyEvent('keydown', init, info.keyCode);
    el.dispatchEvent(down);
    el.dispatchEvent(makeKeyEvent('keyup', init, info.keyCode));
    return down.defaultPrevented;
  }

  // 'mod+shift+z' -> spec. "mod" is Cmd on Mac keybindings, Ctrl elsewhere.
  function parseCombo(combo) {
    const parts = combo.split('+');
    let key = parts.pop();
    if (key === '' ) key = '+';
    if (key === 'space') key = ' ';
    const spec = { key };
    for (const p of parts) {
      if (p === 'mod') spec[IS_MAC ? 'meta' : 'ctrl'] = true;
      else if (p === 'cmd') spec.meta = true;
      else spec[p] = true;
    }
    return spec;
  }

  function isEditable(el) {
    return !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|range)$/.test(el.type)) || el.isContentEditable || !!el.editContext);
  }

  function insertText(text) {
    const el = target();
    if (el && el.editContext) {
      // Monaco's EditContext mode: feed it a textupdate like the browser would.
      try {
        const ec = el.editContext;
        const s = ec.selectionStart, e = ec.selectionEnd, end = s + text.length;
        ec.updateText(s, e, text);
        ec.updateSelection(end, end);
        ec.dispatchEvent(new TextUpdateEvent('textupdate', {
          updateRangeStart: s, updateRangeEnd: e, text, selectionStart: end, selectionEnd: end,
        }));
        return true;
      } catch (err) { console.warn('[thumbcode] editContext insert failed', err); }
    }
    if (isEditable(el)) {
      if (deepActive() !== el) el.focus({ preventScroll: true });
      if (el.ownerDocument.execCommand('insertText', false, text)) return true;
    }
    for (const ch of text) sendKey({ key: ch });
    return false;
  }

  // Keys that need a fallback when no keybinding consumed them (plain inputs etc.).
  function pressKey(spec) {
    if (sendKey(spec)) return;
    if (spec.ctrl || spec.alt || spec.meta) return;
    const el = target();
    if (!isEditable(el)) return;
    switch (spec.key) {
      case 'Enter': insertText('\n'); break;
      case 'Tab': if (el.tagName === 'TEXTAREA') insertText('\t'); break;
      case 'Backspace': el.ownerDocument.execCommand('delete'); break;
      case 'Delete': el.ownerDocument.execCommand('forwardDelete'); break;
      case 'ArrowLeft': case 'ArrowRight': case 'Home': case 'End':
        if (typeof el.selectionStart === 'number') { moveCaret(el, spec.key, spec.shift); break; }
        // falls through (a rich text box, such as a chat box)
      case 'ArrowUp': case 'ArrowDown': {
        const [dir, unit] = { ArrowLeft: ['backward', 'character'], ArrowRight: ['forward', 'character'], ArrowUp: ['backward', 'line'], ArrowDown: ['forward', 'line'], Home: ['backward', 'lineboundary'], End: ['forward', 'lineboundary'] }[spec.key];
        el.ownerDocument.getSelection()?.modify?.(spec.shift ? 'extend' : 'move', dir, unit);
        break;
      }
    }
  }

  function moveCaret(el, key, extend) {
    const len = el.value.length;
    let { selectionStart: s, selectionEnd: e, selectionDirection: d } = el;
    let focus = d === 'backward' ? s : e;
    const anchor = d === 'backward' ? e : s;
    if (key === 'ArrowLeft') focus = Math.max(0, (extend || s === e ? focus : s) - (extend || s === e ? 1 : 0));
    else if (key === 'ArrowRight') focus = Math.min(len, (extend || s === e ? focus : e) + (extend || s === e ? 1 : 0));
    else if (key === 'Home') focus = 0;
    else if (key === 'End') focus = len;
    if (extend) el.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? 'backward' : 'forward');
    else el.setSelectionRange(focus, focus);
  }

  /* ================================================================ */
  /* Sticky modifiers                                                  */
  /* ================================================================ */

  const mods = { ctrl: 0, alt: 0, shift: 0, meta: 0 }; // 0 off, 1 one-shot, 2 locked
  const anyMod = () => mods.ctrl || mods.alt || mods.shift || mods.meta;
  const modSpec = () => ({ ctrl: !!mods.ctrl, alt: !!mods.alt, shift: !!mods.shift, meta: !!mods.meta });
  function consumeMods() {
    let changed = false;
    for (const k in mods) if (mods[k] === 1) { mods[k] = 0; changed = true; }
    if (changed) renderMods();
  }
  function cycleMod(m) {
    mods[m] = (mods[m] + 1) % 3;
    renderMods();
  }
  function renderMods() {
    document.querySelectorAll('.pk-key[data-mod]').forEach((b) => {
      const s = mods[b.dataset.mod];
      b.classList.toggle('armed', s === 1);
      b.classList.toggle('locked', s === 2);
    });
  }

  // A shortcut made with the sticky keys. Copy, cut and paste belong to the
  // browser, which ignores keys that come from a script: do them ourselves. In
  // the terminal Ctrl+C stays "interrupt" unless something is selected, and
  // Ctrl+X is the program's.
  function sendShortcut(spec) {
    const k = (spec.ctrl || spec.meta) && !spec.alt && spec.key.toLowerCase();
    const term = inTerminal(target());
    if (k === 'v' && (term || !spec.shift)) { paste(); return; }
    if (k === 'c' && (term ? spec.shift || sel?.text || selectedText() : !spec.shift)) { clip('copy'); return; }
    if (k === 'x' && !term && !spec.shift) { clip('cut'); return; }
    sendKey(spec);
  }

  // Soft keyboard letters (+ sticky Ctrl/Alt) => real shortcuts, e.g. Ctrl then
  // "c". (Also attached inside webviews, see guardFrames.)
  function stickyInput(e) {
    if (!(mods.ctrl || mods.alt || mods.meta) || inOwnUi(e.target)) return;
    if (e.data && e.data.length >= 1 && /^insert(Text|CompositionText)$/.test(e.inputType)) {
      const ch = e.data.slice(-1);
      if (e.cancelable) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const spec = Object.assign(modSpec(), { key: ch });
        consumeMods();
        sendShortcut(spec);
      } else {
        // Composition (e.g. Gboard suggestions): let the letter land, then remove it.
        const spec = Object.assign(modSpec(), { key: ch });
        consumeMods();
        const el = e.target;
        setTimeout(() => {
          try { el.blur(); el.focus({ preventScroll: true }); } catch { /* ignore */ }
          sendKey({ key: 'Backspace' });
          sendShortcut(spec);
        }, 0);
      }
    }
  }
  document.addEventListener('beforeinput', stickyInput, true);

  // Hardware keyboard + sticky modifiers.
  document.addEventListener('keydown', (e) => {
    if (OWN.has(e) || !anyMod() || inOwnUi(e.target)) return;
    if (e.key === 'Unidentified' || e.keyCode === 229 || /^(Control|Alt|Shift|Meta)$/.test(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    sendShortcut({
      key: e.key, ctrl: e.ctrlKey || !!mods.ctrl, alt: e.altKey || !!mods.alt,
      shift: e.shiftKey || !!mods.shift, meta: e.metaKey || !!mods.meta,
    });
    consumeMods();
  }, true);

  /* ================================================================ */
  /* Actions                                                           */
  /* ================================================================ */

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, timeout = 1500) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { const v = fn(); if (v) return v; await sleep(30); }
    return null;
  }

  // Runs any command by its palette title (for commands with no default shortcut).
  async function runPalette(title, submit = true) {
    sendKey({ key: 'F1' });
    const input = await waitFor(() => {
      const el = document.activeElement;
      return el && el.tagName === 'INPUT' && el.closest('.quick-input-widget') ? el : null;
    });
    if (!input) return toast('Command palette did not open');
    if (title) insertText(title);
    if (!submit) return;
    await sleep(300);
    sendKey({ key: 'Enter' });
  }

  function combo(c) { sendKey(parseCombo(c)); }
  // A workbench-wide shortcut (toggle side bar, …) sent to a neutral part of
  // Thumbcode, not to what has focus: the terminal or a text box would otherwise
  // take the key (Ctrl+B in a terminal goes to the shell). Focus stays put.
  function wbCombo(c) {
    const el = document.querySelector('.monaco-workbench .part.statusbar') || document.querySelector('.monaco-workbench') || document.body;
    sendKey(parseCombo(c), el);
  }

  const inTerminal = (el) => !!(el && el.closest && el.closest('.xterm'));

  // The selected text of a field, the editor or the terminal, '' if none.
  // The editor and the terminal keep their own selection: they are asked with
  // a "copy" event that has its own clipboard. (With nothing selected the
  // editor gives the whole line, like Ctrl+C does.)
  function selectedText(el = target()) {
    if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && !el.closest('.monaco-editor, .xterm')) {
      try { return el.value.slice(el.selectionStart, el.selectionEnd); } catch { return ''; }
    }
    if (el.closest && el.closest('.monaco-editor, .xterm')) {
      const dt = new DataTransfer();
      el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
      return dt.getData('text/plain');
    }
    return String(el.ownerDocument.getSelection() || '');
  }

  async function writeClipboard(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* no HTTPS, or not allowed */ }
    let done = false;
    const give = (e) => { e.clipboardData.setData('text/plain', text); e.preventDefault(); e.stopImmediatePropagation(); done = true; };
    // Browsers only run "copy" with a selection, or if beforecopy asks for it.
    const allow = (e) => e.preventDefault();
    window.addEventListener('beforecopy', allow, true);
    window.addEventListener('copy', give, true);
    try { if (!document.execCommand('copy')) done = false; } catch { done = false; } finally {
      window.removeEventListener('beforecopy', allow, true);
      window.removeEventListener('copy', give, true);
    }
    return done;
  }

  // With text selected by touch (sel), that text is meant, as it was when it was
  // selected: a program in the terminal may have redrawn or dropped the
  // selection since, and the clipboard would silently keep the previous copy.
  async function clip(kind, el = sel ? sel.field : target()) {
    const text = (sel && sel.field === el && sel.text) || selectedText(el);
    if (sel) hideSel();
    if (!text) return toast('Nothing selected');
    if (!await writeClipboard(text)) return toast('Could not copy: the browser blocked the clipboard');
    if (kind === 'cut' && !inTerminal(el)) {
      if (el.closest('.monaco-editor')) el.dispatchEvent(new ClipboardEvent('cut', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }));
      else el.ownerDocument.execCommand('delete');
    }
    toast(kind === 'cut' ? 'Cut' : 'Copied');
  }

  async function paste(el = sel ? sel.field : target()) {
    if (sel) hideSel();
    let text;
    try { text = await navigator.clipboard.readText(); } catch { return pasteBox(el); }
    if (text) pasteInto(el, text); else toast('The clipboard has no text');
  }
  function pasteInto(el, text) {
    if (!el.isConnected) el = target();
    const ev = new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    ev.clipboardData.setData('text/plain', text);
    el.dispatchEvent(ev);
    // The terminal takes the text without saying so; inserting it as well
    // would paste twice.
    if (ev.defaultPrevented || inTerminal(el)) return;
    if (deepActive() !== el && isEditable(el)) el.focus({ preventScroll: true });
    insertText(text);
  }
  // The browser won't let the page read the clipboard (no HTTPS, or not
  // allowed): the phone's own Paste still works in a text box.
  function pasteBox(el) {
    document.getElementById('tc-paste')?.remove();
    const close = () => box.remove();
    const area = h('textarea', { class: 'pk-input', rows: 3, placeholder: 'Long-press here, then Paste' });
    const box = h('div', { id: 'tc-paste', class: 'tc-ui pk-modal' }, h('div', { class: 'pk-modal-card' },
      h('div', { class: 'pk-modal-head' }, h('b', {}, 'Paste'), h('button', { class: 'pk-btn pk-ghost', onclick: close }, '✕')),
      h('div', { class: 'pk-modal-body' }, area,
        h('p', { class: 'pk-help' }, 'To paste with one tap, allow clipboard access for this site in the browser (it needs HTTPS).'))));
    area.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = e.clipboardData.getData('text/plain');
      close();
      if (el.isConnected) el.focus({ preventScroll: true });
      if (text) pasteInto(el, text);
    });
    document.body.append(box);
    area.focus();
  }

  let lastEditable = null;
  document.addEventListener('focusin', (e) => {
    if (isEditable(e.target) && !inOwnUi(e.target)) lastEditable = e.target;
  }, true);

  function toggleKeyboard() {
    const el = deepActive(); // (also inside a webview, e.g. Claude Code's box)
    if (kbOpen && isEditable(el)) { el.blur(); return; }
    showKeyboard();
  }

  function showKeyboard() {
    const visible = (e) => e && e.isConnected && !inOwnUi(e) && e.getClientRects().length > 0 && !e.readOnly && !e.disabled;
    const pick = (sel) => [...document.querySelectorAll(sel)].find(visible);
    const EDIT = '.monaco-editor .native-edit-context, .monaco-editor textarea.inputarea';
    loud();
    // A drawer covers the file: type in the drawer, not in what's behind it.
    const drawer = isPhone() && (sidebarOpen() || auxOpen()) && document.querySelector(PARTS[sidebarOpen() ? 'left' : 'right']);
    const t = (drawer && ((visible(lastEditable) && drawer.contains(lastEditable) && lastEditable) || panelField(drawer) || keyboardCatcher())) ||
      (visible(lastEditable) && lastEditable) ||
      pick(`.monaco-editor.focused .native-edit-context, .monaco-editor.focused textarea.inputarea`) ||
      pick(`.part.editor ${EDIT.replace(', ', ', .part.editor ')}`) ||   // an open file
      pick('.xterm-helper-textarea') ||                                   // a terminal
      pick(`${EDIT}, .monaco-workbench input:not([type=checkbox]):not([type=radio]), .monaco-workbench textarea`) || // chat, search, …
      keyboardCatcher(); // nothing to type into on screen: the keyboard still opens; tap a field to type there
    // Already focused but the keyboard was swiped away: re-focus to bring it
    // back. Not while it's open: blur + focus would close and reopen it.
    trace('showKeyboard target', tlbl(t), 'active', tlbl(document.activeElement), 'kbOpen?', keyboardOpen());
    if (deepActive() === t) { if (keyboardOpen()) return; trace('  -> blur+refocus'); t.blur(); }
    t.focus({ preventScroll: true });
  }

  /* ⌨ button: tap = show/hide the keyboard. Double-tap = lock it as it is:
   *  - locked closed: tapping into files, the terminal or text boxes does not
   *    bring the keyboard up (fields get inputmode="none"; a hardware keyboard
   *    still types)
   *  - locked open: the keyboard comes back after every tap elsewhere
   * A single tap unlocks and toggles. The lock is remembered (per device). */
  // A tap waits a moment for a possible second tap, so a double-tap never
  // flips the keyboard first: it only locks the state it is in right now.
  const DOUBLE_TAP_MS = 300;
  let kbTapTimer = null;
  function kbButtonTap() {
    if (cfg.kbLock) { // locked: one tap unlocks and toggles, no need to wait
      const was = cfg.kbLock;
      clearTimeout(kbTapTimer); kbTapTimer = null;
      setKbLock(null);
      if (was === 'closed') showKeyboard(); else { const el = deepActive(); if (isEditable(el)) el.blur(); }
      toast('Keyboard unlocked');
      return;
    }
    if (kbTapTimer) { // second tap: lock as it is now
      clearTimeout(kbTapTimer); kbTapTimer = null;
      setKbLock(kbOpen ? 'open' : 'closed');
      toast(kbOpen ? 'Keyboard locked open (tap ⌨ to unlock)' : 'Keyboard locked closed (tap ⌨ to unlock)');
      return;
    }
    kbTapTimer = setTimeout(() => { kbTapTimer = null; toggleKeyboard(); setTimeout(update, 400); }, DOUBLE_TAP_MS);
  }

  // Selecting text and scrolling put focus in the editor or terminal. If the
  // phone keyboard is down it stays down: the field is marked for that (quiet)
  // until you really tap into it, or tap ⌨.
  let quietEl = null;
  function quiet(el) {
    if (!el || cfg.kbLock || !IS_TOUCH || keyboardOpen() || quietEl === el) return;
    loud();
    if (document.activeElement === el) el.blur();
    noKeyboard(el);
    quietEl = el;
  }
  function loud() {
    const el = quietEl;
    quietEl = null;
    if (!el || el.dataset.pkIm === undefined || cfg.kbLock === 'closed') return;
    if (el.dataset.pkIm) el.setAttribute('inputmode', el.dataset.pkIm); else el.removeAttribute('inputmode');
    delete el.dataset.pkIm;
    noKbEls.delete(el);
  }

  const noKbEls = new Set(); // every field we changed, also inside webview frames
  function noKeyboard(el) {
    if (!el || !isEditable(el) || el.dataset.pkIm !== undefined) return;
    el.dataset.pkIm = el.getAttribute('inputmode') || '';
    el.setAttribute('inputmode', 'none');
    noKbEls.add(el);
  }
  // The focused element, looking inside (same-origin) frames such as webviews.
  function deepActive() {
    let el = document.activeElement;
    try { while (el && el.tagName === 'IFRAME' && el.contentDocument) el = el.contentDocument.activeElement; } catch { /* cross-origin */ }
    return el;
  }
  function setKbLock(mode) {
    trace('setKbLock', mode);
    cfg.kbLock = mode; save();
    for (const el of [...noKbEls, ...document.querySelectorAll('[data-pk-im]')]) {
      if (el.dataset.pkIm === undefined) continue;
      if (el.dataset.pkIm) el.setAttribute('inputmode', el.dataset.pkIm); else el.removeAttribute('inputmode');
      delete el.dataset.pkIm;
    }
    noKbEls.clear();
    if (mode === 'closed') {
      const el = deepActive();
      if (isEditable(el) && !inOwnUi(el)) { noKeyboard(el); el.blur(); el.focus({ preventScroll: true }); } // keep the cursor, drop the keyboard
    }
    if (kbFab) {
      kbFab.classList.toggle('locked', !!mode);
      kbFab.classList.toggle('locked-open', mode === 'open');
      kbFab.classList.toggle('locked-closed', mode === 'closed');
    }
  }
  function setupKbLock() {
    if (TRACE) {
      for (const t of ['pointerdown', 'click']) document.addEventListener(t, (e) => trace(t, tlbl(e.target)), true);
      document.addEventListener('focusin', (e) => trace('focusin ', tlbl(e.target), 'from', tlbl(e.relatedTarget)), true);
      document.addEventListener('focusout', (e) => trace('focusout', tlbl(e.target), 'to', tlbl(e.relatedTarget)), true);
      document.addEventListener('visibilitychange', () => trace('visibility', document.visibilityState));
      let lastH = 0;
      const vvTrace = () => {
        const h = Math.round(realVVHeight());
        if (h === lastH) return;
        lastH = h;
        trace('height', h, 'inner', Math.round(realInnerHeight()), 'baseline', Math.round(baseline), 'keyboardOpen', keyboardOpen(), 'active', tlbl(document.activeElement));
      };
      if (vv) vv.addEventListener('resize', vvTrace);
      addEventListener('resize', vvTrace);
      trace('kbLock at start', cfg.kbLock);
    }
    document.addEventListener('focusin', (e) => { if (cfg.kbLock === 'closed' && !inOwnUi(e.target)) noKeyboard(e.target); }, true);
    // Locked open: browsers only open the keyboard during a tap, so re-open it
    // right after each tap that left it closed.
    // Wait until Thumbcode has settled where focus goes (a tap that opens the
    // Command Palette, Find or a chat box focuses its own field a moment
    // later): acting right away would focus something else first, and the
    // keyboard would close and reopen (flicker). Only if nothing typeable has
    // focus by then (also inside webviews) is the keyboard brought back.
    let reopenTimer = 0;
    document.addEventListener('click', (e) => {
      if (cfg.kbLock !== 'open' || inOwnUi(e.target)) return;
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => {
        trace('lock check 350ms: active', tlbl(deepActive()));
        if (cfg.kbLock !== 'open' || isEditable(deepActive())) return;
        // A menu (File/Edit…, right-click) has focus: it closes when it loses
        // it. The keyboard comes back with the next tap once it's closed.
        const a = document.activeElement;
        if (a && a.closest && a.closest('.menubar, .monaco-menu-container, .context-view')) return;
        showKeyboard();
      }, 350);
    });
    // Locked open, fully stable: tapping navigation (Files drawer, side
    // bar, tabs, title bar, status bar) moves focus off the text field, and
    // the phone hides its keyboard until the lock brings it back (flicker).
    // So focus goes straight back to the field you were typing in, in the
    // same moment, before the phone reacts; the tap itself still works.
    // Menus, dialogs, pickers, other text boxes and webviews are left alone.
    const origFocus = HTMLElement.prototype.focus;
    const NAV = '.part.sidebar, .part.auxiliarybar, .part.activitybar, .part.titlebar, .part.statusbar, .part.banner, .part.editor .title, .part.panel > .composite.title';
    // (.menubar: VS Code's File/Edit/… menu. A menu only stays open while it has focus, so it gets it; the
    // keyboard comes back once you pick an item or tap away.)
    const KEEP_FOCUS_OUT = '.menubar, .monaco-menu-container, .context-view, .quick-input-widget, .monaco-dialog-box, .notifications-toasts, .notifications-center, .monaco-hover, .find-widget, .rename-box, .webview, iframe';
    // Switching tabs or files swaps the editor's hidden text box, so focus
    // can sit on the page for a moment: that still counts as "typing".
    let typedAt = 0;
    document.addEventListener('focusout', (e) => { if (isEditable(e.target) && !inOwnUi(e.target)) typedAt = Date.now(); }, true);
    const typing = () => { const a = document.activeElement; return (isEditable(a) && (!inOwnUi(a) || a === catcher)) || ((!a || a === document.body) && Date.now() - typedAt < 700); };
    // The field to keep typing in: the last one, or the active editor's.
    const shown = (e) => e && e.isConnected && e.getClientRects().length > 0;
    function refocusTyping() {
      const a = document.activeElement;
      trace('refocusTyping from', tlbl(a));
      if (isEditable(a) && a !== catcher) return;
      const t = (shown(lastEditable) && lastEditable) ||
        [...document.querySelectorAll('.part.editor .editor-group-container.active .monaco-editor :is(.native-edit-context, textarea.inputarea)')].find(shown);
      if (t) origFocus.call(t, { preventScroll: true });
    }
    // Should focus stay in the text field instead of moving to el?
    const hold = (el) => {
      if (cfg.kbLock !== 'open' || !el || !el.closest || isEditable(el) || inOwnUi(el) || el.tagName === 'IFRAME') return false;
      if (!el.closest(NAV) || el.closest(KEEP_FOCUS_OUT)) return false;
      return el !== document.activeElement && typing();
    };
    // Dialogs (errors such as "the workbench failed to connect", confirms)
    // put focus on their buttons, which closes the keyboard, and pull focus
    // back if it leaves. So focus never goes to a dialog's buttons: our
    // stand-in field takes it, the keyboard stays up, and taps on the buttons
    // still work. A dialog's own text box is focused as usual. When the
    // dialog closes, focus goes back to where you were typing.
    const DIALOG = '.monaco-dialog-box, .monaco-dialog-modal-block';
    const dialogHold = (el) => cfg.kbLock === 'open' && el && el.closest && !isEditable(el) && !inOwnUi(el) && !!el.closest(DIALOG);
    let dialogWatch = 0;
    function keepUpInDialog() {
      trace('keepUpInDialog');
      if (document.activeElement !== catcher) origFocus.call(keyboardCatcher(), { preventScroll: true });
      watchDialog();
    }
    function watchDialog() {
      clearInterval(dialogWatch);
      dialogWatch = setInterval(() => {
        if (document.querySelector('.monaco-dialog-box')) return;
        clearInterval(dialogWatch);
        if (cfg.kbLock === 'open' && (document.activeElement === catcher || document.activeElement === document.body)) refocusTyping();
      }, 250);
    }
    document.addEventListener('mousedown', (e) => { if (dialogHold(e.target)) e.preventDefault(); }, true);
    // Pickers (Go to File, Command Palette, quick picks): tapping a result
    // moves focus from the search box to the list for an instant before the
    // file opens, and the phone drops the keyboard. Focus stays in the box;
    // the tap still picks the result.
    const PICK_LIST = '.quick-input-widget .monaco-list';
    const pickHold = (el) => cfg.kbLock === 'open' && el && el.closest && !isEditable(el) && !!el.closest(PICK_LIST) && isEditable(document.activeElement);
    document.addEventListener('mousedown', (e) => { if (pickHold(e.target)) { trace('kept focus in picker box'); e.preventDefault(); } }, true);
    document.addEventListener('focusin', (e) => { if (dialogHold(e.target)) keepUpInDialog(); }, true);
    // 1. Thumbcode moving focus itself (a tapped list row, tab, view): skipped.
    HTMLElement.prototype.focus = function (opts) {
      if (dialogHold(this)) { keepUpInDialog(); return undefined; }
      if (pickHold(this)) { trace('held focus() to picker list'); return undefined; }
      if (hold(this)) {
        trace('held focus() to', tlbl(this));
        if (!isEditable(document.activeElement)) { refocusTyping(); setTimeout(refocusTyping, 0); requestAnimationFrame(refocusTyping); }
        return undefined;
      }
      return origFocus.call(this, opts);
    };
    // 2. The browser focusing what was tapped or clicked: prevented. The tap
    //    or click itself still happens.
    document.addEventListener('mousedown', (e) => { if (hold(e.target)) e.preventDefault(); }, true);
    // 3. Focus dropping into nothing (Thumbcode reloading the editor when a
    //    file opens, a text box going away): caught the same instant by our
    //    invisible stand-in field, which keeps the keyboard up, and handed to
    //    the editor once it's back.
    document.addEventListener('focusout', (e) => {
      if (cfg.kbLock !== 'open' || !isEditable(e.target) || e.target === catcher) return;
      const to = e.relatedTarget;
      if (to && (isEditable(to) || to.tagName === 'IFRAME' || (to.closest && to.closest(KEEP_FOCUS_OUT)))) return;
      queueMicrotask(() => {
        const a = document.activeElement;
        if (a && a !== document.body) return;
        origFocus.call(keyboardCatcher(), { preventScroll: true });
        for (const ms of [120, 300, 700]) setTimeout(() => { if (document.activeElement === catcher) refocusTyping(); }, ms);
      });
    }, true);
    // 4. Anything else that got through: focus goes straight back.
    document.addEventListener('focusin', (e) => {
      if (cfg.kbLock !== 'open') return;
      const t = e.target;
      if (!t || !t.closest || isEditable(t) || inOwnUi(t) || t.tagName === 'IFRAME') return;
      if (!t.closest(NAV) || t.closest(KEEP_FOCUS_OUT)) return;
      refocusTyping();
    }, true);
    if (cfg.kbLock) setKbLock(cfg.kbLock);
    // Webviews (Claude Code's chat box, other extension panels) are pages of
    // their own inside frames, which the listeners above don't see. They're
    // served from Thumbcode's own address, so the lock reaches into them too.
    setInterval(guardFrames, 1000);
  }

  const guardedDocs = new WeakSet();
  function guardFrames() {
    const visit = (doc, depth) => {
      if (!doc || depth > 3) return;
      if (doc !== document && !guardedDocs.has(doc)) {
        guardedDocs.add(doc);
        const lock = (e) => {
          if (cfg.kbLock !== 'closed') return;
          const t = e.target;
          const el = t && t.closest ? t.closest('textarea, input, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]') : null;
          if (el) noKeyboard(el); // before focus moves there, so the keyboard stays shut
        };
        doc.addEventListener('pointerdown', lock, true);
        doc.addEventListener('touchstart', lock, { capture: true, passive: true });
        doc.addEventListener('focusin', lock, true);
        // Focus moving inside the frame isn't seen from the page.
        for (const t of ['focusin', 'focusout']) doc.addEventListener(t, () => setTimeout(update, 350));
        doc.addEventListener('beforeinput', stickyInput, true);
      }
      for (const f of doc.querySelectorAll('iframe')) {
        let inner = null;
        try { inner = f.contentDocument; } catch { /* cross-origin: out of reach */ }
        visit(inner, depth + 1);
      }
    };
    visit(document, 0);
  }

  // An invisible field of our own, so the keyboard can open on any screen.
  let catcher = null;
  function keyboardCatcher() {
    if (catcher) return catcher;
    catcher = h('textarea', { id: 'pk-catcher', class: 'tc-ui', 'aria-label': 'Keyboard', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false' });
    catcher.addEventListener('input', () => { catcher.value = ''; toast('Tap a file, the terminal or a text box to type there'); });
    document.body.append(catcher);
    return catcher;
  }

  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => toast('Fullscreen not available'));
    else toast('Fullscreen not supported here — use "Add to Home Screen"');
  }

  /* Key registry. Any single character is also a valid token (types it). */
  const KEYS = {
    esc: { label: 'Esc', key: 'Escape' },
    tab: { label: '⇥', title: 'Tab', key: 'Tab', repeat: true },
    ctrl: { label: 'Ctrl', mod: 'ctrl' },
    alt: { label: 'Alt', mod: 'alt' },
    shift: { label: '⇧', title: 'Shift', mod: 'shift' },
    cmd: { label: '⌘', title: 'Cmd', mod: 'meta' },
    up: { label: '↑', key: 'ArrowUp', repeat: true },
    down: { label: '↓', key: 'ArrowDown', repeat: true },
    left: { label: '←', key: 'ArrowLeft', repeat: true },
    right: { label: '→', key: 'ArrowRight', repeat: true },
    home: { label: 'Home', title: 'Start of line', key: 'Home' },
    end: { label: 'End', title: 'End of line', key: 'End' },
    pgup: { label: 'PgUp', key: 'PageUp', repeat: true },
    pgdn: { label: 'PgDn', key: 'PageDown', repeat: true },
    bksp: { label: '⌫', title: 'Backspace', key: 'Backspace', repeat: true },
    del: { label: 'Del', key: 'Delete', repeat: true },
    enter: { label: '⏎', title: 'Enter', key: 'Enter', repeat: true },
    space: { label: '␣', title: 'Space', text: ' ', repeat: true },
    undo: { label: '↶', title: 'Undo (⇧ first: redo)', combo: 'mod+z', repeat: true },
    redo: { label: '↷', title: 'Redo', combo: 'mod+shift+z', repeat: true },
    copy: { label: 'Copy', icon: 'copy', run: () => clip('copy') },
    cut: { label: 'Cut', icon: 'screen-cut', run: () => clip('cut') },
    paste: { label: 'Paste', icon: 'clippy', run: () => paste() },
    selall: { label: 'All', title: 'Select all', combo: 'mod+a' },
    selline: { label: 'Line', title: 'Select line', combo: 'mod+l', repeat: true },
    selword: { label: 'Word', title: 'Add next occurrence', combo: 'mod+d', repeat: true },
    find: { label: 'Find', combo: 'mod+f' },
    replace: { label: 'Repl', title: 'Replace', combo: IS_MAC ? 'mod+alt+f' : 'mod+h' },
    palette: { label: '⌘P', title: 'Command palette', key: 'F1' },
    files: { label: 'Files', title: 'Go to file', combo: 'mod+p' },
    save: { label: 'Save', combo: 'mod+s' },
    comment: { label: '//', title: 'Toggle comment', combo: 'mod+/' },
    format: { label: 'Fmt', title: 'Format document', combo: IS_MAC ? 'shift+alt+f' : 'ctrl+shift+i' },
    suggest: { label: 'Sug', title: 'Trigger suggestions', combo: 'ctrl+space' },
    fix: { label: 'Fix', title: 'Quick fix', combo: 'mod+.' },
    def: { label: 'Def', title: 'Go to definition', key: 'F12' },
    rename: { label: 'Ren', title: 'Rename symbol', key: 'F2' },
    indent: { label: '→|', title: 'Indent', combo: 'mod+]', repeat: true },
    outdent: { label: '|←', title: 'Outdent', combo: 'mod+[', repeat: true },
    lineup: { label: '⇡L', title: 'Move line up', combo: 'alt+up', repeat: true },
    linedown: { label: '⇣L', title: 'Move line down', combo: 'alt+down', repeat: true },
    dupline: { label: 'Dup', title: 'Duplicate line', combo: 'shift+alt+down', repeat: true },
    term: { label: '>_', title: 'Toggle terminal', combo: 'ctrl+`' },
    side: { label: '▤', title: 'Toggle sidebar', combo: 'mod+b', wb: true },
    ctrlc: { label: '^C', title: 'Ctrl+C (interrupt)', combo: 'ctrl+c' },
    menu: { label: '☰', title: 'Thumbcode menu', run: () => openMenu() },
    kbd: { label: '⌨', title: 'Show / hide keyboard', run: toggleKeyboard },
    pad: { label: '✥', title: 'Drag to move the cursor (Shift to select)', pad: true },
  };
  for (let i = 1; i <= 12; i++) KEYS['f' + i] = { label: 'F' + i, key: 'F' + i };

  function resolveToken(tok) {
    if (KEYS[tok]) return KEYS[tok];
    if ([...tok].length === 1) return { label: tok, text: tok, repeat: true };
    return null;
  }

  function doKey(def) {
    if (def.mod) { cycleMod(def.mod); return; }
    if (def.run) { def.run(); consumeMods(); return; }
    if (def.combo) {
      const spec = parseCombo(def.combo);
      if (mods.shift) spec.shift = true; // ⇧ then undo = redo
      if (def.wb) wbCombo(def.combo); else sendKey(spec);
      consumeMods(); return;
    }
    if (def.key) { pressKey(Object.assign(modSpec(), { key: def.key })); consumeMods(); return; }
    if (def.text !== undefined) {
      if (mods.ctrl || mods.alt || mods.meta) sendShortcut(Object.assign(modSpec(), { key: def.text }));
      else insertText(def.text);
      consumeMods();
    }
  }

  function buzz() { if (cfg.haptics && navigator.vibrate) try { navigator.vibrate(8); } catch { /* ignore */ } }

  /* ================================================================ */
  /* UI helpers                                                        */
  /* ================================================================ */

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : String(kid));
    return el;
  }
  const inOwnUi = (el) => !!(el && el.closest && el.closest('.tc-ui'));

  // Taps on our buttons must not steal focus (that would close the keyboard).
  function keepFocus(el) {
    el.addEventListener('mousedown', (e) => e.preventDefault());
    return el;
  }

  let toastTimer;
  function toast(msg) {
    let t = document.getElementById('tc-toast');
    if (!t) { t = h('div', { id: 'tc-toast', class: 'tc-ui' }); document.body.append(t); }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
  }

  function syncTheme() {
    const wb = document.querySelector('.monaco-workbench');
    if (!wb) return;
    const cs = getComputedStyle(wb);
    const v = (name, fb) => (cs.getPropertyValue(name).trim() || fb);
    const root = document.documentElement.style;
    root.setProperty('--pk-bg', v('--vscode-sideBar-background', v('--vscode-editor-background', '#1e1e1e')));
    root.setProperty('--pk-fg', v('--vscode-foreground', '#ccc'));
    root.setProperty('--pk-key', v('--vscode-input-background', v('--vscode-editorWidget-background', '#2d2d2d')));
    root.setProperty('--pk-key-fg', v('--vscode-input-foreground', v('--vscode-foreground', '#ddd')));
    root.setProperty('--pk-accent', v('--vscode-button-background', '#0e639c'));
    root.setProperty('--pk-accent-fg', v('--vscode-button-foreground', '#fff'));
    root.setProperty('--pk-border', v('--vscode-panel-border', v('--vscode-widget-border', 'rgba(128,128,128,.35)')));
    root.setProperty('--pk-sheet', v('--vscode-editorWidget-background', v('--vscode-editor-background', '#252526')));
  }

  /* ================================================================ */
  /* Key bar                                                           */
  /* ================================================================ */

  let bar, kbOpen = false;

  function buildKey(tok) {
    const def = resolveToken(tok);
    if (!def) return null;
    const b = keepFocus(h('div', {
      class: 'pk-key' + (def.mod ? ' pk-mod' : '') + (def.pad ? ' pk-pad' : '') + (def.label.length > 2 && !def.icon ? ' pk-wide' : ''),
      role: 'button', title: def.title || def.label, 'aria-label': def.title || def.label,
      'data-mod': def.mod || false,
    }, def.icon ? h('span', { class: 'codicon codicon-' + def.icon }) : def.label));
    if (def.pad) { setupPad(b); return b; }

    let timer = null, repeated = false;
    const stop = () => { clearTimeout(timer); clearInterval(timer); timer = null; b.classList.remove('down'); };
    b.addEventListener('pointerdown', () => {
      repeated = false;
      b.classList.add('down');
      if (def.repeat && cfg.repeat) {
        timer = setTimeout(() => {
          repeated = true;
          doKey(def); buzz();
          timer = setInterval(() => doKey(def), 55);
        }, 380);
      }
    });
    b.addEventListener('pointerup', stop);
    b.addEventListener('pointercancel', stop);
    b.addEventListener('pointerleave', stop);
    b.addEventListener('click', () => {
      if (repeated) return;
      buzz();
      doKey(def);
    });
    return b;
  }

  // Trackpad key: drag horizontally/vertically to move the caret.
  function setupPad(b) {
    let sx = 0, sy = 0, active = false;
    b.addEventListener('pointerdown', (e) => {
      active = true; sx = e.clientX; sy = e.clientY;
      b.setPointerCapture(e.pointerId);
      b.classList.add('down');
    });
    b.addEventListener('pointermove', (e) => {
      if (!active) return;
      const STEP_X = 12, STEP_Y = 20;
      const extend = { shift: !!mods.shift, ctrl: false, alt: false, meta: false };
      while (e.clientX - sx > STEP_X) { sx += STEP_X; pressKey(Object.assign({ key: 'ArrowRight' }, extend)); }
      while (sx - e.clientX > STEP_X) { sx -= STEP_X; pressKey(Object.assign({ key: 'ArrowLeft' }, extend)); }
      while (e.clientY - sy > STEP_Y) { sy += STEP_Y; pressKey(Object.assign({ key: 'ArrowDown' }, extend)); }
      while (sy - e.clientY > STEP_Y) { sy -= STEP_Y; pressKey(Object.assign({ key: 'ArrowUp' }, extend)); }
    });
    const end = () => { if (active) { active = false; b.classList.remove('down'); consumeMods(); } };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
  }

  function buildBar() {
    if (bar) bar.remove();
    bar = h('div', { id: 'tc-bar', class: 'tc-ui', role: 'toolbar', 'aria-label': 'Extra keys' });
    bar.style.setProperty('--pk-h', cfg.keyHeight + 'px');
    const rows = h('div', { class: 'pk-rows' });
    for (const line of cfg.rows) {
      const row = h('div', { class: 'pk-row' });
      line.split(/\s+/).filter(Boolean).forEach((tok) => { const k = buildKey(tok); if (k) row.append(k); });
      rows.append(row);
    }
    bar.append(rows);
    if (cfg.arrows) {
      const grid = h('div', { class: 'pk-arrows' });
      ['pgup', 'up', 'pgdn', 'left', 'down', 'right'].forEach((t) => grid.append(buildKey(t)));
      if (cfg.rows.length === 1) grid.classList.add('single');
      bar.append(grid);
    }
    document.body.append(bar);
    renderMods();
    update();
  }

  let kbFab = null;
  function buildFab() {
    // ☰: the last item of Thumbcode's status bar, on phones and PCs with a touch
    // screen alike (other PCs don't get it). The status bar appears after us.
    if (IS_TOUCH) {
      const fab = keepFocus(h('div', { id: 'tc-fab', class: 'tc-ui', role: 'button', title: 'Thumbcode menu', onclick: () => openMenu() }, '☰'));
      // Thumbcode cancels touches on its status bar to make its own tap events,
      // so a finger would never click ☰: keep them from reaching it.
      for (const t of ['touchstart', 'touchend']) fab.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
      waitFor(() => document.querySelector('.monaco-workbench .part.statusbar'), 30000).then((status) => { if (status) status.append(fab); });
    }
    // Small button that brings up the phone keyboard (and with it the key bar).
    kbFab = keepFocus(h('div', { id: 'tc-kbfab', class: 'tc-ui', role: 'button', title: 'Show keyboard',
      onclick: () => { buzz(); kbButtonTap(); setTimeout(update, 400); } }, '⌨'));
    makeDraggable(kbFab, (r, w) => {
      // y = distance from the screen bottom, independent of the keyboard
      cfg.kbPos = { x: r.left / Math.max(1, w - kbFab.offsetWidth), y: Math.max(0, fullHeight() - r.bottom), v: 2 };
    });
    document.body.append(kbFab);
  }

  // Drag the ⌨ button anywhere; its spot is remembered (per device).
  let kbBase = 0; // px from the screen bottom where the free area starts (above keyboard + key bar)
  function makeDraggable(el, onDrop) {
    let st = null, dragged = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = el.getBoundingClientRect();
      dragged = false;
      st = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false, id: e.pointerId };
      // At once, not on the first move: a mouse leaves the button quickly, and
      // over an iframe (agent panels, previews) this page would get no events:
      // the button stays behind, and misses the release too.
      try { el.setPointerCapture(st.id); } catch { /* ignore */ }
    });
    document.addEventListener('pointermove', (e) => {
      if (!st || e.pointerId !== st.id) return;
      if (e.pointerType === 'mouse' && !(e.buttons & 1)) return end(); // released where we couldn't see it
      const dx = e.clientX - st.x, dy = e.clientY - st.y;
      if (!st.moved && Math.hypot(dx, dy) < (e.pointerType === 'mouse' ? 4 : 8)) return;
      if (!st.moved) {
        st.moved = dragged = true;
        el.classList.add('dragging');
      }
      const w = document.documentElement.clientWidth;
      const left = Math.min(Math.max(4, st.left + dx), w - el.offsetWidth - 4);
      // not below the keyboard area, not above the screen
      const top = Math.max(4, Math.min(st.top + dy, realInnerHeight() - kbBase - el.offsetHeight - 4));
      el.style.left = left + 'px'; el.style.right = 'auto'; el.style.top = top + 'px'; el.style.bottom = 'auto';
      e.preventDefault();
    });
    const end = (e) => {
      if (!st || (e && e.pointerId !== st.id)) return;
      const { moved } = st;
      st = null;
      if (!moved) return;
      el.classList.remove('dragging'); // first: it enlarges the button
      onDrop(el.getBoundingClientRect(), document.documentElement.clientWidth);
      save();
      update();
    };
    document.addEventListener('pointerup', end, true);
    document.addEventListener('pointercancel', end, true);
    el.addEventListener('lostpointercapture', end);
    // The click that follows a drag is not a tap on the button.
    el.addEventListener('click', (e) => { if (dragged) { dragged = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  }

  // The ⌨ button stays where it is on the screen (default: centred near the
  // bottom, or where you dragged it), keyboard open or not. The browser shrinks
  // the page while the keyboard is up, so its spot is measured on the full,
  // keyboard-closed height. Only when the keyboard + key bar would cover it does
  // it move up, just far enough to sit above them (and Thumbcode's status bar).
  const KB_DEFAULT_BOTTOM = 92;
  let fullH = 0;
  let fullOrient = null;
  function fullHeight() {
    const o = screen.orientation ? screen.orientation.type : window.orientation;
    if (o !== fullOrient) { fullOrient = o; fullH = 0; }
    // Re-measured while the keyboard is down, but a keyboard-sized drop (the
    // keyboard closing and reopening for a moment) is ignored unless it lasts:
    // otherwise every flicker would remember a shorter screen and push the
    // ⌨ button further up.
    const h = realInnerHeight();
    if (!fullH || (!kbOpen && (h >= fullH - kbMin(fullH) || (noFieldSince && Date.now() - noFieldSince > 1500)))) fullH = h;
    else if (h > fullH) fullH = h;
    return fullH;
  }

  function placeKbFab(show) {
    if (kbFab.classList.contains('dragging')) return;
    const statusH = document.querySelector('.monaco-workbench .part.statusbar')?.offsetHeight || 0;
    const size = kbFab.offsetWidth || 36;
    const pageH = realInnerHeight();
    const w = document.documentElement.clientWidth;
    const pos = cfg.kbPos && cfg.kbPos.v === 2 ? cfg.kbPos : null;
    let top = fullHeight() - (pos ? pos.y : KB_DEFAULT_BOTTOM) - size;
    // highest free spot above the keyboard, key bar and status bar
    const lowestTop = pageH - (kbBase || 0) - statusH - 8 - size;
    top = Math.min(top, lowestTop);
    // default: centred horizontally; after a drag: where you left it
    const left = Math.min(Math.max(4, (pos ? pos.x : 0.5) * (w - size)), w - size - 4);
    // Never cover other buttons: move up until clear of them.
    const obstacles = [burger, document.getElementById('pk-banner'),
      ...document.querySelectorAll('.monaco-workbench .notifications-toasts .notification-toast-container')]
      .filter((o) => o && o !== kbFab && o.getClientRects().length > 0 && !o.classList.contains('hidden'))
      .map((o) => o.getBoundingClientRect());
    for (let i = 0; i < 6; i++) {
      const hit = obstacles.find((r) => left < r.right + 6 && left + size > r.left - 6 && top < r.bottom + 6 && top + size > r.top - 6);
      if (!hit) break;
      top = hit.top - size - 8;
    }
    kbFab.style.top = Math.max(4, top) + 'px';
    kbFab.style.bottom = 'auto';
    kbFab.style.left = left + 'px';
    kbFab.style.right = 'auto';
  }

  function barWanted() {
    switch (cfg.barMode) {
      case 'always': return true;
      case 'touch': return kbOpen; // legacy value: same as 'keyboard'
      case 'keyboard': return kbOpen;
      default: return false;
    }
  }

  // Bottom gap between the layout viewport and the visible area (iOS keyboard).
  function bottomGap() {
    if (!vv) return 0;
    return Math.max(0, realInnerHeight() - (realVVHeight() + vv.offsetTop));
  }

  // The ⌨ button is for phones (and touch-only tablets), not for PCs, even
  // ones with a touch screen: they have a real keyboard and a mouse.
  function touchOnly() {
    return document.documentElement.classList.contains('pk-phone') ||
      (matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches);
  }

  function update() {
    if (!bar) return;
    kbOpen = keyboardOpen();
    const show = barWanted();
    bar.classList.toggle('hidden', !show);
    // The ⌨ button is always there on touch devices: it shows the keyboard, or
    // hides it again while it's open (then it sits just above the key bar).
    kbFab.classList.toggle('hidden', !touchOnly());
    kbFab.classList.toggle('open', kbOpen);
    kbFab.title = cfg.kbLock ? `Keyboard locked ${cfg.kbLock} (tap to unlock)` : (kbOpen ? 'Hide keyboard (double-tap: keep open)' : 'Show keyboard (double-tap: keep closed)');
    // iOS Safari doesn't shrink the page for the keyboard: lift above it by the
    // gap between the layout and the visible viewport.
    const gap = bottomGap();
    const shift = `translateY(${-gap}px)`;
    bar.style.transform = shift;
    const sheet = document.getElementById('tc-sheet');
    if (sheet) sheet.style.transform = shift;
    kbBase = gap + (show ? bar.offsetHeight : 0);
    placeKbFab(show);
    const next = show ? bar.offsetHeight : 0;
    if (next !== reserved) { reserved = next; relayout(); }
    layoutPhone();
    // iOS scrolls the page to reveal the caret; Thumbcode expects scrollTop 0.
    if (document.scrollingElement && document.scrollingElement.scrollTop) document.scrollingElement.scrollTop = 0;
  }

  /* ================================================================ */
  /* Scroll speed: touch, mouse wheel, touchpad                        */
  /* ================================================================ */

  // Thumbcode scrolls its editor, lists and terminal itself: it turns touches
  // into "gesturechange" events that move the page 1:1 with the finger, and a
  // flick stops almost at once. Those events are scaled here on their way in,
  // and the flick is replaced by a longer glide.
  //   one finger            normal speed
  //   two fingers           fast
  //   hold still, then drag precise (no glide)
  // Webviews (Markdown preview, agent panels) are pages of their own and
  // scroll natively.
  const HOLD_MS = 400, DRAG_PX = 8;
  const GLIDE_MS = { off: 0, short: 150, normal: 325, long: 700 }; // time constant of the slowdown
  let scrollTouch = null; // the touch in progress (or the last one)

  function setupScroll() {
    let holdTimer = 0, glide = 0;
    const seen = new WeakSet(), ours = new WeakSet();
    const stopGlide = () => { const was = !!glide; cancelAnimationFrame(glide); glide = 0; return was; };

    const factor = (g) => cfg.scrollSpeed * (g.mode === 'fast' ? cfg.scrollFast : g.mode === 'precise' ? cfg.scrollPrecise : 1);
    // Thumbcode cuts scroll positions to whole px: send whole px, carry the rest.
    function whole(g, x, y) {
      g.restX += x; g.restY += y;
      const r = [Math.trunc(g.restX), Math.trunc(g.restY)];
      g.restX -= r[0]; g.restY -= r[1];
      return r;
    }
    function send(g, x, y) {
      const [tx, ty] = whole(g, x, y);
      if (!tx && !ty) return;
      for (const [el, type] of g.targets) {
        if (!el.isConnected) continue;
        const e = Object.assign(new CustomEvent(type, { cancelable: true }), { initialTarget: el, tapCount: 0, translationX: tx, translationY: ty });
        ours.add(e);
        el.dispatchEvent(e);
      }
    }
    // One finger's move, scaled. Thumbcode reports every finger on its own, so
    // two fingers would count twice.
    function scaled(g, dx, dy) {
      const k = factor(g) / Math.max(1, g.fingers);
      if (g.mode === 'fast' && Math.abs(g.dy) > 2 * Math.abs(g.dx)) dx = 0; // no sideways wobble
      if (g.mode !== 'normal' && g.dragged && !g.told) {
        g.told = true; buzz();
        toast(g.mode === 'fast' ? `Fast scroll ${cfg.scrollFast}×` : `Precise scroll ${cfg.scrollPrecise}×`);
      }
      return [dx * k, dy * k];
    }
    const middle = (e) => {
      const t = [...e.touches];
      return { x: t.reduce((a, p) => a + p.clientX, 0) / t.length, y: t.reduce((a, p) => a + p.clientY, 0) / t.length, t: e.timeStamp };
    };
    // px/ms over the last 100 ms; none if the finger rested before lifting.
    function velocity(g, now) {
      const pts = g.pts.filter((q) => now - q.t < 100);
      const a = pts[0], b = pts[pts.length - 1];
      return a && b.t - a.t >= 8 ? { x: (b.x - a.x) / (b.t - a.t), y: (b.y - a.y) / (b.t - a.t), t: now } : null;
    }

    const onMove = (e) => {
      const g = scrollTouch;
      if (seen.has(e)) return;
      seen.add(e);
      if (!g || g.ended) return;
      const m = middle(e);
      g.pts.push(m);
      if (g.pts.length > 30) g.pts.shift();
      g.dx = m.x - g.from.x; g.dy = m.y - g.from.y;
      if (!g.dragged && Math.hypot(g.dx, g.dy) >= DRAG_PX) { g.dragged = true; clearTimeout(holdTimer); if (g.sel) reshowSel(g.sel, g); }
      for (const t of e.changedTouches) {
        const last = g.last.get(t.identifier);
        g.last.set(t.identifier, { x: t.clientX, y: t.clientY });
        // Scrolled out of view, the touched line is removed from the page, and
        // Thumbcode no longer hears about this touch: carry on for it, to the
        // end (the line can come back, and Thumbcode would jump).
        if (!t.target.isConnected) g.taken = true;
        if (last && g.taken && !pinch && !g.zoomed) send(g, ...scaled(g, t.clientX - last.x, t.clientY - last.y));
      }
    };
    const onEnd = (e) => {
      const g = scrollTouch;
      if (seen.has(e)) return;
      seen.add(e);
      if (!g || g.ended) return;
      clearTimeout(holdTimer);
      g.v = velocity(g, e.timeStamp) || g.v; // two fingers never lift at the same moment
      g.pts = [];
      g.fingers = e.touches.length;
      // Thumbcode must hear that a removed element's touch is over.
      if (!e.target.isConnected) document.dispatchEvent(new TouchEvent(e.type, { touches: [...e.touches], targetTouches: [...e.targetTouches], changedTouches: [...e.changedTouches], cancelable: true }));
      if (e.touches.length) { g.from = middle(e); return; }
      g.ended = true; g.endedAt = e.timeStamp;
      const tau = GLIDE_MS[cfg.scrollGlide] ?? GLIDE_MS.normal;
      if (e.type === 'touchcancel' || !tau || !g.v || e.timeStamp - g.v.t > 150 || g.mode === 'precise' || !g.dragged || g.zoomed || !g.targets.size) return;
      let vx = g.v.x * factor(g), vy = g.v.y * factor(g);
      if (Math.abs(vy) > 2 * Math.abs(vx)) vx = 0; else if (Math.abs(vx) > 2 * Math.abs(vy)) vy = 0;
      let then = performance.now();
      const step = (now) => {
        const dt = Math.max(0, Math.min(64, now - then)); then = now;
        const f = Math.exp(-dt / tau);
        send(g, vx * tau * (1 - f), vy * tau * (1 - f));
        vx *= f; vy *= f;
        glide = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(step) : 0;
      };
      if (Math.hypot(g.v.x, g.v.y) > 0.1) glide = requestAnimationFrame(step);
    };

    window.addEventListener('touchstart', (e) => {
      const caught = stopGlide();
      clearTimeout(holdTimer);
      if (inOwnUi(e.target) || e.target.closest?.('.monaco-sash')) { scrollTouch = null; return; }
      const g = scrollTouch;
      if (e.touches.length === 1 || !g || g.ended) {
        scrollTouch = { mode: e.touches.length > 1 ? 'fast' : 'normal', caught, targets: new Map(), last: new Map(), pts: [], restX: 0, restY: 0, dx: 0, dy: 0 };
        const mine = scrollTouch;
        if (e.touches.length === 1) holdTimer = setTimeout(() => {
          if (mine.dragged || mine.fingers !== 1) return;
          holdText(mine); // selects the word under the finger (setupSelect)
          if (cfg.scrollPrecise < 1) mine.mode = 'precise';
        }, HOLD_MS);
      } else { g.mode = 'fast'; g.told = false; g.pts = []; }
      scrollTouch.fingers = e.touches.length;
      scrollTouch.from = middle(e);
      scrollTouch.el ||= e.target;
      for (const t of e.changedTouches) scrollTouch.last.set(t.identifier, { x: t.clientX, y: t.clientY });
      // On the element too: see onMove about removed lines.
      const el = e.target, opts = { passive: true };
      el.addEventListener('touchmove', onMove, opts);
      const done = (ev) => {
        onEnd(ev);
        if ([...ev.touches].some((t) => t.target === el)) return;
        el.removeEventListener('touchmove', onMove, opts);
        el.removeEventListener('touchend', done); el.removeEventListener('touchcancel', done);
      };
      el.addEventListener('touchend', done); el.addEventListener('touchcancel', done);
    }, { capture: true, passive: true });
    window.addEventListener('touchmove', onMove, { capture: true, passive: true });
    window.addEventListener('touchend', onEnd, true);
    window.addEventListener('touchcancel', onEnd, true);
    window.addEventListener('keydown', stopGlide, true); // typing brings the cursor into view

    const scale = new WeakSet();
    const swallow = (e) => { e.stopImmediatePropagation(); e.preventDefault(); };
    for (const lib of ['-monaco-', '-xterm-']) { // the terminal has its own copy
      window.addEventListener(lib + 'gesturestart', (e) => {
        if (scrollTouch && !scrollTouch.ended) scrollTouch.targets.set(e.target, lib + 'gesturechange');
      }, true);
      window.addEventListener(lib + 'gesturechange', (e) => {
        const g = scrollTouch;
        if (ours.has(e) || !g) return;
        if (e.pageX === undefined || g.zoomed || g.taken) return swallow(e); // no pageX: its own flick, which ours replaces
        if (scale.has(e)) return; // the same event goes to every target around the finger
        scale.add(e);
        [e.translationX, e.translationY] = whole(g, ...scaled(g, e.translationX, e.translationY));
      }, true);
      // A short precise or fast drag, or a touch that stops a glide, isn't a tap.
      for (const type of ['gesturetap', 'gesturecontextmenu']) {
        window.addEventListener(lib + type, (e) => {
          const g = scrollTouch;
          if (g && (g.caught || g.zoomed || g.taken || (g.dragged && g.mode !== 'normal'))) return swallow(e);
          onTextTap(e, g, swallow);
        }, true);
      }
    }

    // Mouse wheel and touchpad. Alt + wheel is Thumbcode's own fast scrolling
    // (5×, or your fastScrollSensitivity settings), so only the difference is
    // added. Ctrl + wheel is the zoom and stays as it is.
    window.addEventListener('wheel', (e) => {
      stopGlide();
      const precise = e.ctrlKey && e.altKey;
      if ((e.ctrlKey && !precise) || !e.target.closest || !e.target.closest('.monaco-workbench :is(.monaco-scrollable-element, .xterm)')) return;
      const k = cfg.wheelSpeed * (precise ? cfg.scrollPrecise : e.altKey ? cfg.scrollFast / DEFAULTS.scrollFast : 1);
      const set = (key, value) => Object.defineProperty(e, key, { value, configurable: true });
      if (k !== 1) for (const key of ['deltaX', 'deltaY', 'wheelDeltaX', 'wheelDeltaY', 'wheelDelta']) if (typeof e[key] === 'number') set(key, e[key] * k);
      if (precise) {
        e.preventDefault(); // the browser would zoom the page
        set('defaultPrevented', false); set('ctrlKey', false); set('altKey', false);
      }
    }, { capture: true, passive: false });
  }

  /* ================================================================ */
  /* Selecting text by touch: long-press, handles, copy bar            */
  /* ================================================================ */

  // The editor and the terminal draw their text themselves, so the phone's own
  // selection doesn't work there, and Thumbcode's right-click menu takes the
  // focus: the keyboard drops and comes back. So, as elsewhere on a phone:
  // hold a word to select it, drag the handles, use the small bar. None of it
  // takes focus. The selecting itself is done with mouse events, which both
  // understand (dragging past the edge scrolls, too).
  let sel = null; // { kind, root, field, start, end }; start/end: { x, y, h } on screen, or null if out of view
  let selUi = null;

  // One step of a mouse action at a point of root.
  function mouse(type, root, x, y, detail = 1, shift = false) {
    const el = document.elementsFromPoint(x, y).find((e) => root.contains(e) && !inOwnUi(e)) || root.querySelector('.view-lines, .xterm-screen');
    const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, buttons: type === 'up' ? 0 : 1, detail, shiftKey: shift };
    el.dispatchEvent(new PointerEvent('pointer' + type, { ...at, button: type === 'move' ? -1 : 0, pointerId: 9999, pointerType: 'mouse', isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mouse' + type, { ...at, button: 0 }));
  }
  function mouseClick(root, x, y, detail, shift) { mouse('down', root, x, y, detail, shift); mouse('up', root, x, y, detail, shift); }

  // --- terminal: cells. A program that uses the mouse itself (vim, Claude
  // Code) only leaves the selection to the terminal while Shift is down.
  const termShift = (root) => root.classList.contains('enable-mouse-events');
  function termGrid(root) {
    const r = root.querySelector('.xterm-screen').getBoundingClientRect();
    const f = root.querySelector('.xterm-helper-textarea').style;
    const w = parseFloat(f.width), ht = parseFloat(f.lineHeight) || parseFloat(f.height);
    if (!(w > 2) || !(ht > 4)) return null;
    const cols = Math.round(r.width / w), rows = Math.round(r.height / ht);
    return { r, w: r.width / cols, h: r.height / rows, cols, rows };
  }
  function termSelect(root, g, a, b) {
    const x = (c) => g.r.left + Math.min(c * g.w, g.r.width - 1), y = (row) => g.r.top + (row + 0.5) * g.h;
    const shift = termShift(root);
    mouse('down', root, x(a.col), y(a.row), 1, shift);
    mouse('move', root, x(b.col), y(b.row), 1, shift);
    mouse('up', root, x(b.col), y(b.row), 1, shift);
  }
  function termWord(s, x, y) {
    const g = termGrid(s.root);
    if (!g) return false;
    const col = Math.min(g.cols - 1, Math.max(0, Math.floor((x - g.r.left) / g.w)));
    const row = Math.min(g.rows - 1, Math.max(0, Math.floor((y - g.r.top) / g.h)));
    // The text left and right of the finger on this row gives the word.
    const read = (from, to) => { if (from === to) return ''; termSelect(s.root, g, { col: from, row }, { col: to, row }); return selectedText(s.field); };
    const WORD = `[^\\s'"\`()\\[\\]{}<>|,;]*`;
    const left = new RegExp(WORD + '$').exec(read(0, col))[0].length, right = new RegExp('^' + WORD).exec(read(col, g.cols))[0].length;
    if (!right) { mouseClick(s.root, x, y, 1, termShift(s.root)); return true; } // a blank: only Paste
    termSelect(s.root, g, { col: col - left, row }, { col: col + right, row });
    const at = (c) => ({ x: g.r.left + c * g.w, y: g.r.top + (row + 0.5) * g.h, h: g.h });
    s.start = at(col - left); s.end = at(col + right);
    return true;
  }

  // --- editor: the ends of the selection are where it's drawn.
  function editorEnds(s) {
    const box = s.root.getBoundingClientRect();
    // (The rounded corners are 10px pieces beside the text, each followed by a cover.)
    const rects = [...s.root.querySelectorAll('.view-overlays .selected-text')].filter((e) => !e.nextElementSibling?.classList.contains('monaco-editor-background')).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0)
      .sort((a, b) => a.top - b.top || a.left - b.left);
    const inView = (p) => p.y > box.top && p.y < box.bottom && p.x >= box.left && p.x <= box.right ? p : null;
    const a = rects[0], b = rects[rects.length - 1];
    s.any = !!a;
    s.start = a ? inView({ x: a.left, y: a.top + a.height / 2, h: a.height }) : null;
    s.end = b ? inView({ x: b.right, y: b.top + b.height / 2, h: b.height }) : null;
  }

  // The editor or terminal text at a touched element, or null.
  function textAt(el) {
    if (!(el instanceof Element)) return null;
    const term = el.closest('.xterm'), root = term || (el.closest('.lines-content') && el.closest('.monaco-editor'));
    return root ? { kind: term ? 'term' : 'editor', root, field: root.querySelector(term ? '.xterm-helper-textarea' : '.native-edit-context, textarea.inputarea') } : null;
  }

  // The finger has been held still: selects the word right away, while it's
  // still down, like everywhere else on a phone.
  function holdText(g) {
    if (g.held || g.dragged || g.caught || g.fingers !== 1) return;
    g.held = true;
    const at = textAt(g.el);
    if (!at || !at.root.isConnected) return;
    buzz();
    quiet(at.field);
    const { root } = at, { x, y } = g.from;
    const s = g.sel = { ...at, start: null, end: null, x, y };
    if (s.kind === 'editor') { mouseClick(root, x, y, 1); mouseClick(root, x, y, 2); }
    else if (!termWord(s, x, y)) { mouseClick(root, x, y, 1, termShift(root)); mouseClick(root, x, y, 2, termShift(root)); }
    showSel(s);
  }

  // Android sends a right-click in the middle of a long-press. Thumbcode's menu
  // would open under the finger, with a Copy that has nothing selected yet
  // (the clipboard keeps its previous text), and close again on lifting.
  function onLongPressMenu(e) {
    const g = scrollTouch;
    if (e === ownMenu || !g || !textAt(e.target)) return;
    if (e.pointerType ? e.pointerType !== 'touch' : g.ended) return; // a real mouse
    if (g.ended && e.timeStamp - g.endedAt > 700) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!g.ended) holdText(g);
  }
  let ownMenu = null; // the right-click that ⋯ sends

  // A tap or long-press that Thumbcode's touch handling is about to act on.
  // The event goes to every target around the finger, also to the whole panel:
  // it's handled at the first one, by what was really touched.
  function onTextTap(e, g, swallow) {
    if (!g) return;
    const held = g.held && !g.dragged;
    if (g.text) { if (held) swallow(e); return; }
    const at = textAt(e.initialTarget instanceof Element ? e.initialTarget : e.target);
    if (!at) return;
    g.text = true;
    if (held) return swallow(e); // holdText did it
    if (e.type.endsWith('contextmenu')) return;
    const { root, field } = at;
    // A real tap: the keyboard may come. If the field still has focus but the
    // keyboard was put away, focus has to leave first for it to come back.
    loud();
    if (IS_TOUCH && !cfg.kbLock && field && document.activeElement === field && !keyboardOpen()) field.blur();
    if (at.kind === 'term') field?.focus({ preventScroll: true });
    else if (e.tapCount === 2) setTimeout(() => showSel({ ...at, start: null, end: null, x: e.pageX, y: e.pageY }, true), 60); // double tap: a word
  }

  function hideSel() { sel = null; selUi?.remove(); selUi = null; }
  // Draws the bar and the handles once the editor has painted the selection.
  function showSel(s, onlyIfAny) {
    sel = s;
    setTimeout(() => {
      if (sel !== s || !s.root.isConnected) return;
      if (s.kind === 'editor') editorEnds(s);
      const any = s.kind === 'editor' ? s.any : !!(s.start || s.end);
      if (!any && onlyIfAny) return hideSel();
      s.text = any ? selectedText(s.field) : '';
      drawSel(s, any);
    }, 50);
  }
  // Scrolling the editor keeps the selection: out of the way while it moves,
  // and back once the finger is up and the text stands still.
  function reshowSel(s, g) {
    hideSel();
    if (s.kind !== 'editor') return;
    let last = null;
    const settle = () => {
      g ||= scrollTouch;
      if (sel || !g || scrollTouch !== g || (g.ended && !g.dragged)) return;
      const now = s.root.querySelector('.view-lines')?.getBoundingClientRect().top;
      if (g.ended && now === last) { showSel(s, true); return; }
      last = now;
      setTimeout(settle, 150);
    };
    setTimeout(settle, 0);
  }
  function drawSel(s, any) {
    selUi?.remove();
    const act = (fn) => () => { buzz(); fn(); };
    const button = (label, fn) => keepFocus(h('div', { class: 'tc-selbtn', role: 'button', onclick: act(fn) }, label));
    const bar = h('div', { class: 'tc-selbar' },
      any ? button('Copy', () => { clip('copy', s.field); }) : null,
      any && s.kind === 'editor' ? button('Cut', () => { clip('cut', s.field); }) : null,
      button('Paste', () => { paste(s.field); }),
      s.kind === 'editor' ? button('All', () => { sendKey(parseCombo('mod+a'), s.field); showSel(s); }) : null,
      button('⋯', () => { // Thumbcode's own menu
        const p = s.start || s.end || s;
        hideSel();
        const el = document.elementsFromPoint(p.x + 2, p.y).find((e) => s.root.contains(e)) || s.root;
        ownMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, view: window, clientX: p.x + 2, clientY: p.y, button: 2 });
        el.dispatchEvent(ownMenu);
      }));
    selUi = h('div', { id: 'tc-sel', class: 'tc-ui' }, bar);
    for (const which of ['start', 'end']) if (any && s[which]) selUi.append(handle(s, which));
    document.body.append(selUi);
    // Above the selection, else below it; never under the key bar.
    const top = (s.start || s).y - (s.start ? s.start.h / 2 : 12), bottom = (s.end || s.start || s).y + 34;
    const lowest = realInnerHeight() - kbBase - bar.offsetHeight - 6;
    const above = top - bar.offsetHeight - 8;
    bar.style.top = Math.max(4, Math.min(above >= 4 ? above : bottom, lowest)) + 'px';
    const mid = s.start && s.end && Math.abs(s.start.y - s.end.y) < 4 ? (s.start.x + s.end.x) / 2 : (s.start || s.end || s).x;
    bar.style.left = Math.max(6, Math.min(mid - bar.offsetWidth / 2, document.documentElement.clientWidth - bar.offsetWidth - 6)) + 'px';
  }
  function handle(s, which) {
    const el = h('div', { class: 'tc-selhandle ' + which });
    const put = (p) => { el.style.left = p.x + 'px'; el.style.top = p.y + p.h / 2 + 'px'; };
    put(s[which]);
    let drag = null;
    // The editor follows every pointer while the "mouse" is down: only ours, not the finger.
    for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) el.addEventListener(t, (e) => e.stopPropagation());
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      selUi.classList.add('dragging'); // out of the way when the editor looks for the text under the finger
      const p = s[which], other = s[which === 'start' ? 'end' : 'start'];
      drag = { dx: p.x - e.clientX, dy: p.y - e.clientY, shift: s.kind === 'term' && termShift(s.root), last: p };
      quiet(s.field);
      if (other) {
        // Start over from the other end. The click first: pressing on selected
        // text would drag the text itself.
        mouseClick(s.root, other.x, other.y, 1, drag.shift);
        mouse('down', s.root, other.x, other.y, 1, drag.shift);
      } else mouse('down', s.root, p.x, p.y, 1, true); // the other end is out of view: extend
      mouse('move', s.root, p.x, p.y, 1, drag.shift);
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const p = { x: e.clientX + drag.dx, y: e.clientY + drag.dy, h: s[which].h };
      drag.last = p;
      put(p);
      mouse('move', s.root, p.x, p.y, 1, drag.shift);
    });
    const end = () => {
      if (!drag) return;
      const { last, shift } = drag;
      drag = null;
      mouse('up', s.root, last.x, last.y, 1, shift);
      if (s.kind === 'term') {
        const g = termGrid(s.root), other = which === 'start' ? 'end' : 'start';
        if (!g || !selectedText(s.field)) return hideSel();
        if (last.y < g.r.top || last.y > g.r.bottom) s[other] = null; // it scrolled
        const row = Math.max(0, Math.min(g.rows - 1, Math.floor((last.y - g.r.top) / g.h))), col = Math.max(0, Math.min(g.cols, Math.round((last.x - g.r.left) / g.w)));
        s[which] = { x: g.r.left + col * g.w, y: g.r.top + (row + 0.5) * g.h, h: g.h };
        const { start: a, end: b } = s;
        if (a && b && (a.y > b.y + 1 || (Math.abs(a.y - b.y) <= 1 && a.x > b.x))) { s.start = b; s.end = a; } // crossed over
      }
      showSel(s);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    return el;
  }

  function setupSelect() {
    if (!IS_TOUCH) return;
    window.addEventListener('touchstart', (e) => {
      if (inOwnUi(e.target)) return;
      // The terminal takes focus as soon as it's touched, also to scroll or select.
      const term = e.target.closest && e.target.closest('.xterm');
      if (term) quiet(term.querySelector('.xterm-helper-textarea'));
      if (sel) reshowSel(sel);
    }, { capture: true, passive: true });
    window.addEventListener('contextmenu', onLongPressMenu, true);
    // Typing, or a screen that changes size (keyboard, rotation), moves the text.
    window.addEventListener('keydown', (e) => { if (sel && !(OWN.has(e) && e.code === 'KeyA') && !(mods.ctrl || mods.meta)) hideSel(); }, true);
    window.addEventListener('beforeinput', () => { if (sel && !(mods.ctrl || mods.meta)) hideSel(); }, true); // (Ctrl, then C: see clip)
    window.addEventListener('resize', () => { if (sel && !ownResize) { const s = sel; if (s.kind === 'editor') showSel(s, true); else hideSel(); } });
  }

  /* ================================================================ */
  /* Editor zoom: pinch (touchscreen, touchpad) and Ctrl + wheel       */
  /* ================================================================ */
  // Zooms the editor text, nothing else: a two-finger pinch that starts on
  // the editor, a touchpad pinch, or Ctrl + mouse wheel over the editor (one
  // step per notch; plain scrolling still scrolls). Off with the "Zoom the
  // editor" switch in Mobile Settings or ☰ → Editor Zoom.
  //
  // The zoom is Thumbcode's own editor font zoom (editor.action.fontZoomIn /
  // Out / Reset, bound by the built-in Thumbcode extension to
  // Ctrl+Alt+Shift+9 / 8 / 0, sent to the status bar so nothing is typed):
  // 10% of the font size per step, for all editors. Nothing is scaled with
  // CSS, so Thumbcode's layout stays right. ☰ → Reset Zoom goes back to normal.
  const STEP = Math.log(1.1); // one zoom step ≈ 10%

  const editorLines = (ed) => (ed || document.querySelector('.part.editor .editor-group-container.active .monaco-editor') ||
    document.querySelector('.part.editor .monaco-editor'))?.querySelector('.view-lines');
  const editorFontPx = (el) => (el ? parseFloat(getComputedStyle(el).fontSize) || 0 : 0);
  // On the editor's visible area: Thumbcode keeps overlays (hovers, widgets)
  // inside the editor element that can sit over the status bar or panel, so
  // the points must also be inside the editor's own rectangle.
  const editorAt = (t, pts) => {
    const ed = t && t.closest && t.closest('.part.editor .monaco-editor');
    if (!ed) return null;
    const r = ed.getBoundingClientRect();
    return pts.every((q) => q.clientX >= r.left && q.clientX <= r.right && q.clientY >= r.top && q.clientY <= r.bottom) ? ed : null;
  };

  function zoomSteps(n) {
    for (let i = 0; i < Math.abs(n); i++) wbCombo(n > 0 ? 'ctrl+alt+shift+9' : 'ctrl+alt+shift+8');
  }
  const zoomReset = () => wbCombo('ctrl+alt+shift+0');
  const zoomPercent = () => 100 + 10 * cfg.zoomLevel; // VS Code: size × (1 + level × 0.1)

  // The zoom level is remembered in this browser and comes back on the next
  // load (VS Code itself forgets it). Every zoom, however it's made (pinch,
  // Ctrl + wheel, ☰ menu, the keys themselves), is one of the three keys
  // below, so counting them keeps the level exact. VS Code keeps it within
  // -5…20 steps, and so does this.
  let zoomRestoring = false;
  window.addEventListener('keydown', (e) => {
    if (zoomRestoring || !e.ctrlKey || !e.altKey || !e.shiftKey || e.metaKey) return;
    const d = { Digit9: 1, Digit8: -1, Digit0: 0 }[e.code];
    if (d === undefined) return;
    const level = d === 0 ? 0 : Math.min(20, Math.max(-5, cfg.zoomLevel + d));
    if (level !== cfg.zoomLevel) { cfg.zoomLevel = level; save(); }
  }, true);
  // On load: once an editor is showing and the zoom keys work (the built-in
  // Thumbcode extension binds them a moment after start), go back to normal
  // and step to the saved level. Checked on the editor's font size; retried
  // until it takes.
  function restoreZoom() {
    if (!cfg.zoomLevel) return;
    let tries = 0;
    const attempt = () => {
      const lines = editorLines();
      if (!lines) { if (++tries < 120) setTimeout(attempt, 500); return; }
      const want = cfg.zoomLevel;
      zoomRestoring = true;
      zoomReset();
      const base = editorFontPx(lines);
      zoomSteps(want);
      zoomRestoring = false;
      setTimeout(() => {
        const now = editorFontPx(editorLines());
        trace('zoom restore', want, 'font', base, '->', now);
        if (base && now && Math.abs(now - base) < 0.5 && ++tries < 120) setTimeout(attempt, 1000);
      }, 300);
    };
    attempt();
  }

  let pinch = null;
  function setupEditorZoom() {
    // Touch pinch. Its moves are stopped before Thumbcode sees them (it would
    // scroll with two fingers), and the browser's page zoom is blocked.
    // Zooming makes Thumbcode redraw its lines, which can remove the element
    // the fingers started on; touch events keep going to that element and
    // then no longer reach the document. So they are also caught on the
    // element itself, and each event is handled once.
    const seen = new WeakSet();
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const mid = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
    // A pinch belongs to its two fingers. If their touchend never arrived
    // (it can get lost with the removed element), touches from other fingers
    // end it instead of zooming with it.
    const ours = (e) => [...e.touches].some((t) => pinch.ids.includes(t.identifier));
    const onMove = (e) => {
      if (!pinch || seen.has(e)) return;
      seen.add(e);
      if (!ours(e)) { onEnd({ touches: [], type: 'stale' }); return; }
      // Two fingers moving together scroll (fast, see setupScroll); moving
      // apart or closer they zoom. Decided once per pinch.
      if (!pinch.zoom && e.touches.length === 2) {
        const m = mid(e.touches), shift = Math.hypot(m[0] - pinch.m0[0], m[1] - pinch.m0[1]), spread = Math.abs(dist(e.touches) - pinch.d0);
        if (Math.max(shift, spread) >= 12) {
          if (shift > spread) { onEnd({ touches: [], type: 'scroll' }); return; }
          pinch.zoom = true;
          if (scrollTouch) scrollTouch.zoomed = true;
        }
      }
      e.preventDefault(); e.stopPropagation();
      if (e.touches.length < 2 || !pinch.zoom) return;
      const want = Math.round(Math.log(dist(e.touches) / pinch.d0) / STEP);
      if (want !== pinch.done) { zoomSteps(want - pinch.done); pinch.done = want; }
    };
    const onEnd = (e) => {
      if (!pinch || seen.has(e) || e.touches.length >= 2) return;
      seen.add(e);
      const pc = pinch; pinch = null;
      pc.el.removeEventListener('touchmove', onMove);
      pc.el.removeEventListener('touchend', onEnd);
      pc.el.removeEventListener('touchcancel', onEnd);
      if (!pc.done) return;
      // The font updates on Thumbcode's next layout: check a moment later.
      setTimeout(() => {
        if (editorFontPx(editorLines(pc.ed)) === pc.px) toast('Zoom did not respond: is the built-in Thumbcode extension enabled?');
      }, 250);
    };
    document.addEventListener('touchstart', (e) => {
      if (pinch && !ours(e)) onEnd({ touches: [], type: 'stale' });
      if (!cfg.editorZoom || e.touches.length !== 2) return;
      const ed = editorAt(e.target, [...e.touches]);
      if (!ed) return;
      if (pinch) onEnd({ touches: [], type: 'reset' });
      pinch = { d0: Math.max(10, dist(e.touches)), m0: mid(e.touches), done: 0, ed, el: e.target, px: editorFontPx(editorLines(ed)), ids: [...e.touches].map((t) => t.identifier) };
      e.target.addEventListener('touchmove', onMove, { passive: false });
      e.target.addEventListener('touchend', onEnd);
      e.target.addEventListener('touchcancel', onEnd);
      e.preventDefault();
    }, { capture: true, passive: false });
    document.addEventListener('touchmove', onMove, { capture: true, passive: false });
    document.addEventListener('touchend', onEnd, true);
    document.addEventListener('touchcancel', onEnd, true);

    // Ctrl + wheel over the editor. A touchpad pinch arrives as Ctrl+wheel
    // with small or fractional deltas and zooms smoothly; a mouse wheel sends
    // whole notches (about 100-120, or line units): one step per notch.
    let pad = 0, padDone = 0, padT = 0;
    window.addEventListener('wheel', (e) => {
      if (!cfg.editorZoom || !e.ctrlKey || !e.deltaY || !editorAt(e.target, [e])) return;
      e.preventDefault(); e.stopPropagation();
      if (e.deltaMode !== 0 || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50)) { zoomSteps(e.deltaY < 0 ? 1 : -1); return; }
      pad -= e.deltaY / 100;
      const want = Math.round(pad / STEP);
      if (want !== padDone) { zoomSteps(want - padDone); padDone = want; }
      clearTimeout(padT); padT = setTimeout(() => { pad = 0; padDone = 0; }, 300);
    }, { capture: true, passive: false });
  }

  function toggleEditorZoom() {
    cfg.editorZoom = !cfg.editorZoom; save();
    toast(cfg.editorZoom ? 'Editor zoom on: pinch or Ctrl + scroll on the editor' : 'Editor zoom off');
  }

  /* ================================================================ */
  /* Phone top bar: only the buttons you need                          */
  /* ================================================================ */

  // The title bar keeps ☰ and the three layout toggles; a file's tab bar keeps
  // preview, run and "…". The others are off until you tick them in Mobile
  // Settings → Top bar buttons.
  const TITLE_ITEMS = [
    ['Folder and file name', '.window-title'],
    ['Thumbcode icon', '.window-appicon'],
    ['Chat', '.titlebar-right .action-item:has(.codicon-chat-sparkle)'],
    ['Accounts', '.titlebar-right .action-item:has(.codicon-accounts-view-bar-icon)'],
    ['Manage', '.titlebar-right .action-item:has(.codicon-settings-view-bar-icon)'],
  ]; // name, element
  const KEEP_LABEL = /\b(preview|show source|run|debug|accept|reject|resolve|conflict)\b/i;
  const KEEP_ICON = /codicon-(play|run|debug|toolbar-more)/;
  const topShown = (name, byDefault) => (byDefault ? !cfg.topHide.includes(name) : cfg.topShow.includes(name));

  // The buttons beside a file's tab: [name, element, on the bar by default].
  // Only for plain files and the Markdown preview. A diff, a notebook or an
  // extension's own page has buttons you need there (accept, reject, …).
  function fileButtons(group) {
    const items = [...group.querySelectorAll('.title .editor-actions .action-item')].map((el) => {
      const label = el.querySelector('.action-label');
      // "Open Changes (Ctrl+K)\n[Alt] …" -> "Open Changes"
      const name = ((label && label.getAttribute('aria-label')) || '').split('\n')[0].replace(/\s*\([^()]*\)$/, '').trim();
      return [name, el, !!label && (KEEP_LABEL.test(name) || KEEP_ICON.test(label.className))];
    }).filter(([name, el]) => name && !el.querySelector('.codicon-split-horizontal, .codicon-split-vertical'));
    const plain = (group.querySelector('.editor-instance .monaco-editor') && !group.querySelector('.editor-instance :is(.monaco-diff-editor, .notebook-editor)')) ||
      items.some(([name]) => name.startsWith('Show Source'));
    return plain ? items : [];
  }
  function tidyTopBar() {
    if (!isPhone()) return;
    for (const [name, sel] of TITLE_ITEMS) document.querySelector('.monaco-workbench .part.titlebar ' + sel)?.classList.toggle('tc-off', !topShown(name, false));
    let fresh = false;
    for (const group of document.querySelectorAll('.part.editor .editor-group-container')) {
      const mine = new Set();
      for (const [name, el, byDefault] of fileButtons(group)) {
        if (!(name in cfg.topSeen)) { cfg.topSeen = { ...cfg.topSeen, [name]: byDefault }; fresh = true; }
        if (!topShown(name, byDefault)) mine.add(el);
      }
      for (const el of group.querySelectorAll('.title .editor-actions .action-item')) el.classList.toggle('tc-off', mine.has(el));
    }
    if (fresh) save();
  }
  function setupTopBar() {
    waitFor(() => document.querySelector('.monaco-workbench .part.editor') && document.querySelector('.monaco-workbench .part.titlebar .titlebar-right .action-item'), 30000).then(() => {
      // Runs before the next paint, so hidden buttons don't flash. Changes
      // inside the editor itself (typing, scrolling) are skipped.
      const watch = new MutationObserver((ms) => { if (ms.some((m) => !m.target.closest?.('.editor-container'))) tidyTopBar(); });
      for (const part of document.querySelectorAll('.monaco-workbench :is(.part.editor, .part.titlebar)')) watch.observe(part, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });
      // A file that opens changes only the inside of its editor.
      new MutationObserver(tidyTopBar).observe(document.head, { childList: true, characterData: true, subtree: true });
      tidyTopBar();
    });
  }
  /* ================================================================ */
  /* Quick actions sheet                                               */
  /* ================================================================ */

  const p = (title, submit = true) => () => runPalette(title, submit);
  // Items you adjust step by step or toggle while watching the result keep
  // the menu open (zoom, word wrap, key bar, editor zoom switch). Everything
  // else opens something or moves you somewhere, and closes it.
  const STAY = { stay: true };
  const zoomToast = () => toast(`Editor text ${zoomPercent()}%`);
  const c = (k) => () => combo(k);
  const MENU = [
    ['Go', [
      ['Commands', 'F1', () => sendKey({ key: 'F1' })],
      ['Go to File', '⌘P', c('mod+p')],
      ['Go to Symbol', '@', c('mod+shift+o')],
      ['Go to Line', ':', c('ctrl+g')],
      ['Explorer', '❐', c('mod+shift+e')],
      ['Search', '⌕', c('mod+shift+f')],
      ['Source Control', '⎇', c('ctrl+shift+g')],
      ['Run & Debug', '▷', c('mod+shift+d')],
      ['Extensions', '⊞', c('mod+shift+x')],
    ]],
    ['Edit', [
      ['Save', '⤓', c('mod+s')],
      ['Save All', '⇊', p('File: Save All')],
      ['Format', '≡', () => KEYS.format && combo(KEYS.format.combo)],
      ['Comment', '//', c('mod+/')],
      ['Rename', 'F2', () => sendKey({ key: 'F2' })],
      ['Quick Fix', '✦', c('mod+.')],
      ['Definition', 'F12', () => sendKey({ key: 'F12' })],
      ['References', '⇶', c('shift+F12')],
      ['Word Wrap', '↩', c('alt+z'), STAY],
    ]],
    ['View', [
      ['Sidebar', '▤', () => (isPhone() ? toggleDrawer() : wbCombo('mod+b'))],
      ['Agents', '✦', () => toggleAgents()],
      ['Terminal', '>_', c('ctrl+`')],
      ['New Terminal', '+_', c('ctrl+shift+`')],
      ['Panel', '▁', c('mod+j')],
      ['Split Editor', '◫', c('mod+\\')],
      ['Close Editor', '✕', p('View: Close Editor')],
      ['Zen Mode', '◎', p('View: Toggle Zen Mode')],
      ['Zoom In', 'A+', () => { zoomSteps(1); zoomToast(); }, STAY],
      ['Zoom Out', 'A−', () => { zoomSteps(-1); zoomToast(); }, STAY],
      ['Reset Zoom', 'A', () => { zoomReset(); zoomToast(); }, STAY],
      ['Fullscreen', '⛶', fullscreen],
    ]],
    ['Tools', [
      ['Menu Bar', '≡', openAppMenu],
      ['Settings', '⚙', c('mod+,')],
      ['Shortcuts', '⌨', p('Preferences: Open Keyboard Shortcuts')],
      ['Profiles', '☺', p('Profiles: ', false)],
      ['Theme', '◐', p('Preferences: Color Theme')],
      ['Run Task', '▶', p('Tasks: Run Task')],
      ['Reload', '⟳', () => location.reload()],
    ]],
    ['Thumbcode', [
      ['Key Bar', '⌨', () => { cfg.barMode = cfg.barMode === 'off' ? (IS_TOUCH ? 'keyboard' : 'always') : 'off'; save(); update(); toast(cfg.barMode === 'off' ? 'Key bar off' : 'Key bar on'); }, STAY],
      ['Mobile Settings', '⚙', () => openSettings()],
      ['Scroll Speed', '⇅', () => openSettings('scroll')],
      ['Show Keyboard', '⌨', toggleKeyboard],
      ['Editor Zoom', '⇲', toggleEditorZoom, STAY],
      ['Import…', '⇩', () => openImport()],
      ['Updates…', '⟳', () => openSettings('updates')],
    ]],
  ];

  function closeSheet() {
    trace('closeSheet');
    const s = document.getElementById('tc-sheet-wrap');
    if (s) s.remove();
  }

  function openMenu() {
    trace('openMenu');
    closeSheet();
    const wrap = h('div', { id: 'tc-sheet-wrap', class: 'tc-ui' });
    const backdrop = keepFocus(h('div', { class: 'pk-backdrop', onclick: closeSheet }));
    const sheet = h('div', { id: 'tc-sheet', class: 'pk-sheet' });
    sheet.append(h('div', { class: 'pk-grip' }));
    for (const [section, items] of MENU) {
      sheet.append(h('div', { class: 'pk-section' }, section));
      const grid = h('div', { class: 'pk-grid' });
      for (const [label, icon, fn, opts] of items) {
        if (label === 'Split Editor' && isPhone()) continue; // one editor at a time on phones
        const stay = !!(opts && opts.stay);
        grid.append(keepFocus(h('div', {
          class: 'pk-item' + (stay ? ' pk-stay' : ''), role: 'button',
          onclick: stay ? () => { buzz(); fn(); } : () => { closeSheet(); buzz(); setTimeout(fn, 30); },
        }, h('span', { class: 'pk-icon' }, icon), h('span', { class: 'pk-label' }, label))));
      }
      sheet.append(grid);
    }
    wrap.append(backdrop, sheet);
    document.body.append(wrap);
    sheet.style.transform = `translateY(${-bottomGap()}px)`;
  }

  /* ================================================================ */
  /* Settings panel                                                    */
  /* ================================================================ */

  function openSettings(focus) {
    closeSheet();
    document.getElementById('tc-settings')?.remove();
    const tokens = Object.keys(KEYS).join('  ');
    const rowsArea = h('textarea', { class: 'pk-input', rows: 5, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' });
    rowsArea.value = cfg.rows.join('\n');
    const mode = h('select', { class: 'pk-input' },
      [['keyboard', 'Only while the keyboard is open'], ['always', 'Always (for desktops with a touch screen)'], ['off', 'Hidden']]
        .map(([v, t]) => h('option', { value: v, selected: cfg.barMode === v }, t)));
    const size = h('input', { type: 'range', min: 26, max: 56, value: cfg.keyHeight, class: 'pk-range' });
    const check = (key, label) => {
      const box = h('input', { type: 'checkbox', checked: !!cfg[key] });
      return [h('label', { class: 'pk-check' }, box, ' ', label), box];
    };
    const [arrowsL, arrowsB] = check('arrows', 'Arrow-key cluster on the right');
    const [hapL, hapB] = check('haptics', 'Vibrate on key press');
    const [gesL, gesB] = check('gestures', 'Edge swipes (left: sidebar, right: terminal)');
    const [repL, repB] = check('repeat', 'Hold a key to repeat it');
    const [zoomL, zoomB] = check('editorZoom', 'Zoom the editor: pinch, or Ctrl + scroll (back to normal: ☰ → Reset Zoom or Ctrl+Alt+Shift+0)');
    // A slider with its value beside the label.
    const slider = (key, label, min, max, step) => {
      const val = h('b', {}, cfg[key] + '×');
      const input = h('input', { type: 'range', min, max, step, value: cfg[key], class: 'pk-range', oninput: () => { val.textContent = Number(input.value) + '×'; } });
      return [h('label', { class: 'pk-field' }, h('span', {}, label + ': ', val), input), input];
    };
    const ways = (touch, wheel) => [IS_TOUCH && touch, !touchOnly() && wheel].filter(Boolean).join(', or ');
    const [spL, spB] = slider('scrollSpeed', 'Finger: normal speed (1× follows the finger)', 0.5, 5, 0.25);
    const [whL, whB] = slider('wheelSpeed', 'Mouse wheel and touchpad: normal speed', 0.25, 5, 0.25);
    const [faL, faB] = slider('scrollFast', `Fast (${ways('drag with two fingers', 'Alt + wheel')})`, 1, 15, 1);
    const [prL, prB] = slider('scrollPrecise', `Precise (${ways('hold still a moment, then drag', 'Ctrl+Alt + wheel')})`, 0.05, 1, 0.05);
    const glideSel = h('select', { class: 'pk-input' },
      [['off', 'Stops when you lift the finger'], ['short', 'Short'], ['normal', 'Normal'], ['long', 'Long']]
        .map(([v, t]) => h('option', { value: v, selected: cfg.scrollGlide === v }, t)));
    const scrollHead = h('div', { class: 'pk-section' }, 'Scrolling');
    // [name, checkbox, on the bar by default]
    const topBoxes = !isPhone() ? [] : [...TITLE_ITEMS.map(([name]) => [name, false]), ...Object.entries(cfg.topSeen)]
      .map(([name, byDefault]) => [name, h('input', { type: 'checkbox', checked: topShown(name, byDefault) }), byDefault]);
    const layoutSel = h('select', { class: 'pk-input' },
      [['auto', 'Automatic: phone layout on narrow screens'], ['phone', 'Always phone layout'], ['desktop', 'Always desktop layout']]
        .map(([v, t]) => h('option', { value: v, selected: layoutPref() === v }, t)));
    const aboutBox = h('div', { class: 'pk-reco', id: 'pk-about' }, h('p', { class: 'pk-help' }, 'Loading…'));
    const updateBox = h('div', { class: 'pk-reco', id: 'pk-updates' }, h('p', { class: 'pk-help' }, 'Loading…'));

    const panel = h('div', { id: 'tc-settings', class: 'tc-ui pk-modal' },
      h('div', { class: 'pk-modal-card' },
        h('div', { class: 'pk-modal-head' }, h('b', {}, 'Thumbcode settings'),
          h('button', { class: 'pk-btn pk-ghost', onclick: () => panel.remove() }, '✕')),
        h('div', { class: 'pk-modal-body' },
          h('label', { class: 'pk-field' }, 'Show key bar', mode),
          h('label', { class: 'pk-field' }, 'Key rows (one row per line, tokens separated by spaces)', rowsArea),
          h('details', {}, h('summary', {}, 'Available tokens'),
            h('p', { class: 'pk-help' }, tokens),
            h('p', { class: 'pk-help' }, 'Any single character (like { or $) types that character. Ctrl/Alt/Shift: tap once = next key, tap twice = lock, three times = off. Example: tap Ctrl then press "c" on your keyboard.')),
          h('label', { class: 'pk-field' }, 'Key height', size),
          arrowsL, repL, hapL, gesL, zoomL,
          scrollHead,
          IS_TOUCH ? [spL, h('label', { class: 'pk-field' }, 'After a flick, keep rolling', glideSel)] : [],
          touchOnly() ? [] : whL,
          faL, prL,
          h('p', { class: 'pk-help' }, 'Fast and precise are multiples of the normal speed. Works in the editor, lists and terminal; saved in this browser only.'),
          topBoxes.length ? [h('div', { class: 'pk-section' }, 'Top bar buttons'),
            ...topBoxes.map(([name, box]) => h('label', { class: 'pk-check' }, box, ' ', name)),
            h('p', { class: 'pk-help' }, 'Tick a button to put it on the top bar. A file button is listed here once you have opened a file that has it.')] : [],
          h('div', { class: 'pk-section' }, 'Layout'),
          h('label', { class: 'pk-field' }, 'Thumbcode layout', layoutSel),
          h('p', { class: 'pk-help' }, 'The phone layout uses touch-friendly Thumbcode defaults on this device only (activity bar on top, no minimap, word wrap, bigger scrollbars, …). Anything in your settings.json still wins, and other devices keep the normal desktop layout. The ☰ button at the top left opens Explorer, Search, Git, Extensions and the other views as a full-screen drawer.'),
          h('div', { class: 'pk-section' }, 'Updates'),
          updateBox,
          h('div', { class: 'pk-section' }, 'Import'),
          h('p', { class: 'pk-help' }, 'Bring settings, keybindings, snippets and extensions over from code-server, VS Code, Cursor or another editor on this machine. On a PC: Command Palette (F1) → "Thumbcode: Import Settings & Extensions…".'),
          h('button', { class: 'pk-btn', onclick: () => { panel.remove(); openImport(); } }, 'Import from another editor…'),
          h('div', { class: 'pk-section' }, 'About & uninstall'),
          aboutBox),
        h('div', { class: 'pk-modal-foot' },
          h('button', { class: 'pk-btn pk-ghost', onclick: () => { cfg = Object.assign({}, DEFAULTS, { v3: true, v4: true, v5: true, v8: true }); save(); buildBar(); tidyTopBar(); panel.remove(); toast('Reset to defaults'); } }, 'Reset'),
          h('button', {
            class: 'pk-btn', onclick: () => {
              cfg.barMode = mode.value;
              cfg.rows = rowsArea.value.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 4);
              if (!cfg.rows.length) cfg.rows = DEFAULTS.rows.slice();
              cfg.keyHeight = Number(size.value);
              cfg.arrows = arrowsB.checked; cfg.haptics = hapB.checked;
              cfg.gestures = gesB.checked; cfg.repeat = repB.checked; cfg.editorZoom = zoomB.checked;
              cfg.scrollSpeed = Number(spB.value); cfg.wheelSpeed = Number(whB.value); cfg.scrollGlide = glideSel.value;
              cfg.scrollFast = Number(faB.value); cfg.scrollPrecise = Number(prB.value);
              if (topBoxes.length) {
                cfg.topShow = topBoxes.filter(([, box, on]) => !on && box.checked).map(([name]) => name);
                cfg.topHide = topBoxes.filter(([, box, on]) => on && !box.checked).map(([name]) => name);
              }
              save(); buildBar(); tidyTopBar(); panel.remove(); toast('Saved');
              if (layoutSel.value !== layoutPref()) {
                localStorage.setItem(LAYOUT_KEY, layoutSel.value);
                if (wantPhone() !== PHONE_AT_LOAD) setTimeout(() => location.reload(), 400);
              }
            },
          }, 'Save'))));
    document.body.append(panel);
    loadAbout(aboutBox);
    loadUpdates(updateBox);
    if (focus === 'uninstall') setTimeout(() => aboutBox.scrollIntoView({ block: 'center' }), 50);
    if (focus === 'scroll') setTimeout(() => scrollHead.scrollIntoView({ block: 'start' }), 50);
    if (focus === 'updates') setTimeout(() => updateBox.scrollIntoView({ block: 'center' }), 50);
  }

  async function loadAbout(box) {
    let info;
    try {
      const r = await fetch(BASE + 'api/about', { credentials: 'same-origin' });
      info = await r.json();
      if (!r.ok) throw new Error(info.error || r.statusText);
    } catch (e) {
      box.textContent = 'Could not load: ' + e.message;
      return;
    }
    box.textContent = '';
    box.append(h('p', { class: 'pk-help' },
      `Thumbcode ${info.version || ''} · Thumbcode editor ${info.editor || '?'}`), h('p', { class: 'pk-help' }, `App: ${info.app}`), h('p', { class: 'pk-help' }, `Your data: ${info.data}`));
    if (!info.installed) {
      box.append(h('p', { class: 'pk-help' }, 'Running from a source folder (npm start), so there is nothing to uninstall here. Stop it and delete the folder to remove it.'));
      return;
    }
    const purge = h('input', { type: 'checkbox' });
    let armed = null;
    const btn = h('button', {
      class: 'pk-btn pk-danger', onclick: async () => {
        if (!armed) {
          btn.textContent = purge.checked ? 'Tap again: remove Thumbcode AND your data' : 'Tap again to uninstall';
          armed = setTimeout(() => { armed = null; btn.textContent = 'Uninstall Thumbcode'; }, 5000);
          return;
        }
        clearTimeout(armed);
        btn.disabled = true; btn.textContent = 'Uninstalling…';
        try {
          const r = await fetch(BASE + 'api/uninstall', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json', 'x-thumbcode': '1' },
            body: JSON.stringify({ purge: purge.checked }),
          });
          const out = await r.json();
          if (!r.ok) throw new Error(out.error || r.status);
          showUninstalled(out);
        } catch (e) {
          btn.disabled = false; btn.textContent = 'Uninstall Thumbcode'; armed = null;
          toast('Uninstall failed: ' + e.message);
        }
      },
    }, 'Uninstall Thumbcode');
    box.append(
      h('label', { class: 'pk-check' }, purge, ' Also delete my settings, extensions and logs'),
      h('p', { class: 'pk-help' }, 'Your project files are never touched.'),
      btn);
  }

  /* ================================================================ */
  /* Updates (Mobile Settings → Updates, a banner, the Command Palette) */
  /* ================================================================ */

  const ago = (t) => { if (!t) return 'never'; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

  async function loadUpdates(box) {
    let u;
    try { u = await api('api/update'); } catch (e) { box.textContent = 'Could not load: ' + e.message; return; }
    box.textContent = '';
    const status = u.pinned ? `pinned to ${u.pinned} (THUMBCODE_EDITOR_VERSION)`
      : u.available ? `Thumbcode editor ${u.latest} is available`
        : u.latest ? 'up to date' : u.error ? `could not check: ${u.error}` : 'not checked yet';
    const p = u.push || {};
    const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
    const pcStatus = p.available ? 'a new push is on GitHub' : u.appAvailable ? `${u.appLatest} is available`
      : p.error ? `could not check: ${p.error}` : p.checkedAt || u.appLatest ? 'up to date' : 'not checked yet';
    box.append(h('p', {}, h('b', {}, `Thumbcode editor ${u.current || '?'}`), ` · ${status}`),
      h('p', {}, h('b', {}, `Thumbcode ${u.appVersion || '?'}${p.current ? ` (${p.current.slice(0, 7)})` : ''}`), ` · ${pcStatus}`,
        !p.available && u.appAvailable && u.appUrl ? ' · ' : '', !p.available && u.appAvailable && u.appUrl ? link(u.appUrl, 'what\'s new') : ''));
    if (p.available) {
      box.append(h('p', {}, `“${p.message}”${p.version ? ` · version ${p.version}` : ''} · pushed ${ago(Date.parse(p.date))} · `,
        link(`https://github.com/${p.repo}/${p.current ? `compare/${p.current}...${p.commit}` : `commits/${p.branch}`}`, 'what\'s new')));
    }
    box.append(h('p', { class: 'pk-help' }, `Checked ${ago(Math.max(u.checkedAt, p.checkedAt || 0))}. Sources: github.com/coder/code-server (the editor) and ${p.blocker ? 'the Thumbcode releases' : `github.com/${p.repo} (${p.branch})`}.`));
    const logBox = h('pre', { class: 'pk-log hidden' });
    const row = h('div', { class: 'pk-row' });
    const check = h('button', { class: 'pk-btn pk-ghost', onclick: async () => { check.disabled = true; check.textContent = 'Checking…'; try { await api('api/update/check', {}); } catch (e) { toast(e.message); } loadUpdates(box); } }, 'Check now');
    row.append(check);
    if (p.available) row.append(h('button', { class: 'pk-btn', onclick: () => startUpdate('push', box) }, 'Update Thumbcode'));
    if (p.current) row.append(h('button', { class: 'pk-btn pk-ghost', onclick: () => startUpdate('installed', box) }, 'Back to the installed version'));
    if (u.available) row.append(h('button', { class: 'pk-btn', onclick: () => startUpdate('editor', box) }, `Update editor to ${u.latest}`));
    if (u.releaseVia) { if (u.appAvailable) box.append(h('p', { class: 'pk-help' }, `Thumbcode ${u.appLatest} comes with ${u.releaseVia}.`)); }
    else if (u.installed && !p.available) row.append(h('button', { class: u.appAvailable ? 'pk-btn' : 'pk-btn pk-ghost', onclick: () => startUpdate('thumbcode', box) }, u.appAvailable ? `Update Thumbcode to ${u.appLatest}` : 'Reinstall Thumbcode'));
    else if (!u.installed && u.appAvailable) box.append(h('p', { class: 'pk-help' }, 'This copy runs from a source folder: update it with git pull, then restart (or install a release with install.sh).'));
    const auto = h('input', { type: 'checkbox', checked: u.autoUpdate, disabled: u.autoUpdateFromEnv || !!u.pinned });
    auto.addEventListener('change', async () => { try { await api('api/update/auto', { on: auto.checked }); toast(auto.checked ? 'The editor updates itself when Thumbcode starts' : 'Automatic updates off'); } catch (e) { toast(e.message); } });
    box.append(row,
      h('label', { class: 'pk-check pk-nowrap' }, auto, h('span', {}, 'Update the editor automatically when Thumbcode starts')),
      h('p', { class: 'pk-help' }, 'Updating restarts the editor: terminals restart, open files and unsaved changes are kept by the page, which then asks you to reload. Extensions update themselves from Open VSX.' + (u.autoUpdateFromEnv ? ' (Automatic updates are set by THUMBCODE_AUTO_UPDATE.)' : '')),
      logBox);
    if (u.job && u.job.running) followUpdate(box, logBox);
  }

  async function startUpdate(target, box) {
    if (target === 'editor' && !confirm('Update the Thumbcode editor now? It restarts; your terminals restart too.')) return;
    if (target === 'installed' && !confirm('Go back to the Thumbcode version that was installed? It restarts; your terminals restart too.')) return;
    if ((target === 'thumbcode' || target === 'push') && !confirm('Update Thumbcode now? It stops and starts again; terminals restart.')) return;
    try { await api('api/update', { target }); } catch (e) { return toast('Update failed: ' + e.message); }
    const logBox = box.querySelector('.pk-log');
    box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    followUpdate(box, logBox);
  }

  function followUpdate(box, logBox) {
    logBox.classList.remove('hidden');
    let ownUpdate = '';
    const t = setInterval(async () => {
      let u; try { u = await api('api/update'); } catch { if (!/reconnecting…\)$/.test(logBox.textContent)) logBox.textContent += '\n(reconnecting…)'; return; }
      const j = u.job || {};
      // Thumbcode itself restarted: its job is gone, and this page is the old one.
      if (!u.job && ownUpdate) {
        clearInterval(t);
        const done = ownUpdate === 'push' ? !!u.push.current : !u.push.current;
        if (!done) { toast('The update did not start; the installed version is running'); loadUpdates(box); return; }
        logBox.textContent += '\nDone.';
        reloadBanner(`Thumbcode was updated${u.push.current ? ` to ${u.push.current.slice(0, 7)}` : ''}. Reload to use it.`);
        logBox.after(h('button', { class: 'pk-btn', onclick: () => location.reload() }, 'Reload now'));
        return;
      }
      if (j.target === 'push' || j.target === 'installed') ownUpdate = j.target;
      logBox.textContent = (j.log || []).join('\n'); logBox.scrollTop = logBox.scrollHeight;
      if (j.running) return;
      clearInterval(t);
      if (j.ok && j.target === 'editor') {
        reloadBanner(`Updated to editor ${u.current}. Reload to use it.`);
        logBox.after(h('button', { class: 'pk-btn', onclick: () => location.reload() }, 'Reload now'));
      } else if (!j.ok) toast('Update did not finish; see the log');
      if (box.isConnected && !(j.ok && j.target === 'editor')) setTimeout(() => loadUpdates(box), 1500);
    }, 1500);
  }

  // Once per version: a banner when a newer editor is out. And when the
  // server switched versions under this page, a reload is needed.
  function watchUpdates() {
    let loaded = '';
    const tick = async () => {
      let hz; try { hz = await (await fetch(BASE + 'health', { credentials: 'same-origin' })).json(); } catch { return; }
      if (!hz.version) return;
      const now = hz.version + ' ' + (hz.app || '');
      if (!loaded) loaded = now;
      else if (now !== loaded && !document.getElementById('pk-banner')) reloadBanner('Thumbcode was updated. Reload to use it.');
    };
    tick(); setInterval(tick, 60000);
    const offer = async () => {
      if (document.visibilityState !== 'visible') return;
      let u; try { u = await api('api/update'); } catch { return; }
      // A push first (it can always be installed from here), then a Thumbcode
      // release (it brings its own tested editor), then the editor.
      const push = u.push && u.push.available;
      const pc = push || (u.appAvailable && !(u.releaseVia && u.available));
      const key = push ? 'push-' + u.push.commit : pc ? 'thumbcode-' + u.appLatest : u.latest;
      if (!(pc || u.available) || (u.job && u.job.running) || localStorage.getItem('pk-update-seen') === key || document.getElementById('pk-banner')) return;
      const b = h('div', { id: 'pk-banner', class: 'tc-ui' },
        h('span', {}, push ? `Thumbcode update on GitHub: “${u.push.message}”` : pc ? `Thumbcode ${u.appLatest} is available (you have ${u.appVersion}).` : `Thumbcode editor ${u.latest} is available (you have ${u.current}).`),
        h('button', { class: 'pk-btn', onclick: () => { b.remove(); openSettings('updates'); } }, 'Update…'),
        h('button', { class: 'pk-btn pk-ghost', onclick: () => { localStorage.setItem('pk-update-seen', key); b.remove(); } }, 'Later'));
      document.body.append(keepFocus(b));
    };
    setTimeout(offer, 15000); setInterval(offer, 10 * 60000);
  }

  /* ================================================================ */
  /* Import from code-server / VS Code / Cursor … (first start + menu) */
  /* ================================================================ */

  const api = (p, body) => fetch(BASE + p, body === undefined ? { credentials: 'same-origin' } : {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-thumbcode': '1' }, body: JSON.stringify(body),
  }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.statusText); return j; });

  // Like Cursor's "Import from VS Code": asked once, when another editor's
  // data is found on this machine.
  function offerImport() {
    const forced = sessionStorage.getItem('thumbcode-import');
    sessionStorage.removeItem('thumbcode-import');
    waitFor(() => document.querySelector('.monaco-workbench .part.editor'), 60000).then(() => setTimeout(async () => {
      try {
        const r = await api('api/import');
        if (forced || r.offer || (r.job && r.job.running)) openImport({ first: !forced && r.offer, data: r });
      } catch { /* not available */ }
    }, 2500));
  }

  async function openImport(opt = {}) {
    closeSheet();
    document.getElementById('thumbcode-import')?.remove();
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const list = h('div', { class: 'pk-sources' }, h('p', { class: 'pk-help' }, 'Looking for other editors…'));
    const logBox = h('pre', { class: 'pk-log hidden' });
    const whatBoxes = {};
    const what = [['settings', 'Settings'], ['keybindings', 'Keybindings'], ['snippets', 'Snippets, user tasks, MCP servers & prompts'], ['extensions', 'Extensions']]
      .map(([k, label]) => { const b = h('input', { type: 'checkbox', checked: true }); whatBoxes[k] = b; return h('label', { class: 'pk-check' }, b, ' ', label); });
    const other = h('input', { class: 'pk-input', placeholder: '~/.local/share/code-server', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
    const go = h('button', { class: 'pk-btn' }, 'Import');
    const skip = h('button', { class: 'pk-btn pk-ghost' }, opt.first ? 'Don\'t ask again' : 'Close');
    const close = () => panel.remove();
    let sources = [];
    const render = () => {
      list.textContent = '';
      if (!sources.length) list.append(h('p', { class: 'pk-help' }, 'No other editor found on this machine. Type the folder of one below.'));
      sources.forEach((src, i) => {
        const radio = h('input', { type: 'radio', name: 'pk-src', value: String(i), checked: i === 0 });
        const bits = [src.settings && plural(src.settings, 'setting'), src.keybindings && plural(src.keybindings, 'keybinding'),
          src.snippets && plural(src.snippets, 'snippet file'), src.extensions.length && plural(src.extensions.length, 'extension')].filter(Boolean);
        list.append(h('label', { class: 'pk-check pk-source' }, radio,
          h('span', {}, h('b', {}, src.name), h('br'), h('span', { class: 'pk-help' }, bits.join(' · ') || 'nothing to import'), h('br'),
            h('code', {}, src.user || src.ext))));
      });
    };
    const panel = h('div', { id: 'thumbcode-import', class: 'tc-ui pk-modal' },
      h('div', { class: 'pk-modal-card' },
        h('div', { class: 'pk-modal-head' }, h('b', {}, opt.first ? 'Import your editor setup?' : 'Import from another editor'),
          h('button', { class: 'pk-btn pk-ghost', onclick: close }, '✕')),
        h('div', { class: 'pk-modal-body' },
          h('p', { class: 'pk-help' }, 'Copies settings, keybindings, snippets and extensions into Thumbcode. The other editor is not changed. A setting you already have here keeps your value. Extensions built for another CPU or for a newer editor are installed from Open VSX instead.'),
          h('div', { class: 'pk-section' }, 'From'), list,
          h('details', {}, h('summary', {}, 'Another folder…'),
            h('div', { class: 'pk-row' }, other, h('button', {
              class: 'pk-btn pk-ghost', onclick: async () => {
                try { const v = other.value.trim(); const r = await api('api/import?path=' + encodeURIComponent(v)); r.sources[0].input = v; sources = r.sources.concat(sources); render(); } catch (e) { toast(e.message); }
              },
            }, 'Look'))),
          h('div', { class: 'pk-section' }, 'What'), what, logBox),
        h('div', { class: 'pk-modal-foot' }, skip, go)));
    document.body.append(panel);

    let poll = null;
    const follow = () => {
      logBox.classList.remove('hidden');
      go.disabled = true; go.textContent = 'Importing…';
      clearInterval(poll);
      poll = setInterval(async () => {
        let j; try { j = await api('api/import/status'); } catch { return; }
        logBox.textContent = (j.log || []).join('\n'); logBox.scrollTop = logBox.scrollHeight;
        if (j.running) return;
        clearInterval(poll);
        go.disabled = false; go.textContent = 'Reload window'; go.onclick = () => location.reload();
        skip.textContent = 'Close'; skip.onclick = close;
      }, 800);
    };
    skip.onclick = async () => { if (opt.first) { try { await api('api/import/skip', {}); } catch { /* ignore */ } toast('You can import later: ☰ → Import…'); } close(); };
    go.onclick = async () => {
      const pick = panel.querySelector('input[name="pk-src"]:checked');
      if (!pick) return toast('Pick where to import from');
      const src = sources[Number(pick.value)];
      const body = { source: src.input || src.id };
      for (const k of Object.keys(whatBoxes)) body[k] = whatBoxes[k].checked;
      try { await api('api/import', body); follow(); } catch (e) { toast('Import failed: ' + e.message); }
    };

    try {
      const r = opt.data || await api('api/import');
      sources = r.sources || [];
      render();
      if (r.job && r.job.running) follow();
    } catch (e) { list.textContent = 'Could not look for editors: ' + e.message; }
  }

  function showUninstalled(out) {
    document.getElementById('tc-settings')?.remove();
    document.body.append(h('div', { class: 'tc-ui pk-done' },
      h('div', { class: 'pk-modal-card' },
        h('div', { class: 'pk-modal-head' }, h('b', {}, 'Thumbcode is uninstalled')),
        h('div', { class: 'pk-modal-body' },
          h('p', {}, 'The server has stopped and its files are removed.'),
          out.kept ? h('p', { class: 'pk-help' }, `Your settings and extensions were kept in ${out.kept}. Reinstalling picks them up again.`) : h('p', { class: 'pk-help' }, 'Your settings and extensions were deleted too.'),
          h('p', { class: 'pk-help' }, 'If you added Thumbcode to your container\'s startup script, remove those lines.'),
          h('p', {}, 'You can close this tab.')))));
  }

  /* ================================================================ */
  /* Gestures                                                          */
  /* ================================================================ */

  // Swipe a Thumbcode notification (pop-up or a row in the notifications list)
  // sideways to dismiss it, like on Android. Uses Thumbcode's own clear button.
  const NOTIF = '.notifications-toasts .notification-toast-container, .notifications-center .monaco-list-row';
  function setupNotificationSwipe() {
    let sw = null;
    document.addEventListener('touchstart', (e) => {
      const el = e.touches.length === 1 && e.target.closest && e.target.closest(NOTIF);
      sw = el ? { el, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, on: false, dead: false } : null;
    }, { passive: true, capture: true });
    document.addEventListener('touchmove', (e) => {
      if (!sw || sw.dead) return;
      const t = e.touches[0];
      const dx = t.clientX - sw.x, dy = t.clientY - sw.y;
      if (!sw.on) {
        if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { sw.dead = true; return; } // scrolling
        if (Math.abs(dx) < 12) return;
        sw.on = true;
        sw.el.style.transition = 'none';
      }
      sw.dx = dx;
      sw.el.style.transform = `translateX(${dx}px)`;
      sw.el.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / sw.el.offsetWidth));
      e.preventDefault();
    }, { passive: false, capture: true });
    const end = () => {
      if (!sw || !sw.on) { sw = null; return; }
      const { el, dx } = sw;
      sw = null;
      const gone = Math.abs(dx) > Math.min(100, el.offsetWidth * 0.3);
      el.style.transition = 'transform .18s ease-out, opacity .18s ease-out';
      if (!gone) { el.style.transform = ''; el.style.opacity = ''; return; }
      buzz();
      el.style.transform = `translateX(${dx > 0 ? '' : '-'}110%)`;
      el.style.opacity = '0';
      setTimeout(() => {
        const close = el.querySelector('.codicon-notifications-clear') || el.querySelector('.codicon-notifications-hide');
        if (close) close.click();
        el.style.transition = ''; el.style.transform = ''; el.style.opacity = '';
      }, 180);
    };
    document.addEventListener('touchend', end, { capture: true });
    document.addEventListener('touchcancel', end, { capture: true });
  }

  function setupGestures() {
    let start = null;
    document.addEventListener('touchstart', (e) => {
      if (!cfg.gestures || e.touches.length !== 1 || inOwnUi(e.target) || (e.target.closest && e.target.closest(NOTIF))) { start = null; return; }
      const t = e.touches[0];
      const w = document.documentElement.clientWidth;
      const edge = t.clientX < 18 ? 'left' : t.clientX > w - 18 ? 'right' : null;
      start = edge ? { x: t.clientX, y: t.clientY, edge, done: false } : null;
    }, { passive: true, capture: true });
    document.addEventListener('touchmove', (e) => {
      if (!start || start.done) return;
      const t = e.touches[0];
      const dx = t.clientX - start.x, dy = t.clientY - start.y;
      if (Math.abs(dy) > 50) { start = null; return; }
      // Phone: the edges pull out the two drawers (files left, agents right).
      if (start.edge === 'left' && dx > 70) { start.done = true; buzz(); if (isPhone()) setDrawer(auxOpen() ? null : 'left'); else wbCombo('mod+b'); }
      if (start.edge === 'right' && dx < -70) { start.done = true; buzz(); if (isPhone()) setDrawer(sidebarOpen() ? null : 'right'); else combo('ctrl+`'); }
    }, { passive: true, capture: true });
  }

  /* ================================================================ */
  /* Phone layout: ☰ drawer for the side bar                           */
  /* ================================================================ */

  // The editor is the home screen. Two drawers slide over it:
  //   left  (☰)  = Thumbcode's side bar: Explorer, Search, Git, Extensions…
  //   right      = Thumbcode's secondary side bar: Chat / agents
  // Thumbcode's own layout toggles (top right of the title bar) open them too.
  // Only one is open at a time.
  let burger = null;
  let userDrawer = false;
  let sidebarTapAt = 0;
  const wb = () => document.querySelector('.monaco-workbench');
  const sidebarOpen = () => { const w = wb(); return !!w && !w.classList.contains('nosidebar'); };
  const auxOpen = () => { const w = wb(); return !!w && !w.classList.contains('noauxiliarybar'); };
  const isPhone = () => document.documentElement.classList.contains('pk-phone');

  // which: 'left', 'right' or null (both closed, the editor shows)
  function setDrawer(which) {
    trace('setDrawer', which, 'sidebarOpen', sidebarOpen());
    if (sidebarOpen() !== (which === 'left')) wbCombo('mod+b');
    if (auxOpen() !== (which === 'right')) wbCombo('ctrl+alt+b');
    setTimeout(layoutPhone, 120);
  }
  function toggleDrawer() { buzz(); setDrawer(sidebarOpen() ? null : 'left'); }
  function toggleAgents() { buzz(); if (isPhone()) setDrawer(auxOpen() ? null : 'right'); else wbCombo('ctrl+alt+b'); }

  // The editor's application menu (File, Edit, Selection, View, …), opened from the
  // quick-actions sheet. On a phone its ≡ button is hidden in the title bar
  // (mobile.css); older editors have it at the top of the drawer, so that is
  // opened first.
  async function openAppMenu() {
    const find = () => [...document.querySelectorAll('.monaco-workbench .menubar .menubar-menu-button')].find((e) => e.offsetWidth > 0);
    if (!find() && !sidebarOpen()) { setDrawer('left'); await waitFor(find, 1500); }
    const b = find();
    if (!b) return runPalette('View: Toggle Menu Bar', false);
    const r = b.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerType: 'mouse' };
    b.dispatchEvent(new PointerEvent('pointerdown', opts));
    b.dispatchEvent(new MouseEvent('mousedown', opts));
    b.dispatchEvent(new PointerEvent('pointerup', opts));
    b.dispatchEvent(new MouseEvent('mouseup', opts));
    b.dispatchEvent(new MouseEvent('click', opts));
  }

  // The side bar is drawn as a full-screen drawer between the title bar and
  // the status bar; Thumbcode itself still decides what is in it.
  function layoutPhone() {
    if (!burger) return;
    const phone = isPhone();
    burger.classList.toggle('hidden', !phone || !wb());
    if (!phone) return;
    const title = document.querySelector('.monaco-workbench .part.titlebar');
    const status = document.querySelector('.monaco-workbench .part.statusbar');
    const tr = title && title.offsetHeight ? title.getBoundingClientRect() : null;
    const top = tr ? tr.bottom : 0;
    const bottom = status && status.offsetHeight ? status.getBoundingClientRect().top : window.innerHeight;
    const root = document.documentElement.style;
    root.setProperty('--pk-dtop', top + 'px');
    root.setProperty('--pk-dh', Math.max(100, bottom - top) + 'px');
    const bh = tr ? tr.height : 35;
    burger.style.top = (tr ? tr.top : 0) + 'px';
    burger.style.height = bh + 'px';
    burger.style.width = Math.max(40, bh) + 'px';
    burger.classList.toggle('open', sidebarOpen());
  }

  /* Webviews in the drawers (Claude Code, and any extension panel that is a
   * webview view). Thumbcode doesn't put a webview inside its view: it keeps the
   * page in a separate layer on top of the workbench and moves that layer over
   * the view's slot. On a phone the drawers are raised above the editor
   * (z-index 40), which put them above that layer too: the panel looked empty.
   * So a webview layer that sits exactly over a slot inside an open drawer is
   * raised just above the drawer. Editor webviews (Markdown preview…) stay
   * below, so an open drawer still covers them.
   * Newer editors wrap each layer in one more element that clips it; that
   * wrapper is then what has to be raised (and placed: see mobile.css). */
  const webviewTop = (f) => { let e = f; while (e.parentElement && !e.parentElement.classList.contains('monaco-workbench')) e = e.parentElement; return e; };
  function raiseDrawerWebviews() {
    const layers = [...document.querySelectorAll('.monaco-workbench iframe.webview')].map((f) => f.parentElement);
    if (!layers.length) return;
    const drawers = isPhone() ? [...document.querySelectorAll('.monaco-workbench .part.sidebar, .monaco-workbench .part.auxiliarybar')].filter((d) => d.offsetWidth > 0) : [];
    for (const layer of layers) {
      let inDrawer = false;
      const r = layer.getBoundingClientRect();
      if (r.width > 0 && drawers.length) {
        const same = (e) => { const q = e.getBoundingClientRect(); return Math.abs(q.left - r.left) < 2 && Math.abs(q.top - r.top) < 2 && Math.abs(q.width - r.width) < 3 && Math.abs(q.height - r.height) < 3; };
        inDrawer = drawers.some((d) => [...d.querySelectorAll('.pane-body, .webview-view, .content, .composite')].some(same));
      }
      const z = inDrawer ? '41' : '';
      const top = webviewTop(layer);
      if (top.style.zIndex !== z) top.style.zIndex = z;
    }
  }

  /* One editor at a time on phones: no side-by-side split. Splits can still
   * happen (Ctrl+\\, "Open to the Side", Markdown preview, an extension opening
   * a diff beside your file, a layout restored from the PC), so whenever the
   * editor area has more than one group, Thumbcode's own "Join All Editor Groups"
   * puts everything back into one group, as tabs. Wider screens are untouched. */
  let merging = false;
  let mergeTimer = null;
  const quickInputOpen = () => { const q = document.querySelector('.quick-input-widget'); return !!q && getComputedStyle(q).display !== 'none'; };
  async function mergeSplits() {
    if (!isPhone() || merging) return;
    if (document.querySelectorAll('.monaco-workbench .part.editor .editor-group-container').length < 2) return;
    if (quickInputOpen()) { scheduleMerge(800); return; } // you're using the palette: wait
    merging = true;
    document.documentElement.classList.add('pk-quiet'); // run it without the palette flashing
    try { await runPalette('View: Join All Editor Groups'); await sleep(400); } finally {
      document.documentElement.classList.remove('pk-quiet');
      merging = false;
    }
  }
  function scheduleMerge(ms = 300) { clearTimeout(mergeTimer); mergeTimer = setTimeout(mergeSplits, ms); }

  /* ================================================================ */
  /* An opened side panel takes over the typing                        */
  /* ================================================================ */

  // Thumbcode opens a side panel (the title bar buttons, Ctrl+B, ☰) without
  // moving the cursor: what you type for the chat ends up in the file. So the
  // cursor goes to the panel's text box, or at least leaves the file.
  const PARTS = { left: '.monaco-workbench .part.sidebar', right: '.monaco-workbench .part.auxiliarybar' };
  const partOpen = (side) => (side === 'left' ? sidebarOpen() : auxOpen());

  // The webviews shown in a panel. They aren't inside it in the page, only on top of it.
  function panelFrames(part) {
    const p = part.getBoundingClientRect();
    return [...document.querySelectorAll('iframe.webview')].filter((f) => {
      const r = f.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      return r.width > 0 && r.height > 0 && getComputedStyle(f).visibility !== 'hidden' && x > p.left && x < p.right && y > p.top && y < p.bottom;
    });
  }
  // The text box to type in: a chat's, else the first one.
  function panelField(part) {
    const usable = (e) => isEditable(e) && !e.readOnly && !e.disabled && e.getClientRects().length > 0 && !e.closest('.monaco-tree-type-filter');
    const FIELDS = 'textarea, input, [contenteditable], .native-edit-context';
    const own = [...part.querySelectorAll('.interactive-input-part :is(textarea, .native-edit-context)'), ...part.querySelectorAll(FIELDS)].find(usable);
    if (own) return own;
    for (const f of panelFrames(part)) {
      try {
        let doc = f.contentDocument;
        for (let inner; (inner = doc.querySelector('iframe')) && inner.contentDocument;) doc = inner.contentDocument;
        const all = [...doc.querySelectorAll(FIELDS)].filter(usable);
        const box = all.filter((e) => e.tagName !== 'INPUT').pop() || all[0]; // a chat's box is the last one, below the messages
        if (box) return box;
      } catch { /* another site's page */ }
    }
    return null;
  }

  function setupPanelFocus() {
    let inputAt = 0; // panels that open by themselves leave the cursor alone
    for (const t of ['pointerdown', 'pointerup', 'touchend', 'keydown']) window.addEventListener(t, () => { inputAt = Date.now(); }, true);
    let run = 0, tookFrom = null;

    function enter(side) {
      const id = ++run, part = document.querySelector(PARTS[side]), started = Date.now();
      if (!part) return;
      // On a phone the keyboard stays as it is: open, it types into the panel; closed, it stays closed.
      const touch = touchOnly(), typing = !touch || !!cfg.kbLock || kbOpen;
      const step = () => {
        if (id !== run || !partOpen(side)) return;
        const again = () => { if (Date.now() - started < 3000) setTimeout(step, 100); };
        const top = document.activeElement, el = deepActive();
        if (top && top.closest && top.closest('.quick-input-widget, .monaco-dialog-box, .monaco-menu-container, .context-view, .tc-ui') && top !== catcher) return again();
        const inside = part.contains(top) || panelFrames(part).includes(top);
        if (inside && (isEditable(el) || top.tagName !== 'IFRAME')) return; // Thumbcode did it itself
        const box = typing && panelField(part);
        if (box) {
          if (!inside && isEditable(el)) tookFrom = el;
          box.focus({ preventScroll: true });
          if (deepActive() === box) return;
        }
        // No text box (yet: an extension's panel takes a moment to load). With
        // the keyboard open wait a little, or it would close and not come back.
        if (!inside && isEditable(el) && el !== catcher && cfg.kbLock !== 'open' && (!touch || !kbOpen || Date.now() - started > 600)) {
          tookFrom = el;
          el.blur();
        }
        again();
      };
      step();
    }
    // Closed again: back to where you were typing. (Not on a phone: the keyboard would pop up.)
    function leave() {
      const el = tookFrom;
      run++; tookFrom = null;
      if (!el || touchOnly()) return;
      setTimeout(() => {
        const a = document.activeElement;
        const lost = !a || a === document.body || !a.getClientRects().length || getComputedStyle(a).visibility === 'hidden';
        if (lost && el.isConnected && el.getClientRects().length) el.focus({ preventScroll: true });
      }, 60);
    }

    // Tapping somewhere yourself always wins.
    let menuSide = null; // the panel whose "…" menu (views that don't fit) is open
    const inMenu = (e) => !!(e.target.closest && e.target.closest('.context-view, .monaco-menu-container'));
    window.addEventListener('pointerdown', (e) => { run++; if (!inMenu(e)) menuSide = null; }, true);
    window.addEventListener('click', (e) => {
      const side = menuSide;
      if (side && inMenu(e)) { menuSide = null; setTimeout(() => { if (partOpen(side)) enter(side); }, 150); }
    }, true);
    waitFor(wb, 30000).then(() => {
      let was = { left: sidebarOpen(), right: auxOpen() };
      new MutationObserver(() => {
        const now = { left: sidebarOpen(), right: auxOpen() }, before = was;
        was = now;
        for (const side of ['left', 'right']) {
          if (now[side] === before[side]) continue;
          if (!now[side]) leave(); else if (Date.now() - inputAt < 1500) enter(side);
        }
      }).observe(wb(), { attributes: true, attributeFilter: ['class'] });
      // Switching to another view in an open panel.
      document.addEventListener('click', (e) => {
        const icon = e.target.closest && e.target.closest('.composite-bar .action-item');
        if (!icon) return;
        const side = icon.closest('.part.auxiliarybar') ? 'right' : icon.closest('.part.activitybar, .part.sidebar') ? 'left' : null;
        if (side && icon.querySelector('.codicon-more')) menuSide = side;
        else if (side) setTimeout(() => { if (partOpen(side)) enter(side); }, 50);
      }, true);
    });
  }

  function setupPhone() {
    burger = keepFocus(h('div', { id: 'pk-burger', class: 'tc-ui hidden', role: 'button', title: 'Explorer, Search, Git, Extensions…', onclick: toggleDrawer }, '☰'));
    document.body.append(burger);
    waitFor(() => wb() && document.querySelector('.monaco-workbench .part.editor'), 30000).then(() => {
      const loadedAt = Date.now();
      let was = { left: sidebarOpen(), right: auxOpen() };
      // Start on the editor: Thumbcode restores the side bars (and opens Chat
      // by default) as it starts up, so close them for the first few seconds.
      const home = () => { if (isPhone() && (sidebarOpen() || auxOpen())) setDrawer(null); };
      home();
      new MutationObserver(() => {
        const now = { left: sidebarOpen(), right: auxOpen() };
        if (isPhone() && Date.now() - loadedAt < 4000 && !userDrawer) home();
        // one drawer at a time: the one that just opened wins
        else if (isPhone() && now.left && now.right) setDrawer(was.left ? 'right' : 'left');
        was = now;
        layoutPhone();
        raiseDrawerWebviews();
      }).observe(wb(), { attributes: true, attributeFilter: ['class'] });
      layoutPhone();
      // webview layers are added and moved (style) as direct children of the workbench
      let queued = false;
      new MutationObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; raiseDrawerWebviews(); });
      }).observe(wb(), { childList: true, subtree: false });
      const watchLayers = new MutationObserver(() => raiseDrawerWebviews());
      const watched = new WeakSet();
      setInterval(() => {
        for (const f of document.querySelectorAll('.monaco-workbench iframe.webview')) {
          const l = f.parentElement;
          if (!watched.has(l)) { watched.add(l); watchLayers.observe(l, { attributes: true, attributeFilter: ['style'] }); }
        }
        raiseDrawerWebviews(); // also catches layers Thumbcode positioned before we watched them
      }, 1000);
      raiseDrawerWebviews();
      const editorPart = document.querySelector('.monaco-workbench .part.editor');
      if (editorPart) new MutationObserver(() => { if (isPhone()) scheduleMerge(); }).observe(editorPart, { childList: true, subtree: true });
      scheduleMerge(1500); // a split layout restored from last time
    });
    // Once the person opens a drawer, startup no longer closes them.
    // (☰, or Thumbcode's layout toggles at the top right of the title bar)
    document.addEventListener('pointerdown', (e) => {
      if (e.target === burger || (e.target.closest && e.target.closest('.monaco-workbench .titlebar .titlebar-right'))) userDrawer = true;
    }, true);
    // Opening a file from the drawer closes the drawer, like a phone app.
    document.addEventListener('pointerup', (e) => {
      if (e.target.closest && e.target.closest('.monaco-workbench .part.sidebar')) sidebarTapAt = Date.now();
    }, true);
    // (Thumbcode replaces the <title> element, so watch the whole <head>.)
    let lastTitle = document.title;
    new MutationObserver(() => {
      if (document.title === lastTitle) return;
      lastTitle = document.title;
      if (isPhone() && sidebarOpen() && Date.now() - sidebarTapAt < 1500) { sidebarTapAt = 0; setTimeout(() => sidebarOpen() && wbCombo('mod+b'), 80); }
    }).observe(document.head, { childList: true, characterData: true, subtree: true });
    // Reactive: follow the screen width live (rotation, split screen, resizing
    // a desktop window). The drawer switches at once; Thumbcode's phone defaults
    // need a reload, which a banner offers.
    PHONE_MQ.addEventListener('change', () => {
      document.documentElement.classList.toggle('pk-phone', wantPhone());
      layoutPhone();
      tidyTopBar();
      if (wantPhone() !== PHONE_AT_LOAD) {
        reloadBanner(wantPhone() ? 'Narrow screen: reload for the phone layout' : 'Wide screen: reload for the desktop layout');
      } else document.getElementById('pk-banner')?.remove();
    });
  }

  /* localhost links → the port proxy. Your browser isn't on the server, so
   * http://localhost:3000 (the Ports view's "Open in Browser", a URL printed in
   * the terminal, an extension opening its dev server) would go nowhere. Like
   * code-server, Thumbcode sends those through its port proxy instead: the port
   * subdomain (THUMBCODE_PROXY_DOMAIN) or /proxy/<port>/. */
  const PROXY_TPL = (SCRIPT && SCRIPT.dataset.proxyTemplate) || '/proxy/{{port}}/';
  function viaProxy(u) {
    try {
      const x = new URL(u, location.href);
      if (!/^https?:$/.test(x.protocol) || !x.port || x.hostname === location.hostname) return u;
      if (!/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/.test(x.hostname)) return u;
      const base = new URL(PROXY_TPL.replace('{{port}}', x.port), location.href).href.replace(/\/$/, '');
      return base + x.pathname + x.search + x.hash;
    } catch { return u; }
  }
  // Ctrl+Shift+V in a Markdown file: preview in the same tab. The built-in
  // markdown extension binds the same keys ("Open Preview") and wins the tie,
  // so take the key first whenever Thumbcode's "Preview in This Tab" (or, in
  // the preview, "Show Source in This Tab") button is showing for the active
  // editor. Keys pressed inside the preview arrive here re-sent by Thumbcode.
  function setupMarkdownKey() {
    window.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.code !== 'KeyV') return;
      const btn = document.querySelector('.editor-group-container.active .editor-actions .action-label[aria-label^="Preview in This Tab"], ' +
        '.editor-group-container.active .editor-actions .action-label[aria-label^="Show Source in This Tab"]');
      if (!btn || !btn.offsetParent) return;
      e.preventDefault(); e.stopImmediatePropagation();
      btn.click();
    }, true);
  }

  function setupLocalhostLinks() {
    const open = window.open;
    window.open = function (u, ...rest) {
      const s = u instanceof URL ? u.href : u;
      return open.call(this, typeof s === 'string' ? viaProxy(s) : u, ...rest);
    };
    // On window, capture phase: runs before anything else sees the click.
    const fix = (e) => {
      const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (a) { const n = viaProxy(a.href); if (n !== a.href) a.href = n; }
    };
    for (const t of ['pointerdown', 'click', 'auxclick']) window.addEventListener(t, fix, true);
  }

  /* ✕ for popups. Phones have no Esc key, and extensions' pop-ups (pickers,
   * input boxes, menus, hovers…) aren't made for touch. Whenever one is open,
   * a ✕ sits on its top-right corner; tapping it sends Esc, which is how Thumbcode
   * closes all of them. (Dialogs, notifications, find and peek already have one.) */
  const POPUPS = [
    '.quick-input-widget',                       // command palette, extension pickers & input boxes
    '.context-view.monaco-menu-container',       // context menus
    '.monaco-editor .suggest-widget.visible',    // suggestions
    '.monaco-editor .parameter-hints-widget.visible',
    '.monaco-editor .monaco-resizable-hover',    // editor hovers
    '.workbench-hover-container .workbench-hover',
  ].join(', ');
  function setupPopupClose() {
    if (!IS_TOUCH) return;
    const x = keepFocus(h('div', { id: 'pk-popclose', class: 'tc-ui hidden', role: 'button', title: 'Close (Esc)' }, '✕'));
    document.body.append(x);
    let target = null;
    const visible = (el) => {
      if (!el.isConnected || el.closest('.tc-ui')) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.height < 16) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
    };
    const place = () => {
      const all = [...document.querySelectorAll(POPUPS)].filter(visible);
      target = all[all.length - 1] || null; // the newest one is on top
      x.classList.toggle('hidden', !target);
      if (!target) return;
      const r = target.getBoundingClientRect();
      const size = 32;
      const w = document.documentElement.clientWidth;
      // just outside the top-right corner, so it covers nothing in the popup
      let top = r.top - size - 4;
      if (top < 2) top = Math.min(r.bottom + 4, window.innerHeight - size - 4); // no room above: below it
      x.style.top = Math.max(2, top) + 'px';
      x.style.left = Math.max(4, Math.min(r.right - size, w - size - 4)) + 'px';
    };
    let queued = false;
    const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; place(); }); } };
    new MutationObserver(later).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'aria-hidden'] });
    window.addEventListener('resize', later);
    x.addEventListener('click', () => {
      if (!target) return;
      buzz();
      const t = target;
      // Esc goes to what has focus inside the popup (the picker's input, the menu…)
      const el = t.contains(document.activeElement) ? document.activeElement : (t.querySelector('input, textarea, [tabindex]') || document.activeElement);
      sendKey({ key: 'Escape' }, el);
      setTimeout(() => {
        if (!visible(t)) return later();
        // still open (e.g. a mouse hover): tell Thumbcode the pointer left it
        t.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        later();
      }, 120);
    });
  }

  /* "New Folder" in the Open Folder box (also Add Folder to Workspace and
   * extensions asking for a folder). The editor's own box only takes a path
   * that exists. The button creates the typed path and steps into it; OK then
   * opens it. The box is shared by all pickers, so the button is there only
   * while the box asks for a folder. */
  function setupNewFolder() {
    let input = null;
    const btn = keepFocus(h('div', { id: 'tc-newfolder', class: 'tc-ui', role: 'button', title: 'Create the folder typed below' }, '+ New Folder'));
    const sync = () => {
      const bar = input.placeholder === 'Folder path' && input.closest('.quick-input-widget')?.querySelector('.quick-input-left-action-bar');
      if (!bar) btn.remove();
      else if (btn.parentElement !== bar) bar.append(btn);
    };
    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (el === input || !el.matches || !el.matches('.quick-input-widget .quick-input-box input')) return;
      input = el;
      new MutationObserver(sync).observe(el, { attributes: true, attributeFilter: ['placeholder'] });
      sync();
    });
    btn.addEventListener('click', async () => {
      buzz();
      // While you type, the box completes names of existing folders and selects
      // the part it added: that part isn't what you typed.
      const { value, selectionStart: s, selectionEnd: e } = input;
      const typed = s > 0 && s < e && e === value.length ? value.slice(0, s) : value;
      const box = input;
      let r;
      try { r = await api('api/mkdir', { path: typed }); } catch (err) { return toast(`Folder not created: ${err.message}`); }
      if (!box.isConnected || box.placeholder !== 'Folder path') return;
      box.focus({ preventScroll: true });
      if (!r.created) {
        box.setSelectionRange(box.value.length, box.value.length);
        return toast('This folder exists. Add a new name to the path first.');
      }
      box.select();
      insertText(r.path + '/');
      toast('Folder created. OK opens it.');
    });
  }

  /* Drag a folder from the Explorer onto the editor area to open it, like
   * dropping a folder on the desktop app. The editor's web version refuses
   * folders there. Files, several items at once, and Shift (drop the path into
   * the text) are left to the editor. */
  function setupFolderDrop() {
    let folder = null; // path of the folder being dragged
    let cover = null;
    const hide = () => { if (cover) cover.remove(); cover = null; };
    const end = () => { folder = null; hide(); };
    // The editor area under the pointer, unless something lies over it (a
    // drawer, a dialog). By position: webviews are drawn outside of it.
    const over = (e) => {
      const part = document.querySelector('.monaco-workbench .part.editor');
      if (!folder || e.shiftKey || !part || (e.target.closest && e.target.closest('.part:not(.editor), .monaco-dialog-modal-block'))) return null;
      const r = part.getBoundingClientRect();
      return e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom ? r : null;
    };
    // Bubble phase: the Explorer has filled in what is being dragged by now.
    window.addEventListener('dragstart', (e) => {
      end();
      const row = e.target.closest && e.target.closest('.explorer-folders-view .monaco-list-row');
      if (!row || !row.querySelector('.folder-icon') || !e.dataTransfer) return;
      // several selected: not one folder (a parent and its child arrive as just the parent)
      if (row.matches('.selected') && row.parentElement.querySelectorAll('.monaco-list-row.selected').length > 1) return;
      const uris = e.dataTransfer.getData('text/uri-list').split(/\r?\n/).filter(Boolean);
      const m = uris.length === 1 && /^vscode-remote:\/\/[^/]*(\/[^?#]*)/.exec(uris[0]);
      if (m) try { folder = decodeURIComponent(m[1]); } catch { /* not a normal path */ }
    });
    const move = (e) => {
      const r = over(e);
      if (!r) return hide();
      e.preventDefault(); // allows the drop
      e.stopImmediatePropagation();
      e.dataTransfer.dropEffect = 'copy';
      if (!cover) {
        cover = h('div', { id: 'tc-folderdrop', class: 'tc-ui' }, h('span', {}, `Drop to open “${folder.split('/').pop()}”`));
        document.body.append(cover);
      }
      Object.assign(cover.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    };
    window.addEventListener('dragenter', move, true);
    window.addEventListener('dragover', move, true);
    window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) hide(); }, true); // left the window
    window.addEventListener('drop', (e) => {
      const to = over(e) && folder;
      if (!to) return hide();
      e.preventDefault();
      e.stopImmediatePropagation();
      end();
      location.assign(`${location.pathname}?folder=${encodeURIComponent(to)}`);
    }, true);
    window.addEventListener('dragend', end, true);
  }

  /* Webviews behind a login (Tinyauth, Authelia, …).
   * Each webview frame registers a service worker. Some browser + login-proxy
   * combinations send that one request without the login cookie (browsers omit
   * cookies for module workers; scripts/patch-webview.js makes it classic), so the proxy
   * answers with a redirect to its sign-in page, which browsers refuse for
   * service workers ("The script resource is behind a redirect"). Registering
   * the same worker from this page first means the frames find it already
   * registered and make no request at all. */
  const swRegistered = new Set();
  function registerWebviewWorker(version, resourceAuthority, remoteAuthority) {
    if (!WEBVIEW_PRE || !version || !('serviceWorker' in navigator) || !window.isSecureContext) return;
    const url = new URL(encodeURI(`service-worker.js?v=${version}&vscode-resource-base-authority=${resourceAuthority}&remoteAuthority=${remoteAuthority}`), WEBVIEW_PRE).href;
    if (swRegistered.has(url)) return;
    swRegistered.add(url);
    navigator.serviceWorker.register(url, { scope: WEBVIEW_PRE }) // classic: module workers are fetched without cookies
      .catch((e) => { console.warn('[thumbcode] webview service worker:', e.message); checkLogin(); });
  }
  function setupWebviewWorker() {
    registerWebviewWorker(SCRIPT && SCRIPT.dataset.swVersion, 'vscode-resource.vscode-cdn.net', location.host);
    // Learn the exact parameters from real webview frames (future editor versions).
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        const frames = n.tagName === 'IFRAME' ? [n] : (n.querySelectorAll ? n.querySelectorAll('iframe.webview') : []);
        for (const f of frames) {
          if (!f.classList.contains('webview') || !f.src) continue;
          try {
            const q = new URL(f.src).searchParams;
            registerWebviewWorker(q.get('swVersion'), q.get('vscode-resource-base-authority'), q.get('remoteAuthority') || '');
          } catch { /* ignore */ }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  /* Login in front of Thumbcode (Tinyauth, code-server, Authelia, …) expired?
   * The editor keeps working over its open connection, but every new download
   * (webviews, extensions, icons) gets redirected to the login page, which
   * shows up as errors like "Could not register service worker … behind a
   * redirect". Check now and then and offer a one-tap sign-in. */
  let loginBanner = false;
  async function checkLogin() {
    if (loginBanner || document.visibilityState !== 'visible') return;
    try {
      const r = await fetch(BASE + 'health', { credentials: 'same-origin', redirect: 'manual', cache: 'no-store' });
      if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 407) {
        loginBanner = true;
        reloadBanner('Your login has expired, so webviews and downloads fail.', 'Sign in again');
      }
    } catch { /* offline: Thumbcode shows its own reconnect UI */ }
  }

  function reloadBanner(text, action = 'Reload') {
    document.getElementById('pk-banner')?.remove();
    const b = h('div', { id: 'pk-banner', class: 'tc-ui' },
      h('span', {}, text),
      h('button', { class: 'pk-btn', onclick: () => location.reload() }, action),
      h('button', { class: 'pk-btn pk-ghost', onclick: () => b.remove() }, '✕'));
    document.body.append(keepFocus(b));
  }

  /* ================================================================ */
  /* Boot                                                              */
  /* ================================================================ */

  function boot() {
    document.documentElement.classList.add('tc', IS_TOUCH ? 'tc-touch' : 'tc-fine');
    buildFab();
    buildBar();
    setupPanelFocus();
    setupPhone();
    setupTopBar();
    setInterval(checkLogin, 120000);
    document.addEventListener('visibilitychange', () => setTimeout(checkLogin, 500));
    // Thumbcode reports a failed webview load in a notification: check right away.
    waitFor(() => document.querySelector('.monaco-workbench .notifications-toasts'), 30000).then((n) => {
      if (n) new MutationObserver(() => { if (/Error loading webview|service worker/i.test(n.textContent)) checkLogin(); })
        .observe(n, { childList: true, subtree: true });
    });
    setupGestures();
    setupNotificationSwipe();
    setupKbLock();
    setupSelect();
    setupScroll(); // before the zoom: it takes Ctrl+Alt + wheel
    setupEditorZoom();
    restoreZoom();
    setupWebviewWorker();
    setupPopupClose();
    setupNewFolder();
    setupFolderDrop();
    setupLocalhostLinks();
    setupMarkdownKey();
    offerImport();
    watchUpdates();
    syncTheme();
    let themeTimer;
    new MutationObserver(() => { clearTimeout(themeTimer); themeTimer = setTimeout(syncTheme, 150); })
      .observe(document.head, { childList: true, subtree: true, characterData: true });
    // The workbench element appears after boot; sync theme once it exists.
    waitFor(() => document.querySelector('.monaco-workbench'), 30000).then(() => { syncTheme(); setTimeout(syncTheme, 1500); });

    const onViewport = () => update();
    if (vv) { vv.addEventListener('resize', onViewport); vv.addEventListener('scroll', onViewport); }
    window.addEventListener('resize', () => { if (!ownResize) update(); });
    window.addEventListener('orientationchange', () => setTimeout(update, 300));
    // Safety net: the key bar follows the keyboard even if an event was missed.
    if (IS_TOUCH) setInterval(() => { if (keyboardOpen() !== kbOpen) update(); }, 700);
    document.addEventListener('focusin', () => setTimeout(update, 350));
    document.addEventListener('focusout', () => setTimeout(update, 350));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.getElementById('tc-sheet-wrap')) { closeSheet(); }
      // PCs without a touch screen have no ☰
      if (e.code === 'Digit7' && e.ctrlKey && e.altKey && e.shiftKey) { e.preventDefault(); openSettings('scroll'); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.__thumbcode = {
    sendKey, insertText, runPalette, combo, openMenu, openSettings, openAppMenu, openImport, toggleDrawer, toggleKeyboard, checkLogin,
    get phone() { return isPhone(); },
    get config() { return cfg; }, get reserved() { return reserved; }, get keyboardOpen() { return kbOpen; },
  };
})();
