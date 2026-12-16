/* ai-quiz-maker.js — "Make questions with AI": type any topic, get a practice set, and take it in the normal exam screen.
   Needs api/ai-quiz.js. Load after app-core.js / app-ai.js. Sets are saved on this phone ("cbt_ai_sets"). */
(function () {
  'use strict';
  var KEY = 'cbt_ai_sets', MAX_SETS = 12, busy = false;
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function load() { try { var a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function save(a) { try { localStorage.setItem(KEY, JSON.stringify(a)); return true; } catch (e) { return false; } }

  var st = document.createElement('style');
  st.textContent =
    '.aiq-entry{margin:0 0 22px}.aiq-door{display:flex;align-items:center;gap:14px;width:100%;text-align:left;padding:16px 18px;border-radius:18px;border:1px solid var(--gold-dim,rgba(217,178,76,.4));background:linear-gradient(90deg,rgba(217,178,76,.13),rgba(217,178,76,.03));color:inherit;cursor:pointer}' +
    '.aiq-door:hover{border-color:var(--gold,#d9b24c)}.aiq-door i.ic{width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:1px solid var(--gold-dim,rgba(217,178,76,.4));color:var(--gold,#d9b24c);flex:none}' +
    '.aiq-door b{display:block;font-size:1.05rem}.aiq-door span{display:block;font-size:.84rem;opacity:.72;margin-top:2px}.aiq-door .go{margin-left:auto;opacity:.6}' +
    '.aiq-back{position:fixed;inset:0;z-index:2500;background:rgba(0,0,0,.62);display:flex;align-items:center;justify-content:center;padding:14px;overflow-y:auto}' +
    '.aiq-card{width:100%;max-width:520px;max-height:94vh;overflow-y:auto;border-radius:22px;padding:22px;background:var(--ink-850,#0e1526);color:var(--vellum,#efe9da);border:1px solid var(--rule,rgba(239,233,218,.14));box-shadow:0 30px 70px -20px rgba(0,0,0,.8);position:relative}' +
    '.aiq-card h2{font:500 1.5rem Georgia,serif;margin:0 0 4px}.aiq-sub{opacity:.7;font-size:.88rem;margin:0 0 16px}' +
    '.aiq-card label{display:block;font-size:.74rem;font-weight:700;letter-spacing:.04em;opacity:.8;margin-bottom:12px}' +
    '.aiq-card textarea,.aiq-card input,.aiq-card select{display:block;width:100%;margin-top:6px;padding:11px 12px;border-radius:12px;border:1px solid var(--rule,rgba(239,233,218,.18));background:var(--ink-800,#131c31);color:inherit;font:inherit;font-size:.95rem}' +
    '.aiq-row{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.aiq-x{position:absolute;right:12px;top:10px;width:36px;height:36px;border-radius:50%;border:0;background:transparent;color:inherit;font-size:22px;cursor:pointer;opacity:.7}' +
    '.aiq-go{width:100%;padding:14px;border-radius:999px;border:0;font-weight:800;font-size:1rem;cursor:pointer;background:var(--gold-fill,#d9b24c);color:var(--on-gold,#17110a)}.aiq-go:disabled{opacity:.65;cursor:wait}' +
    '.aiq-msg{min-height:20px;margin:2px 0 10px;font-size:.85rem;color:#e57d93}.aiq-msg.ok{color:#4cc9a0}.aiq-note{font-size:.74rem;opacity:.6;margin:12px 0 0}' +
    '.aiq-recent{margin-top:16px;border-top:1px solid var(--rule,rgba(239,233,218,.14));padding-top:12px}.aiq-recent h3{font-size:.72rem;letter-spacing:.08em;text-transform:uppercase;opacity:.6;margin:0 0 8px}' +
    '.aiq-set{display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--rule,rgba(239,233,218,.1))}.aiq-set .t{flex:1;min-width:0;font-size:.9rem}.aiq-set .t small{display:block;opacity:.6}' +
    '.aiq-set button{border:1px solid var(--rule,rgba(239,233,218,.2));background:transparent;color:inherit;border-radius:10px;padding:6px 10px;font-size:.8rem;cursor:pointer}@media(max-width:480px){.aiq-row{grid-template-columns:1fr 1fr}}';
  document.head.appendChild(st);

  /* ---------- entry card on Home ---------- */
  function mountEntry() {
    var doors = document.querySelector('#app-container > section.grid');
    if (!doors || $('aiq-entry')) return;
    var s = document.createElement('section'); s.id = 'aiq-entry'; s.className = 'aiq-entry';
    s.innerHTML = '<button type="button" class="aiq-door" aria-label="Make questions with AI"><i class="fas fa-wand-magic-sparkles ic"></i><div><b>Make questions with AI</b><span>Type any topic and get a practice set in seconds. No notes needed.</span></div><i class="fas fa-arrow-right go"></i></button>';
    s.firstChild.onclick = open;
    doors.parentNode.insertBefore(s, doors);
  }
  var tm; new MutationObserver(function () { clearTimeout(tm); tm = setTimeout(mountEntry, 120); }).observe(document.documentElement, { childList: true, subtree: true });
  mountEntry();   /* the Home screen may already be showing */

  /* ---------- the form ---------- */
  function open() {
    if ($('aiq-back')) return;
    var b = document.createElement('div'); b.id = 'aiq-back'; b.className = 'aiq-back';
    b.innerHTML = '<div class="aiq-card" role="dialog" aria-modal="true" aria-label="Make questions with AI"><button class="aiq-x" type="button" aria-label="Close">&times;</button>' +
      '<h2>Make questions with AI</h2><p class="aiq-sub">Any topic, any course. The AI writes the questions for you.</p>' +
      '<label>Topic<textarea id="aiq-topic" rows="2" maxlength="300" placeholder="e.g. Chain rule in differentiation"></textarea></label>' +
      '<label>Course or level (optional)<input id="aiq-level" maxlength="120" placeholder="e.g. 200-level Engineering Maths, WAEC Physics"></label>' +
      '<div class="aiq-row"><label>Questions<select id="aiq-count"><option>5</option><option selected>10</option><option>15</option><option>20</option></select></label>' +
      '<label>Type<select id="aiq-type"><option value="mixed">Mixed</option><option value="objective">Multiple choice</option><option value="fill">Fill in the gap</option><option value="theory">Theory</option></select></label>' +
      '<label>Difficulty<select id="aiq-diff"><option value="easy">Easy</option><option value="medium" selected>Medium</option><option value="hard">Hard</option></select></label></div>' +
      '<label>Explanations<select id="aiq-detail"><option value="detailed" selected>Detailed: teach me (takes a bit longer)</option><option value="brief">Brief: short answers, faster</option></select></label>' +
            '<label>How do you want to take it?<select id="aiq-mode"><option value="study">Study: see the answer after each question</option><option value="practice">Timed practice: results at the end</option></select></label>' +
      '<div class="aiq-msg" id="aiq-msg"></div><button class="aiq-go" id="aiq-go" type="button">Create questions</button>' +
      '<p class="aiq-note">AI can make mistakes. Check important answers against your notes or lecturer.</p><div class="aiq-recent" id="aiq-recent"></div></div>';
    document.body.appendChild(b);
    b.querySelector('.aiq-x').onclick = close;
    b.addEventListener('click', function (e) { if (e.target === b && !busy) close(); });
    $('aiq-go').onclick = generate;
    $('aiq-topic').focus();
    drawRecent();
  }
  function close() { var b = $('aiq-back'); if (b) b.remove(); busy = false; }
  function say(t, ok) { var m = $('aiq-msg'); if (m) { m.textContent = t || ''; m.className = 'aiq-msg' + (ok ? ' ok' : ''); } }

  function drawRecent() {
    var box = $('aiq-recent'); if (!box) return;
    var sets = load();
    if (!sets.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<h3>Your recent sets</h3>' + sets.map(function (s, i) {
      return '<div class="aiq-set"><div class="t">' + esc(s.topic) + '<small>' + s.questions.length + ' questions · ' + new Date(s.at).toLocaleDateString() + '</small></div>' +
        '<button type="button" data-go="' + i + '">Start</button><button type="button" data-del="' + i + '" aria-label="Delete">&times;</button></div>';
    }).join('');
    box.onclick = function (e) {
      var g = e.target.getAttribute && e.target.getAttribute('data-go'), d = e.target.getAttribute && e.target.getAttribute('data-del');
      var all = load();
      if (g != null && all[g]) { start(all[g], $('aiq-mode').value); }
      if (d != null) { all.splice(Number(d), 1); save(all); drawRecent(); }
    };
  }

  /* ---------- ask the server, then start ---------- */
  function fix(s) { return window.CBT_formatMath ? window.CBT_formatMath(String(s == null ? '' : s)) : String(s == null ? '' : s); }
  function generate() {
    if (busy) return;
    var topic = ($('aiq-topic').value || '').trim();
    if (topic.length < 3) { say('Please type a topic first.'); return; }
    busy = true; $('aiq-go').disabled = true; $('aiq-go').textContent = 'Writing your questions…'; say('This can take up to a minute. Please keep this page open.', true);
    fetch('/api/ai-quiz', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: topic, level: $('aiq-level').value, count: Number($('aiq-count').value), type: $('aiq-type').value, difficulty: $('aiq-diff').value, detail: $('aiq-detail').value }) })
      .then(function (r) {
        return r.text().then(function (t) {
          var j = null; try { j = JSON.parse(t); } catch (e) {}
          if (r.ok && j && j.questions) return j;
          if (j && j.error) throw new Error(j.error);
          if (r.status === 404) throw new Error('The question service is not on the server yet (api/ai-quiz.js was not found). Ask the site owner to upload it and redeploy.');
          if (r.status === 504 || r.status === 502 || r.status === 524 || /TIMEOUT|timed out/i.test(t)) throw new Error('The AI took too long and the server stopped waiting. Try 5 questions, or try again in a minute.');
          throw new Error('The AI service did not answer properly (code ' + r.status + '). Please try again.');
        });
      })
      .then(function (j) {
        var qs = (j.questions || []).map(function (q) {
          var o = { type: q.type, text: fix(q.text), correct: q.type === 'objective' ? q.correct : (q.type === 'theory' ? fix(q.correct) : q.correct), explanation: fix(q.explanation) };
          if (q.type === 'objective') { o.options = {}; ['A', 'B', 'C', 'D'].forEach(function (k) { o.options[k] = fix(q.options[k]); }); }
          if (q.type === 'theory') o.maxMarks = q.maxMarks || 10;
          return o;
        });
        if (!qs.length) throw new Error('No usable questions came back. Please try again.');
        var set = { topic: topic, at: Date.now(), questions: qs };
        var all = load(); all.unshift(set); while (all.length > MAX_SETS) all.pop();
        if (!save(all)) { all = [set]; save(all); }
        start(set, $('aiq-mode').value);
      })
      .catch(function (e) { busy = false; var g = $('aiq-go'); if (g) { g.disabled = false; g.textContent = 'Create questions'; } say(e.message); });
  }

  /* run the set in the normal exam screen (same steps as app.startTestPrep, without the form) */
  function start(set, mode) {
    var a = window.app; if (!a || !a.showTestInterface) { say('The exam screen is not ready. Reload and try again.'); return; }
    var base = (Date.now() % 100000000) * 100, qs = set.questions.map(function (q, i) { var c = JSON.parse(JSON.stringify(q)); c.id = base + i; c.topicId = ''; return c; });
    var minutes = Math.max(5, Math.ceil(qs.length * 1.2)), id = 'ai-practice';
    a.data.subjects[id] = { id: id, name: 'AI: ' + String(set.topic).slice(0, 40), duration: minutes, questions: qs, notes: {}, topicImages: {}, topics: [] };
    if (a.saveSubjects) a.saveSubjects();
    var d = a.data;
    d.currentSubjectId = id; d.examMode = mode === 'practice' ? 'practice' : 'study';
    try { d.candidateName = localStorage.getItem('atlas_name') || d.candidateName || 'Student'; } catch (e) { d.candidateName = 'Student'; }
    d.questions = qs; d.examDuration = minutes; d.currentQuestionIndex = 0; d.userAnswers = {}; d.answerRevealed = {}; d._theoryDrafts = {};
    a._lastImageRequest = {}; if (a.clearExamState) a.clearExamState();
    d.endTime = null; d.timeLeft = d.examMode === 'practice' ? minutes * 60 : 0;
    close();
    document.body.style.overflow = 'hidden'; document.documentElement.style.overflow = 'hidden';
    if (d.examMode === 'practice' && a.startTimer) a.startTimer();
    a.showTestInterface();
    if (a.saveExamState) a.saveExamState();
  }

  window.AIQ = { open: open };
})();
