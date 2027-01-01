/* push.js — asks (politely) for permission to send notifications, and registers this device.
   Works in the browser and in the installed app. On iPhone, notifications only work after "Add to Home Screen". */
(function () {
  'use strict';
  if (window.__pushLoaded) return; window.__pushLoaded = true;
  var DISMISS = 'cbt_push_dismiss', SAVED = 'cbt_push_saved', db = null, user = null, tries = 0;
  function $(id) { return document.getElementById(id); }
  function num(k) { try { return Number(localStorage.getItem(k) || 0); } catch (e) { return 0; } }
  function put(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) {} }
  function supported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function standalone() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function inExam() { return !!(window.app && app.data && app.data.mode === 'test'); }
  function u8(s) { var p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')), a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; }
  function sha(s) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }); }
  function timeout(p, ms) { return Promise.race([p, new Promise(function (res) { setTimeout(res, ms); })]); }

  function subscribe() {
    return navigator.serviceWorker.ready.then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (sub) return sub;
        return fetch('/api/push-key').then(function (r) { return r.json(); }).then(function (j) {
          if (!j.key) throw new Error('Notifications are not set up on the server yet.');
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(j.key) });
        });
      });
    });
  }
  function save(sub) {
    return sha(sub.endpoint).then(function (id) {
      return db.collection('push_subs').doc(id).set({ uid: user.uid, email: user.email || '', sub: JSON.stringify(sub.toJSON()), ua: navigator.userAgent.slice(0, 120), standalone: standalone(), at: firebase.firestore.FieldValue.serverTimestamp() })
        .then(function () { put(SAVED, JSON.stringify({ uid: user.uid, at: Date.now() })); return id; });
    });
  }
  function toast(t) {
    var d = document.createElement('div'); d.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(150px + env(safe-area-inset-bottom));z-index:2300;padding:11px 16px;border-radius:14px;background:#0a0f1c;color:#efe9da;border:1px solid rgba(217,178,76,.5);font-size:.88rem;max-width:90vw';
    d.textContent = t; document.body.appendChild(d); setTimeout(function () { d.remove(); }, 5000);
  }
  function enable() {
    if (!supported() || !user) return Promise.resolve('unsupported');
    return Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') return perm;
      return subscribe().then(save).then(function () { toast('Notifications are on'); return 'granted'; });
    }).catch(function (e) { toast(e && e.message ? e.message : 'Could not turn on notifications.'); return 'error'; });
  }
  // when someone signs out, this phone stops getting THEIR notifications
  function unlink() {
    if (!supported() || !db) return Promise.resolve();
    return timeout(navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return;
      return sha(sub.endpoint).then(function (id) { return db.collection('push_subs').doc(id).delete().catch(function () {}); }).then(function () { return sub.unsubscribe().catch(function () {}); });
    }), 3000).catch(function () {}).then(function () { put(SAVED, ''); });
  }

  function card(html, onYes, yesText, noText, days) {
    if ($('push-card')) return;
    var c = document.createElement('div'); c.id = 'push-card'; c.setAttribute('role', 'dialog');
    c.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(92px + env(safe-area-inset-bottom));z-index:1500;max-width:460px;margin:auto;padding:16px;border-radius:18px;background:var(--ink-850,#0e1526);color:var(--vellum,#efe9da);border:1px solid var(--gold-dim,rgba(217,178,76,.45));box-shadow:0 20px 50px -14px rgba(0,0,0,.85)';
    c.innerHTML = '<div style="display:flex;gap:12px"><i class="fas fa-bell" style="color:var(--gold,#d9b24c);font-size:1.3rem;margin-top:3px"></i><div style="flex:1;font-size:.92rem;line-height:1.5">' + html + '</div></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end"><button type="button" data-n style="padding:9px 14px;border-radius:12px;border:1px solid rgba(239,233,218,.2);background:transparent;color:inherit;font:inherit">' + noText + '</button>' +
      (yesText ? '<button type="button" data-y style="padding:9px 16px;border-radius:12px;border:0;background:var(--gold-fill,#d9b24c);color:var(--on-gold,#17110a);font:inherit;font-weight:800">' + yesText + '</button>' : '') + '</div>';
    document.body.appendChild(c);
    c.querySelector('[data-n]').onclick = function () { put(DISMISS, Date.now() + days * 864e5); c.remove(); };
    var y = c.querySelector('[data-y]'); if (y) y.onclick = function () { c.remove(); onYes(); };
  }

  function check() {
    if (!user || !db) return;
    if (!supported()) {
      if (isIOS() && !standalone() && Date.now() > num(DISMISS))                               // iPhone browser tab: notifications need the installed app
        card('<b>Get notifications on iPhone</b><br>Tap <b>Share</b>, then <b>Add to Home Screen</b>, and open AcademyCBT from your home screen. Then you can turn notifications on.', null, '', 'Got it', 7);
      return;
    }
    var perm = Notification.permission;
    if (perm === 'granted') {                                                                    // already allowed: keep this device registered
      var s = {}; try { s = JSON.parse(localStorage.getItem(SAVED) || '{}'); } catch (e) {}
      if (s.uid !== user.uid || Date.now() - (s.at || 0) > 864e5) subscribe().then(save).catch(function () {});
      return;
    }
    if (perm !== 'default' || Date.now() < num(DISMISS)) return;
    if (inExam()) { if (tries++ < 6) setTimeout(check, 20000); return; }
    card('<b>Turn on notifications?</b><br>We will tell you when you get a message or an announcement. You can change this later in your phone settings.', enable, 'Turn on', 'Not now', 3);
  }
  function start(u) {
    if (db || !window.firebase || !firebase.firestore) return;
    user = u; db = firebase.firestore();
    setTimeout(check, 6000);                                                                     // let the app open first
  }
  function init() {
    if (!window.firebase || !firebase.auth) return;
    document.addEventListener('atlas-signed-in', function () { var u = firebase.auth().currentUser; if (u) start(u); });
    firebase.auth().onAuthStateChanged(function (u) { if (u && document.documentElement.classList.contains('atlas-authed')) start(u); });
  }
  window.AcademyPush = { enable: enable, unlink: unlink, status: function () { return supported() ? Notification.permission : 'unsupported'; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
