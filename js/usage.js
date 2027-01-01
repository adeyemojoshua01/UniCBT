/* usage.js — records visits for the admin dashboard (Firestore). Load AFTER auth.js and sync.js.
   Writes: usage_sessions (one doc per visit, small counters) and usage_exams (one doc per finished exam). */
(function () {
  'use strict';
  var ref = null, pend = { views: 0, ai: 0 }, timer = null, user = null;
  function pad(n) { return ('0' + n).slice(-2); }
  function dayOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function FV() { return firebase.firestore.FieldValue; }

  /* one small record per account: created, last sign-in, method, verified — written when someone signs in, even if they never use the app */
  function recordAccount(u) {
    if (!window.firebase || !firebase.firestore) return;
    try {
      var m = u.metadata || {}, d = { uid: u.uid, name: u.displayName || '', email: u.email || '', emailVerified: !!u.emailVerified,
        provider: (u.providerData && u.providerData[0] && u.providerData[0].providerId) || 'password', lastSeen: FV().serverTimestamp() };
      if (m.creationTime) d.createdAt = new Date(m.creationTime);
      if (m.lastSignInTime) d.lastSignIn = new Date(m.lastSignInTime);
      firebase.firestore().collection('app_users').doc(u.uid).set(d, { merge: true }).catch(function () {});
    } catch (e) {}
  }
  function enteredApp() { return document.documentElement.classList.contains('atlas-authed'); }

  function begin(u) {
    user = u;
    if (ref || !window.firebase || !firebase.firestore) return;
    var now = new Date(), sid = null, last = 0;
    try { sid = sessionStorage.getItem('atlas_sid'); last = Number(sessionStorage.getItem('atlas_sid_ts') || 0); } catch (e) {}
    var db = firebase.firestore();
    if (sid && Date.now() - last < 30 * 60e3) { ref = db.collection('usage_sessions').doc(sid); }   /* same visit (reload) */
    else {
      ref = db.collection('usage_sessions').doc();
      try { sessionStorage.setItem('atlas_sid', ref.id); } catch (e) {}
      ref.set({ uid: u.uid, name: u.displayName || '', email: u.email || '', day: dayOf(now), hour: now.getHours(), start: FV().serverTimestamp(), lastSeen: FV().serverTimestamp(),
        views: 0, ai: 0, device: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'mobile' : 'desktop',
        installed: !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches) }).catch(function () {});
    }
    try { sessionStorage.setItem('atlas_sid_ts', String(Date.now())); } catch (e) {}
  }
  function flush() {
    timer = null;
    if (!ref || !user) return;
    var v = pend.views, a = pend.ai; pend = { views: 0, ai: 0 };
    try { sessionStorage.setItem('atlas_sid_ts', String(Date.now())); } catch (e) {}
    ref.update({ views: FV().increment(v), ai: FV().increment(a), lastSeen: FV().serverTimestamp() }).catch(function () {});
  }
  function bump(k) { pend[k]++; if (!timer) timer = setTimeout(flush, 15000); }

  function logExam() {
    var d = window.app && app.data && app.data.lastResults;
    if (!d || !user || !window.firebase) return;
    firebase.firestore().collection('usage_exams').add({ uid: user.uid, subject: d.subjectName || 'Exam', pct: Number(d.percentage) || 0, score: d.score, total: d.total,
      mode: d.examMode || '', day: dayOf(new Date()), ts: FV().serverTimestamp() }).catch(function () {});
  }
  function wrap(name, fn) {
    if (!window.app || typeof app[name] !== 'function' || app[name].__usage) return;
    var o = app[name]; app[name] = function () { var r = o.apply(this, arguments); try { fn(); } catch (e) {} return r; }; app[name].__usage = true;
  }
  function wire() {
    ['showLanding', 'showCandidateOptions', 'showAllNotes', 'showSubjectNotes', 'showModeSelection'].forEach(function (n) { wrap(n, function () { bump('views'); }); });
    ['submitTheoryText', 'submitTheoryImage'].forEach(function (n) { wrap(n, function () { bump('ai'); }); });
    wrap('showSimplifiedResult', logExam);
  }
  /* tell the AI service WHO is asking (for the usage dashboard): attach the sign-in token to AI requests */
  function tagAiRequests() {
    if (window.__aiTagged) return; window.__aiTagged = true;
    var _fetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var u = window.firebase && firebase.auth && firebase.auth().currentUser;
      if (!/\/api\/ai-(brain|quiz)/.test(url) || !u) return _fetch(input, init);
      return u.getIdToken().then(function (tok) {
        var h = new Headers((init && init.headers) || (typeof input !== 'string' && input.headers) || {});
        h.set('Authorization', 'Bearer ' + tok);
        return _fetch(input, Object.assign({}, init || {}, { headers: h }));
      }, function () { return _fetch(input, init); });
    };
  }
  /* make sure the student Messages inbox is loaded even if index.html does not list it */
  function loadInbox() {
    if (window.AcademyInbox || document.getElementById('academy-inbox-js') || document.querySelector('script[src*="inbox.js"]')) return;
    var sc = document.createElement('script'); sc.id = 'academy-inbox-js'; sc.src = 'js/inbox.js'; sc.async = true; document.head.appendChild(sc);
  }
  function init() {
    if (!window.firebase || !firebase.auth) return;
    tagAiRequests();
    if (!window.__pushLoaded && !document.getElementById('push-loader')) {            /* notification permission */
      var sp = document.createElement('script'); sp.id = 'push-loader'; sp.src = 'js/push.js'; sp.defer = true; document.head.appendChild(sp);
    }
    if (!window.__inboxLoaded && !document.getElementById('inbox-loader')) {          /* the student Messages inbox */
      var sc = document.createElement('script'); sc.id = 'inbox-loader'; sc.src = 'js/inbox.js'; sc.defer = true; document.head.appendChild(sc);
    } loadInbox();
    firebase.auth().onAuthStateChanged(function (u) { if (!u) return; user = u; recordAccount(u); if (enteredApp()) begin(u); });
    document.addEventListener('atlas-signed-in', function () { var u = firebase.auth().currentUser; if (u) { user = u; begin(u); } });   /* a visit starts only once the person is really inside */
    var t = 0, iv = setInterval(function () { if (window.app || ++t > 50) { clearInterval(iv); if (window.app) wire(); } }, 200);
    document.addEventListener('visibilitychange', function () { if (document.hidden) flush(); });
    window.addEventListener('pagehide', flush);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
