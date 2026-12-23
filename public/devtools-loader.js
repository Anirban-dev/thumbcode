/*
 * Thumbcode DevTools for forwarded websites (https://3000-…, /proxy/3000/…).
 * Phone browsers have no DevTools, so Thumbcode adds this small script to the
 * pages of websites it forwards (never to the editor). It shows a small 🐞
 * button you can drag anywhere; tapping it loads Eruda, a
 * console, element inspector, network and storage viewer made for phones.
 * Console messages and errors from the moment the page loads are kept, so they
 * show up even when DevTools is opened later. DevTools' "Thumbcode" tab can
 * hide the button on this website.
 */
(function () {
  'use strict';
  // One button per page: a frame inside a page that already has one doesn't
  // get a second. Everything else does: phones, PCs, pages shown in a frame.
  var parentHasIt = false;
  try { parentHasIt = window.parent !== window && !!window.parent.__thumbcodeDevtools; } catch (e) { /* another address */ }
  if (window.__thumbcodeDevtools || parentHasIt) return;
  window.__thumbcodeDevtools = true;

  // Path-style forwarding (/proxy/3000/…): the on/off switch lives under it.
  var m = /^\/proxy\/\d+(?=\/)/.exec(location.pathname);
  var base = (m ? m[0] : '') + '/__thumbcode_devtools/';
  var POS_KEY = 'thumbcode.devtools.pos';

  // Keep what the page logs until DevTools is opened (at most 500 messages).
  var early = [];
  var orig = {};
  ['log', 'info', 'warn', 'error', 'debug'].forEach(function (k) {
    orig[k] = console[k];
    console[k] = function () {
      if (early && early.length < 500) early.push([k, Array.prototype.slice.call(arguments)]);
      return orig[k].apply(console, arguments);
    };
  });
  window.addEventListener('error', function (e) { if (early && early.length < 500) early.push(['error', [e.error || e.message]]); });
  window.addEventListener('unhandledrejection', function (e) { if (early && early.length < 500) early.push(['error', ['Unhandled promise rejection:', e.reason]]); });

  function savedPos() {
    try { var p = JSON.parse(localStorage.getItem(POS_KEY)); if (p && p.x >= 0 && p.y >= 0) return p; } catch (e) { /* none */ }
    return { x: 1, y: 0.75 }; // right edge, lower quarter (fractions of the free space)
  }

  // The button, in its own shadow root so the website's CSS can't touch it.
  var SIZE = 40;
  var host = document.createElement('thumbcode-devtools');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;width:' + SIZE + 'px;height:' + SIZE + 'px;touch-action:none;';
  var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  var btn = document.createElement('div');
  btn.setAttribute('role', 'button');
  btn.setAttribute('aria-label', 'Open DevTools');
  btn.title = 'DevTools (drag to move)';
  btn.textContent = '🐞';
  btn.style.cssText = 'width:' + SIZE + 'px;height:' + SIZE + 'px;border-radius:50%;background:rgba(32,32,32,.78);color:#fff;' +
    'display:flex;align-items:center;justify-content:center;font:20px/1 sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.35);' +
    'user-select:none;-webkit-user-select:none;cursor:pointer;opacity:.85;';
  root.appendChild(btn);

  function place(p) {
    var w = document.documentElement.clientWidth, h = window.innerHeight;
    host.style.left = Math.round(4 + p.x * Math.max(0, w - SIZE - 8)) + 'px';
    host.style.top = Math.round(4 + p.y * Math.max(0, h - SIZE - 8)) + 'px';
  }
  var pos = savedPos();
  place(pos);
  window.addEventListener('resize', function () { place(pos); });

  // Drag to move; a tap (no real movement) opens DevTools.
  var st = null;
  host.addEventListener('pointerdown', function (e) {
    var r = host.getBoundingClientRect();
    st = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false, id: e.pointerId };
    try { host.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });
  host.addEventListener('pointermove', function (e) {
    if (!st || e.pointerId !== st.id) return;
    var dx = e.clientX - st.x, dy = e.clientY - st.y;
    if (!st.moved && Math.sqrt(dx * dx + dy * dy) < 8) return;
    st.moved = true;
    var w = document.documentElement.clientWidth, h = window.innerHeight;
    var left = Math.min(Math.max(4, st.left + dx), w - SIZE - 4);
    var top = Math.min(Math.max(4, st.top + dy), h - SIZE - 4);
    pos = { x: (left - 4) / Math.max(1, w - SIZE - 8), y: (top - 4) / Math.max(1, h - SIZE - 8) };
    host.style.left = left + 'px';
    host.style.top = top + 'px';
  });
  function end(e) {
    if (!st || (e && e.pointerId !== st.id)) return;
    var tap = !st.moved;
    st = null;
    if (tap) return open();
    try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch (err) { /* private mode */ }
  }
  host.addEventListener('pointerup', end);
  host.addEventListener('pointercancel', function () { st = null; });

  function attach() { (document.body || document.documentElement).appendChild(host); }
  if (document.body) attach(); else document.addEventListener('DOMContentLoaded', attach);

  // Tap: load Eruda (only now), hand over the messages kept so far, open it.
  // Eruda's own (also draggable) button then takes this one's place.
  var loading = false;
  function open() {
    if (loading) return;
    loading = true;
    btn.textContent = '…';
    // An AMD loader on the page (RequireJS…) would take Eruda as a module
    // instead of window.eruda: hide it while Eruda loads.
    var amd = window.define;
    window.define = undefined;
    var s = document.createElement('script');
    s.src = '/__thumbcode_devtools/eruda.js';
    s.onerror = function () { window.define = amd; loading = false; btn.textContent = '🐞'; orig.warn.call(console, '[Thumbcode] could not load DevTools'); };
    s.onload = function () {
      window.define = amd;
      var eruda = window.eruda;
      if (!eruda) { loading = false; btn.textContent = '🐞'; return; }
      var list = early;
      early = null;
      for (var k in orig) console[k] = orig[k]; // Eruda installs its own
      eruda.init();
      eruda.add({
        name: 'Thumbcode',
        init: function ($el) {
          this._$el = $el;
          $el.html('<div style="padding:12px;line-height:1.5">' +
            '<p>Thumbcode adds these DevTools to the websites it forwards, on phones and tablets.</p>' +
            '<button class="tc-devtools-off" style="margin-top:8px;padding:8px 12px">Hide the DevTools button on this website</button>' +
            '<p style="margin-top:8px;opacity:.7">To bring it back, open ' + base + 'on on this website.</p></div>');
          $el.find('.tc-devtools-off').on('click', function () {
            location.href = base + 'off?back=' + encodeURIComponent(location.pathname + location.search + location.hash);
          });
        },
        show: function () { this._$el.show(); },
        hide: function () { this._$el.hide(); },
        destroy: function () {},
      });
      var r = host.getBoundingClientRect();
      try { eruda.position({ x: r.left, y: r.top }); } catch (err) { /* older Eruda */ }
      host.remove();
      if (list && list.length) {
        console.info('[Thumbcode] ' + list.length + ' message(s) logged before DevTools opened:');
        list.forEach(function (msg) { console[msg[0]].apply(console, msg[1]); });
      }
      eruda.show();
    };
    (document.head || document.documentElement).appendChild(s);
  }
})();
