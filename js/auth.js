/* auth.js — email + password login (Firebase Auth). Load BEFORE the app scripts.
   - blocks the app until the user is signed in (and verified, if required)
   - keeps each account's scores / bookmarks / highlights separate on a shared phone */
(function () {
  'use strict';
  var html = document.documentElement;
  var USER_KEYS = ['cbt_results', 'cbt_exam_state', 'cbt_last_read', 'cbt_note_settings', 'cbt_bookmarks', 'cbt_highlights', 'cbt_read', 'cbt_video_pos'];
  var CFG = window.ATLAS_FIREBASE || {};
  var NEED_VERIFY = window.ATLAS_REQUIRE_VERIFIED !== false;
  var ls = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
             set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
             del: function (k) { try { localStorage.removeItem(k); } catch (e) {} } };
  var gate, auth, signingUp = false, bgSyncStarted = false;
  function route(user) { if (NEED_VERIFY && !user.emailVerified) show('verify'); else enter(user); }

  /* ---------- per-account data swap (reloads the page when the account changes) ---------- */
  function stash(uid) {
    window.__atlasNoTrack = true;
    USER_KEYS.concat(USER_KEYS.map(function (k) { return 'atlas_ts_' + k; })).forEach(function (k) {
      var v = ls.get(k);
      if (v !== null) ls.set('atlas_u_' + uid + '_' + k, v); else ls.del('atlas_u_' + uid + '_' + k);
      ls.del(k);
    });
    window.__atlasNoTrack = false;
  }
  function restore(uid) {
    window.__atlasNoTrack = true;
    USER_KEYS.concat(USER_KEYS.map(function (k) { return 'atlas_ts_' + k; })).forEach(function (k) {
      var v = ls.get('atlas_u_' + uid + '_' + k);
      if (v !== null) { ls.set(k, v); ls.del('atlas_u_' + uid + '_' + k); }
    });
    window.__atlasNoTrack = false;
  }
  function enter(user) {
    var active = ls.get('atlas_active_uid');
    ls.set('atlas_email', user.email || '');
    ls.set('atlas_name', user.displayName || (user.email || '').split('@')[0]);
    if (active !== user.uid) {
      if (active) stash(active);            /* park the previous person's data (if someone was active) */
      restore(user.uid);                    /* bring THIS person's saved data back (after a sign-out, nobody is active) */
      ls.set('atlas_active_uid', user.uid); /* first ever login on this phone keeps the existing data */
      location.reload(); return;
    }
    if (html.classList.contains('atlas-authed')) {   /* returning user was let in at once: just sync quietly in the background */
      if (!bgSyncStarted && window.atlasSync) {
        bgSyncStarted = true;
        try {
          atlasSync.start(user).then(function (changed) {
            var inExam = window.app && app.data && app.data.mode === 'test';
            if (changed && !inExam && !sessionStorage.getItem('atlas_sync_reload')) { sessionStorage.setItem('atlas_sync_reload', '1'); location.reload(); }
            else sessionStorage.removeItem('atlas_sync_reload');
          }, function () {});
        } catch (e) {}
      }
      return;
    }
    function ready() { html.classList.add('atlas-authed'); if (gate) gate.remove(); document.dispatchEvent(new Event('atlas-signed-in')); }
    var body = document.getElementById('au-body');
    if (body) body.innerHTML = '<h2>Syncing your data…</h2><p class="au-sub">Just a moment.</p>';
    if (!window.atlasSync) { ready(); return; }
    var finished = false;
    function done(changed) {
      if (finished) return; finished = true;
      if (changed && !sessionStorage.getItem('atlas_sync_reload')) { sessionStorage.setItem('atlas_sync_reload', '1'); location.reload(); return; }
      sessionStorage.removeItem('atlas_sync_reload'); ready();
    }
    setTimeout(function () { done(false); }, 8000);            /* safety net: cloud sync must never block the app */
    try { atlasSync.start(user).then(done, function () { done(false); }); } catch (e) { done(false); }
  }
  function leave() {
    return (window.atlasSync ? atlasSync.flush() : Promise.resolve())
      .then(function () { return window.AcademyPush ? AcademyPush.unlink() : null; })
      .then(doLeave);
  }
  function doLeave() {
    var uid = ls.get('atlas_active_uid');
    if (uid) { stash(uid); ls.del('atlas_active_uid'); }
    return auth ? auth.signOut().catch(function () {}).then(function () { location.reload(); }) : location.reload();
  }
  window.atlasSignOut = leave;

  /* ---------- UI ---------- */
  var MSG = {
    'auth/invalid-credential': 'Email or password is incorrect. Use the password you created in this app, not your Google password. If you signed up with Google, tap “Continue with Google” instead.', 'auth/wrong-password': 'Email or password is incorrect. Use the password you created in this app, not your Google password. If you signed up with Google, tap “Continue with Google” instead.', 'auth/user-not-found': 'Email or password is incorrect. Use the password you created in this app, not your Google password. If you signed up with Google, tap “Continue with Google” instead.',
    'auth/email-already-in-use': 'An account with this email already exists. Try signing in.', 'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/invalid-email': 'Please enter a valid email address.', 'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'No internet connection. Check your network and try again.', 'auth/user-disabled': 'This account has been disabled.', 'auth/missing-password': 'Enter your password.',
    'auth/account-exists-with-different-credential': 'This email already has an account. Sign in with your email and password instead.',
    'auth/operation-not-allowed': 'This sign-in method is not switched on in Firebase yet (Authentication → Sign-in method).',
    'auth/missing-initial-state': 'Your browser interrupted Google sign-in. Turn off “Desktop site”, open the page in Chrome or Safari (not inside another app), or use email and password.',
    'auth/unauthorized-domain': 'This website address is not allowed yet. Add it in Firebase → Authentication → Settings → Authorized domains.',
    'auth/invalid-api-key': 'The Firebase settings in firebase-config.js are wrong. Copy them again from Firebase.',
    'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
    'auth/web-storage-unsupported': 'This browser blocks the storage sign-in needs. Open the page in Chrome or Safari (not inside another app).'
  };
  function say(el, text, ok) { el.textContent = text || ''; el.className = 'au-msg' + (ok ? ' ok' : ''); }
  function err(e) { return MSG[e && e.code] || ('Something went wrong' + (e && e.code ? ' (' + e.code + ')' : '') + '. Please try again.'); }

  function build() {
    gate = document.createElement('div'); gate.id = 'atlas-auth';
    gate.innerHTML =
      '<div class="au-art"><div class="au-brand">AcademyCBT</div><h1>Practice.<br>Understand.<br>Pass.</h1><p>Timed papers, instant explanations and your own study notes — all in one place.</p></div>' +
      '<div class="au-panel"><div class="au-card" id="au-body"></div></div>';
    document.body.appendChild(gate);
  }
  function show(view, note) {
    var b = document.getElementById('au-body');
    if (view === 'verify') {
      var u = auth.currentUser;
      b.innerHTML = '<h2>Check your inbox</h2><p class="au-sub">We sent a verification link to <b></b>. Open it, then come back here. If you can’t find it, check your Spam folder.</p>' +
        '<button class="au-btn" id="au-done">I’ve verified — continue</button><button class="au-link" id="au-resend">Resend email</button><button class="au-link" id="au-out">Use a different account</button><div class="au-msg" id="au-m"></div>';
      b.querySelector('b').textContent = u.email;
      var m = b.querySelector('#au-m');
      b.querySelector('#au-done').onclick = function () { u.reload().then(function () { if (u.emailVerified) enter(u); else say(m, 'Not verified yet. Open the link in the email first.'); }); };
      b.querySelector('#au-resend').onclick = function () { u.sendEmailVerification().then(function () { say(m, 'Verification email sent again.', true); }).catch(function (e) { say(m, err(e)); }); };
      b.querySelector('#au-out').onclick = leave;
      return;
    }
    var up = view === 'up';
    b.innerHTML = '<h2>' + (up ? 'Create your account' : 'Welcome back') + '</h2><p class="au-sub">' + (up ? 'Use a real email — you’ll use it to sign in.' : 'Sign in to continue your practice.') + '</p>' +
      '<button type="button" class="au-google" id="au-google"><svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z"/><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.1 1.5-4.9 2.4-8.2 2.4-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg><span>Continue with Google</span></button><div class="au-or"><span>or use email</span></div>' +
      (up ? '<label>Full name<input id="au-name" type="text" autocomplete="name" maxlength="40" placeholder="e.g. Amina Yusuf"></label>' : '') +
      '<label>Email<input id="au-email" type="email" name="username" autocomplete="username" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" placeholder="you@example.com"></label>' +
      '<label>Password<span class="au-pw"><input id="au-pass" type="password" name="password" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" autocomplete="' + (up ? 'new-password' : 'current-password') + '" placeholder="' + (up ? 'At least 6 characters' : 'Your password') + '"><button type="button" id="au-eye" aria-label="Show password"><i class="fas fa-eye"></i></button></span></label>' +
      (up ? '' : '<button class="au-link right" id="au-forgot" type="button">Forgot password?</button><p class="au-hint">Signed up with Google? There is no password to type — tap “Continue with Google” above. This box is only for an email and password created in AcademyCBT.</p>') +
      '<div class="au-msg" id="au-m"></div><button class="au-btn" id="au-go">' + (up ? 'Create account' : 'Sign in') + '</button>' +
      '<p class="au-switch">' + (up ? 'Already have an account?' : 'New here?') + ' <button class="au-link" id="au-swap" type="button">' + (up ? 'Sign in' : 'Create an account') + '</button></p>';
    var m2 = b.querySelector('#au-m'), em = b.querySelector('#au-email'), pw = b.querySelector('#au-pass'), go = b.querySelector('#au-go');
    if (note) say(m2, note, true);
    b.querySelector('#au-google').onclick = googleSignIn.bind(null, m2);
    mountGoogleButton(0);
    if (/FBAN|FBAV|Instagram|WhatsApp|Telegram|Line\/|MicroMessenger|; wv\)/i.test(navigator.userAgent)) say(m2, 'Google sign-in may be blocked inside this app. If it fails, open this page in Chrome or Safari, or use email and password.');
    b.querySelector('#au-eye').onclick = function () { pw.type = pw.type === 'password' ? 'text' : 'password'; };
    b.querySelector('#au-swap').onclick = function () { show(up ? 'in' : 'up'); };
    function submit() {
      var e = em.value.trim().toLowerCase(), p = pw.value, nm = up ? b.querySelector('#au-name').value.replace(/\s+/g, ' ').trim() : '';
      if (up && nm.length < 2) { say(m2, 'Please enter your full name.'); return; }
      if (!e || !p) { say(m2, 'Enter your email and password.'); return; }
      go.disabled = true; go.textContent = 'Please wait…'; say(m2, '');
      var job;
      if (up) {
        signingUp = true; /* hold the auth listener until the name is saved */
        job = auth.createUserWithEmailAndPassword(e, p).then(function (c) {
          return c.user.updateProfile({ displayName: nm }).catch(function () {})
            .then(function () { return NEED_VERIFY ? c.user.sendEmailVerification().catch(function () {}) : null; })
            .then(function () { signingUp = false; route(auth.currentUser); });
        }).catch(function (x) { signingUp = false; throw x; });
      } else job = auth.signInWithEmailAndPassword(e, p);
      job.catch(function (x) { say(m2, err(x)); go.disabled = false; go.textContent = up ? 'Create account' : 'Sign in'; });
    }
    go.onclick = submit; pw.onkeydown = function (ev) { if (ev.key === 'Enter') submit(); };
    var fg = b.querySelector('#au-forgot');
    if (fg) fg.onclick = function () {
      var e = em.value.trim().toLowerCase(); if (!e) { say(m2, 'Type your email above first.'); return; }
      auth.sendPasswordResetEmail(e).then(function () { say(m2, 'Password reset email sent. Check your inbox.', true); }).catch(function (x) { say(m2, err(x)); });
    };
  }

  /* Google's own "Continue with Google" button (Google Identity Services).
     It signs in on THIS page and hands Firebase an ID token, so there is no Firebase handler page,
     no redirect and no browser-storage problem. Used when ATLAS_GOOGLE_CLIENT_ID is set. */
  var gsiReady = false;
  function onGoogleCredential(resp) {
    var m = document.getElementById('au-m');
    if (m) say(m, 'Signing you in…', true);
    var cred = firebase.auth.GoogleAuthProvider.credential(resp.credential);
    auth.signInWithCredential(cred).catch(function (e) { var mm = document.getElementById('au-m'); if (mm) say(mm, err(e)); });
  }
  function mountGoogleButton(attempt) {
    var id = window.ATLAS_GOOGLE_CLIENT_ID;
    var btn = document.getElementById('au-google');
    if (!id || !btn) return;
    if (!(window.google && google.accounts && google.accounts.id)) { if ((attempt || 0) < 20) setTimeout(function () { mountGoogleButton((attempt || 0) + 1); }, 300); return; }
    if (!gsiReady) { google.accounts.id.initialize({ client_id: id, callback: onGoogleCredential, auto_select: false, cancel_on_tap_outside: true }); gsiReady = true; }
    var slot = document.createElement('div');
    slot.className = 'au-gsi';
    btn.parentNode.replaceChild(slot, btn);
    var w = Math.max(240, Math.min(380, (slot.parentNode.clientWidth || 340)));
    google.accounts.id.renderButton(slot, { type: 'standard', theme: html.getAttribute('data-theme') === 'light' ? 'outline' : 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', logo_alignment: 'left', width: w });
  }

  function googleSignIn(msgEl) {
    var provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' }); /* always show the list of accounts on the phone */
    say(msgEl, 'Opening Google…', true);
    /* popup everywhere: it does not depend on browser storage that phones partition ("missing initial state") */
    auth.signInWithPopup(provider).then(function () { say(msgEl, ''); }).catch(function (e) {
      var c = e && e.code;
      if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') { say(msgEl, ''); return; }
      if (c === 'auth/popup-blocked') { say(msgEl, 'Your browser blocked the Google window. Allow pop-ups for this site and tap the button again.'); return; }
      if (c === 'auth/operation-not-supported-in-this-environment') { auth.signInWithRedirect(provider).catch(function (x) { say(msgEl, err(x)); }); return; }
      say(msgEl, err(e));
    });
  }

  /* ---------- account button (rail / top bar) + menu ---------- */
  function accountUI() {
    var inner = document.querySelector('header .max-w-7xl');
    if (!inner || document.getElementById('atlas-account-btn')) return;
    var btn = document.createElement('button');
    btn.id = 'atlas-account-btn'; btn.type = 'button'; btn.title = 'Account'; btn.setAttribute('aria-label', 'Account');
    btn.innerHTML = '<i class="fas fa-user"></i>';
    btn.onclick = function () {
      var ex = document.getElementById('atlas-account-menu'); if (ex) { ex.remove(); return; }
      var m = document.createElement('div'); m.id = 'atlas-account-menu';
      m.innerHTML = '<div class="am-label">Signed in as</div><div class="am-name"></div><div class="am-mail"></div><button type="button">Sign out</button>';
      m.querySelector('.am-name').textContent = ls.get('atlas_name') || '';
      m.querySelector('.am-mail').textContent = ls.get('atlas_email') || '';
      m.querySelector('button').onclick = function () { if (confirm('Sign out of this device?')) leave(); };
      document.body.appendChild(m);
      setTimeout(function () { document.addEventListener('click', function close(e) { if (!m.contains(e.target) && e.target !== btn) { m.remove(); document.removeEventListener('click', close); } }); }, 0);
    };
    inner.appendChild(btn);
  }
  window.atlasPaintGreeting = function () {
    var name = ls.get('atlas_name'); if (!name) return;
    var h = document.querySelector('#app-container > section:first-child h2');
    if (!h || h.parentNode.querySelector('.atlas-hello')) return;
    var d = document.createElement('div'); d.className = 'atlas-hello';
    d.textContent = 'Welcome, ' + name.split(' ')[0];
    h.parentNode.insertBefore(d, h);
  };
  document.addEventListener('atlas-signed-in', function () { setTimeout(window.atlasPaintGreeting, 700); });
  document.addEventListener('atlas-signed-in', function () { setTimeout(accountUI, 0); });

  /* ---------- start ---------- */
  function start() {
    build();
    var ok = window.firebase && CFG.apiKey && CFG.apiKey.indexOf('PASTE') !== 0;
    if (!ok) {
      /* SDK did not load (offline first visit) or config missing */
      if (ls.get('atlas_active_uid') && !(CFG.apiKey && CFG.apiKey.indexOf('PASTE') === 0)) { html.classList.add('atlas-authed'); gate.remove(); document.dispatchEvent(new Event('atlas-signed-in')); return; }
      document.getElementById('au-body').innerHTML = '<h2>Can’t reach sign-in</h2><p class="au-sub">' + (CFG.apiKey && CFG.apiKey.indexOf('PASTE') === 0 ? 'Login is not set up yet. Add your Firebase settings in js/firebase-config.js.' : 'Connect to the internet once to sign in.') + '</p><button class="au-btn" onclick="location.reload()">Try again</button>';
      return;
    }
    firebase.initializeApp(CFG); auth = firebase.auth();
    if (ls.get('atlas_active_uid') && ls.get('atlas_email')) {   /* signed in before: don't wait for Firebase to wake up */
      html.classList.add('atlas-authed'); if (gate) { gate.remove(); gate = null; }
      document.dispatchEvent(new Event('atlas-signed-in'));
    }
    auth.getRedirectResult().catch(function () { /* old unfinished redirect: ignore */ });
    var first = true;
    var body0 = document.getElementById('au-body');
    if (body0) body0.innerHTML = '<h2>One moment…</h2><p class="au-sub">Checking your sign-in.</p>';
    setTimeout(function () { if (first && !signingUp) { var b = document.getElementById('au-body'); if (b && b.querySelector('h2') && /One moment/.test(b.textContent)) show('in'); } }, 1500);
    auth.onAuthStateChanged(function (user) {
      if (!user) { first = false; html.classList.remove('atlas-authed'); if (!document.getElementById('atlas-auth')) build(); show('in'); return; }
      first = false;
      if (signingUp) return;
      route(user);
    }, function (e) { var m = document.getElementById('au-m'); if (m) say(m, err(e)); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
