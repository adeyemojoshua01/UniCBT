/* sw.js — offline support + fast updates for AcademyCBT.
   ┌─────────────────────────────────────────────────────────────┐
   │  Updates are now detected AUTOMATICALLY (atlas-polish.js).  │
   │  VERSION is only a label; change it when you like.          │
   └─────────────────────────────────────────────────────────────┘ */
var VERSION = '3.1.39';
var CACHE = 'academycbt-' + VERSION;
var SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon.svg', 'css/style.css', 'css/theme-aurora.css', 'css/study-features.css', 'css/theme-atlas.css',
  'js/app-core.js', 'js/app-exam.js', 'js/app-ai.js', 'js/app-results.js', 'js/explanation-viewer.js', 'js/navigation.js', 'js/init.js', 'js/atlas-polish.js', 'js/auth.js', 'js/firebase-config.js'];

self.addEventListener('install', function (e) {
  /* no skipWaiting here: the page shows the update bar and asks us when the user agrees */
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (u) {
      return fetch(new Request(u, { cache: 'reload' })).then(function (r) { if (r.ok) return c.put(u, r); }).catch(function () {});
    }));
  }));
});
self.addEventListener('message', function (e) {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
  if (e.data === 'GET_VERSION' && e.source) e.source.postMessage({ type: 'VERSION', version: VERSION });
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

/* own files: network first (always the newest), cache when offline or slow (>4 s)
   other sites (CDN libraries, fonts): cache first, refreshed in the background */
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || !/^https?:/.test(req.url)) return;
  if (req.url.indexOf('api.anthropic.com') !== -1) return; /* never cache AI calls */
  var same = new URL(req.url).origin === self.location.origin;
  e.respondWith(same ? networkFirst(req) : cacheFirst(req));
});

function networkFirst(req) {
  return caches.open(CACHE).then(function (cache) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () {
        cache.match(req).then(function (hit) { if (hit && !done) { done = true; resolve(hit); } });
      }, 4000);
      fetch(req, { cache: 'no-cache' }).then(function (res) {
        clearTimeout(timer);
        if (res && res.status === 200) cache.put(req, res.clone()).catch(function () {});
        if (!done) { done = true; resolve(res); }
      }).catch(function () {
        clearTimeout(timer);
        cache.match(req).then(function (hit) { if (!done) { done = true; resolve(hit || Response.error()); } });
      });
    });
  });
}
function cacheFirst(req) {
  return caches.open(CACHE).then(function (cache) {
    return cache.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && (res.status === 200 || res.type === 'opaque')) cache.put(req, res.clone()).catch(function () {});
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    });
  });
}
