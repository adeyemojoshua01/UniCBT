/* video-rotate.js — a "Landscape" button under every video.
   Android / computers: opens the video full screen and turns the screen sideways (landscape).
   iPhone (cannot be told to rotate): the video is turned sideways on screen, filling the display, with a Close button.
   Load after app-core.js. */
(function () {
  'use strict';
  var pseudo = null, closeBtn = null;

  if (!document.getElementById('cbt-rot-css')) {
    var st = document.createElement('style'); st.id = 'cbt-rot-css';
    st.textContent =
      '.vid-rot{display:inline-flex;align-items:center;gap:6px;margin-top:8px;padding:6px 12px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:rgba(127,127,127,.12);color:inherit;font:inherit;font-size:.82em;cursor:pointer}' +
      '.cbt-pseudo-fs{position:fixed!important;top:0!important;left:0!important;width:100vh!important;width:100dvh!important;height:100vw!important;height:100dvw!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border-radius:0!important;background:#000!important;z-index:2147483000!important;transform-origin:top left;transform:translateX(100vw) rotate(90deg)}' +
      '.cbt-pseudo-fs.cbt-land{width:100vw!important;width:100dvw!important;height:100vh!important;height:100dvh!important;transform:none}' +
      '.cbt-pseudo-fs>iframe,.cbt-pseudo-fs>video{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;object-fit:contain}' +
      'video.cbt-pseudo-fs{object-fit:contain}' +
      /* real full screen: the 16:9 box is sized from its WIDTH, which is taller than a landscape phone screen, so the bottom bar was cut off. Fill the screen instead. */
      '.video-embed div:fullscreen{width:100vw!important;height:100vh!important;height:100dvh!important;padding:0!important;margin:0!important;border-radius:0!important;background:#000!important}' +
      '.video-embed div:-webkit-full-screen{width:100vw!important;height:100vh!important;padding:0!important;margin:0!important;border-radius:0!important;background:#000!important}' +
      '.video-embed div:fullscreen>iframe,.video-embed div:-webkit-full-screen>iframe{position:absolute!important;inset:0!important;width:100%!important;height:100%!important}' +
      '.video-embed video:fullscreen{width:100vw!important;height:100vh!important;height:100dvh!important;object-fit:contain;background:#000}' +
      '.cbt-rot-close{position:fixed;top:max(12px,env(safe-area-inset-top));right:12px;z-index:2147483001;width:42px;height:42px;border-radius:50%;border:0;background:rgba(0,0,0,.7);color:#fff;font-size:20px;line-height:1;cursor:pointer;box-shadow:0 0 0 1px rgba(255,255,255,.35)}';
    (document.head || document.documentElement).appendChild(st);
  }

  function endPseudo() {
    if (pseudo) { pseudo.classList.remove('cbt-pseudo-fs', 'cbt-land'); pseudo = null; }
    if (closeBtn) { closeBtn.remove(); closeBtn = null; }
    document.documentElement.style.overflow = '';
  }
  function startPseudo(target) {
    endPseudo();
    pseudo = target;
    target.classList.add('cbt-pseudo-fs');
    if (window.matchMedia && matchMedia('(orientation: landscape)').matches) target.classList.add('cbt-land');   /* already sideways: just fill the screen */
    document.documentElement.style.overflow = 'hidden';
    closeBtn = document.createElement('button');
    closeBtn.type = 'button'; closeBtn.className = 'cbt-rot-close'; closeBtn.setAttribute('aria-label', 'Close landscape view'); closeBtn.textContent = '✕';
    closeBtn.onclick = endPseudo;
    document.body.appendChild(closeBtn);
  }

  function unlock() { try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) {} }
  document.addEventListener('fullscreenchange', function () { if (!document.fullscreenElement) unlock(); });
  document.addEventListener('webkitfullscreenchange', function () { if (!document.webkitFullscreenElement) unlock(); });

  function go(target) {
    var req = target.requestFullscreen || target.webkitRequestFullscreen;
    if (!req) { startPseudo(target); return; }                       /* iPhone Safari: no full screen for this kind of element */
    var p;
    try { p = req.call(target); } catch (e) { startPseudo(target); return; }
    Promise.resolve(p).then(function () {
      try { if (screen.orientation && screen.orientation.lock) { var l = screen.orientation.lock('landscape'); if (l && l.catch) l.catch(function () {}); } } catch (e) {}
    }).catch(function () { startPseudo(target); });
  }

  function targetOf(box) {
    var v = box.querySelector('video[data-vtype="file"]'); if (v) return v;
    var f = box.querySelector('iframe[data-vtype]'); return f ? f.parentNode : null;
  }
  function setup(box) {
    if (box.getAttribute('data-rot')) return;
    var t = targetOf(box); if (!t) return;
    box.setAttribute('data-rot', '1');
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'vid-rot no-mathjax'; b.innerHTML = '<i class="fas fa-rotate"></i> Landscape';
    b.title = 'Watch sideways, full screen'; b.setAttribute('aria-label', 'Watch in landscape, full screen');
    b.onclick = function () { go(targetOf(box) || t); };
    var anchor = box.querySelector('.vid-qbar') || t.parentNode === box ? (box.querySelector('.vid-qbar') || t) : t.parentNode;
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(b, anchor.nextSibling); else box.appendChild(b);
  }
  function scan() { document.querySelectorAll('.video-embed[data-vurl], .video-embed[data-list]').forEach(setup); }
  var t; new MutationObserver(function () { clearTimeout(t); t = setTimeout(scan, 150); }).observe(document.documentElement, { childList: true, subtree: true });
  scan();
})();
