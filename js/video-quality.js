/* video-quality.js — video quality picker.
   DIRECT VIDEO FILES (.mp4 / .webm): add a quality menu when the link lists extra versions of the same video.
   Write the link like this (extra versions go after a "?", names are q + the height; paths are relative to the main file):

       @[Lecture 1](https://yoursite.com/videos/lecture1.mp4?q360=lecture1-360.mp4&q720=lecture1-720.mp4&q1080=lecture1-1080.mp4)

   The main link (lecture1.mp4) is the "Original" version. The student's choice is remembered on their phone,
   and on slow / data-saver connections the smallest version is chosen first.
   YOUTUBE / VIMEO / GOOGLE DRIVE: websites cannot set their quality, so a small tip points to the player's ⚙ menu.
   Load after app-core.js. */
(function () {
  'use strict';
  var PREF = 'cbt_video_quality';
  function getPref() { try { return Number(localStorage.getItem(PREF)) || 0; } catch (e) { return 0; } }
  function setPref(n) { try { localStorage.setItem(PREF, String(n)); } catch (e) {} }

  if (!document.getElementById('cbt-vq-css')) {
    var st = document.createElement('style'); st.id = 'cbt-vq-css';
    st.textContent = '.vid-qbar{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:.82em}.vid-qbar select{padding:5px 8px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:rgba(127,127,127,.12);color:inherit;font:inherit}' +
      '.vid-qhint{margin-top:6px;font-size:.75em;opacity:.65}';
    (document.head || document.documentElement).appendChild(st);
  }

  function variantsOf(url) {
    var q = url.indexOf('?'); if (q < 0) return null;
    var base = url.slice(0, q), found = [];
    url.slice(q + 1).split('&').forEach(function (p) {
      var m = p.match(/^q(\d{3,4})=(.+)$/i); if (!m) return;
      var v = decodeURIComponent(m[2]);
      try { v = new URL(v, base).href; } catch (e) { return; }
      found.push({ h: Number(m[1]), url: v });
    });
    return found.length ? { base: base, list: found.sort(function (a, b) { return b.h - a.h; }) } : null;
  }

  function slowConnection() {
    var c = navigator.connection; return !!(c && (c.saveData || /(^|-)2g$|^3g$/.test(c.effectiveType || '')));
  }

  function setup(video) {
    var box = video.closest && video.closest('.video-embed'); if (!box || video.getAttribute('data-q-done')) return;
    video.setAttribute('data-q-done', '1');
    var v = variantsOf(box.getAttribute('data-vurl') || ''); if (!v) return;
    var options = [{ h: 0, url: v.base, label: 'Original' }].concat(v.list.map(function (x) { return { h: x.h, url: x.url, label: x.h + 'p' }; }));

    var bar = document.createElement('div'); bar.className = 'vid-qbar no-mathjax';
    var sel = document.createElement('select'); sel.setAttribute('aria-label', 'Video quality');
    options.forEach(function (o, i) { var op = document.createElement('option'); op.value = String(i); op.textContent = o.label; sel.appendChild(op); });
    bar.appendChild(document.createTextNode('Quality ')); bar.appendChild(sel);
    video.parentNode.insertBefore(bar, video.nextSibling);

    function use(i, keepPlace) {
      var t = keepPlace ? video.currentTime : 0, wasPlaying = keepPlace && !video.paused;
      sel.value = String(i);
      video.src = options[i].url;
      try { video.load(); } catch (e) {}
      if (keepPlace) video.addEventListener('loadedmetadata', function once() {
        video.removeEventListener('loadedmetadata', once);
        try { video.currentTime = t; } catch (e) {}
        if (wasPlaying) { var pr = video.play(); if (pr && pr.catch) pr.catch(function () {}); }
      });
    }
    sel.addEventListener('change', function () { var i = Number(sel.value); setPref(options[i].h); use(i, true); });

    /* first choice: saved preference, else the smallest version on a slow connection */
    var pref = getPref(), pick = 0;
    if (pref) { var best = -1; options.forEach(function (o, i) { if (o.h && o.h <= pref && (best < 0 || o.h > options[best].h)) best = i; }); if (best < 0) best = options.length - 1; pick = best; }
    else if (slowConnection()) pick = options.length - 1;
    if (pick) use(pick, false);
  }

  function hint(box) {
    if (box.getAttribute('data-q-hint')) return;
    var f = box.querySelector('iframe[data-vtype]'); if (!f) return;
    box.setAttribute('data-q-hint', '1');
    var d = document.createElement('div'); d.className = 'vid-qhint no-mathjax';
    d.textContent = 'Video quality: tap ⚙ in the player to change it.';
    box.appendChild(d);
  }

  function scan() {
    document.querySelectorAll('.video-embed video[data-vtype="file"]').forEach(setup);
    document.querySelectorAll('.video-embed[data-vurl], .video-embed[data-list]').forEach(hint);
  }
  var t; new MutationObserver(function () { clearTimeout(t); t = setTimeout(scan, 120); }).observe(document.documentElement, { childList: true, subtree: true });
  scan();
})();
