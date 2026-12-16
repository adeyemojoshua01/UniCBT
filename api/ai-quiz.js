// api/ai-quiz.js
// POST /api/ai-quiz — AI question generator (uses same providers as ai-brain.js)

const stats = require('./_stats'); // optional, same usage counter

const GROQ_BASE = 'https://api.groq.com/openai/v1';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';
const RATE_LIMIT = 40;
const RATE_WINDOW = 10 * 60e3;
const MAX_TEXT = 8000;
const MAX_OUT = 9000;

const TEXT_PREFERENCE = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'mixtral-8x7b-32768',
  'gemma2-9b-it'
];

function envList(name) {
  return String(process.env[name] || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function buildProviders() {
  const all = {
    groq: process.env.GROQ_API_KEY && {
      name: 'groq',
      key: process.env.GROQ_API_KEY,
      base: GROQ_BASE,
      pick(ids) {
        const textModels = ids.filter((id) => !/vision|whisper|guard/i.test(id));
        const c = TEXT_PREFERENCE.filter((m) => textModels.includes(m));
        textModels.forEach((id) => {
          if (!c.includes(id)) c.push(id);
        });
        return c;
      }
    },

    gemini: process.env.GEMINI_API_KEY && {
      name: 'gemini',
      key: process.env.GEMINI_API_KEY,
      base: GEMINI_BASE,
      pick(ids) {
        const clean = ids
          .map((id) => id.replace(/^models\//, ''))
          .filter(
            (id) =>
              /^gemini-/i.test(id) &&
              !/(tts|image|live|embed|audio|thinking|robotics|computer)/i.test(id)
          );
        const score = (id) => (/flash/i.test(id) ? 0 : 1) + (/lite/i.test(id) ? 0.5 : 0);
        return clean.sort((a, b) => score(a) - score(b) || (a < b ? 1 : -1));
      }
    },

    openrouter: process.env.OPENROUTER_API_KEY && {
      name: 'openrouter',
      key: process.env.OPENROUTER_API_KEY,
      base: 'https://openrouter.ai/api/v1',
      extraHeaders: {
        'HTTP-Referer': process.env.SITE_URL || 'https://academycbt.vercel.app',
        'X-Title': 'AcademyCBT'
      },
      pick(ids, isImage, raw) {
        const pinned = envList('OPENROUTER_MODELS').filter((m) => ids.includes(m));
        const free = (raw || []).filter(
          (m) => /:free$/i.test(m.id) && !/(embed|moderation|guard)/i.test(m.id)
        );
        const ok = free
          .filter((m) => {
            const inp = (m.architecture && m.architecture.input_modalities) || ['text'];
            return inp.includes('text');
          })
          .sort((a, b) => (b.context_length || 0) - (a.context_length || 0))
          .map((m) => m.id);
        return pinned.concat(ok.filter((id) => !pinned.includes(id)));
      }
    },

    cloudflare:
      process.env.CLOUDFLARE_API_TOKEN &&
      process.env.CLOUDFLARE_ACCOUNT_ID && {
        name: 'cloudflare',
        key: process.env.CLOUDFLARE_API_TOKEN,
        noList: true,
        base: `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1`,
        pick() {
          const pinned = envList('CLOUDFLARE_MODELS');
          const dflt = [
            '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
            '@cf/meta/llama-3.1-8b-instruct'
          ];
          return pinned.concat(dflt.filter((m) => !pinned.includes(m)));
        }
      }
  };

  const order = String(
    process.env.PROVIDER_ORDER || 'groq,gemini,cloudflare,openrouter'
  )
    .split(',')
    .map((x) => x.trim().toLowerCase());

  return order.map((n) => all[n]).filter(Boolean);
}

const hits = new Map();
const modelCaches = {};

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  return forwarded ? forwarded.split(',')[0].trim() : req.socket.remoteAddress;
}

function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW);
  if (list.length >= RATE_LIMIT) {
    hits.set(ip, list);
    return true;
  }
  list.push(now);
  hits.set(ip, list);
  return false;
}

async function getModels(p, fresh) {
  if (p.noList) return { at: Date.now(), list: [], raw: [] };

  const c = modelCaches[p.name];
  if (!fresh && c && c.list.length && Date.now() - c.at < 10 * 60e3) return c;

  const r = await fetch(`${p.base}/models`, {
    headers: { Authorization: `Bearer ${p.key}` }
  });

  if (!r.ok) throw new Error(`Could not list ${p.name} models`);

  const j = await r.json();
  const raw = j.data || [];
  const list = raw.map((m) => m.id);
  modelCaches[p.name] = { at: Date.now(), list, raw };
  return modelCaches[p.name];
}

/* ---------- Resilient JSON cleaning & salvaging ---------- */
function cleanJson(text) {
  if (!text) return '';
  let s = String(text).trim();

  // strip code fences anywhere
  s = s.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '');

  // find the first [ or {
  const start = s.search(/[\[{]/);
  if (start === -1) return s;
  s = s.slice(start);

  const open = s[0];
  const close = open === '[' ? ']' : '}';

  // trim to matching closing bracket if present
  let depth = 0;
  let inStr = false;
  let esc = false;
  let matchedEnd = -1;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        matchedEnd = i;
        break;
      }
    }
  }

  if (matchedEnd !== -1) s = s.slice(0, matchedEnd + 1);

  // remove trailing commas before } or ]
  s = s.replace(/,\s*([}\]])/g, '$1');

  return s;
}

function extractQuestionsFromParsed(p) {
  if (!p) return null;
  if (Array.isArray(p)) return p;
  if (typeof p === 'object') {
    if (Array.isArray(p.questions)) return p.questions;
    if (Array.isArray(p.items)) return p.items;
    if (Array.isArray(p.data)) return p.data;
  }
  return null;
}

function parseAiQuestions(rawText) {
  const cleaned = cleanJson(rawText);

  // 1) Straight JSON.parse
  try {
    const p = JSON.parse(cleaned);
    const qs = extractQuestionsFromParsed(p);
    if (qs && qs.length) return qs;
  } catch (e) {
    // fall through to salvage
  }

  // 2) Salvage complete {...} objects from a truncated or noisy array
  const objs = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let startIdx = -1;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') {
      if (depth === 0) startIdx = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && startIdx !== -1) {
        const chunk = cleaned.slice(startIdx, i + 1);
        try {
          const o = JSON.parse(chunk);
          if (
            o &&
            typeof o === 'object' &&
            (o.question || o.prompt || o.text || o.correctAnswer || o.answer)
          ) {
            objs.push(o);
          }
        } catch (e) {
          // ignore malformed individual object
        }
        startIdx = -1;
      }
    }
  }

  if (objs.length) return objs;

  // 3) Last resort: close an unclosed top-level array after last complete object
  if (cleaned[0] === '[') {
    const lastClose = cleaned.lastIndexOf('}');
    if (lastClose > 0) {
      let attempt = cleaned.slice(0, lastClose + 1) + ']';
      attempt = attempt.replace(/,\s*([}\]])/g, '$1');
      try {
        const p = JSON.parse(attempt);
        const qs = extractQuestionsFromParsed(p);
        if (qs && qs.length) return qs;
      } catch (e) {
        // give up
      }
    }
  }

  return null;
}

/* ---------- Normalize to the exact frontend shape ---------- */
function normalizeQuestion(q, index) {
  if (!q || typeof q !== 'object') return null;

  const questionText = String(q.question || q.prompt || q.text || '').trim();
  if (!questionText) return null;

  let optionsArr = q.options || q.choices || q.answers || [];
  if (!Array.isArray(optionsArr)) {
    if (optionsArr && typeof optionsArr === 'object') {
      optionsArr = ['A', 'B', 'C', 'D']
        .map((k) => optionsArr[k] || optionsArr[k.toLowerCase()])
        .filter(Boolean);
    } else {
      optionsArr = [];
    }
  }
  optionsArr = optionsArr
    .map((o) => String(o == null ? '' : o).trim())
    .filter(Boolean);

  let rawAnswer = q.answer;
  if (rawAnswer === undefined || rawAnswer === null) rawAnswer = q.correctAnswer;
  if (rawAnswer === undefined || rawAnswer === null) rawAnswer = q.correct_answer;
  if (rawAnswer === undefined || rawAnswer === null) rawAnswer = q.correct;

  const explanation = String(
    q.explanation || q.reason || q.solution || q.rationale || ''
  ).trim();

  const hasOptions = optionsArr.length > 0;

  if (!hasOptions) {
    return {
      type: 'theory',
      text: questionText,
      correct: String(rawAnswer == null ? '' : rawAnswer).trim(),
      explanation,
      maxMarks: Number(q.maxMarks) || 10
    };
  }

  let answerIndex = -1;

  if (typeof rawAnswer === 'number' && rawAnswer >= 0 && rawAnswer < optionsArr.length) {
    answerIndex = rawAnswer;
  } else if (typeof rawAnswer === 'string') {
    const a = rawAnswer.trim();

    const letterMatch = a.match(/^[A-D][\).\s-]?/i);
    if (letterMatch) {
      const idx = letterMatch[0][0].toUpperCase().charCodeAt(0) - 65;
      if (idx >= 0 && idx < optionsArr.length) answerIndex = idx;
    }

    if (answerIndex === -1) {
      const exact = optionsArr.findIndex(
        (o) => o.toLowerCase() === a.toLowerCase()
      );
      if (exact !== -1) answerIndex = exact;
    }

    if (answerIndex === -1) {
      const contains = optionsArr.findIndex(
        (o) =>
          o.toLowerCase().includes(a.toLowerCase()) ||
          a.toLowerCase().includes(o.toLowerCase())
      );
      if (contains !== -1) answerIndex = contains;
    }

    if (answerIndex === -1 && /^\d+$/.test(a)) {
      const n = Number(a);
      if (n >= 0 && n < optionsArr.length) answerIndex = n;
    }
  }

  if (answerIndex === -1 && typeof q.answerIndex === 'number') {
    if (q.answerIndex >= 0 && q.answerIndex < optionsArr.length) {
      answerIndex = q.answerIndex;
    }
  }

  if (answerIndex === -1) answerIndex = 0;

  const keys = ['A', 'B', 'C', 'D'];
  const optionsObj = {};
  keys.forEach((k, i) => {
    if (optionsArr[i] !== undefined) optionsObj[k] = optionsArr[i];
  });

  return {
    type: 'objective',
    text: questionText,
    options: optionsObj,
    correct: keys[answerIndex],
    explanation
  };
}

async function tryProvider(p, body, maxOut) {
  const isImage = false;
  let models = [];

  if (p.noList) {
    models = p.pick([], isImage, []);
  } else {
    const c = await getModels(p, false);
    models = p.pick(c.list, isImage, c.raw);
  }

  if (!models.length) throw new Error(`No usable models for ${p.name}`);

  let lastErr = null;

  for (const model of models.slice(0, 3)) {
    try {
      const messages = [
        { role: 'system', content: body.systemPrompt },
        { role: 'user', content: body.userPrompt }
      ];

      const payload = {
        model,
        messages,
        temperature: 0.4,
        max_tokens: Math.min(maxOut || 4096, 8192)
      };

      const r = await fetch(`${p.base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p.key}`,
          ...(p.extraHeaders || {})
        },
        body: JSON.stringify(payload)
      });

      const j = await r.json().catch(() => ({}));

      if (!r.ok) {
        const msg =
          (j && j.error && (j.error.message || j.error)) ||
          `HTTP ${r.status}`;
        lastErr = new Error(`${p.name}/${model}: ${msg}`);
        continue;
      }

      const text =
        j.choices &&
        j.choices[0] &&
        j.choices[0].message &&
        j.choices[0].message.content;

      if (!text) {
        lastErr = new Error(`${p.name}/${model}: empty response`);
        continue;
      }

      if (stats && typeof stats.record === 'function') {
        try {
          stats.record(p.name, model);
        } catch (e) {}
      }

      return { provider: p.name, model, text };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error(`All ${p.name} models failed`);
}

function buildPrompts(body) {
  const topic = String(body.topic || 'General knowledge').trim();
  const course = String(body.courseLevel || body.level || '').trim();
  const count = Math.max(
    1,
    Math.min(20, Number(body.questions || body.count) || 10)
  );
  const type = String(body.type || 'Multiple choice').toLowerCase();
  const difficulty = String(body.difficulty || 'Easy').toLowerCase();
  const mode = String(body.mode || body.takeMode || 'study').toLowerCase();

  const isMcq =
    type.includes('multiple') ||
    type === 'mcq' ||
    type === 'objective';

  const systemPrompt =
    'You are an expert exam question writer for university engineering and mathematics courses. ' +
    'You MUST respond with ONLY valid JSON and no prose, markdown, or code fences. ' +
    'Never truncate the JSON. Close every bracket and brace.';

  const typeRule = isMcq
    ? 'Each question MUST be multiple choice with exactly 4 options. Set "type" to "objective".'
    : 'Each question may be theory, short answer, or numerical. Set "type" to "theory" and use "options": [].';

  const userPrompt = `Generate ${count} ${difficulty} questions on the topic "${topic}"${course ? ` for a ${course} course` : ''}.

Rules:
- ${typeRule}
- Difficulty: ${difficulty}.
- Do not repeat questions.
- For MCQ, distribute correct answers across A, B, C, D.
- Include a concise explanation for each question.
- Use LaTeX for math inside \\( ... \\) or \\[ ... \\].
- ${mode === 'study' ? 'Explanations are shown immediately after each question.' : 'Answers will be shown after the exam.'}
- Keep output compact so all ${count} questions fit inside the token limit.

Return ONLY a JSON array in this exact shape:
[
  {
    "type": "objective",
    "question": "question text",
    "options": ["A text", "B text", "C text", "D text"],
    "correctAnswer": "exact text of the correct option",
    "explanation": "why the answer is correct"
  }
]
For theory questions, use "type": "theory", "options": [] and "correctAnswer" as the model answer.`;

  return { systemPrompt, userPrompt, count };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  try {
    const providers = buildProviders();
    if (!providers.length) {
      return res.status(500).json({ error: 'No AI provider key configured.' });
    }

    const clientIp = getClientIp(req);
    if (rateLimited(clientIp)) {
      return res.status(429).json({
        error: 'Too many AI requests. Please wait a few minutes.'
      });
    }

    const body =
      typeof req.body === 'string'
        ? JSON.parse(req.body || '{}')
        : req.body || {};

    if (!body.topic || !String(body.topic).trim()) {
      return res.status(400).json({ error: 'Topic is required.' });
    }

    if (String(body.topic).length > 300) {
      return res.status(400).json({ error: 'Topic is too long.' });
    }

    const prompts = buildPrompts(body);

    let lastErr = null;
    let result = null;

    for (const p of providers) {
      try {
        result = await tryProvider(p, prompts, MAX_OUT);
        if (result) break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (!result) {
      console.error('ai-quiz failed:', lastErr);
      return res.status(502).json({
        error: 'The AI service did not answer. Please try again.'
      });
    }

    const list = parseAiQuestions(result.text);

    if (!Array.isArray(list) || !list.length) {
      console.error(
        'ai-quiz JSON parse failed:',
        result.text && result.text.slice(0, 800)
      );
      return res.status(502).json({
        error: 'The AI returned an invalid question format. Please try again.'
      });
    }

    const questions = list
      .map((q, i) => normalizeQuestion(q, i))
      .filter(Boolean)
      .slice(0, prompts.count);

    if (!questions.length) {
      return res.status(502).json({
        error: 'The AI returned no usable questions. Please try again.'
      });
    }

    return res.status(200).json({
      questions,
      provider: result.provider,
      model: result.model
    });
  } catch (err) {
    console.error('ai-quiz error:', err);
    return res.status(500).json({
      error: 'The AI service did not answer. Please try again.'
    });
  }
};
