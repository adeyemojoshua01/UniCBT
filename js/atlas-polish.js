/* atlas-polish.js — theme toggle, page reveal, mobile dock, PWA registration.
   Load after js/init.js. Touches the app only by wrapping existing methods. */
(function () {
  'use strict';
  var root = document.documentElement;

  /* ---------- theme ---------- */
  function currentTheme() { return root.getAttribute('data-theme') === 'light' ? 'light' : 'dark'; }
  function setTheme(t, animate) {
    if (animate) { root.classList.add('atlas-theming'); setTimeout(function () { root.classList.remove('atlas-theming'); }, 450); }
    root.setAttribute('data-theme', t);
    try { localStorage.setItem('atlas_theme', t); } catch (e) {}
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f4efe3' : '#060912');
    syncThemeIcons();
  }
  function toggleTheme() { setTheme(currentTheme() === 'light' ? 'dark' : 'light', true); }
  function syncThemeIcons() {
    var cls = currentTheme() === 'light' ? 'fas fa-moon' : 'fas fa-sun';
    document.querySelectorAll('.atlas-theme-icon').forEach(function (i) { i.className = 'atlas-theme-icon ' + cls; });
  }

  /* ---------- rail button + dock ---------- */
  function build() {
    var inner = document.querySelector('header .max-w-7xl');
    if (inner && !document.getElementById('atlas-theme-btn')) {
      var b = document.createElement('button');
      b.id = 'atlas-theme-btn'; b.type = 'button'; b.title = 'Switch light / dark'; b.setAttribute('aria-label', 'Switch light or dark theme');
      b.innerHTML = '<i class="atlas-theme-icon"></i>';
      b.onclick = toggleTheme;
      inner.appendChild(b);
    }
    if (document.getElementById('atlas-dock')) return;
    var dock = document.createElement('nav');
    dock.id = 'atlas-dock'; dock.setAttribute('aria-label', 'Main');
    var items = [
      ['landing', 'fa-house', 'Home', function () { app.showLanding(); }],
      ['candidate-options', 'fa-pen-to-square', 'Practice', function () { app.showCandidateOptions(); }],
      ['all-notes', 'fa-book-open', 'Study', function () { app.showAllNotes(); }],
      ['saved', 'fa-bookmark', 'Saved', function () { app.openSaved(); }],
      ['theme', 'atlas-theme-icon', 'Theme', toggleTheme]
    ];
    items.forEach(function (it) {
      var btn = document.createElement('button');
      btn.type = 'button'; btn.setAttribute('data-dock', it[0]);
      btn.innerHTML = '<i class="' + (it[1] === 'atlas-theme-icon' ? 'atlas-theme-icon' : 'fas ' + it[1]) + '"></i><span>' + it[2] + '</span>';
      btn.onclick = it[3];
      dock.appendChild(btn);
    });
    document.body.appendChild(dock);
    syncThemeIcons();
  }
  function syncDock() {
    var mode = (window.app && app.data && app.data.mode) || '';
    document.body.setAttribute('data-mode', mode);
    document.querySelectorAll('#atlas-dock [data-dock]').forEach(function (b) {
      var k = b.getAttribute('data-dock');
      b.classList.toggle('on', k === mode || (k === 'candidate-options' && mode === 'mode-selection') || (k === 'all-notes' && mode === 'notes-browser'));
    });
  }

  /* ---------- page reveal + mode sync (wrap existing methods) ---------- */
  function wrap(name, fn) {
    if (!window.app || typeof app[name] !== 'function' || app[name].__atlas) return;
    var orig = app[name];
    app[name] = function () { var r = orig.apply(this, arguments); fn(); return r; };
    app[name].__atlas = true;
  }
  function reveal() {
    var c = document.getElementById('app-container');
    if (!c || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    c.classList.remove('atlas-swap'); void c.offsetWidth; c.classList.add('atlas-swap');
    setTimeout(function () { c.classList.remove('atlas-swap'); }, 450);
  }
  function wireApp() {
    ['showLanding', 'showCandidateOptions', 'showAllNotes', 'showSubjectNotes', 'showModeSelection'].forEach(function (n) {
      wrap(n, function () { reveal(); syncDock(); });
    });
    wrap('updateHeader', syncDock);
    wrap('renderQuestion', syncDock);
    syncDock();
  }

  function start() {
    build();
    setTheme(currentTheme(), false);
    if (window.app) wireApp();
    else { var tries = 0, t = setInterval(function () { if (window.app || ++tries > 40) { clearInterval(t); if (window.app) wireApp(); } }, 100); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  /* ---------- installable app / offline ---------- */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
})();
