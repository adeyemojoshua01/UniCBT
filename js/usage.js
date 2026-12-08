/* usage.js — records visits for the admin dashboard (Firestore). Load AFTER auth.js and sync.js.
   Writes: usage_sessions (one doc per visit, small counters) and usage_exams (one doc per finished exam). */
(function () {
  'use strict';
  var ref = null, pend = { views: 0, ai: 0 }, timer = null, user = null;
  function pad(n) { return ('0' + n).slice(-2); }
  function dayOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function FV() { return firebase.firestore.FieldValue; }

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
  function init() {
    if (!window.firebase || !firebase.auth) return;
    firebase.auth().onAuthStateChanged(function (u) { if (u) { begin(u); } });
    var t = 0, iv = setInterval(function () { if (window.app || ++t > 50) { clearInterval(iv); if (window.app) wire(); } }, 200);
    document.addEventListener('visibilitychange', function () { if (document.hidden) flush(); });
    window.addEventListener('pagehide', flush);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
