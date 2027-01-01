/* inbox.js — "Messages" for students: messages from the AcademyCBT team, announcements to everyone, and replies.
   Needs Firestore (loaded in index.html) and a signed-in student. Load after auth.js / usage.js. */
(function () {
  'use strict';
  if (window.__inboxLoaded) return; window.__inboxLoaded = true;   // safe if the script is included twice
  var db, uid, user, msgs = [], bcs = [], isOpen = false, firstLoad = true, sending = false, autoShown = false;
  var SEEN = 'cbt_inbox_seen', FIRST = 'cbt_inbox_first';
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function ms(t) { return t && t.toMillis ? t.toMillis() : (typeof t === 'number' ? t : Date.now()); }
  function num(k) { try { return Number(localStorage.getItem(k) || 0); } catch (e) { return 0; } }
  function put(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) {} }
  function inExam() { return !!(window.app && app.data && app.data.mode === 'test'); }

  var st = document.createElement('style');
  st.textContent =
    '#inbox-fab{position:fixed;right:14px;bottom:calc(86px + env(safe-area-inset-bottom));z-index:900;width:52px;height:52px;border-radius:50%;border:1px solid var(--gold-dim,rgba(217,178,76,.45));background:var(--ink-850,#0e1526);color:var(--gold,#d9b24c);font-size:1.15rem;cursor:pointer;box-shadow:0 12px 28px -10px rgba(0,0,0,.7)}' +
    '@media(min-width:1024px){#inbox-fab{bottom:22px;right:22px}}body[data-mode="test"] #inbox-fab{display:none}' +
    '#inbox-fab .bd{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:#c8344f;color:#fff;font:700 .72rem system-ui;display:none;align-items:center;justify-content:center}' +
    '#inbox-back{position:fixed;inset:0;z-index:2400;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center}' +
    '#inbox-panel{width:100%;max-width:520px;height:min(86vh,680px);display:flex;flex-direction:column;border-radius:22px 22px 0 0;background:var(--ink-850,#0e1526);color:var(--vellum,#efe9da);border:1px solid var(--rule,rgba(239,233,218,.14));box-shadow:0 -20px 60px -20px rgba(0,0,0,.8)}' +
    '@media(min-width:640px){#inbox-back{align-items:center}#inbox-panel{border-radius:22px;height:min(80vh,640px)}}' +
    '#inbox-panel header{display:flex;align-items:center;justify-content:space-between;padding:16px 18px;border-bottom:1px solid var(--rule,rgba(239,233,218,.12))}#inbox-panel header b{font:500 1.2rem Georgia,serif}' +
    '#inbox-panel header button{border:0;background:none;color:inherit;font-size:1.5rem;cursor:pointer;opacity:.7}' +
    '#inbox-list{flex:1;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px}' +
    '.ib-msg{max-width:84%;padding:10px 13px;border-radius:16px;font-size:.93rem;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}.ib-msg small{display:block;margin-top:4px;font-size:.68rem;opacity:.55}' +
    '.ib-admin{align-self:flex-start;background:var(--ink-800,#131c31);border:1px solid var(--rule,rgba(239,233,218,.12));border-bottom-left-radius:4px}' +
    '.ib-me{align-self:flex-end;background:var(--gold-fill,#d9b24c);color:var(--on-gold,#17110a);border-bottom-right-radius:4px}' +
    '.ib-bc{align-self:stretch;max-width:none;border:1px solid var(--gold-dim,rgba(217,178,76,.45));background:linear-gradient(90deg,rgba(217,178,76,.12),transparent);border-radius:14px}.ib-bc .tag{font-size:.68rem;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--gold,#d9b24c);margin-bottom:4px}.ib-bc b{display:block;margin-bottom:3px}' +
    '.ib-empty{margin:auto;text-align:center;opacity:.6;font-size:.9rem;padding:20px}' +
    '#inbox-form{display:flex;gap:8px;padding:12px 14px;border-top:1px solid var(--rule,rgba(239,233,218,.12))}#inbox-form textarea{flex:1;resize:none;height:44px;max-height:110px;padding:11px 12px;border-radius:14px;border:1px solid var(--rule,rgba(239,233,218,.18));background:var(--ink-800,#131c31);color:inherit;font:inherit;font-size:.95rem}' +
    '#inbox-form button{padding:0 18px;border-radius:14px;border:0;font-weight:800;cursor:pointer;background:var(--gold-fill,#d9b24c);color:var(--on-gold,#17110a)}#inbox-form button:disabled{opacity:.6}' +
    '#inbox-toast{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(150px + env(safe-area-inset-bottom));z-index:2300;padding:11px 16px;border-radius:14px;background:#0a0f1c;color:#efe9da;border:1px solid rgba(217,178,76,.5);box-shadow:0 14px 34px -10px rgba(0,0,0,.8);font-size:.88rem;cursor:pointer;max-width:90vw}';
  document.head.appendChild(st);

  function unread() {
    var seen = num(SEEN), since = Math.max(seen, num(FIRST));
    return msgs.filter(function (m) { return m.from === 'admin' && m.at > seen; }).length + bcs.filter(function (b) { return b.at > since; }).length;
  }
  function badge() { var f = $('inbox-fab'); if (!f) return; var n = unread(), b = f.querySelector('.bd'); b.textContent = n > 9 ? '9+' : String(n); b.style.display = n ? 'flex' : 'none'; }
  function when(t) { var d = new Date(t), today = new Date(); return (d.toDateString() === today.toDateString() ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ') + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }

  function draw() {
    var list = $('inbox-list'); if (!list) return;
    var since = num(FIRST) - 30 * 864e5, items = [];                      // announcements from the last 30 days only
    bcs.forEach(function (b) { if (b.at >= since) items.push({ k: 'bc', at: b.at, b: b }); });
    msgs.forEach(function (m) { items.push({ k: m.from === 'admin' ? 'admin' : 'me', at: m.at, m: m }); });
    items.sort(function (a, b) { return a.at - b.at; });
    list.innerHTML = items.length ? items.map(function (it) {
      if (it.k === 'bc') return '<div class="ib-msg ib-bc"><div class="tag">Announcement</div>' + (it.b.title ? '<b>' + esc(it.b.title) + '</b>' : '') + esc(it.b.text) + '<small>' + when(it.at) + '</small></div>';
      return '<div class="ib-msg ' + (it.k === 'me' ? 'ib-me' : 'ib-admin') + '">' + esc(it.m.text) + '<small>' + (it.k === 'me' ? 'You' : 'AcademyCBT') + ' · ' + when(it.at) + '</small></div>';
    }).join('') : '<div class="ib-empty">No messages yet.<br>Write to the AcademyCBT team below. We read every reply.</div>';
    list.scrollTop = list.scrollHeight;
  }
  function markSeen() {
    put(SEEN, Date.now()); badge();
    try { db.collection('chats').doc(uid).set({ uid: uid, unreadUser: 0 }, { merge: true }).catch(function () {}); } catch (e) {}
  }
  function open() {
    if ($('inbox-back')) return;
    var b = document.createElement('div'); b.id = 'inbox-back';
    b.innerHTML = '<div id="inbox-panel" role="dialog" aria-modal="true" aria-label="Messages"><header><b>Messages</b><button type="button" aria-label="Close">&times;</button></header><div id="inbox-list"></div>' +
      '<form id="inbox-form"><textarea id="inbox-text" maxlength="1000" placeholder="Write a message…" aria-label="Your message"></textarea><button type="submit">Send</button></form></div>';
    document.body.appendChild(b); isOpen = true;
    b.querySelector('header button').onclick = close;
    b.addEventListener('click', function (e) { if (e.target === b) close(); });
    $('inbox-form').onsubmit = function (e) { e.preventDefault(); send(); };
    draw(); markSeen();
  }
  function close() { var b = $('inbox-back'); if (b) b.remove(); isOpen = false; }

  function send() {
    var t = $('inbox-text'), text = (t.value || '').trim();
    if (!text || sending) return;
    sending = true; var btn = $('inbox-form').querySelector('button'); btn.disabled = true;
    var FV = firebase.firestore.FieldValue, ref = db.collection('chats').doc(uid), batch = db.batch();
    batch.set(ref.collection('messages').doc(), { from: 'user', text: text.slice(0, 1000), at: FV.serverTimestamp() });
    batch.set(ref, { uid: uid, name: user.displayName || (function () { try { return localStorage.getItem('atlas_name') || ''; } catch (e) { return ''; } })(), email: user.email || '',
      lastText: text.slice(0, 120), lastFrom: 'user', lastAt: FV.serverTimestamp(), unreadAdmin: FV.increment(1), unreadUser: 0 }, { merge: true });
    batch.commit().then(function () { t.value = ''; }).catch(function () { alert('Could not send. Check your internet and try again.'); }).then(function () { sending = false; if (btn) btn.disabled = false; });
  }

  function toast(text) {
    var old = $('inbox-toast'); if (old) old.remove();
    var d = document.createElement('div'); d.id = 'inbox-toast'; d.textContent = text; d.onclick = function () { d.remove(); open(); };
    document.body.appendChild(d); setTimeout(function () { if (d.parentNode) d.remove(); }, 8000);
  }
  function changed(fromOthers) {
    badge();
    if (isOpen) { draw(); markSeen(); return; }
    var n = unread();
    if (n && !firstLoad && fromOthers) { toast(n === 1 ? 'You have a new message' : 'You have ' + n + ' new messages'); }
    if (n && firstLoad && !autoShown && !inExam()) { autoShown = true; open(); }      // something waited for them: show it as the app opens
  }

  function start(u) {
    if (db || !window.firebase || !firebase.firestore) return;
    db = firebase.firestore(); user = u; uid = u.uid;
    if (!num(FIRST)) put(FIRST, Date.now());
    var f = document.createElement('button'); f.id = 'inbox-fab'; f.type = 'button'; f.setAttribute('aria-label', 'Messages'); f.innerHTML = '<i class="fas fa-envelope"></i><span class="bd"></span>'; f.onclick = open; document.body.appendChild(f);
    var ready = { m: false, b: false };
    function maybe(kind) { ready[kind] = true; if (ready.m && ready.b) { changed(false); firstLoad = false; } }
    db.collection('chats').doc(uid).collection('messages').orderBy('at', 'asc').limitToLast(100).onSnapshot(function (s) {
      msgs = s.docs.map(function (d) { var x = d.data(); return { id: d.id, from: x.from, text: x.text, at: ms(x.at) }; });
      if (ready.m) changed(true); else maybe('m');
    }, function (e) { try { console.warn('Inbox (messages):', e && e.message); } catch (x) {} maybe('m'); });
    if ((location.hash || '') === '#inbox') setTimeout(open, 800);                      // opened from a notification
    db.collection('broadcasts').orderBy('at', 'desc').limit(15).onSnapshot(function (s) {
      bcs = s.docs.map(function (d) { var x = d.data(); return { id: d.id, title: x.title || '', text: x.text || '', at: ms(x.at) }; });
      if (ready.b) changed(true); else maybe('b');
    }, function (e) { try { console.warn('Inbox (announcements):', e && e.message); } catch (x) {} maybe('b'); });
  }
  function init() {
    if (!window.firebase || !firebase.auth) return;
    document.addEventListener('atlas-signed-in', function () { var u = firebase.auth().currentUser; if (u) start(u); });
    firebase.auth().onAuthStateChanged(function (u) { if (u && document.documentElement.classList.contains('atlas-authed')) start(u); });
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.type === 'open-inbox' && db) open(); });
  window.AcademyInbox = { open: open };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
