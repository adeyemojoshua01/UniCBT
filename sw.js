/* sw.js — offline support. Stale-while-revalidate: pages open instantly from cache,
   and a fresh copy is fetched in the background (edits show on the next visit). */
var CACHE = 'academycbt-v1';
var SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon.svg', 'css/style.css', 'css/theme-aurora.css', 'css/study-features.css', 'css/theme-atlas.css',
  'js/app-core.js', 'js/app-exam.js', 'js/app-ai.js', 'js/app-results.js', 'js/explanation-viewer.js', 'js/navigation.js', 'js/init.js', 'js/atlas-polish.js'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (u) { return c.add(u).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || !/^https?:/.test(req.url)) return;
  if (req.url.indexOf('api.anthropic.com') !== -1) return; /* never cache AI calls */
  e.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    });
  }));
});
