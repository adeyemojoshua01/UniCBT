/* video-single.js — only ONE video plays at a time.
   When a video (YouTube, Vimeo or a direct .mp4/.webm file) starts, every other video on the page is paused.
   Google Drive videos cannot be paused from outside, so a Drive player you used is reloaded (this stops it).
   Load after app-core.js. It does not edit the video module; it only listens to it. */
(function () {
  'use strict';
  var current = null;                                   /* the player that is playing right now */

  function say(frame, o) { try { frame.contentWindow.postMessage(JSON.stringify(o), '*'); } catch (e) {} }

  function stopOthers(keep) {
    document.querySelectorAll('video').forEach(function (v) { if (v !== keep && !v.paused) { try { v.pause(); } catch (e) {} } });
    document.querySelectorAll('iframe[data-vtype]').forEach(function (f) {
      if (f === keep) return;
      var t = f.getAttribute('data-vtype');
      if (t === 'yt') say(f, { event: 'command', func: 'pauseVideo', args: [] });
      else if (t === 'vimeo') say(f, { method: 'pause' });
      else if (f.__touched) { f.__touched = false; try { f.src = f.src; } catch (e) {} }   /* Drive etc.: reload = stop */
    });
  }
  function started(player) { if (player === current) return; current = player; stopOthers(player); }

  /* 1) direct video files: "play" does not bubble, so listen while it travels down (capture) */
  document.addEventListener('play', function (e) { if (e.target && e.target.tagName === 'VIDEO') started(e.target); }, true);
  document.addEventListener('pause', function (e) { if (e.target === current) current = null; }, true);
  document.addEventListener('ended', function (e) { if (e.target === current) current = null; }, true);

  /* 2) YouTube / Vimeo report their state through postMessage */
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (x) { return; } }
    if (!d || typeof d !== 'object') return;
    var frames = document.querySelectorAll('iframe[data-vtype]'), f = null;
    for (var i = 0; i < frames.length; i++) if (frames[i].contentWindow === e.source) { f = frames[i]; break; }
    if (!f) return;
    var playing = false, stopped = false;
    if (d.event === 'onStateChange') { playing = d.info === 1; stopped = d.info === 2 || d.info === 0; }
    else if (d.event === 'infoDelivery' && d.info && typeof d.info.playerState === 'number') { playing = d.info.playerState === 1; stopped = d.info.playerState === 2 || d.info.playerState === 0; }
    else if (d.event === 'play') playing = true;                     /* Vimeo */
    else if (d.event === 'pause' || d.event === 'ended') stopped = true;
    if (playing) started(f); else if (stopped && f === current) current = null;
  });

  /* 3) make Vimeo tell us when it starts (the video module only asks for "timeupdate") */
  function hookInit() {
    if (typeof window.CBT_VID_INIT !== 'function' || window.CBT_VID_INIT.__single) return !!(window.CBT_VID_INIT && window.CBT_VID_INIT.__single);
    var o = window.CBT_VID_INIT;
    window.CBT_VID_INIT = function (f) {
      o.apply(this, arguments);
      try { if (f.getAttribute('data-vtype') === 'vimeo') { say(f, { method: 'addEventListener', value: 'play' }); say(f, { method: 'addEventListener', value: 'pause' }); } } catch (e) {}
    };
    window.CBT_VID_INIT.__single = true;
    return true;
  }
  var tries = 0, iv = setInterval(function () { if (hookInit() || ++tries > 60) clearInterval(iv); }, 250);

  /* 4) remember which Drive/other iframe the person clicked on (clicking into an iframe makes the page lose focus) */
  window.addEventListener('blur', function () {
    setTimeout(function () { var a = document.activeElement; if (a && a.tagName === 'IFRAME') a.__touched = true; }, 0);
  });
})();
