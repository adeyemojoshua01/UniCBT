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
    str = str.replace(/\\\s+\(/g, '\\(').replace(/\\\s+\)/g, '\\)');
    str = str.replace(/\\\s+\[/g, '\\[').replace(/\\\s+\]/g, '\\]');
    str = str.replace(/\$\$([\s\S]*?)\$\$/g, '\\[$1\\]');
    str = str.replace(/\$([^\$]+?)\$/g, '\\($1\\)');
    
    var lines = str.split('\n');
    var formattedLines = lines.map(function(line) {
      if (!line.trim()) return line;
      if (line.indexOf('\\(') !== -1 || line.indexOf('\\[') !== -1 || line.indexOf('$$') !== -1) return line;
      
      var hasLatex = /\\[a-zA-Z]+/.test(line);
      var hasMathSymbols = /[\^_]|[=<>]|\b(sin|cos|tan|csc|sec|cot|log|ln)\b/i.test(line);

      if (hasLatex || hasMathSymbols) {
        var listMatch = line.match(/^(\d+\.\s+|[a-z]\)\s+|[-*]\s+)(.*)/i);
        if (listMatch) return listMatch[1] + '\\( ' + listMatch[2].trim() + ' \\)';
        return '\\( ' + line.trim() + ' \\)';
      }
      return line;
    });
    return formattedLines.join('\n');
  }

  function localHeuristicGrade(studentAnswer, referenceAnswer, maxMarks, isImage) {
    return { score: 0, reason: 'AI offline. Could not evaluate.', transcription: null };
  }

  async function callAIBrain(payload) {
    var res = await fetch('/api/ai-brain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error('AI service responded with ' + res.status);
    var data = await res.json();
    if (data && data.error) throw new Error(data.error);
    return data;
  }

  async function gradeOrFallback(payload, studentText, reference, maxMarks) {
    try {
      var data = await callAIBrain(payload);
      return {
        score: Number(data.score) || 0,
        reason: formatMathForMathJax(String(data.reason || '')),
        transcription: data.transcription ? formatMathForMathJax(String(data.transcription)) : null,
        offline: false
      };
    } catch (err) {
      var fb = localHeuristicGrade(studentText, reference, maxMarks, payload && payload.isImage === true);
      fb.offline = true;
      return fb;
    }
  }

  /* ============================================================
     TYPEWRITER EFFECT FOR AI REPLIES
     ============================================================ */
  async function typeWriter(element, text, qId, isFinal) {
    element.innerHTML = '';
    var currentText = '';
    var i = 0;
    
    return new Promise(function(resolve) {
      function type() {
        if (i < text.length) {
          currentText += text.charAt(i);
          // We use innerText so MathJax doesn't interfere while typing
          element.innerText = currentText; 
          i++;
          
          // Scroll to bottom so user sees the text typing
          var container = document.getElementById('app-container');
          if (container) container.scrollTop = container.scrollHeight;

          // If it hits a newline or a LaTeX command closing bracket, render math
          if (text.charAt(i-1) === '\n' || text.charAt(i-1) === ')' || text.charAt(i-1) === ']') {
            if (window.MathJax && window.MathJax.typesetPromise) {
              window.MathJax.typesetPromise([element]).catch(function () {});
            }
          }
          
          setTimeout(type, 10); // Speed of typing (10ms per character)
        } else {
          // Done typing, do a final MathJax render to ensure everything is perfect
          if (window.MathJax && window.MathJax.typesetPromise) {
            window.MathJax.typesetPromise([element]).catch(function () {});
          }
          resolve();
        }
      }
      type();
    });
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
            ? { images: String(userAns).split('\n').filter(Boolean).slice(0, MAX_PAGES), referenceAnswer: reference, maxMarks: maxMarks, isImage: true, questionText: q.question || q.text || '' }
            : { studentAnswer: userAns, referenceAnswer: reference, maxMarks: maxMarks, questionText: q.question || q.text || '' };

          try {
            var result = await gradeOrFallback(payload, isImage ? '' : userAns, reference, maxMarks);
            var score = Math.max(0, Math.min(maxMarks, Number(result.score) || 0));
            
            var finalExplanation = 'Model Answer:\n\n"' + (reference || 'Evaluated based on standard principles') + '"\n\nAI Feedback: ' + result.reason +
                (isImage ? '\n\nAI Transcription: "' + (result.transcription || 'N/A') + '"' : '');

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
      if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Thinking…'; }

      var reference = q.explanation || q.correct || '';
      var maxMarks = q.maxMarks || 10;
      try {
        var result = await gradeOrFallback(
          { studentAnswer: answer, referenceAnswer: reference, maxMarks: maxMarks, questionText: q.question || q.text || '' },
          answer, reference, maxMarks
        );
        var score = Math.max(0, Math.min(maxMarks, Number(result.score) || 0));
        
        var finalExplanation = 'Model Answer:\n\n"' + (reference || 'Evaluated based on standard principles') + '"\n\nAI Feedback: ' + result.reason;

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
      if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Reading image…'; }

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
          { images: pages, referenceAnswer: reference, maxMarks: maxMarks, isImage: true, questionText: q.question || q.text || '' },
          '', reference, maxMarks
        );
        if (this._lastImageRequest[qId] !== timestamp) return;

        var score = Math.max(0, Math.min(maxMarks, Number(result.score) || 0));
        
        var finalExplanation = 'Model Answer:\n\n"' + (reference || 'Evaluated based on standard principles') + '"\n\nAI Transcription: "' + (result.transcription || 'N/A') + '"\n\nAI Feedback: ' + result.reason;

        this.data.answerRevealed[qId] = {
          isCorrect: score >= maxMarks * 0.4,
          score: score,
          explanation: finalExplanation
        };
        this.saveExamState();
        this.toast('AI grading complete: ' + score + '/' + maxMarks, 'success');
        
        // Start typing effect
        this.renderQuestion();
        setTimeout(() => {
          var explBox = document.querySelector('.explanation-box');
          if (explBox) typeWriter(explBox, finalExplanation);
        }, 300);

      } catch (err) {
        if (this._lastImageRequest[qId] !== timestamp) return;
        if (btn) { btn.disabled = false; btn.innerHTML = originalHTML; }
        this.toast('Image upload failed: ' + err.message, 'error');
      }
    }
  };

  Object.keys(aiMethods).forEach(function (k) { window.app[k] = aiMethods[k]; });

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
      
      // Hook into the explanation box to use typeWriter if it exists
      setTimeout(() => {
        var explBox = document.querySelector('.explanation-box');
        if (explBox && explBox.getAttribute('data-typing') !== 'true') {
           var text = explBox.innerText;
           if (text) {
             explBox.setAttribute('data-typing', 'true');
             typeWriter(explBox, text);
           }
        }
      }, 100);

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
