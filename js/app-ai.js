/* ============================================================
   app-ai.js — submission, AI theory grading (Live Streaming)
   ============================================================ */
(function () {
  'use strict';

  var MAX_PAGES = 3;

  function pagesOf(v) { return (typeof v === 'string' && v.indexOf('data:image') === 0) ? v.split('\n').filter(Boolean) : []; }
  window.CBT_PAGES = pagesOf;

  function draftFor(app, qId) {
    if (app._pageDraftOwner !== app.data.questions) { 
      app._pageDraft = {}; 
      app._pageDraftOwner = app.data.questions; 
    } 
    if (!app._pageDraft[qId]) {
      app._pageDraft[qId] = pagesOf(app.data.userAnswers[qId]);
    }
    return app._pageDraft[qId];
  }

  function readFileAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function (e) { resolve(e.target.result); };
      reader.onerror = function () { reject(reader.error || new Error('File read failed')); };
      reader.readAsDataURL(file);
    });
  }

  /* ============================================================
     Math formatter — makes AI feedback render cleanly in MathJax.
     Works piece by piece: text that is ALREADY inside \( \) or \[ \] is only
     repaired (never wrapped again); text outside is only wrapped when it
     really contains LaTeX or a power like x^2. Prose spacing is never touched.
     ============================================================ */
  var FN_RE = 'sin|cos|tan|sec|csc|cot|sinh|cosh|tanh|arcsin|arccos|arctan|log|ln|lim|exp';
  var GREEK_RE = 'alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|rho|sigma|phi|omega';
  var GREEK_CH = 'θπαβγδλμσφω';

  function cleanMath(part) {
    var display = part.charAt(1) === '[';
    var inner = part.slice(2, -2);
    inner = inner.replace(/\\[()\[\]]/g, ' ');                                   /* nested \( \) inside math */
    inner = inner.replace(new RegExp('(\\\\(?:' + GREEK_RE + '))(?=(?:' + FN_RE + ')(?![A-Za-z]))', 'g'), '$1 '); /* \thetacos -> \theta cos */
    inner = inner.replace(new RegExp('(^|[^\\\\A-Za-z{])(' + FN_RE + ')(?![A-Za-z])', 'g'), '$1\\$2'); /* sin -> \sin */
    inner = inner.trim();
    if (!inner) return '';
    return display ? '\\[ ' + inner + ' \\]' : '\\( ' + inner + ' \\)';
  }

  function fixText(t) {
    t = t.replace(/\\[()\[\]]/g, '');                                            /* stray, unmatched delimiters */
    /* bare LaTeX such as 2\sin\theta\cos\theta  ->  wrapped once, trailing punctuation left outside */
    t = t.replace(/\S*\\[a-zA-Z]+\S*/g, function (w) {
      var m = w.match(/^(.*?)([.,;:!?]*)$/);
      return cleanMath('\\(' + m[1] + '\\)') + m[2];
    });
    /* plain-text powers / subscripts: x^2, sin^3θ, a_1 */
    var pw = new RegExp('(^|[\\s(])([A-Za-z0-9' + GREEK_CH + '.]+[\\^_][A-Za-z0-9{}+\\-' + GREEK_CH + '.]+)(?=[\\s).,;:!?]|$)', 'g');
    t = t.replace(pw, function (m, pre, expr) { return pre + cleanMath('\\(' + expr + '\\)'); });
    return t;
  }

  function formatMathForMathJax(str) {
    if (typeof str !== 'string' || !str) return str;
    str = str.replace(/\$\$([\s\S]+?)\$\$/g, '\\[$1\\]');                                  /* $$..$$ */
    str = str.replace(/\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, '\\($1\\)');                       /* $..$ (not "$5 and $6") */
    str = str.replace(/\\\s+([()\[\]])/g, '\\$1');                                          /* "\ (" -> "\(" */
    return str.split(/(\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])/g).map(function (part, i) {
      return i % 2 === 1 ? cleanMath(part) : fixText(part);
    }).join('');
  }
  window.CBT_formatMath = formatMathForMathJax;

  function liveWrite(box, chunk) {
    box._acc = (box._acc || '') + chunk;          /* keep the raw text in a variable: nothing is lost or re-spaced */
    box.textContent = box._acc;
    var cur = document.createElement('span');
    cur.className = 'blink-cursor'; cur.textContent = '▋';
    box.appendChild(cur);
    box.scrollTop = box.scrollHeight;
  }

  async function streamAIBrain(payload, onChunk) {
    var res = await fetch('/api/ai-brain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    
    if (!res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.indexOf('application/json') !== -1) {
        const errData = await res.json();
        throw new Error(errData.error || 'AI service error');
      }
      throw new Error('AI service responded with ' + res.status);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let fullText = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      fullText += chunk;
      if (onChunk) onChunk(chunk);
    }
    return fullText;
  }

  /* collapse a line the model repeated over and over (keeps at most 2 in a row) */
  function dedupeLines(text) {
    var out = [], prev = null, run = 0;
    String(text).split('\n').forEach(function (l) {
      var k = l.trim();
      if (k && k === prev) { run++; if (run >= 2) return; } else { run = 0; prev = k; }
      out.push(l);
    });
    return out.join('\n');
  }

  function parseStreamedText(raw) {
    var text = dedupeLines(raw).replace(/\\+\s*$/, '');          /* also drops a half-written trailing backslash */
    var score = 0, transcription = '', feedback = '';
    var scoreMatch = text.match(/SCORE:\s*([\d.]+)/i);
    if (scoreMatch) score = Number(scoreMatch[1]);

    var transMatch = text.match(/TRANSCRIPTION:\s*([\s\S]*?)(?=\n\s*FEEDBACK:|$)/i);
    if (transMatch) transcription = transMatch[1].replace(/^\s*NONE\s*$/i, '').trim();
    if (transcription.length > 1500) transcription = transcription.slice(0, 1500).replace(/\s+\S*$/, '') + ' …';

    var feedMatch = text.match(/FEEDBACK:\s*([\s\S]*)/i);
    if (feedMatch) {
      feedback = feedMatch[1].trim();
    } else if (transMatch) {
      feedback = 'The AI marked this answer, but its written feedback was cut off. Grade it again if you want the full explanation.';
    } else {
      feedback = text.replace(/SCORE:\s*[\d.]+/i, '').trim();        /* model ignored the format: show what it wrote */
    }
    if (feedback.length > 4000) feedback = feedback.slice(0, 4000).replace(/\s+\S*$/, '') + ' …';
    return { score: score, transcription: formatMathForMathJax(transcription), feedback: formatMathForMathJax(feedback) };
  }
  window.CBT_parseStream = parseStreamedText;

  var aiMethods = {
    submitTest: async function () {
      if (this._submitting) return;
      this._submitting = true;
      if (this.data.timer) { clearInterval(this.data.timer); this.data.timer = null; }
      this.stopTimer();
      this.clearExamState();
      var self = this;
      var d = this.data;

      try {
        for (var i = 0; i < d.questions.length; i++) {
          var q = d.questions[i];
          if (q.type !== 'theory') continue;
          if (d.answerRevealed[q.id]) continue;
          var userAns = d.userAnswers[q.id] !== undefined ? d.userAnswers[q.id] : d.userAnswers[String(q.id)];
          if (userAns === undefined || userAns === null || String(userAns).trim() === '') continue;

          var isImage = String(userAns).indexOf('data:image') === 0;
          var maxMarks = q.maxMarks || 10;
          var reference = q.explanation || q.correct || ''; 

          var payload = isImage
            ? { images: String(userAns).split('\n').filter(Boolean).slice(0, MAX_PAGES), referenceAnswer: reference, maxMarks: maxMarks, isImage: true, questionText: q.question || q.text || '' }
            : { studentAnswer: userAns, referenceAnswer: reference, maxMarks: maxMarks, questionText: q.question || q.text || '' };

          try {
            var rawText = await streamAIBrain(payload, null); 
            var parsed = parseStreamedText(rawText);
            var score = Math.max(0, Math.min(maxMarks, parsed.score));
            
            d.answerRevealed[q.id] = {
              isCorrect: score >= maxMarks * 0.4,
              score: score,
              explanation: 'Model Answer:\n\n"' + (reference || 'Evaluated based on standard principles') + '"\n\nAI Feedback: ' + parsed.feedback +
                (isImage ? '\n\nAI Transcription: "' + (parsed.transcription || 'N/A') + '"' : '')
            };
          } catch (err) {
            d.answerRevealed[q.id] = { isCorrect: false, score: 0, explanation: 'Could not grade this answer automatically. Error: ' + err.message };
          }
        }

        var scoreCount = 0;
        var details = [];
        d.questions.forEach(function (q) {
          var userAns = d.userAnswers[q.id] !== undefined ? d.userAnswers[q.id] : d.userAnswers[String(q.id)];
          var revealed = d.answerRevealed[q.id];
          var isCorrect = false;
          var correctAnswer = q.correct;

          if (q.type === 'theory') {
            isCorrect = !!(revealed && revealed.score !== undefined && revealed.score >= (q.maxMarks || 10) / 2);
            correctAnswer = 'AI Grade: ' + ((revealed && revealed.score !== undefined) ? revealed.score : 0) + '/' + (q.maxMarks || 10);
          } else if (q.type === 'objective') {
            isCorrect = String(userAns || '').toUpperCase() === String(q.correct || '').toUpperCase();
          } else {
            isCorrect = String(userAns || '').trim().toLowerCase() === String(q.correct || '').trim().toLowerCase();
          }

          if (isCorrect) scoreCount++;
          details.push({
            question: q,
            userAnswer: (userAns !== undefined && userAns !== null && String(userAns).trim() !== '') ? userAns : 'Not Answered',
            correctAnswer: correctAnswer,
            isCorrect: isCorrect,
            questionType: q.type,
            options: q.options || null,
            explanation: (revealed && revealed.explanation) ? revealed.explanation : q.explanation
          });
        });

        var total = d.questions.length;
        var percentage = total ? Math.round((scoreCount / total) * 100) : 0;
        var subject = self.currentSubject();
        var result = {
          name: d.candidateName,
          subjectName: subject ? subject.name : 'Exam',
          score: scoreCount,
          total: total,
          percentage: percentage,
          date: new Date().toISOString(),
          examMode: d.examMode,
          details: details
        };

        d.lastResults = result;
        d.results.push(result);
        self.saveResults();
        d.mode = 'result';
        document.body.style.overflow = '';
        document.documentElement.style.overflow = '';
        self.showSimplifiedResult(scoreCount, total, percentage);
      } finally {
        this._submitting = false;
      }
    },

    submitTheoryText: async function (qId) {
      var self = this;
      var q = this.data.questions.find(function (x) { return x.id === qId; });
      if (!q) return;
      var input = document.getElementById('theory-text-input-' + qId);
      var answer = input ? input.value : (this.data.userAnswers[qId] || '');
      if (!answer || !String(answer).trim()) {
        this.toast('Please type an answer first.', 'error');
        return;
      }
      this.data.userAnswers[qId] = answer;
      this.cacheTheoryDraft(qId, answer);
      this.saveExamState();

      if (this.data.examMode !== 'study') {
        this.toast('Answer saved', 'success');
        return;
      }

      var btn = document.getElementById('theory-text-btn-' + qId);
      var originalHTML = btn ? btn.innerHTML : '';
      
      if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> AI is typing...'; }
      
      var liveBox = document.getElementById('ai-live-stream-' + qId);
      if (!liveBox) {
        liveBox = document.createElement('div');
        liveBox.id = 'ai-live-stream-' + qId;
        liveBox.style.cssText = 'margin-top: 15px; padding: 15px; background: rgba(0,0,0,0.2); border-radius: 12px; font-family: monospace; white-space: pre-wrap; max-height: 300px; overflow-y: auto; border-left: 3px solid var(--gold, #d9b24c);';
        btn.parentNode.insertBefore(liveBox, btn.nextSibling);
      }
      liveBox._acc = '';
      liveBox.innerHTML = '<span class="blink-cursor">▋</span>';
      
      var reference = q.explanation || q.correct || '';
      var maxMarks = q.maxMarks || 10;
      
      try {
        var rawText = await streamAIBrain(
          { studentAnswer: answer, referenceAnswer: reference, maxMarks: maxMarks, questionText: q.question || q.text || '' },
          function (chunk) { liveWrite(liveBox, chunk); }
        );

        var parsed = parseStreamedText(rawText);
        var score = Math.max(0, Math.min(maxMarks, parsed.score));

        this.data.answerRevealed[qId] = {
          isCorrect: score >= maxMarks * 0.4,
          score: score,
          explanation: 'Model Answer:\n\n"' + (reference || 'Evaluated based on standard principles') + '"\n\nAI Feedback: ' + parsed.feedback
        };
        this.saveExamState();
        
        if (liveBox) liveBox.remove(); 
        this.toast('AI grading complete: ' + score + '/' + maxMarks, 'success');
        this.renderQuestion(); 
        
      } catch (err) {
        if (liveBox) liveBox.remove();
        if (btn) { btn.disabled = false; btn.innerHTML = originalHTML; }
        this.toast('Grading failed: ' + err.message, 'error');
      }
    },

    paintTheoryPages: function (qId) {
      var box = document.getElementById('theory-image-preview-container-' + qId);
      if (!box) return;
      var pages = draftFor(this, qId);
      box.classList.toggle('hidden', !pages.length);
      box.innerHTML = '<div class="atlas-pages">' + pages.map(function (src, i) {
        return '<div class="atlas-page"><img src="' + src + '" alt="Page ' + (i + 1) + '">' +
          '<span class="atlas-page-n">' + (i + 1) + '</span>' +
          '<button type="button" class="atlas-page-x" aria-label="Remove page ' + (i + 1) + '" onclick="app.removeTheoryPage(' + qId + ',' + i + ')">&times;</button></div>';
      }).join('') + '</div>' +
        '<div class="atlas-pages-count">' + pages.length + ' of ' + MAX_PAGES + ' pages' +
        (pages.length && pages.length < MAX_PAGES ? ' · tap the photo box again to add the next page' : '') + '</div>';
    },

    previewTheoryImage: async function (qId, input) {
      var file = input && input.files ? input.files[0] : null;
      if (!file) return;
      
      var pages = draftFor(this, qId);
      if (pages.length >= MAX_PAGES) {
        this.toast('You can add up to ' + MAX_PAGES + ' pages per answer.', 'error');
        input.value = '';
        return;
      }
      
      try {
        var compressed = await compressImage(file, 1000, 1000, 0.7);
        var dataUrl = await readFileAsDataURL(compressed);
        
        pages.push(dataUrl);
        
        this.data.userAnswers[qId] = pages.join('\n');
        this.saveExamState();
        
        this.paintTheoryPages(qId);
      } catch (err) {
        this.toast('Could not read that photo: ' + err.message, 'error');
      }
      
      input.value = '';
    },

    removeTheoryPage: function (qId, i) {
      var pages = draftFor(this, qId);
      pages.splice(i, 1);
      this.data.userAnswers[qId] = pages.join('\n');
      this.saveExamState();
      this.paintTheoryPages(qId);
    },

    submitTheoryImage: async function (qId) {
      var q = this.data.questions.find(function (x) { return x.id === qId; });
      if (!q) return;
      var pages = draftFor(this, qId).slice(0, MAX_PAGES);
      if (!pages.length) { this.toast('Please choose or capture a photo first.', 'error'); return; }

      var btn = document.getElementById('theory-image-btn-' + qId);
      var originalHTML = btn ? btn.innerHTML : '';
      
      if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> AI is reading image...'; }
      
      var liveBox = document.getElementById('ai-live-stream-' + qId);
      if (!liveBox) {
        liveBox = document.createElement('div');
        liveBox.id = 'ai-live-stream-' + qId;
        liveBox.style.cssText = 'margin-top: 15px; padding: 15px; background: rgba(0,0,0,0.2); border-radius: 12px; font-family: monospace; white-space: pre-wrap; max-height: 300px; overflow-y: auto; border-left: 3px solid var(--gold, #d9b24c);';
        btn.parentNode.insertBefore(liveBox, btn.nextSibling);
      }
      liveBox._acc = '';
      liveBox.innerHTML = '<span class="blink-cursor">▋</span>';

      var isStudy = this.data.examMode === 'study';
      var timestamp = Date.now();
      this._lastImageRequest[qId] = timestamp;

      try {
        var dataUrl = pages.join('\n');
        this.data.userAnswers[qId] = dataUrl;
        this.saveExamState();

        if (!isStudy) {
          this.toast(pages.length > 1 ? pages.length + ' pages saved' : 'Image answer saved', 'success');
          if (btn) { btn.disabled = false; btn.innerHTML = originalHTML; }
          if (liveBox) liveBox.remove();
          this.renderQuestion();
          return;
        }

        var reference = q.explanation || q.correct || '';
        var maxMarks = q.maxMarks || 10;
        
        var rawText = await streamAIBrain(
          { images: pages, referenceAnswer: reference, maxMarks: maxMarks, isImage: true, questionText: q.question || q.text || '' },
          function (chunk) { liveWrite(liveBox, chunk); }
        );

        if (this._lastImageRequest[qId] !== timestamp) return;

        var parsed = parseStreamedText(rawText);
        var score = Math.max(0, Math.min(maxMarks, parsed.score));

        this.data.answerRevealed[qId] = {
          isCorrect: score >= maxMarks * 0.4,
          score: score,
          explanation: 'Model Answer:\n\n"' + (reference || 'Evaluated based on standard principles') + '"\n\nAI Transcription: "' + (parsed.transcription || 'N/A') + '"\n\nAI Feedback: ' + parsed.feedback
        };
        this.saveExamState();
        
        if (liveBox) liveBox.remove();
        this.toast('AI grading complete: ' + score + '/' + maxMarks, 'success');
        this.renderQuestion();
      } catch (err) {
        if (this._lastImageRequest[qId] !== timestamp) return;
        if (liveBox) liveBox.remove();
        if (btn) { btn.disabled = false; btn.innerHTML = originalHTML; }
        this.toast('Image upload failed: ' + err.message, 'error');
      }
    }
  };

  Object.keys(aiMethods).forEach(function (k) { window.app[k] = aiMethods[k]; });

  /* escaped text + **bold** (the AI uses it a lot); math delimiters pass through untouched */
  window.app.richText = function (str) {
    return this.esc(str == null ? '' : String(str)).replace(/\*\*([^*\n]+?)\*\*/g, '<b>$1</b>');
  };

  (function () {
    var orig = window.app.renderQuestion;
    if (typeof orig !== 'function') return;
    window.app.renderQuestion = function () {
      var r = orig.apply(this, arguments);
      var self = this;
      document.querySelectorAll('[id^="theory-image-preview-container-"]').forEach(function (el) {
        var id = Number(el.id.replace('theory-image-preview-container-', ''));
        if (!isNaN(id)) self.paintTheoryPages(id);
      });
      return r;
    };
  })();

  (function enableNativePicker() {
    function fixInputs() {
      document.querySelectorAll('input[type="file"]').forEach(function(input) {
        if (input.accept === 'image/*' && !input.hasAttribute('capture')) {
           input.setAttribute('capture', 'environment'); 
        }
      });
    }
    fixInputs();
    var observer = new MutationObserver(fixInputs);
    observer.observe(document.body, { childList: true, subtree: true });
  })();

  (function () {
    var mathTimeout;
    function renderMath() {
      if (window.MathJax && window.MathJax.typesetPromise) {
        window.MathJax.typesetPromise([document.getElementById('app-container')]).catch(function () {});
      }
    }
    document.addEventListener('DOMContentLoaded', function () {
      var container = document.getElementById('app-container');
      if (!container) return;
      var observer = new MutationObserver(function (mutations) {
        var needsRender = false;
        for (var i = 0; i < mutations.length; i++) {
          if (mutations[i].addedNodes.length > 0) { needsRender = true; break; }
        }
        if (needsRender) {
          clearTimeout(mathTimeout);
          mathTimeout = setTimeout(renderMath, 150); 
        }
      });
      observer.observe(container, { childList: true, subtree: true });
    });
  })();
})();
