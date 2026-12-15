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

function cleanJson(text) {
  if (!text) return '';
  let s = String(text).trim();

  // strip markdown fences
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');

  // find first [ or {
  const start = s.search(/[\[{]/);
  if (start === -1) return s;

  const open = s[start];
  const close = open === '[' ? ']' : '}';

  // naive balanced scan, respecting strings
  let depth = 0;
  let inStr = false;
  let esc = false;

  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }

  return s.slice(start);
}

function normalizeQuestion(q, index) {
  if (!q || typeof q !== 'object') return null;

  const question = String(q.question || q.prompt || q.text || '').trim();
  if (!question) return null;

  let options = q.options || q.choices || q.answers || [];
  if (!Array.isArray(options)) options = [];
  options = options.map((o) => String(o || '').trim()).filter(Boolean);

  let answer = q.answer;
  if (answer === undefined || answer === null) answer = q.correctAnswer;
  if (answer === undefined || answer === null) answer = q.correct_answer;

  let answerIndex = -1;

  if (typeof answer === 'number' && answer >= 0 && answer < options.length) {
    answerIndex = answer;
  } else if (typeof answer === 'string') {
    const a = answer.trim();

    // try letter A/B/C/D
    const letter = a.match(/^[A-D][\).\s-]?/i);
    if (letter) {
      const idx = letter[0][0].toUpperCase().charCodeAt(0) - 65;
      if (idx >= 0 && idx < options.length) answerIndex = idx;
    }

    // try exact option match
    if (answerIndex === -1) {
      const exact = options.findIndex((o) => o.toLowerCase() === a.toLowerCase());
      if (exact !== -1) answerIndex = exact;
    }

    // try option contains
    if (answerIndex === -1) {
      const contains = options.findIndex(
        (o) => o.toLowerCase().includes(a.toLowerCase()) || a.toLowerCase().includes(o.toLowerCase())
      );
      if (contains !== -1) answerIndex = contains;
    }

    // try numeric
    if (answerIndex === -1 && /^\d+$/.test(a)) {
      const n = Number(a);
      if (n >= 0 && n < options.length) answerIndex = n;
    }
  }

  const explanation = String(
    q.explanation || q.reason || q.solution || q.rationale || ''
  ).trim();

  if (!options.length) {
    // theory question — keep it
    return {
      id: q.id || `ai-${index}-${Date.now()}`,
      type: q.type || 'theory',
      question,
      options: [],
      correctAnswer: String(answer || q.referenceAnswer || '').trim(),
      answer: String(answer || q.referenceAnswer || '').trim(),
      explanation
    };
  }

  if (answerIndex === -1) answerIndex = 0;

  return {
    id: q.id || `ai-${index}-${Date.now()}`,
    type: q.type || 'mcq',
    question,
    options,
    correctAnswer: options[answerIndex],
    answer: options[answerIndex],
    answerIndex,
    explanation
  };
}

async function tryProvider(p, body, maxOut) {
  const isImage = false; // question generation is text-only here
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
        temperature: 0.7,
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
  const count = Math.max(1, Math.min(50, Number(body.questions || body.count) || 10));
  const type = String(body.type || 'Multiple choice').toLowerCase();
  const difficulty = String(body.difficulty || 'Easy').toLowerCase();
  const mode = String(body.mode || body.takeMode || 'study').toLowerCase();
  const isMcq = type.includes('multiple') || type === 'mcq' || type === 'objective';

  const systemPrompt =
    'You are an expert exam question writer for university engineering and mathematics courses. ' +
    'You MUST respond with ONLY valid JSON and no prose, markdown, or code fences.';

  const typeRule = isMcq
    ? 'Each question must have exactly 4 options and exactly one correct answer.'
    : 'Each question may be theory, short answer, or numerical; omit options if not applicable.';

  const userPrompt = `Generate ${count} ${difficulty} ${isMcq ? 'multiple-choice ' : ''}questions on the topic "${topic}"${course ? ` for a ${course} course` : ''}.

Rules:
- ${typeRule}
- Difficulty: ${difficulty}.
- Do not repeat questions.
- For MCQ, distribute correct answers across A, B, C, D.
- Include a concise explanation for each question.
- Use LaTeX for math inside \\( ... \\) or \\[ ... \\].
- ${mode === 'study' ? 'Explanations are shown immediately after each question.' : 'Answers will be shown after the exam.'}

Return ONLY a JSON array in this exact shape:
[
  {
    "question": "question text",
    "options": ["A text", "B text", "C text", "D text"],
    "correctAnswer": "exact text of the correct option",
    "explanation": "why the answer is correct"
  }
]
For theory questions, use "options": [] and "correctAnswer" as the model answer.`;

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

    const rawJson = cleanJson(result.text);
    let parsed;

    try {
      parsed = JSON.parse(rawJson);
    } catch (e) {
      console.error('ai-quiz JSON parse failed:', result.text && result.text.slice(0, 500));
      return res.status(502).json({
        error: 'The AI returned an invalid question format. Please try again.'
      });
    }

    // accept { questions: [...] } or [...]
    let list = Array.isArray(parsed)
      ? parsed
      : parsed.questions || parsed.items || parsed.data || [];

    if (!Array.isArray(list) || !list.length) {
      return res.status(502).json({
        error: 'The AI returned no questions. Please try again.'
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
