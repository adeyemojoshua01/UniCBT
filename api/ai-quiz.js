// POST /api/ai-quiz — writes a CBT practice set for ANY topic (no notes needed).
// Body: { topic, level?, count (3-20), type: mixed|objective|fill|theory, difficulty: easy|medium|hard }
// Returns: { questions: [ {type, text, options?, correct, explanation, maxMarks?} ], provider, model }
// If a helper file is missing on the server, say so in plain words instead of crashing.
let stats, buildProviders, getModels, getClientIp, rateLimited, loadError = null;
try {
  stats = require('./_stats');
  ({ buildProviders, getModels, getClientIp, rateLimited } = require('../lib/ai-providers'));
} catch (e) { loadError = e.message; }

// LaTeX and JSON both use backslashes: "\theta" would silently become TAB + "heta". Fix the escapes BEFORE parsing.
const LATEX_LONG = /^(?:frac|theta|beta|begin|times|triangle|therefore|nabla|neq|right|rho|forall|varphi|phi|textbf|text|tau|tan|binom|boldsymbol|newline)/;
const LATEX_SHORT = /^(?:to|top|ne|nu|ni|bar|not|notin)(?![a-zA-Z])/;
function fixEscapes(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\') { out += c; continue; }
    const n = s[i + 1];
    if (n === '\\') { out += '\\\\'; i++; continue; }                                    // already an escaped backslash
    if (n === '"' || n === '/') { out += c + n; i++; continue; }
    if (n === 'u' && /^[0-9a-fA-F]{4}/.test(s.slice(i + 2, i + 6))) { out += c + n; i++; continue; }
    if ('bfnrt'.indexOf(n) >= 0) { const rest = s.slice(i + 1); if (LATEX_LONG.test(rest) || LATEX_SHORT.test(rest)) { out += '\\\\'; continue; } out += c + n; i++; continue; }
    out += '\\\\';                                                                       // \( \) \sin \alpha ... = a literal backslash
  }
  return out;
}
function parseLoose(content) {
  let t = String(content || '').replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const m = t.match(/\{[\s\S]*\}/); if (m) t = m[0];
  return JSON.parse(fixEscapes(t));
}
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 2000);
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function clean(list, want) {
  const out = [], seen = new Set();
  (Array.isArray(list) ? list : []).forEach((q) => {
    if (!q || typeof q !== 'object') return;
    const type = ['objective', 'fill', 'theory'].includes(q.type) ? q.type : (q.options ? 'objective' : null);
    const text = str(q.text || q.question, 1500);
    if (!type || text.length < 8 || seen.has(text.toLowerCase())) return;
    if (type === 'objective') {
      const o = q.options || {}, raw = ['A', 'B', 'C', 'D'].map((k) => str(o[k], 400));
      const ci = ['A', 'B', 'C', 'D'].indexOf(str(q.correct, 2).toUpperCase().charAt(0));
      if (raw.some((x) => !x) || new Set(raw.map((x) => x.toLowerCase())).size < 4 || ci < 0) return;
      const order = shuffle([0, 1, 2, 3]);                              // AI likes to put the answer at B or C: mix them
      const options = {}; let correct = 'A';
      order.forEach((src, i) => { const k = 'ABCD'[i]; options[k] = raw[src]; if (src === ci) correct = k; });
      out.push({ type, text, options, correct, explanation: str(q.explanation, 2200) });
    } else if (type === 'fill') {
      const correct = str(q.correct || q.answer, 200); if (!correct) return;
      out.push({ type, text, correct, explanation: str(q.explanation, 1600) });
    } else {
      const model = str(q.explanation || q.correct || q.answer, 2500); if (model.length < 15) return;
      out.push({ type, text, correct: model, explanation: model, maxMarks: Math.max(2, Math.min(20, Number(q.maxMarks) || 10)) });
    }
    seen.add(text.toLowerCase());
  });
  return out.slice(0, want);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (loadError) return res.status(500).json({ error: 'Server files are missing or broken (' + loadError.split('\n')[0] + '). Upload lib/ai-providers.js (in a folder called lib, next to the api folder) and api/_stats.js, then redeploy.' });

  // Open  /api/ai-quiz?check=1  in a browser to see which AI providers and models this feature will use (no keys are shown).
  if (req.method === 'GET' && req.query && req.query.check) {
    const out = [];
    for (const p of buildProviders()) {
      try { const c = p.noList ? p.pick([], false, []) : (await getModels(p)).list && p.pick((await getModels(p)).list, false, (await getModels(p)).raw); out.push({ provider: p.name, textModels: c.slice(0, 2), status: c.length ? 'ready' : 'no usable model found' }); }
      catch (e) { out.push({ provider: p.name, status: 'cannot list models: ' + e.message }); }
    }
    return res.status(200).json({ order: out.map((x) => x.provider), providers: out, note: 'Same providers and order as AI grading (api/ai-brain.js).' });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  try {
    const providers = buildProviders();
    if (!providers.length) return res.status(500).json({ error: 'No AI provider key is configured.' });
    if (rateLimited(getClientIp(req))) return res.status(429).json({ error: 'Too many requests. Please wait a few minutes.' });

    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const topic = str(b.topic, 300), level = str(b.level, 120);
    const count = Math.max(3, Math.min(20, Number(b.count) || 10));
    const type = ['mixed', 'objective', 'fill', 'theory'].includes(b.type) ? b.type : 'mixed';
    const diff = ['easy', 'medium', 'hard'].includes(b.difficulty) ? b.difficulty : 'medium';
    const detailed = b.detail !== 'brief';   // explanations: detailed (default) or brief
    if (topic.length < 3) return res.status(400).json({ error: 'Please type a topic (at least 3 letters).' });
    const user = await stats.who(req);

    const mix = type === 'mixed' ? 'about 70% multiple choice (type "objective"), 20% fill in the gap (type "fill"), 10% short theory (type "theory")'
      : type === 'objective' ? 'all multiple choice (type "objective")' : type === 'fill' ? 'all fill in the gap (type "fill")' : 'all short theory questions (type "theory")';
    const prompt =
      'You write exam questions for a university / secondary-school computer-based test (CBT).\n' +
      'Only write educational questions about the topic. If the topic is harmful, sexual or not educational, return {"error":"I can only make study questions."}.\n\n' +
      'TOPIC: """' + topic + '"""\n' + (level ? 'COURSE / LEVEL: """' + level + '"""\n' : '') +
      'DIFFICULTY: ' + diff + '\nNUMBER OF QUESTIONS: exactly ' + count + ' (' + mix + ')\n\n' +
      'RULES:\n- Every question must be correct, clear, and testable. Do not repeat a question.\n' +
      '- Multiple choice: exactly 4 different options A-D, exactly ONE correct. No "all of the above" or "none of the above".\n' +
      '- Fill in the gap: put ____ where the answer goes; the answer is one word, number or short phrase.\n' +
      '- Theory: a question that needs a written answer; give a model answer with the key marking points in "explanation"; "maxMarks" is 5 to 10.\n' +
      (detailed
        ? '- EXPLANATIONS MUST TEACH, like a good tutor. Write them as separate lines (use \\n between lines), each starting with a plain label, no asterisks:\n' +
          '  * Multiple choice (90-150 words): "Correct answer: X, and the reason in one sentence." / "How to get it:" the rule or formula used and the working step by step, with numbers for calculations. / "Why the others are wrong:" one short reason for EACH wrong option, naming it (A, C, D...). / "Key idea:" one sentence the student should remember.\n' +
          '  * Fill in the gap (50-90 words): the answer, why it is right, and one related fact.\n' +
          '  * Theory: the model answer in 120-220 words as numbered marking points, saying how marks are earned.\n'
        : '- Keep every explanation SHORT: under 45 words (theory model answers under 90 words). For calculations, show only the key steps.\n') +
      '- Write every formula in LaTeX inside \\( and \\) (never nest them). Example: \\( \\frac{dy}{dx} = 2x \\).\n\n' +
      'Return ONLY JSON in this shape, nothing else:\n' +
      '{"questions":[{"type":"objective","text":"...","options":{"A":"...","B":"...","C":"...","D":"..."},"correct":"B","explanation":"..."},' +
      '{"type":"fill","text":"The unit of force is the ____.","correct":"newton","explanation":"..."},' +
      '{"type":"theory","text":"...","explanation":"model answer and marking points","maxMarks":8}]}';

    const started = Date.now(), need = Math.max(3, Math.ceil(count * 0.6));
    let lastError = 'The AI is busy. Please try again in a moment.';
    for (const p of providers) {
      if (Date.now() - started > 50000) break;
      let candidates = [];
      try { if (p.noList) candidates = p.pick([], false, []); else { const m = await getModels(p); candidates = p.pick(m.list, false, m.raw); } } catch (e) { lastError = e.message; continue; }
      for (const model of candidates.slice(0, 2)) {
        if (Date.now() - started > 50000) break;
        const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 40000);
        try {
          const payload = { model, messages: [{ role: 'user', content: prompt }], max_tokens: Math.min(7000, 600 + count * (detailed ? 480 : 260)), temperature: 0.5 };
          if (p.name === 'groq') payload.response_format = { type: 'json_object' };
          if (p.name === 'cloudflare') payload.max_tokens = Math.min(payload.max_tokens, 4096);
          const r = await fetch(p.base + '/chat/completions', { method: 'POST', signal: ctl.signal,
            headers: Object.assign({ Authorization: 'Bearer ' + p.key, 'Content-Type': 'application/json' }, p.extraHeaders || {}), body: JSON.stringify(payload) });
          if (!r.ok) { await stats.bump(p.name, r.status === 429 ? 'rate_limited' : 'errors', { model, headers: r.headers, status: r.status }); lastError = p.name + ' is busy.'; continue; }
          const j = await r.json();
          const parsed = parseLoose(j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
          if (parsed && parsed.error) { return res.status(422).json({ error: String(parsed.error).slice(0, 200) }); }
          const questions = clean(parsed.questions || parsed, count);
          if (questions.length >= need) { await stats.bump(p.name, 'ok', Object.assign({ model, headers: r.headers, kind: 'quiz', user }, stats.tokens(j.usage, payload.messages, String((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').length, 0))); return res.status(200).json({ questions, provider: p.name, model }); }
          await stats.bump(p.name, 'errors', { model, message: 'too few valid questions (' + questions.length + ')' });
          lastError = 'The AI returned too few usable questions.';
        } catch (e) { lastError = e.name === 'AbortError' ? 'The AI took too long.' : (e.message || lastError); }
        finally { clearTimeout(timer); }
      }
    }
    return res.status(503).json({ error: lastError + ' Please try again.' });
  } catch (err) {
    return res.status(500).json({ error: 'Could not make questions: ' + (err.message || 'unknown error') });
  }
};
