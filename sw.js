/* sw.js — lean offline fallback. Nothing is pre-stored: your own files are always fetched fresh
   from the network, and a small copy is kept ONLY to open the app when there is no internet.
   VERSION is just a label shown in the footer. */
var VERSION = '2.0.2';
var CACHE = 'academycbt-lean';
var MAX_ENTRIES = 60, MAX_BYTES = 1500000;
var CDN = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'www.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', function () {});
self.addEventListener('message', function (e) {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
  if (e.data === 'GET_VERSION' && e.source) e.source.postMessage({ type: 'VERSION', version: VERSION });
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || !/^https?:/.test(req.url)) return;
  var u = new URL(req.url);
  var same = u.origin === self.location.origin;
  if (same && u.pathname.indexOf('/__/') === 0) return;      /* Firebase sign-in pages (proxied): never cached */
  if (!same && CDN.indexOf(u.hostname) < 0) return;          /* Firebase, Google sign-in, AI calls: never touched */
  e.respondWith(same ? networkFirst(req) : cacheFirst(req));
});

function keep(cache, req, res) {
  if (!res || (res.status !== 200 && res.type !== 'opaque')) return;
  var len = parseInt(res.headers.get('content-length') || '0', 10);
  if (len > MAX_BYTES) return;                                 /* never store big media */
  cache.put(req, res.clone()).then(function () {
    return cache.keys().then(function (ks) { if (ks.length > MAX_ENTRIES) return cache.delete(ks[0]); });
  }).catch(function () {});
}
function networkFirst(req) {
  return caches.open(CACHE).then(function (cache) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { cache.match(req).then(function (hit) { if (hit && !done) { done = true; resolve(hit); } }); }, 4000);
      fetch(req, { cache: 'no-cache' }).then(function (res) {
        clearTimeout(timer); keep(cache, req, res);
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
      return hit || fetch(req).then(function (res) { keep(cache, req, res); return res; });
    });
  });
}

/* ---------- push notifications ---------- */
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'AcademyCBT', {
    body: d.body || '', icon: 'icon-192.png', badge: 'badge-96.png', tag: d.tag || 'academycbt', renotify: true,
    data: { url: d.url || './index.html#inbox' }
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || './index.html#inbox';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) { c.postMessage({ type: 'open-inbox' }); return c.focus(); }   // app already open: just show the Messages
    }
    return self.clients.openWindow(url);
  }));
});
