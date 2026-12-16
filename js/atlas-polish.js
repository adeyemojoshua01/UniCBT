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
      wrap(n, function () { reveal(); syncDock(); setTimeout(function () { paintVersion(); if (window.atlasPaintGreeting) atlasPaintGreeting(); }, 0); });
    });
    wrap('updateHeader', syncDock);
    watchHistory();
    wrap('renderQuestion', syncDock);
    syncDock();
  }

  /* ---------- Home "Recent Results": show 3, tuck the rest behind "Show all" ---------- */
  var HIST_LIMIT = 3;
  function trimHistory() {
    document.querySelectorAll('#app-container h3').forEach(function (h) {
      if (!/recent results/i.test(h.textContent || '')) return;
      var card = h.parentNode;
      if (!card || card.getAttribute('data-atlas-trim')) return;
      var rows = Array.prototype.filter.call(card.children, function (c) { return c !== h && c.tagName === 'DIV'; });
      if (rows.length <= HIST_LIMIT) return;
      card.setAttribute('data-atlas-trim', '1');
      var wrap = document.createElement('div');
      wrap.className = 'atlas-hist';
      card.appendChild(wrap);
      rows.forEach(function (r, i) { if (i >= HIST_LIMIT) r.classList.add('atlas-hist-extra'); wrap.appendChild(r); });
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'atlas-hist-btn';
      var more = 'Show all ' + rows.length + ' results';
      btn.textContent = more;
      btn.onclick = function () { var open = wrap.classList.toggle('open'); btn.textContent = open ? 'Show less' : more; };
      card.appendChild(btn);
    });
  }
  function watchHistory() {
    var c = document.getElementById('app-container');
    if (!c || c.getAttribute('data-atlas-watch')) return;
    c.setAttribute('data-atlas-watch', '1');
    var t;
    new MutationObserver(function () { clearTimeout(t); t = setTimeout(trimHistory, 60); }).observe(c, { childList: true });
    trimHistory();
  }

  function start() {
    build();
    setTheme(currentTheme(), false);
    if (window.app) wireApp();
    else { var tries = 0, t = setInterval(function () { if (window.app || ++tries > 40) { clearInterval(t); if (window.app) wireApp(); } }, 100); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  /* ---------- show the sw.js VERSION in the on-screen version label ---------- */
  var swVersion = null, buildId = '';
  try { swVersion = localStorage.getItem('atlas_sw_version'); } catch (e) {}
  function paintVersion() {
    if (!swVersion) return;
    var ver = swVersion || '';
    document.querySelectorAll('#app-container span, #app-container p, #app-container div').forEach(function (el) {
      if (el.children.length) return;
      var name = el.getAttribute('data-atlas-name');
      if (name === null) {
        var m = (el.textContent || '').trim().match(/^version\s+\S+\s*(.*)$/i); /* e.g. "version 3.0.1 AcadamyCBT" */
        if (!m) return;
        name = m[1]; el.setAttribute('data-atlas-name', name);
      }
      el.textContent = 'version ' + (ver || '3.0.1') + (name ? ' ' + name : '');
    });
  }
  window.atlasPaintVersion = paintVersion;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (e.data && e.data.type === 'VERSION') {
        swVersion = e.data.version;
        try { localStorage.setItem('atlas_sw_version', swVersion); } catch (x) {}
        paintVersion();
      }
    });
    navigator.serviceWorker.ready.then(function (reg) {
      if (reg.active) reg.active.postMessage('GET_VERSION');
    }).catch(function () {});
  }

  /* ---------- installable app / offline / update bar ---------- */
  /* (showUpdateBar is defined just below) */
  function showUpdateBar(worker) {
    if (document.getElementById('atlas-update')) return;
    var bar = document.createElement('div');
    bar.id = 'atlas-update'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<span><i class="fas fa-arrow-rotate-right"></i> A new version is ready</span><button type="button">Refresh</button><button type="button" class="later" aria-label="Dismiss">Later</button>';
    var btns = bar.querySelectorAll('button');
    btns[0].onclick = function () { btns[0].textContent = 'Updating…'; if (worker) worker.postMessage('SKIP_WAITING'); setTimeout(function () { location.reload(); }, worker ? 2500 : 0); };
    btns[1].onclick = function () { bar.remove(); };
    document.body.appendChild(bar);
  }
  /* ---------- AUTO update detection (no version number to change) ----------
     Fingerprints your site files each time the app is opened. If any file changes
     while someone is using the app, the "new version ready" bar appears by itself.
     Add or remove file paths below to match your site (data / question-bank files too). */
  var WATCH = ['index.html', 'css/style.css', 'css/theme-aurora.css', 'css/study-features.css', 'css/theme-atlas.css',
    'js/image-viewer.js', 'js/app-core.js', 'js/app-exam.js', 'js/app-ai.js', 'js/app-results.js', 'js/explanation-viewer.js', 'js/navigation.js',
    'js/verse-popup.js', 'js/math-formatter.js', 'js/init.js', 'js/atlas-polish.js', 'js/video-single.js', 'js/video-quality.js', 'js/video-rotate.js', 'js/ai-quiz-maker.js', 'js/auth.js', 'js/sync.js', 'js/firebase-config.js'];
  var loadedFp = null, lastCheck = 0;
  function hash(str) { var h = 5381; for (var i = 0; i < str.length; i++) { h = ((h << 5) + h + str.charCodeAt(i)) | 0; } return (h >>> 0).toString(36); }
  function fingerprint() {
    return Promise.all(WATCH.map(function (u) {
      return fetch(u, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) { return u + ':' + hash(t); }).catch(function () { return u + ':x'; });
    })).then(function (parts) { return hash(parts.join('|')); });
  }
  function autoCheck(force) {
    if (!navigator.onLine) return;
    var now = Date.now();
    if (!force && now - lastCheck < 2 * 60 * 1000) return;
    lastCheck = now;
    fingerprint().then(function (fp) {
      if (loadedFp === null) { loadedFp = fp; buildId = fp.slice(0, 6); paintVersion(); return; }
      if (fp !== loadedFp) showUpdateBar(null);
    });
  }
  window.addEventListener('load', function () { setTimeout(function () { autoCheck(true); }, 1500); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) autoCheck(false); });
  window.addEventListener('online', function () { autoCheck(true); });
  setInterval(function () { autoCheck(false); }, 5 * 60 * 1000);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloading || !sessionStorage.getItem('atlas_sw_seen')) return; /* ignore the very first install */
      if (window.app && app.data && app.data.mode === 'test') return; /* never reload in the middle of an exam */
      reloading = true; location.reload();
    });
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
        sessionStorage.setItem('atlas_sw_seen', navigator.serviceWorker.controller ? '1' : '');
        if (!navigator.serviceWorker.controller) sessionStorage.removeItem('atlas_sw_seen');
        if (reg.waiting && navigator.serviceWorker.controller) showUpdateBar(reg.waiting);
        reg.addEventListener('updatefound', function () {
          var w = reg.installing;
          if (!w) return;
          w.addEventListener('statechange', function () {
            if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar(w);
          });
        });
        /* look for a new version when the app is opened/returned to, and every 30 min */
        var check = function () { reg.update().catch(function () {}); };
        document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
        setInterval(check, 30 * 60 * 1000);
      }).catch(function () {});
    });
  }
})();
