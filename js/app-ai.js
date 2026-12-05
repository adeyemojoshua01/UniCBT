/* ============================================================
   app-ai.js — submission, AI theory grading (text + image)
   ============================================================ */
(function () {
  'use strict';

  var MAX_PAGES = 3;

  function pagesOf(v) {
    return (typeof v === 'string' && v.indexOf('data:image') === 0) ? v.split('\n').filter(Boolean) : [];
  }
  window.CBT_PAGES = pagesOf;

  function draftFor(app, qId) {
    if (app._pageDraftOwner !== app.data.questions) { app._pageDraft = {}; app._pageDraftOwner = app.data.questions; } 
    if (!app._pageDraft[qId]) app._pageDraft[qId] = pagesOf(app.data.userAnswers[qId]);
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

  function formatMathForMathJax(str) {
    if (typeof str !== 'string') return str;
    str = str.replace(/\$\$([\s\S]*?)\$\$/g, '\\[$1\\]');
    str = str.replace(/\$([^\$]+?)\$/g, '\\($1\\)');
    str = str.split('\n').map(function(line) {
      var trimmed = line.trim();
      if (!trimmed) return line;
      var hasMath = /\\[a-zA-Z]+/.test(trimmed) || /\^\{[^}]+\}/.test(trimmed) || /_\{[^}]+\}/.test(trimmed);
      var isWrapped = trimmed.indexOf('\\(') !== -1 || trimmed.indexOf('\\[') !== -1 || trimmed.indexOf('$$') !== -1;
      if (hasMath && !isWrapped) return '\\( ' + trimmed + ' \\)';
      return line;
    }).join('\n');
    return str;
  }

  function localHeuristicGrade(studentAnswer, referenceAnswer, maxMarks, isImage) {
    if (isImage) {
      return {
        score: 0, 
        reason: 'The AI grading service is currently unreachable. Please check your internet connection and try submitting the image again. (No marks awarded because the AI could not verify your work).',
        transcription: 'Transcription unavailable offline.',
        imageFallback: true
      };
    }
    
    var ref = String(referenceAnswer || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
    var stu = String(studentAnswer || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
    var refWords = ref.split(/\s+/).filter(function (w) { return w.length > 3; });
    var stuWords = stu.split(/\s+/).filter(function (w) { return w.length > 3; });
    var uniqueRef = refWords.filter(function (w, i) { return refWords.indexOf(w) === i; });
    var hits = uniqueRef.filter(function (w) { return stuWords.indexOf(w) !== -1; }).length;
    var coverage = uniqueRef.length ? hits / uniqueRef.length : 0;
    
    if (coverage < 0.2) {
      return { score: 0, reason: 'The AI grading service is unreachable, and your answer does not appear to match the key concepts of the model answer.', transcription: null };
    }

    var depth = Math.min(1, stuWords.length / 18);
    var ratio = Math.max(0, Math.min(1, coverage * 0.65 + depth * 0.35));
    var score = Math.round(ratio * Number(maxMarks || 10));
    var reason = 'Offline heuristic assessment (AI proxy unavailable). ' +
      (hits ? 'Your response touches ' + hits + ' of the key concepts in the model answer. ' : 'No core concepts from the model answer were detected. ') +
      'Expand your answer with definitions, the governing relationship and a short worked step to earn full marks.';
    return { score: score, reason: reason, transcription: null };
  }

  async function callAIBrain(payload) {
    var res = await fetch('/api/ai-brain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error('AI service responded with ' + res.status);
    var contentType = res.headers.get('content-type') || '';
    if (contentType.indexOf('application/json') === -1) throw new Error('AI service unavailable');
    var data = await res.json();
    if (data && data.error) throw new Error(data.error);
    return data;
  }

  async function gradeOrFallback(payload, studentText, reference, maxMarks) {
    try {
      var data = await callAIBrain(payload);
      return {
        score: Number(data.score) || 0,
        reason: String(data.reason || ''),
        transcription: data.transcription || null,
        offline: false
      };
    } catch (err) {
      var fb = localHeuristicGrade(studentText, reference, maxMarks, payload && payload.isImage === true);
      fb.offline = true;
      return fb;
    }
  }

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
            ? { images: String(userAns).split('\n').filter(Boolean).slice(0, MAX_PAGES), referenceAnswer: reference, maxMarks: maxMarks, isImage: true }
            : { studentAnswer: userAns, referenceAnswer: reference, maxMarks: maxMarks };

          try {
            var result = await gradeOrFallback(payload, isImage ? '' : userAns, reference, maxMarks);
            var score = Math.max(0, Math.min(maxMarks, Number(result.score) || 0));
            
            var finalExplanation = formatMathForMathJax('Model Answer:\n\n"' + (reference || 'Evaluated based on standard principles') + '"\n\nAI Feedback: ' + result.reason +
                (isImage ? '\n\nAI Transcription: "' + (result.transcription || 'N/A') + '"' : ''));

            d.answerRevealed[q.id] = {
              isCorrect: score >= maxMarks * 0.4,
              score: score,
              explanation: finalExplanation
            };
          } catch (err) {
            d.answerRevealed[q.id] = {
              isCorrect: false,
              score: 0,
              explanation: 'Could not grade this answer automatically. Error: ' + err.message
            };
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
      if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Grading…'; }

      var reference = q.explanation || q.correct || '';
      var maxMarks = q.maxMarks || 10;
      try {
        var result = await gradeOrFallback(
          { studentAnswer: answer, referenceAnswer: reference, maxMarks: maxMarks },
          answer, reference, maxMarks
        );
        var score = Math.max(0, Math.min(maxMarks, Number(result.score) || 0));
        
        var finalExplanation = formatMathForMathJax('Model Answer:\n\n"' + (reference || 'Evaluated based on standard principles') + '"\n\nAI Feedback: ' + result.reason);

        this.data.answerRevealed[qId] = {
          isCorrect: score >= maxMarks * 0.4,
          score: score,
          explanation: finalExplanation
        };
        this.saveExamState();
        this.toast('AI grading complete: ' + score + '/' + maxMarks, 'success');
        this.renderQuestion();
      } catch (err) {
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
        this.paintTheoryPages(qId);
      } catch (err) {
        this.toast('Could not read that photo: ' + err.message, 'error');
      }
      input.value = '';
    },

    removeTheoryPage: function (qId, i) {
      var pages = draftFor(this, qId);
      pages.splice(i, 1);
      this.paintTheoryPages(qId);
    },

    submitTheoryImage: async function (qId) {
      var q = this.data.questions.find(function (x) { return x.id === qId; });
      if (!q) return;
      var pages = draftFor(this, qId).slice(0, MAX_PAGES);
      if (!pages.length) { this.toast('Please choose or capture a photo first.', 'error'); return; }

      var btn = document.getElementById('theory-image-btn-' + qId);
      var originalHTML = btn ? btn.innerHTML : '';
      if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Processing…'; }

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
          this.renderQuestion();
          return;
        }

        var reference = q.explanation || q.correct || '';
        var maxMarks = q.maxMarks || 10;
        if (btn) btn.innerHTML = '<span class="spinner"></span> AI grading…';

        var result = await gradeOrFallback(
          { images: pages, referenceAnswer: reference, maxMarks: maxMarks, isImage: true },
          '', reference, maxMarks
        );
        if (this._lastImageRequest[qId] !== timestamp) return;

        var score = Math.max(0, Math.min(maxMarks, Number(result.score) || 0));
        
        var finalExplanation = formatMathForMathJax('Model Answer:\n\n"' + (reference || 'Evaluated based on standard principles') + '"\n\nAI Transcription: "' + (result.transcription || 'N/A') + '"\n\nAI Feedback: ' + result.reason);

        this.data.answerRevealed[qId] = {
          isCorrect: score >= maxMarks * 0.4,
          score: score,
          explanation: finalExplanation
        };
        this.saveExamState();
        this.toast('AI grading complete: ' + score + '/' + maxMarks, 'success');
        this.renderQuestion();
      } catch (err) {
        if (this._lastImageRequest[qId] !== timestamp) return;
        if (btn) { btn.disabled = false; btn.innerHTML = originalHTML; }
        this.toast('Image upload failed: ' + err.message, 'error');
      }
    }
  };

  Object.keys(aiMethods).forEach(function (k) {
    window.app[k] = aiMethods[k];
  });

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

  /* ============================================================
     CUSTOM IMAGE PICKER (Camera + Gallery)
     ============================================================ */
  (function addCustomImagePicker() {
    var modal = document.createElement('div');
    modal.id = 'atlas-image-picker-modal';
    modal.style.cssText = 'display:none; position:fixed; inset:0; z-index:10000; background:rgba(0,0,0,0.7); align-items:center; justify-content:center; backdrop-filter: blur(4px);';
    modal.innerHTML = `
      <div style="background:var(--ink-850, #0e1526); padding:24px; border-radius:16px; width:280px; text-align:center; border:1px solid var(--rule); box-shadow:0 20px 40px rgba(0,0,0,0.5);">
        <h3 style="margin:0 0 16px; color:var(--vellum, #fff); font-family:var(--display); font-size:1.2rem;">Add Image</h3>
        <button id="atlas-cam-btn" style="width:100%; padding:12px; margin-bottom:8px; border-radius:8px; background:var(--gold-fill, #d9b24c); color:var(--on-gold, #17110a); border:0; font-weight:bold; cursor:pointer; font-size:1rem;"><i class="fas fa-camera"></i> Take Photo</button>
        <button id="atlas-gal-btn" style="width:100%; padding:12px; border-radius:8px; background:transparent; color:var(--vellum, #fff); border:1px solid var(--rule); font-weight:bold; cursor:pointer; font-size:1rem;"><i class="fas fa-image"></i> Choose from Gallery</button>
        <button id="atlas-cancel-btn" style="margin-top:16px; background:none; border:0; color:var(--vellum-lo); font-size:0.9rem; cursor:pointer;">Cancel</button>
      </div>
    `;
    document.body.appendChild(modal);

    var camInput = document.createElement('input');
    camInput.type = 'file';
    camInput.accept = 'image/*';
    camInput.capture = 'environment';
    camInput.style.display = 'none';
    document.body.appendChild(camInput);

    var galInput = document.createElement('input');
    galInput.type = 'file';
    galInput.accept = 'image/*';
    galInput.style.display = 'none';
    document.body.appendChild(galInput);

    var activeQId = null;

    document.addEventListener('click', function(e) {
      var fileInput = e.target.tagName === 'INPUT' && e.target.type === 'file' ? e.target : null;
      
      if (!fileInput) {
        var container = e.target.closest('label, div[onclick], button[onclick]');
        if (container) {
          if (container.tagName === 'LABEL' && container.htmlFor) {
            var target = document.getElementById(container.htmlFor);
            if (target && target.type === 'file') fileInput = target;
          } else {
            var nested = container.querySelector('input[type="file"]');
            if (nested) fileInput = nested;
          }
        }
      }

      if (fileInput && !fileInput.id.startsWith('atlas-') && fileInput.accept === 'image/*') {
        var qId = null;
        var matchId = fileInput.id.match(/(\d+)/);
        var matchOnchange = (fileInput.getAttribute('onchange') || '').match(/(\d+)/);
        var matchOnclick = (fileInput.getAttribute('onclick') || '').match(/(\d+)/);
        var parentOnclick = (fileInput.closest('[onclick]') && fileInput.closest('[onclick]').getAttribute('onclick')) || '';
        var matchParent = parentOnclick.match(/(\d+)/);

        if (matchId) qId = matchId[1];
        else if (matchOnchange) qId = matchOnchange[1];
        else if (matchOnclick) qId = matchOnclick[1];
        else if (matchParent) qId = matchParent[1];

        if (qId) {
          e.preventDefault();
          e.stopPropagation();
          
          activeQId = qId;
          modal.style.display = 'flex';

          document.getElementById('atlas-cam-btn').onclick = function() { modal.style.display = 'none'; camInput.click(); };
          document.getElementById('atlas-gal-btn').onclick = function() { modal.style.display = 'none'; galInput.click(); };
          document.getElementById('atlas-cancel-btn').onclick = function() { modal.style.display = 'none'; };
        }
      }
    }, true);

    function handleFile(input) {
      if (!input.files || !input.files[0] || activeQId === null) return;
      
      // Pass the input directly to the existing app function.
      // The app will read the file, compress it, and show it on the screen.
      if (window.app && typeof window.app.previewTheoryImage === 'function') {
         window.app.previewTheoryImage(activeQId, input);
      }
      input.value = '';
    }

    camInput.addEventListener('change', function() { handleFile(camInput); });
    galInput.addEventListener('change', function() { handleFile(galInput); });
  })();

  /* TRIGGER MATHJAX RENDER DYNAMICALLY */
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
